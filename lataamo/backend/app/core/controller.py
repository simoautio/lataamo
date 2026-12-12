from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta
from typing import Any

from app.core.clock import Clock, SystemClock
from app.core.energy_accounting import (
    attribute_energy_sample,
    compute_immediate_baseline_cost,
)
from app.core.models import (
    AppSettings,
    ChargeMode,
    ChargePlan,
    ChargerDriverType,
    ChargerState,
    ControlDecision,
    LiveSnapshot,
    PlannerTargetType,
    PriceSlot,
    SessionSummary,
    SiteTelemetry,
)
from app.core.planner import compute_charge_plan, floor_to_slot
from app.core.state_machine import ControlStateMachine
from app.db.repository import Repository
from app.drivers.base import ChargerDriver
from app.drivers.mock import MockChargerDriver
from app.integrations.ha_client import HomeAssistantClient
from app.integrations.price_parser import generate_demo_price_slots
from app.integrations.supervisor import apply_supervisor_autoconfig

logger = logging.getLogger(__name__)


class ChargingController:
    """
    Async orchestrator connecting:
    - Home Assistant telemetry & spot prices (or built-in demo simulator)
    - ControlStateMachine & Departure Planner
    - Pluggable ChargerDriver (OCPP 1.6J / HA Entity / Mock)
    - SQLite session accounting & audit log
    - Live UI WebSocket & Home Assistant MQTT bridge
    """

    def __init__(
        self,
        repo: Repository,
        clock: Clock | None = None,
        ocpp_driver: ChargerDriver | None = None,
        ha_charger_driver: ChargerDriver | None = None,
        mqtt_bridge: Any | None = None,
    ) -> None:
        self.repo = repo
        self.clock: Clock = clock or SystemClock()
        self.settings: AppSettings = AppSettings()
        self.state_machine = ControlStateMachine()

        self.mock_driver = MockChargerDriver()
        self.ocpp_driver = ocpp_driver
        self.ha_charger_driver = ha_charger_driver
        self.mqtt_bridge = mqtt_bridge

        self.ha_client = HomeAssistantClient(
            get_settings=lambda: self.settings,
            on_urgent_update=self._on_urgent_ha_update,
            on_prices_updated=self._on_prices_updated,
        )

        self._price_slots: list[PriceSlot] = []
        self._last_snapshot: LiveSnapshot | None = None
        self._active_session: SessionSummary | None = None
        self._last_meter_wh: float | None = None
        self._last_tick_at: datetime | None = None
        self._pending_sample_kwh = 0.0
        self._pending_solar_kwh = 0.0
        self._pending_grid_kwh = 0.0
        self._pending_cost = 0.0
        self._pending_interval_s = 0.0
        self._last_flush_at: datetime | None = None

        self._ws_subscribers: set[Callable[[LiveSnapshot], Awaitable[None]]] = set()
        self._wake_event = asyncio.Event()
        self._stop_event = asyncio.Event()
        self._task: asyncio.Task[None] | None = None
        self._tick_lock = asyncio.Lock()

    @property
    def active_driver(self) -> ChargerDriver:
        drv = self.settings.charger.driver
        if drv == ChargerDriverType.OCPP and self.ocpp_driver is not None:
            return self.ocpp_driver
        if drv == ChargerDriverType.HA_ENTITY and self.ha_charger_driver is not None:
            return self.ha_charger_driver
        return self.mock_driver

    @property
    def last_snapshot(self) -> LiveSnapshot | None:
        return self._last_snapshot

    @property
    def price_slots(self) -> list[PriceSlot]:
        return self._price_slots

    def subscribe_ws(self, cb: Callable[[LiveSnapshot], Awaitable[None]]) -> None:
        self._ws_subscribers.add(cb)

    def unsubscribe_ws(self, cb: Callable[[LiveSnapshot], Awaitable[None]]) -> None:
        self._ws_subscribers.discard(cb)

    def trigger_tick(self) -> None:
        self._wake_event.set()

    async def _on_urgent_ha_update(self) -> None:
        self.trigger_tick()

    async def _on_prices_updated(self, slots: list[PriceSlot]) -> None:
        await self.repo.upsert_price_slots(slots)
        await self._reload_price_cache()
        self.trigger_tick()

    async def _reload_price_cache(self) -> None:
        now = self.clock.now()
        start = floor_to_slot(now) - timedelta(hours=24)
        end = floor_to_slot(now) + timedelta(hours=48)
        cached = await self.repo.get_price_slots(start, end)
        if cached:
            self._price_slots = cached
        elif not self.settings.home_assistant.enabled:
            # Populate demo Nord Pool curve so local simulator works immediately
            demo = generate_demo_price_slots(now, self.settings.tariff, self.settings.site.timezone)
            await self.repo.upsert_price_slots(demo)
            self._price_slots = demo

    async def start(self) -> None:
        self.settings = await self.repo.load_settings()
        self.settings, auto_changed = await apply_supervisor_autoconfig(self.settings)
        if auto_changed:
            await self.repo.save_settings(self.settings)
        await self._reload_price_cache()
        self._active_session = await self.repo.get_active_session()

        await self.mock_driver.start()
        if self.ocpp_driver is not None:
            await self.ocpp_driver.start()
        if self.ha_charger_driver is not None:
            await self.ha_charger_driver.start()

        self.ha_client.start()
        if self.mqtt_bridge is not None:
            self.mqtt_bridge.start()

        # Run initial tick synchronously so API has a snapshot immediately
        await self.run_once()

        self._stop_event.clear()
        self._task = asyncio.create_task(self._control_loop(), name="lataamo-control-loop")

    async def stop(self) -> None:
        self._stop_event.set()
        self._wake_event.set()
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

        await self._flush_pending_sample(self.clock.now(), None, None, None)

        if self.mqtt_bridge is not None:
            await self.mqtt_bridge.stop()
        await self.ha_client.stop()
        if self.ocpp_driver is not None:
            await self.ocpp_driver.stop()
        if self.ha_charger_driver is not None:
            await self.ha_charger_driver.stop()
        await self.mock_driver.stop()

    async def update_settings(self, new_settings: AppSettings) -> AppSettings:
        old_ha = self.settings.home_assistant
        old_mqtt = self.settings.mqtt
        old_tariff = self.settings.tariff

        self.settings = await self.repo.save_settings(new_settings)

        if new_settings.home_assistant != old_ha:
            self.ha_client.restart()
        if new_settings.mqtt != old_mqtt and self.mqtt_bridge is not None:
            self.mqtt_bridge.restart()
        if new_settings.tariff != old_tariff and not new_settings.home_assistant.enabled:
            demo = generate_demo_price_slots(
                self.clock.now(), new_settings.tariff, new_settings.site.timezone
            )
            await self.repo.upsert_price_slots(demo)
            self._price_slots = demo

        self.trigger_tick()
        return self.settings

    async def set_mode(self, mode: ChargeMode) -> AppSettings:
        updated = self.settings.model_copy(deep=True)
        updated.smart.active_mode = mode
        return await self.update_settings(updated)

    async def update_planner(
        self,
        planner_enabled: bool | None = None,
        target_type: PlannerTargetType | None = None,
        target_value: float | None = None,
        departure_time: str | None = None,
        price_threshold_enabled: bool | None = None,
        price_threshold_c: float | None = None,
        solar_forecast_enabled: bool | None = None,
    ) -> AppSettings:
        updated = self.settings.model_copy(deep=True)
        if planner_enabled is not None:
            updated.smart.planner_enabled = planner_enabled
        if target_type is not None:
            updated.smart.planner_target_type = target_type
        if target_value is not None:
            updated.smart.planner_target_value = target_value
        if departure_time is not None:
            updated.smart.planner_departure_time = departure_time
        if price_threshold_enabled is not None:
            updated.smart.price_threshold_enabled = price_threshold_enabled
        if price_threshold_c is not None:
            updated.smart.price_threshold_c = price_threshold_c
        if solar_forecast_enabled is not None:
            updated.smart.solar_forecast_enabled = solar_forecast_enabled
        return await self.update_settings(updated)

    async def _control_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                await self.run_once()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.exception("Control loop tick error: %s", exc)

            self._wake_event.clear()
            timeout = max(1.0, self.settings.control.tick_interval_s)
            try:
                await asyncio.wait_for(self._wake_event.wait(), timeout=timeout)
            except TimeoutError:
                pass

    def _current_price_slot(self, now: datetime) -> PriceSlot | None:
        slot_start = floor_to_slot(now)
        for s in self._price_slots:
            if floor_to_slot(s.slot_start) == slot_start:
                return s
        return None

    async def _sync_session(
        self,
        now: datetime,
        charger: ChargerState,
        telemetry: SiteTelemetry,
        current_price: PriceSlot | None,
        decision: ControlDecision,
    ) -> None:
        dt_s = max(0.0, (now - self._last_tick_at).total_seconds()) if self._last_tick_at else 0.0
        self._last_tick_at = now

        # Vehicle plugged in -> ensure an active session exists (or adopt OCPP tx across restart)
        if charger.connected and charger.vehicle_plugged:
            if self._active_session is None:
                adopted = None
                if charger.transaction_id is not None:
                    adopted = await self.repo.find_session_by_ocpp_tx(charger.transaction_id)
                if adopted is not None and adopted.status == "active":
                    self._active_session = adopted
                else:
                    self._active_session = await self.repo.create_session(
                        started_at=now,
                        driver=self.active_driver.name,
                        mode_at_start=self.settings.smart.active_mode.value,
                        meter_start_wh=charger.meter_total_wh,
                        start_soc_pct=telemetry.vehicle_soc_pct,
                        ocpp_transaction_id=charger.transaction_id,
                    )
                self._last_meter_wh = charger.meter_total_wh
                self._last_flush_at = now

            # Compute incremental kWh delta since last tick
            ev_kwh_delta = 0.0
            if self._last_meter_wh is not None and charger.meter_total_wh > self._last_meter_wh:
                delta_wh = charger.meter_total_wh - self._last_meter_wh
                # Guard against bogus meter jumps (> 1 kWh in a single 5s tick)
                if delta_wh < 1000.0:
                    ev_kwh_delta = delta_wh / 1000.0
            elif charger.power_w > 50.0 and dt_s > 0:
                ev_kwh_delta = (charger.power_w * (dt_s / 3600.0)) / 1000.0
            self._last_meter_wh = charger.meter_total_wh

            price_total = (
                current_price.total_price_c_kwh
                if current_price
                else self.settings.tariff.fallback_night_price_c
            )
            attrib = attribute_energy_sample(
                ev_kwh_delta=ev_kwh_delta,
                solar_power_w=telemetry.solar_power_w,
                house_non_ev_power_w=telemetry.house_power_w,
                ev_power_w=charger.power_w,
                total_price_c_kwh=price_total,
            )

            self._pending_sample_kwh += attrib.ev_kwh
            self._pending_solar_kwh += attrib.solar_kwh
            self._pending_grid_kwh += attrib.grid_kwh
            self._pending_cost += attrib.cost
            self._pending_interval_s += dt_s

            should_flush = (
                self._last_flush_at is None
                or (now - self._last_flush_at).total_seconds() >= 30.0
                or self._pending_sample_kwh >= 0.05
            )
            if should_flush and self._pending_sample_kwh > 0:
                await self._flush_pending_sample(now, charger, telemetry, current_price)
        else:
            # Vehicle unplugged -> flush & close active session
            if self._active_session is not None and charger.connected:
                await self._flush_pending_sample(now, charger, telemetry, current_price)
                max_kw = (
                    self.settings.charger.max_current_a
                    * self.settings.site.nominal_voltage_v
                    * self.settings.charger.default_phases
                    / 1000.0
                )
                baseline = compute_immediate_baseline_cost(
                    started_at=self._active_session.started_at,
                    total_kwh=self._active_session.total_kwh,
                    max_charge_kw=max_kw,
                    price_slots=self._price_slots,
                    fallback_price_c_kwh=self.settings.tariff.fallback_night_price_c,
                )
                await self.repo.close_session(
                    session_id=self._active_session.id,
                    ended_at=now,
                    status="completed",
                    baseline_immediate_cost=baseline,
                    end_soc_pct=telemetry.vehicle_soc_pct,
                )
                self._active_session = None
                self._last_meter_wh = None

    async def _flush_pending_sample(
        self,
        now: datetime,
        charger: ChargerState | None,
        telemetry: SiteTelemetry | None,
        current_price: PriceSlot | None,
    ) -> None:
        if self._active_session is None or self._pending_sample_kwh <= 0:
            return
        max_kw = (
            self.settings.charger.max_current_a
            * self.settings.site.nominal_voltage_v
            * (charger.active_phases if charger else self.settings.charger.default_phases)
            / 1000.0
        )
        new_total_kwh = self._active_session.total_kwh + self._pending_sample_kwh
        baseline = compute_immediate_baseline_cost(
            started_at=self._active_session.started_at,
            total_kwh=new_total_kwh,
            max_charge_kw=max_kw,
            price_slots=self._price_slots,
            fallback_price_c_kwh=self.settings.tariff.fallback_night_price_c,
        )
        updated = await self.repo.record_session_sample(
            session_id=self._active_session.id,
            timestamp=now,
            interval_s=max(1.0, self._pending_interval_s),
            ev_kwh_delta=self._pending_sample_kwh,
            solar_kwh_delta=self._pending_solar_kwh,
            grid_kwh_delta=self._pending_grid_kwh,
            spot_price_c_kwh=current_price.spot_price_c_kwh if current_price else 0.0,
            total_price_c_kwh=(
                current_price.total_price_c_kwh
                if current_price
                else self.settings.tariff.fallback_night_price_c
            ),
            cost_delta=self._pending_cost,
            offered_current_a=charger.offered_current_a if charger else 0,
            mode=self.settings.smart.active_mode.value,
            meter_wh=charger.meter_total_wh if charger else 0.0,
            baseline_immediate_cost=baseline,
            end_soc_pct=telemetry.vehicle_soc_pct if telemetry else None,
            ocpp_transaction_id=charger.transaction_id if charger else None,
        )
        if updated is not None:
            self._active_session = updated
        self._pending_sample_kwh = 0.0
        self._pending_solar_kwh = 0.0
        self._pending_grid_kwh = 0.0
        self._pending_cost = 0.0
        self._pending_interval_s = 0.0
        self._last_flush_at = now

    async def run_once(self) -> LiveSnapshot:
        async with self._tick_lock:
            now = self.clock.now()
            driver = self.active_driver
            charger = await driver.get_state()

            # Read site telemetry from HA or mock simulator
            if self.settings.home_assistant.enabled:
                telemetry = self.ha_client.build_telemetry(now, charger.power_w)
            else:
                telemetry = self.mock_driver.build_simulated_telemetry(
                    now, charger, self.settings.site.timezone
                )

            # Ensure demo price slots stay fresh across midnight if HA is disabled
            current_price = self._current_price_slot(now)
            if current_price is None and not self.settings.home_assistant.enabled:
                demo = generate_demo_price_slots(
                    now, self.settings.tariff, self.settings.site.timezone
                )
                await self.repo.upsert_price_slots(demo)
                self._price_slots = demo
                current_price = self._current_price_slot(now)

            session_kwh = (
                (self._active_session.total_kwh + self._pending_sample_kwh)
                if self._active_session
                else (charger.energy_session_wh / 1000.0)
            )

            plan: ChargePlan | None = None
            if self.settings.smart.planner_enabled:
                plan = compute_charge_plan(
                    now_utc=now,
                    settings=self.settings,
                    price_slots=self._price_slots,
                    session_kwh_charged=session_kwh,
                    vehicle_soc_pct=telemetry.vehicle_soc_pct,
                    active_phases=charger.active_phases,
                    solar_forecast_w_by_slot=telemetry.solar_forecast_w_by_slot,
                )

            decision = self.state_machine.evaluate(
                now=now,
                settings=self.settings,
                telemetry=telemetry,
                charger=charger,
                current_price=current_price,
                plan=plan,
            )

            # Command the charger if connected
            if charger.connected:
                await driver.set_current_limit(decision.target_current_a, urgent=decision.urgent)
                # Refresh charger state if driver updated offered_current immediately
                charger = await driver.get_state()

            # Persist state transitions to audit log
            if decision.state != decision.previous_state:
                await self.repo.add_control_event(
                    timestamp=now,
                    event_type="state_change",
                    from_state=decision.previous_state.value,
                    to_state=decision.state.value,
                    reason=decision.reason,
                    metadata={
                        "target_current_a": decision.target_current_a,
                        "fuse_limit_a": decision.fuse_limit_a,
                        "pv_surplus_a": decision.pv_surplus_a,
                    },
                )

            await self._sync_session(now, charger, telemetry, current_price, decision)

            # Include live un-flushed increments in the snapshot's active_session preview
            live_session = self._active_session
            if live_session is not None and self._pending_sample_kwh > 0:
                tot = live_session.total_kwh + self._pending_sample_kwh
                sol = live_session.solar_kwh + self._pending_solar_kwh
                grd = live_session.grid_kwh + self._pending_grid_kwh
                cost = live_session.total_cost + self._pending_cost
                live_session = live_session.model_copy(
                    update={
                        "total_kwh": round(tot, 3),
                        "solar_kwh": round(sol, 3),
                        "grid_kwh": round(grd, 3),
                        "solar_share_pct": round((sol / tot * 100.0) if tot > 0 else 0.0, 1),
                        "total_cost": round(cost, 3),
                        "avg_price_c_kwh": round((cost * 100.0 / tot) if tot > 0 else 0.0, 2),
                        "estimated_savings": round(live_session.baseline_immediate_cost - cost, 3),
                    }
                )

            snapshot = LiveSnapshot(
                timestamp=now,
                mode=self.settings.smart.active_mode,
                control_state=decision.state,
                target_current_a=decision.target_current_a,
                fuse_limit_a=decision.fuse_limit_a,
                pv_surplus_a=decision.pv_surplus_a,
                reason=decision.reason,
                charge_source=decision.charge_source,
                enable_timer_s=decision.enable_timer_s,
                disable_timer_s=decision.disable_timer_s,
                current_price=current_price,
                telemetry=telemetry,
                charger=charger,
                plan=plan,
                active_session=live_session,
                mqtt_connected=bool(self.mqtt_bridge and self.mqtt_bridge.connected),
                ocpp_diagnostics=(
                    self.ocpp_driver.get_diagnostics()
                    if self.ocpp_driver is not None
                    else driver.get_diagnostics()
                ),
            )
            self._last_snapshot = snapshot

            # Publish to UI WebSocket subscribers & MQTT bridge
            for cb in list(self._ws_subscribers):
                try:
                    await cb(snapshot)
                except Exception:
                    self._ws_subscribers.discard(cb)

            if self.mqtt_bridge is not None:
                await self.mqtt_bridge.publish_snapshot(snapshot, self.settings)

            return snapshot
