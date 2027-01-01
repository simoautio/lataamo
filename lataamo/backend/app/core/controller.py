from __future__ import annotations

import asyncio
import logging
from collections import Counter
from collections.abc import Awaitable, Callable
from datetime import UTC, date, datetime, time, timedelta
from typing import Any, Literal
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import ValidationError

from app.core.clock import Clock, SystemClock
from app.core.current_learning import CurrentLearning
from app.core.diagnostics import (
    active_alerts,
    departure_risk,
    load_management_hint,
    plan_on_track,
)
from app.core.energy_accounting import (
    attribute_energy_sample,
    compute_immediate_baseline_cost,
)
from app.core.journal import Journal, settings_changes, settings_summary
from app.core.models import (
    AppSettings,
    ChargeMode,
    ChargePlan,
    ChargerDriverType,
    ChargerHardwareStatus,
    ChargerState,
    ChargingWindow,
    ControlDecision,
    ControlState,
    EfficiencyEstimate,
    LiveSnapshot,
    PlannerTargetType,
    PlanPreview,
    PlanStrategy,
    PriceSlot,
    RepeatingPlan,
    SessionSummary,
    SiteTelemetry,
    StrategyEstimate,
    TemporaryAction,
    TemporaryCharging,
)
from app.core.planner import (
    compute_charge_plan,
    floor_to_slot,
    resolve_active_goal,
    resolve_departure_time,
)
from app.core.prediction import Profiles, estimate_efficiency, power_observation
from app.core.pricing import (
    HISTORY_DAYS,
    MonthAverage,
    month_average,
    month_bounds,
    reprice,
    with_effect,
)
from app.core.recent_power import RecentPower
from app.core.schedule import schedule_state
from app.core.soc import SocTracker, known_level, update_soc
from app.core.state_machine import ControlStateMachine
from app.core.tags import TagAccess
from app.db.repository import Repository
from app.drivers.base import ChargerDriver
from app.drivers.mock import MockChargerDriver
from app.integrations.ha_client import HomeAssistantClient
from app.integrations.nordpool_client import CET, NordPoolClient
from app.integrations.price_parser import (
    generate_demo_price_slots,
    generate_fixed_price_slots,
)
from app.integrations.supervisor import apply_supervisor_autoconfig

logger = logging.getLogger(__name__)


def forecast_points(plan: ChargePlan) -> list[tuple[str, float]]:
    """Cumulative wall energy. Include flat stretches between charging windows."""
    points = [(plan.generated_at.isoformat(), 0.0)]
    total = 0.0
    for slot, energy in sorted(plan.energy_by_slot.items()):
        start = max(slot, plan.generated_at)
        end = slot + timedelta(minutes=15)
        if plan.estimated_finish_at:
            end = min(end, plan.estimated_finish_at)
        if start.isoformat() != points[-1][0]:
            points.append((start.isoformat(), round(total, 4)))
        total += energy
        points.append((end.isoformat(), round(total, 4)))
    return points


class ChargingController:
    """
    Async orchestrator connecting:
    - Home Assistant telemetry, spot prices, solar forecast & home battery
    - ControlStateMachine & Departure Planner (one-time + repeating weekly plans)
    - Pluggable ChargerDriver (OCPP / HA Entity / Mock)
    - SQLite session accounting, savings summary & audit log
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
            on_tag_scanned=self._on_tag_scanned,
        )
        self.nordpool_client = NordPoolClient(
            get_settings=lambda: self.settings,
            is_demo=lambda: self.demo,
            on_prices_updated=self._on_prices_updated,
            now_fn=self.clock.now,
            history_gaps=self._missing_price_days,
        )

        self.profiles = Profiles()
        self.current_learning = CurrentLearning(repo)
        self.recent_power = RecentPower()
        self.tags = TagAccess(repo, self.clock.now, lambda: self._record_event(
            "tag_rejected", "A tag was rejected because it has not been added with this reader"))
        self.journal = Journal()
        self._profile_hour: datetime | None = None
        self._efficiency: EfficiencyEstimate | None = None
        self._last_record = None
        self._schedule_change = ""
        self._notification_task: asyncio.Task | None = None
        self._notified_deadline: tuple[datetime, str] | None = None
        self._notify_after: datetime | None = None
        self._phone_task: asyncio.Task | None = None
        self._phone_after: datetime | None = None
        self._phone_question = ""  # Phone that still shows the battery level question
        self._price_slots: list[PriceSlot] = []
        self._spot_feedin_by_slot: dict[datetime, float] = {}
        self._unsettled: list[MonthAverage] = []
        self._last_snapshot: LiveSnapshot | None = None
        self._active_session: SessionSummary | None = None
        self._soc_tracker: SocTracker | None = None
        self._savings_cache: dict[str, Any] = {}
        self._savings_cached_at: datetime | None = None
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
        self.settings_revision = uuid4().hex
        self._tick_lock = asyncio.Lock()
        self._temporary: TemporaryCharging | None = None

    @property
    def demo(self) -> bool:
        return (
            not self.settings.home_assistant.enabled
            and self.settings.charger.driver == ChargerDriverType.MOCK
        )

    @property
    def active_driver(self) -> ChargerDriver:
        drv = self.settings.charger.driver
        if drv == ChargerDriverType.MOCK:
            return self.mock_driver
        driver = self.ocpp_driver if drv == ChargerDriverType.OCPP else self.ha_charger_driver
        if driver is None:
            raise RuntimeError(f"Configured driver {drv} unavailable")
        return driver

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

    def _on_tag_scanned(self, tag_id: str, reader_id: str) -> None:
        self.tags.scan(tag_id, reader_id)
        self.trigger_tick()

    async def _on_prices_updated(self, slots: list[PriceSlot]) -> None:
        if self.settings.tariff.price_source == "fixed":
            self._spot_feedin_by_slot = {s.slot_start: s.feedin_price_c_kwh for s in slots}
            await self._reload_price_cache()
            self.trigger_tick()
            return
        await self.repo.upsert_price_slots(slots)
        known = max((s.slot_end for s in self._price_slots), default=None)
        await self._reload_price_cache()
        latest = max((s.slot_end for s in self._price_slots), default=None)
        if latest and latest != known:
            logger.info("Prices known until %s", latest.astimezone(ZoneInfo(self.settings.site.timezone)))
        self.trigger_tick()

    async def _month_averages(self, now: datetime) -> list[MonthAverage]:
        """Average spot of the previous, current and next month from the stored Nord Pool prices."""
        zone = self.settings.site.timezone
        current = month_bounds(now, zone)
        midnight = now.astimezone(ZoneInfo(zone)).replace(hour=0, minute=0, second=0, microsecond=0)
        # Whole days only, so that the estimate changes once a day instead of at every update.
        since = (midnight - timedelta(days=HISTORY_DAYS)).astimezone(UTC)
        _, recent = await self.repo.mean_market_price(since, now + timedelta(days=3))
        averages = []
        for moment in (current[0] - timedelta(days=1), now, current[1]):
            bounds = month_bounds(moment, zone)
            average = month_average(bounds, *await self.repo.mean_market_price(*bounds), recent)
            if average:
                averages.append(average)
        return averages

    async def _settle_months(self) -> None:
        """Update recorded costs to the latest monthly averages. A past month needs all its prices."""
        averages, self._unsettled = self._unsettled, []
        now = self.clock.now()
        changed = [
            await self.repo.reprice_month(average)
            for average in averages if average.final or average.end > now
        ]
        if any(changed):
            self._savings_cached_at = None
            if self._active_session:
                self._active_session = await self.repo.get_active_session()

    async def _missing_price_days(self) -> list[date]:
        """Earlier Nord Pool delivery days needed for the monthly average and the price forecast."""
        if self.settings.tariff.price_source != "consumption_effect":
            return []
        now, zone = self.clock.now(), self.settings.site.timezone
        since = min(month_bounds(now, zone)[0], now - timedelta(days=HISTORY_DAYS)).astimezone(CET)
        day, days = since.date(), []
        yesterday = now.astimezone(ZoneInfo(zone)).date() - timedelta(days=1)
        midnight = since.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(UTC)
        known = Counter(t.astimezone(CET).date() for t in await self.repo.market_price_times(midnight, now))
        while day < yesterday:
            start, end = (datetime.combine(d, time(), CET).astimezone(UTC) for d in (day, day + timedelta(days=1)))
            if known[day] < (end - start) // timedelta(minutes=15):
                days.append(day)
            day += timedelta(days=1)
        return days

    async def _reload_price_cache(self) -> None:
        now = self.clock.now()
        tariff, zone = self.settings.tariff, self.settings.site.timezone
        effect = tariff.price_source == "consumption_effect"
        self._unsettled = []
        if self.demo:
            demo = generate_demo_price_slots(now, tariff, zone)
            if effect:
                average = round(sum(s.spot_price_c_kwh for s in demo) / len(demo), 3)
                demo = [with_effect(s, tariff, zone, average) for s in demo]
            self._price_slots = demo
            return
        if self.settings.tariff.price_source == "fixed":
            self._price_slots = generate_fixed_price_slots(
                now,
                self.settings.tariff,
                self.settings.site.timezone,
                self._spot_feedin_by_slot,
            )
            return
        start = floor_to_slot(now) - timedelta(days=HISTORY_DAYS)
        end = floor_to_slot(now) + timedelta(hours=48)
        cached = await self.repo.get_price_slots(start, end)
        if effect:
            averages = await self._month_averages(now)
            self._price_slots = [
                with_effect(s, tariff, zone, next(a.value for a in averages if a.start <= s.slot_start < a.end))
                for s in cached if s.source == "nordpool"
            ]
            self._unsettled = averages
            return
        use_live = (
            self.settings.tariff.price_source == "nordpool"
            or self.settings.home_assistant.enabled
        )
        self._price_slots = (
            [s for s in cached if s.source not in ("demo_nordpool", "fixed")]
            if use_live
            else []
        )

    async def _restore_session(self) -> None:
        self._active_session = await self.repo.get_active_session()
        if self._active_session and self._active_session.driver != self.active_driver.name:
            await self._close_session(self.clock.now())
        if self._active_session:
            self._last_meter_wh = await self.repo.get_session_meter(self._active_session.id)
            payload = await self.repo.get_soc_tracker(self._active_session.id)
            if payload:
                try:
                    self._soc_tracker = SocTracker.model_validate_json(payload)
                except ValidationError:
                    logger.warning("Ignoring invalid saved vehicle SoC estimate")

    def _soc_payload(self) -> str | None:
        return self._soc_tracker.model_dump_json() if self._soc_tracker else None

    async def start(self) -> None:
        self.settings = await self.repo.load_settings()
        self.settings, auto_changed = await apply_supervisor_autoconfig(self.settings)
        if self._pin_departure(self.settings) or auto_changed:
            await self.repo.save_settings(self.settings)
        await self._reload_price_cache()
        await self._restore_session()

        await self.mock_driver.start()
        if self.ocpp_driver is not None and not self.settings.smart.shadow_mode:
            await self.ocpp_driver.start()
        if self.ha_charger_driver is not None:
            await self.ha_charger_driver.start()

        self.ha_client.start()
        self.nordpool_client.start()
        if self.mqtt_bridge is not None:
            self.mqtt_bridge.start()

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

        if self.settings.battery.discharge_lock_owned:
            await self._battery_lock(False)
        if self.mqtt_bridge is not None:
            await self.mqtt_bridge.stop()
        await self.nordpool_client.stop()
        for task in (self._notification_task, self._phone_task):
            if task:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        self._notification_task = self._phone_task = None
        await self.ha_client.stop()
        if self.ocpp_driver is not None:
            await self.ocpp_driver.stop()
        if self.ha_charger_driver is not None:
            await self.ha_charger_driver.stop()
        await self.mock_driver.stop()

    async def update_settings(self, new_settings: AppSettings) -> AppSettings:
        async with self._tick_lock:
            return await self._save(new_settings)

    def _pin_departure(self, settings: AppSettings) -> bool:
        smart = settings.smart
        changed = False
        if smart.guest_plan_enabled and (
            "T" not in smart.guest_departure_time
            or datetime.fromisoformat(smart.guest_departure_time).tzinfo is None
        ):
            smart.guest_departure_time = resolve_departure_time(
                smart.guest_departure_time, self.clock.now(), settings.site.timezone
            ).isoformat()
            changed = True
        if smart.planner_enabled and (
            "T" not in smart.planner_departure_time
            or datetime.fromisoformat(smart.planner_departure_time).tzinfo is None
        ):
            smart.planner_departure_time = resolve_departure_time(
                smart.planner_departure_time, self.clock.now(), settings.site.timezone
            ).isoformat()
            changed = True
        return changed

    def _validate_guest_goal(self, settings: AppSettings) -> None:
        smart = settings.smart
        now = self.clock.now()
        try:
            departure = resolve_departure_time(
                smart.guest_departure_time, now, settings.site.timezone
            )
        except (ValueError, TypeError, OverflowError) as exc:
            raise HTTPException(422, "Invalid departure") from exc
        if not now < departure <= now + timedelta(days=8):
            raise HTTPException(422, "Choose a departure in the next eight days")

    def _validate_goal(self, settings):
        smart = settings.smart
        now = self.clock.now()
        try:
            departure = resolve_departure_time(smart.planner_departure_time, now, settings.site.timezone)
        except (ValueError, TypeError, OverflowError) as exc:
            raise HTTPException(422, "Invalid departure") from exc
        if smart.planner_target_type == PlannerTargetType.HOURS:
            raise HTTPException(422, "Hours goals are only for the guest plan")
        max_value = 100 if smart.planner_target_type == PlannerTargetType.SOC else 150
        if not (
            now < departure <= now + timedelta(days=8) and 1 <= smart.planner_target_value <= max_value
        ):
            raise HTTPException(422, "Check the target and choose a departure in the next eight days")

    @staticmethod
    def _check_access_support(settings: AppSettings) -> None:
        ch = settings.charger
        if settings.smart.shadow_mode:
            raise HTTPException(409, "Watch only cannot control access")
        if ch.driver == ChargerDriverType.HA_ENTITY and not (
            settings.home_assistant.enabled and ch.ha_status_entity.startswith("binary_sensor.")
            and ch.ha_switch_entity.startswith(("switch.", "select.")) and ch.valid_ha_control()
        ):
            raise HTTPException(409, "Access control needs a cable binary sensor and a charger switch or select")

    async def configure_access(self, enabled: bool) -> None:
        async with self._tick_lock:
            if enabled:
                self._check_access_support(self.settings)
            if enabled == self.settings.smart.require_approval:
                return
            updated = self.settings.model_copy(deep=True)
            updated.smart.require_approval = enabled
            # This policy has a dedicated administrator endpoint. Do not copy it
            # from a possibly stale settings form or change the saved charging mode.
            self.settings = await self.repo.save_settings(updated)
            self.settings_revision = uuid4().hex
            self.active_driver.access.reset()
            self.tags.cancel()
            self._temporary = None
            self.trigger_tick()

    async def set_access(self, action: Literal["allow", "lock"], connection_id: str | None) -> None:
        async with self._tick_lock:
            if not self.settings.smart.require_approval:
                raise HTTPException(409, "Charging approval is disabled")
            driver = self.active_driver
            if action == "allow":
                self._check_access_support(self.settings)
                await driver.get_state()
                if not driver.access.allow(connection_id):
                    raise HTTPException(409, "Connection changed or cable not confirmed")
            else:
                driver.access.reset()
                self.tags.cancel()
                self._temporary = None
            self.trigger_tick()

    async def _save(self, new_settings: AppSettings) -> AppSettings:
        new_settings.smart.require_approval = self.settings.smart.require_approval
        if new_settings.smart.require_approval:
            self._check_access_support(new_settings)
        try:
            new_settings = AppSettings.model_validate(new_settings.model_dump())
        except ValidationError as exc:
            raise HTTPException(422, "Invalid settings") from exc
        self._pin_departure(new_settings)
        if new_settings.smart.planner_enabled:
            self._validate_goal(new_settings)
        if new_settings.smart.guest_plan_enabled:
            self._validate_guest_goal(new_settings)
        c = new_settings.charger
        spans = [(c.min_current_a, c.max_current_a)] + [
            (
                max(c.min_current_a, v.min_current_a or 0),
                min(c.max_current_a, v.max_current_a or c.max_current_a),
            )
            for v in new_settings.vehicles
        ]
        if (c, new_settings.vehicles) != (self.settings.charger, self.settings.vehicles) and any(
            lo > hi for lo, hi in spans
        ):
            raise HTTPException(422, "Minimum current exceeds maximum current")
        old_zone = self.settings.site.timezone
        old_charger = self.settings.charger
        old_ha = self.settings.home_assistant
        old_mqtt = self.settings.mqtt
        old_tariff = self.settings.tariff
        old_bat = self.settings.battery
        old_vehicles = self.settings.vehicles

        if (
            new_settings.charger.driver == ChargerDriverType.OCPP
            and self.ocpp_driver is None
            or new_settings.charger.driver == ChargerDriverType.HA_ENTITY
            and self.ha_charger_driver is None
        ):
            raise HTTPException(422, "Charger driver unavailable")
        station_changed = old_charger.ocpp_charge_point_id != new_settings.charger.ocpp_charge_point_id
        listener_changed = (
            station_changed
            or old_charger.ocpp_protocol != new_settings.charger.ocpp_protocol
            or old_charger.ocpp_experimental_21 != new_settings.charger.ocpp_experimental_21
        )
        shadow_changed = new_settings.smart.shadow_mode != self.settings.smart.shadow_mode
        ha_control_changed = (
            old_charger.ha_switch_entity != c.ha_switch_entity
            or old_charger.ha_control_states() != c.ha_control_states()
            or old_charger.ha_current_entity != c.ha_current_entity
        )
        if c.driver == ChargerDriverType.HA_ENTITY and not new_settings.smart.shadow_mode:
            if (c.ha_selector or c.ha_switch_inverted) and not c.valid_ha_control():
                raise HTTPException(422, "Choose distinct charging and pause controls")
            if ha_control_changed:
                new_settings.smart.active_mode = ChargeMode.OFF
        if new_settings.smart.shadow_mode and new_settings.charger.driver != ChargerDriverType.HA_ENTITY:
            raise HTTPException(422, "Shadow mode requires the read-only Home Assistant charger sensors")
        if (
            not self.settings.smart.shadow_mode
            and old_charger.driver != ChargerDriverType.MOCK
            and (shadow_changed or listener_changed or old_charger.driver != new_settings.charger.driver
                 or (ha_control_changed and old_charger.driver == ChargerDriverType.HA_ENTITY))
            and self._last_snapshot
            and self._last_snapshot.charger.connected
            and (self._last_snapshot.target_current_a or self._last_snapshot.charger.power_w > 50)
        ):
            raise HTTPException(409, "Pause charging before handing control to another driver")
        if old_bat.discharge_lock_owned and (
            shadow_changed or old_bat != new_settings.battery or old_ha != new_settings.home_assistant
        ):
            if not await self._battery_lock(False):
                raise HTTPException(409, "Cannot confirm battery discharge lock release")
        if (
            old_charger.driver != new_settings.charger.driver
            or shadow_changed
            or (station_changed and old_charger.driver == ChargerDriverType.OCPP)
            or old_charger.ha_energy_entity != new_settings.charger.ha_energy_entity
        ):
            await self._close_session(self.clock.now())
            self._last_tick_at = None
            self.state_machine = ControlStateMachine()
        new_settings.battery.discharge_lock_owned = self.settings.battery.discharge_lock_owned
        reset_access = (
            shadow_changed or listener_changed or old_charger.driver != c.driver
            or ha_control_changed
            or old_charger.ha_status_entity != c.ha_status_entity
            or old_ha.url != new_settings.home_assistant.url
        )
        cancel = (
            reset_access or new_settings.smart.active_mode != self.settings.smart.active_mode
            or new_settings.smart.active_vehicle_id != self.settings.smart.active_vehicle_id
        )
        previous_driver = self.active_driver
        old_settings = self.settings
        changes = settings_changes(old_settings, new_settings)
        self.settings = await self.repo.save_settings(new_settings)
        if changes:
            await self._record_event("settings_changed", "Settings changed: " + "; ".join(changes)[:2000])
        if reset_access and new_settings.smart.require_approval:
            previous_driver.access.reset()
            self.active_driver.access.reset()
        self.settings_revision = uuid4().hex
        if cancel:
            self._temporary = None
        self.mock_driver.set_phases(
            self.settings.charger.phases_configured or self.settings.charger.default_phases
        )
        if (shadow_changed or listener_changed) and self.ocpp_driver is not None:
            await self.ocpp_driver.stop()
            if not new_settings.smart.shadow_mode:
                await self.ocpp_driver.start()
        elif self.ocpp_driver is not None and (
            (
                old_charger.driver != new_settings.charger.driver
                and new_settings.charger.driver == ChargerDriverType.OCPP
            )
            or old_charger.solar_phase_switch != new_settings.charger.solar_phase_switch
            or old_charger.ocpp_meter_interval_s != new_settings.charger.ocpp_meter_interval_s
        ):
            reconfigure = getattr(self.ocpp_driver, "reconfigure", None)
            if callable(reconfigure):
                reconfigure()
        self._profile_hour = None
        self._efficiency = None

        if (
            new_settings.charger != old_charger
            or new_settings.tariff != old_tariff
            or new_settings.site.timezone != old_zone
            or new_settings.home_assistant != old_ha
            or new_settings.battery != old_bat
            or new_settings.vehicles != old_vehicles
        ):
            await self.ha_client.restart()
        if new_settings.mqtt != old_mqtt and self.mqtt_bridge is not None:
            await self.mqtt_bridge.restart()
        if (
            new_settings.tariff != old_tariff
            or new_settings.home_assistant != old_ha
            or old_zone != new_settings.site.timezone
            or old_charger.driver != new_settings.charger.driver
        ):
            if (
                new_settings.tariff != old_tariff
                or old_zone != new_settings.site.timezone
                or new_settings.home_assistant.price_entity != old_ha.price_entity
            ):
                self._spot_feedin_by_slot = {}
                # Forecasts learn from the stored market prices, so keep them when only fees change.
                await self.repo.update_price_slots(lambda slot: reprice(slot, old_settings, new_settings))
            await self._reload_price_cache()
            if not self.demo and new_settings.tariff.needs_nordpool:
                self.nordpool_client.trigger_refresh()

        self.trigger_tick()
        return self.settings

    async def set_mode(self, mode: ChargeMode) -> AppSettings:
        async with self._tick_lock:
            updated = self.settings.model_copy(deep=True)
            updated.smart.active_mode = mode
            result = await self._save(updated)
            self._temporary = None
            return result

    async def set_schedule(
        self, windows: list[ChargingWindow], previous: list[ChargingWindow] | None,
    ) -> None:
        async with self._tick_lock:
            if previous is not None and previous != self.settings.smart.schedule:
                raise HTTPException(409, "Schedule changed on another device")
            updated = self.settings.model_copy(deep=True)
            updated.smart.schedule = windows
            await self._save(updated)

    @property
    def effective_mode(self) -> ChargeMode:
        if self._temporary is None:
            return self.settings.smart.active_mode
        return ChargeMode.OFF if self._temporary.action == TemporaryAction.PAUSE_30 else ChargeMode.NOW

    @staticmethod
    def _can_override(charger: ChargerState) -> bool:
        return (
            charger.connected and charger.status_known and charger.vehicle_plugged
            and charger.status not in (
                ChargerHardwareStatus.AVAILABLE, ChargerHardwareStatus.FAULTED, ChargerHardwareStatus.UNAVAILABLE,
            )
        )

    async def set_temporary(self, action: TemporaryAction) -> None:
        async with self._tick_lock:
            action = TemporaryAction(action)
            if action == TemporaryAction.CANCEL:
                self._temporary = None
            else:
                if self.settings.smart.shadow_mode or not self._can_override(
                    await self.active_driver.get_state()
                ):
                    raise HTTPException(409, "Connect a vehicle to a controllable charger first")
                if self.settings.smart.require_approval and not self.active_driver.access.approved:
                    raise HTTPException(409, "Charging approval required")
                minutes = 60 if action == TemporaryAction.CHARGE_60 else 30
                self._temporary = TemporaryCharging(
                    action=action, until=self.clock.now() + timedelta(minutes=minutes),
                    return_mode=self.settings.smart.active_mode,
                )
            self.trigger_tick()

    async def set_active_vehicle(self, vehicle_id: str) -> AppSettings:
        async with self._tick_lock:
            updated = self.settings.model_copy(deep=True)
            if not any(v.id == vehicle_id for v in updated.vehicles):
                raise HTTPException(422, "Unknown vehicle ID")
            updated.smart.active_vehicle_id = vehicle_id
            veh = updated.get_active_vehicle()
            if vehicle_id != "guest" and veh.default_mode is not None:
                updated.smart.active_mode = veh.default_mode
            if self._active_session is not None:
                await self.repo.update_session_metadata(
                    self._active_session.id, vehicle_id=veh.id, vehicle_name=veh.name
                )
                self._active_session = await self.repo.get_active_session()
            return await self._save(updated)

    async def update_vehicle_limits(
        self,
        limit_soc_pct: int | None = None,
        min_soc_pct: int | None = None,
        limit_energy_kwh: float | None = None,
        max_current_a: int | None = None,
        min_current_a: int | None = None,
        phases_configured: Literal[0, 1, 3] | None = None,
    ) -> AppSettings:
        async with self._tick_lock:
            updated = self.settings.model_copy(deep=True)
            for v in updated.vehicles:
                if v.id == updated.smart.active_vehicle_id:
                    if limit_soc_pct is not None:
                        v.limit_soc_pct = max(20, min(100, limit_soc_pct))
                    if min_soc_pct is not None:
                        v.min_soc_pct = max(0, min(80, min_soc_pct))
                    break
            if limit_energy_kwh is not None:
                updated.smart.limit_energy_kwh = max(0.0, min(200.0, limit_energy_kwh))
            if max_current_a is not None:
                updated.charger.max_current_a = max(6, min(32, max_current_a))
            if min_current_a is not None:
                updated.charger.min_current_a = max(6, min(16, min_current_a))
            if phases_configured is not None:
                updated.charger.phases_configured = phases_configured
            return await self._save(updated)

    @property
    def _session_kwh(self) -> float:
        return self._active_session.total_kwh + self._pending_sample_kwh if self._active_session else 0.0

    async def set_vehicle_soc(self, soc_pct: float | None) -> None:
        """Use an entered battery level until the car reports one or is unplugged. None assumes an empty battery."""
        async with self._tick_lock:
            vehicle = self.settings.get_active_vehicle()
            snap = self._last_snapshot
            if vehicle.id == "guest":
                raise HTTPException(422, "Choose a saved vehicle")
            if self._active_session is None or not snap or not snap.charger.vehicle_plugged:
                raise HTTPException(409, "Plug in the vehicle first")
            told = snap.telemetry
            if told.vehicle_soc_pct is not None and told.vehicle_soc_source != "outdated":
                raise HTTPException(409, "The car already reports its battery level")
            # An old reading that was corrected before is missing from the telemetry.
            old = told.vehicle_soc_overridden_pct if told.vehicle_soc_pct is None else told.vehicle_soc_pct
            if soc_pct is None and old is not None:
                self._soc_tracker = None
                text = f"Battery level cleared, using the car's old reading {old:g} %"
            else:
                self._soc_tracker = known_level(vehicle, self.clock.now(), self._session_kwh, soc_pct)
                self._soc_tracker.overridden_pct = old
                self._soc_tracker.asked = True
                text = ("Battery level cleared, assuming an empty battery at plug-in" if soc_pct is None
                        else f"Battery level entered: {soc_pct:g} %")
                if old is not None:
                    text += f" (the car's old reading was {old:g} %)"
            await self.repo.save_soc_tracker(self._active_session.id, self._soc_payload())
            await self._record_event("battery_entered", text, {"soc": soc_pct, "old_reading": old})
        self.trigger_tick()

    async def update_planner(
        self,
        planner_enabled: bool | None = None,
        target_type: PlannerTargetType | None = None,
        target_value: float | None = None,
        departure_time: str | None = None,
        strategy: PlanStrategy | None = None,
        precondition_min: int | None = None,
        repeating_plans: list[RepeatingPlan] | None = None,
        solar_forecast_enabled: bool | None = None,
        guest_plan_enabled: bool | None = None,
        guest_hours: float | None = None,
        guest_departure_time: str | None = None,
        departure_margin_min: int | None = None,
        auto_margin: bool | None = None,
        activate_smart: bool = False,
        expected_revision: str | None = None,
    ) -> AppSettings:
        async with self._tick_lock:
            updated = self.settings.model_copy(deep=True)
            if guest_plan_enabled is not None:
                updated.smart.guest_plan_enabled = guest_plan_enabled
            if guest_hours is not None:
                updated.smart.guest_hours = guest_hours
            if guest_departure_time is not None:
                updated.smart.guest_departure_time = guest_departure_time
            if planner_enabled is not None:
                updated.smart.planner_enabled = planner_enabled
            if target_type is not None:
                updated.smart.planner_target_type = target_type
            if target_value is not None:
                updated.smart.planner_target_value = target_value
            if departure_time is not None:
                updated.smart.planner_departure_time = departure_time
            if strategy is not None:
                updated.smart.planner_strategy = strategy
            if precondition_min is not None:
                updated.smart.planner_precondition_min = max(0, min(120, precondition_min))
            if departure_margin_min is not None:
                updated.smart.planner_departure_margin_min = departure_margin_min
            if auto_margin is not None:
                updated.smart.planner_auto_margin = auto_margin
            if solar_forecast_enabled is not None:
                updated.smart.solar_forecast_enabled = solar_forecast_enabled
            if expected_revision and expected_revision != self.settings_revision:
                raise HTTPException(409, "Settings changed")
            if repeating_plans is not None:
                # A preview can expire while the form is open. Retain previously
                # saved changes, which still suppress the original local departure.
                now = self.clock.now()
                existing = {rp.id: rp.changes for rp in updated.smart.repeating_plans}
                for rp in repeating_plans:
                    for change in rp.changes:
                        if change in existing.get(rp.id, []):
                            continue
                        stamp = f"{change.day.isoformat()}T{change.departure_time}"
                        departure = resolve_departure_time(stamp, now, updated.site.timezone)
                        if not now < departure <= now + timedelta(days=8):
                            raise HTTPException(422, "Choose a future departure in the next eight days")
                updated.smart.repeating_plans = repeating_plans
            if activate_smart:
                if updated.smart.planner_enabled:
                    self._validate_goal(updated)
                if updated.smart.guest_plan_enabled:
                    self._validate_guest_goal(updated)
                if not resolve_active_goal(self.clock.now(), updated):
                    raise HTTPException(422, "Set a departure for the active vehicle first")
                updated.smart.active_mode = ChargeMode.SMART
            result = await self._save(updated)
            if activate_smart:
                self._temporary = None
            return result

    def preview_plan(
        self,
        target_type: PlannerTargetType,
        target_value: float,
        departure_time: str,
        strategy: PlanStrategy,
        solar_forecast_enabled: bool | None = None,
        precondition_min: int | None = None,
        departure_margin_min: int | None = None,
        auto_margin: bool | None = None,
    ) -> PlanPreview:
        """Compute a live preview without persisting settings (for the Charging Plan modal)."""
        now = self.clock.now()
        temp = self.settings.model_copy(deep=True)
        if target_type == PlannerTargetType.HOURS:
            if not 0.5 <= target_value <= 24:
                raise HTTPException(422, "Choose between 0.5 and 24 hours")
            temp.smart.active_vehicle_id = "guest"
            temp.smart.guest_plan_enabled = True
            temp.smart.guest_hours = target_value
            temp.smart.guest_departure_time = departure_time
        else:
            temp.smart.planner_enabled = True
            temp.smart.planner_target_type = target_type
            temp.smart.planner_target_value = target_value
            temp.smart.planner_departure_time = departure_time
            temp.smart.planner_strategy = strategy
            if precondition_min is not None:
                temp.smart.planner_precondition_min = max(0, min(120, precondition_min))
            if departure_margin_min is not None:
                temp.smart.planner_departure_margin_min = departure_margin_min
            if auto_margin is not None:
                temp.smart.planner_auto_margin = auto_margin
            temp.smart.repeating_plans = []
        if solar_forecast_enabled is not None:
            temp.smart.solar_forecast_enabled = solar_forecast_enabled

        if target_type == PlannerTargetType.HOURS:
            self._validate_guest_goal(temp)
        else:
            self._validate_goal(temp)
        snap = self._last_snapshot
        if target_type != PlannerTargetType.HOURS and temp.smart.active_vehicle_id == "guest":
            raise HTTPException(422, "Choose an hours goal for a guest")
        return self._plan(
            now,
            temp,
            snap.telemetry if snap else SiteTelemetry(timestamp=now),
            snap.charger if snap else ChargerState(active_phases=temp.charger.default_phases),
            snap.active_session.total_kwh if snap and snap.active_session else 0,
            preview=True,
        )

    async def _record_event(self, kind: str, text: str, metadata: dict | None = None, level=logging.INFO) -> None:
        """Log and store an explanation. A full disk must not stop charging control."""
        logger.log(level, text)
        try:
            await self.repo.add_control_event(
                timestamp=self.clock.now(), event_type=kind, from_state="", to_state="",
                reason=text, metadata=metadata,
            )
        except Exception:
            logger.exception("Cannot store event %s", kind)

    async def record_start(self, version: str) -> None:
        await self._record_event("started", f"Lataamo {version} started")
        for line in settings_summary(self.settings):
            logger.info(line)

    async def _record_journal(self, snapshot: LiveSnapshot, previous: LiveSnapshot | None) -> None:
        try:
            update = self.journal.observe(snapshot, previous, self.settings)
            for event in update.events:
                await self._record_event(event.kind, event.text, event.data, event.level)
            for level, line in update.lines:
                logger.log(level, line)
            if update.points:
                await self.repo.add_session_points(update.points)
        except Exception:
            logger.exception("Cannot record charging history")

    async def _control_loop(self) -> None:
        while not self._stop_event.is_set():
            self._wake_event.clear()
            try:
                await self.run_once()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.exception("Control loop tick error: %s", exc)

            timeout = max(1.0, self.settings.control.tick_interval_s)
            if self._temporary:
                remaining = (self._temporary.until - self.clock.now()).total_seconds()
                timeout = min(timeout, max(0.1, remaining))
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
        plan: ChargePlan | None = None,
    ) -> None:
        dt_s = max(0.0, (now - self._last_tick_at).total_seconds()) if self._last_tick_at else 0.0
        self._last_tick_at = now
        vehicle = self.settings.get_active_vehicle()

        if not charger.status_known:
            return
        if charger.connected and (charger.vehicle_plugged or self._active_session is not None):
            baseline = charger.meter_start_wh if charger.meter_start_wh is not None else charger.meter_total_wh
            if self._active_session is None:
                self._active_session = await self.repo.create_session(
                    started_at=now,
                    driver=self.active_driver.name,
                    mode_at_start=self.effective_mode.value,
                    meter_start_wh=baseline,
                    start_soc_pct=telemetry.vehicle_soc_pct,
                    vehicle_id=vehicle.id,
                    vehicle_name=vehicle.name,
                    odometer_km=telemetry.vehicle_odometer_km,
                )
                self._last_meter_wh = baseline if charger.meter_available else None
                self._last_flush_at = now

            tx = charger.transaction_id
            session = self._active_session
            if tx is not None and charger.protocol_version and (
                session.ocpp_transaction_id_text != str(tx)
                or session.ocpp_charge_point_id != charger.charge_point_id
                or session.ocpp_protocol_version != charger.protocol_version
            ):
                if session.ocpp_transaction_id_text != str(tx):
                    self._last_meter_wh = baseline if charger.meter_available else None
                self._active_session = await self.repo.bind_transaction(
                    session.id, tx, charger.protocol_version, charger.charge_point_id
                )

            ev_kwh_delta = 0.0
            if charger.meter_available:
                if self._last_meter_wh is None:
                    self._last_meter_wh = baseline
                delta_wh = charger.meter_total_wh - self._last_meter_wh
                if delta_wh > 0 and (charger.meter_start_wh is not None or self._last_meter_wh > 0 or delta_wh < 1000):
                    ev_kwh_delta = delta_wh / 1000.0
            elif (
                not charger.meter_available
                and charger.power_w > 50.0
                and dt_s > 0
                and now > self._active_session.started_at
            ):
                ev_kwh_delta = (charger.power_w * (dt_s / 3600.0)) / 1000.0
            if charger.meter_available and (charger.meter_total_wh > 0 or self._last_meter_wh is None):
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

            # Keep the first feasible Smart forecast, even if a later replan changes it.
            if (
                plan
                and not plan.deadline_warning
                and plan.energy_by_slot
                and self.effective_mode == ChargeMode.SMART
                and not self.settings.smart.shadow_mode
                and charger.vehicle_plugged
                and self._active_session.planned_grid_cost is None
                and self._active_session.total_kwh == 0
                and self._pending_sample_kwh == 0
            ):
                self._active_session = await self.repo.record_session_forecast(
                    self._active_session.id,
                    plan.estimated_grid_cost,
                    round(sum(plan.energy_by_slot.values()), 3),
                    forecast_points(plan),
                )

            should_flush = (
                self._last_flush_at is None
                or (now - self._last_flush_at).total_seconds() >= 30.0
                or self._pending_sample_kwh >= 0.05
            )
            if should_flush and self._pending_sample_kwh > 0:
                await self._flush_pending_sample(now, charger, telemetry, current_price)
        # A lost link, fault or unavailable connector can't confirm cable removal.
        # The persisted session also covers an unplug during a controller restart.
        if (
            self._active_session is not None
            and charger.connected
            and not charger.vehicle_plugged
            and charger.status == ChargerHardwareStatus.AVAILABLE
        ):
            if self.settings.smart.guest_plan_enabled:
                updated = self.settings.model_copy(deep=True)
                updated.smart.guest_plan_enabled = False
                self.settings = await self.repo.save_settings(updated)
                self.settings_revision = uuid4().hex
            await self._close_session(now, charger, telemetry, current_price)

    def _baseline_power(self, charger: ChargerState | None) -> float:
        cfg = self.settings.charger
        phases = cfg.phases_configured or (charger.active_phases if charger else cfg.default_phases)
        estimate = self.current_learning.estimate(self.settings, phases)
        return self.settings.planning_peak_kw(phases, estimate.peak_kw if estimate else None)

    async def _close_session(self, now, charger=None, telemetry=None, current_price=None):
        if self._active_session is None:
            return
        await self._flush_pending_sample(now, charger, telemetry, current_price)
        max_kw = self._baseline_power(charger)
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
            end_soc_pct=telemetry.vehicle_soc_pct if telemetry else None,
        )
        self._active_session = None
        self._soc_tracker = None
        self._last_meter_wh = None
        self._savings_cached_at = None
        self._profile_hour = None

    async def _flush_pending_sample(
        self,
        now: datetime,
        charger: ChargerState | None,
        telemetry: SiteTelemetry | None,
        current_price: PriceSlot | None,
    ) -> None:
        if self._active_session is None or self._pending_sample_kwh <= 0:
            return
        max_kw = self._baseline_power(charger)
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
            month_average_c_kwh=current_price.month_average_c_kwh if current_price else None,
            cost_delta=self._pending_cost,
            offered_current_a=charger.offered_current_a if charger else 0,
            mode=self.effective_mode.value,
            meter_wh=self._last_meter_wh or 0.0,
            soc_tracker_json=self._soc_payload(),
            baseline_immediate_cost=baseline,
            end_soc_pct=telemetry.vehicle_soc_pct if telemetry else None,
        )
        if updated is not None:
            self._active_session = updated
        self._pending_sample_kwh = 0.0
        self._pending_solar_kwh = 0.0
        self._pending_grid_kwh = 0.0
        self._pending_cost = 0.0
        self._pending_interval_s = 0.0
        self._last_flush_at = now
        self._savings_cached_at = None

    async def _refresh_profiles(self, now):
        rows = await self.repo.site_history(now - timedelta(days=28), predictions=True)
        self.profiles = Profiles(rows, self.settings.site.timezone)

    async def _record_site(self, now, telemetry, charger, decision, price, session_kwh, plan, power):
        slot = floor_to_slot(now)
        grid_valid = telemetry.sensor_age_s <= self.settings.control.stale_sensor_timeout_s
        data = dict(
            prediction=dict(
                grid_valid=grid_valid,
                ahead_w=telemetry.solar_forecast_w_by_slot.get(slot + timedelta(hours=1)),
                power=power,
            ),
            forecast=telemetry.solar_forecast_w_by_slot.get(slot),
            shadow=self.settings.smart.shadow_mode,
            observed_w=charger.power_w,
            meter=charger.meter_total_wh if charger.meter_available else None,
            vehicle=self.settings.smart.active_vehicle_id,
            driver=self.settings.charger.driver.value,
            requested_a=decision.target_current_a,
            connected=charger.vehicle_plugged,
            soc=telemetry.vehicle_soc_pct,
            limit=self.state_machine.charge_limit_a(self.settings),
            phases=self.settings.charger.phases_configured or charger.active_phases,
            kwh=session_kwh,
            buy=price.total_price_c_kwh if price else None,
            sell=price.feedin_price_c_kwh if price else None,
        )
        if (
            grid_valid
            and plan
            and plan.departure_at
            and charger.vehicle_plugged
            and self.effective_mode == ChargeMode.SMART
        ):
            solar, house, _ = self.profiles.predict(now, self.settings, telemetry)
            data.update(
                departure=plan.departure_at.isoformat(),
                departure_margin_min=plan.departure_margin_min,
                target=plan.target_value,
                kind=plan.target_type.value,
                strategy=plan.strategy.value,
                capacity=self.settings.get_active_vehicle().capacity_kwh,
                planning_power_kw=plan.planning_power_kw or self.settings.get_active_vehicle().planning_power_kw,
                efficiency=self.effective_efficiency,
                voltage=self.settings.site.nominal_voltage_v,
                prices=[
                    (
                        (p.slot_start - slot) // timedelta(minutes=15),
                        p.total_price_c_kwh,
                        p.feedin_price_c_kwh,
                    )
                    for p in self._price_slots
                    if slot <= p.slot_start < plan.departure_at
                ],
                pv=[round(v, 1) for v in solar.values()],
                load=[round(v, 1) for v in house.values()],
            )
        await self.repo.record_site(now, telemetry, data)

    async def _battery_lock(self, wanted: bool) -> bool:
        bat = self.settings.battery
        entity = bat.discharge_lock_entity
        if not entity or self.settings.smart.shadow_mode:
            return not bat.discharge_lock_owned
        if not wanted and not bat.discharge_lock_owned:
            return True
        ha = self.ha_client
        if not ha.connected:
            return False
        state = (ha.get_entity_state(entity) or {}).get("state")
        if state not in ("on", "off"):
            return False
        desired = "on" if wanted else "off"
        if state != desired:
            if wanted and not bat.discharge_lock_owned:
                bat.discharge_lock_owned = True
                await self.repo.save_settings(self.settings)
            if not await ha.call_service("switch", f"turn_{desired}", {"entity_id": entity}):
                return False
        if not wanted:
            bat.discharge_lock_owned = False
            await self.repo.save_settings(self.settings)
        return True

    @property
    def effective_efficiency(self) -> float:
        return self._efficiency.value if self._efficiency else self.settings.smart.charging_efficiency

    def _power_estimate(self, settings, telemetry, charger, plan):
        if plan and plan.target_type != PlannerTargetType.SOC:
            return None
        target = plan.target_value if plan else settings.get_active_vehicle().limit_soc_pct
        phases = settings.charger.phases_configured or charger.active_phases
        estimate = self.profiles.power_estimate(
            settings,
            phases,
            telemetry.planning_soc_pct,
            target,
            self.effective_efficiency,
            fallback_kw=plan.planning_power_kw if plan else self._baseline_power(charger),
        )
        if estimate and estimate.charge_minutes and plan and plan.departure_at:
            available = sum(
                (min(ts + timedelta(minutes=15), plan.charge_by or plan.departure_at)
                 - max(ts, plan.generated_at)).total_seconds()
                for ts in plan.amps_by_slot
            )
            estimate.schedule_risk = estimate.charge_minutes * 60 > available
        return estimate

    def _plan(self, now, settings, telemetry, charger, session_kwh, *, preview=False):
        solar, house, _ = self.profiles.predict(now, settings, telemetry)
        limit = self.state_machine.charge_limit_a(settings)
        surplus = self.state_machine.compute_pv_surplus_a(settings, telemetry, charger)
        phases = settings.charger.phases_configured or charger.active_phases
        guest = settings.smart.active_vehicle_id == "guest"
        estimate = None if guest else self._efficiency
        current = self.current_learning.estimate(settings, phases)
        recent_kw = self.recent_power.estimate(now)

        def build(strategy):
            smart = settings.smart.model_copy()
            smart.planner_strategy = strategy
            if estimate:
                smart.charging_efficiency = estimate.value
            return compute_charge_plan(
                now,
                settings.model_copy(update={"smart": smart}),
                self._price_slots,
                session_kwh,
                telemetry.goal_soc_pct,
                phases,
                solar,
                house_by_slot=house,
                current_limit_a=limit,
                actual_surplus_w=surplus * settings.site.nominal_voltage_v * phases,
                calibrated=True,
                current_estimate=current,
                recent_power_kw=recent_kw,
            )

        plan = build(settings.smart.planner_strategy)
        plan.efficiency = estimate
        if not preview:
            return plan
        comparisons = []
        if not guest and plan.target_kwh_remaining > 0:
            for strategy in PlanStrategy:
                alternative = plan if strategy == plan.strategy else build(strategy)
                summary = alternative.model_dump(include=set(StrategyEstimate.model_fields))
                comparisons.append(StrategyEstimate(**summary))
        return PlanPreview(
            **plan.model_dump(), comparisons=comparisons,
            power_estimate=self._power_estimate(settings, telemetry, charger, plan),
        )

    def _ensure_vehicle_selected(self, charger: ChargerState) -> None:
        smart = self.settings.smart
        plugged = charger.connected and charger.status_known and charger.vehicle_plugged
        if not plugged or smart.shadow_mode:
            return
        if not any(v.id == smart.active_vehicle_id for v in self.settings.vehicles):
            smart.active_vehicle_id = self.settings.vehicles[0].id if self.settings.vehicles else "guest"

    def _notify_risk(self, snap: LiveSnapshot) -> None:
        ha = self.settings.home_assistant
        plan = snap.plan
        if not (ha.enabled and ha.notify_deadline and snap.telemetry.ha_connected
                and self.settings.charger.driver != ChargerDriverType.MOCK
                and plan and plan.departure_at):
            return
        risk = departure_risk(snap)
        if not risk or self._notified_deadline == (plan.departure_at, risk):
            return
        if self._notification_task and not self._notification_task.done():
            return
        if self._notify_after and snap.timestamp < self._notify_after:
            return
        departure = plan.departure_at
        stamp = departure.astimezone(ZoneInfo(self.settings.site.timezone)).strftime("%H:%M")
        fi = self.settings.site.language == "fi"
        advice = {
            "departure_off": ("Ota älylataus käyttöön.", "Enable Smart charging."),
            "departure_unplugged": ("Kytke auto laturiin.", "Plug in the vehicle."),
            "departure_limit": ("Tarkista auton latausraja.", "Check the car's charge limit."),
            "charger_waiting": ("Virtaa ei kulje. Tarkista laturin tila ja auton ajastus.",
                                "No power draw. Check the charger status and car timer."),
            "departure_load": ("Lataus voi myöhästyä. Tarkista talon kuorma ja laturin tila.",
                               "Charging may finish late. Check house load and charger status."),
            "departure_soc": ("Syötä akun varaus. Tyhjää akkua ei ehdi ladata tavoitteeseen.",
                              "Enter the battery level. An empty battery cannot reach the target in time."),
            "departure_power": ("Latausteho ei ehkä riitä. Aloita aikaisemmin.",
                                "Charging may be too slow. Start earlier."),
            "deadline_warning": ("Tarkista lataussuunnitelma.", "Check the charging plan."),
        }[risk]
        payload = {
            "notification_id": "lataamo_deadline",
            "title": "Lataamo · Lataustavoite vaarassa" if fi else "Lataamo · Charging target at risk",
            "message": f"Lähtö klo {stamp}. {advice[0]}" if fi else f"Departure at {stamp}. {advice[1]}",
        }

        async def send():
            if await self.ha_client.call_service("persistent_notification", "create", payload):
                self._notified_deadline = (departure, risk)
                # The battery level question already covers this risk on the phone.
                if ha.notify_service and risk != "departure_soc":
                    await self.ha_client.notify_phone(
                        ha.notify_service, payload["title"], payload["message"], "lataamo_deadline")

        self._notify_after = snap.timestamp + timedelta(minutes=5)
        self._notification_task = asyncio.create_task(send())

    def _ask_level(self, snap: LiveSnapshot) -> None:
        """Ask on the phone once per connection when a percentage goal has no battery level."""
        if self._phone_task and not self._phone_task.done():
            return
        ha, plan, tracker = self.settings.home_assistant, snap.plan, self._soc_tracker
        plugged = snap.charger.vehicle_plugged and self._active_session is not None
        unknown = plugged and snap.telemetry.vehicle_soc_source == "assumed"
        if self._phone_question:
            if not unknown:
                self._phone_task = asyncio.create_task(
                    self.ha_client.clear_phone(self._phone_question, "lataamo_battery"))
                self._phone_question = ""
            return
        if not (
            unknown and tracker and not tracker.asked and ha.enabled and ha.notify_service
            and snap.telemetry.ha_connected and snap.mode == ChargeMode.SMART and not snap.shadow_mode
            and self.settings.charger.driver != ChargerDriverType.MOCK
            and plan and plan.departure_at and plan.target_type == PlannerTargetType.SOC
            and plan.target_kwh_remaining > 0
        ) or (self._phone_after and snap.timestamp < self._phone_after):
            return
        # A car that normally reports its level may need a moment to wake up.
        reports = self.settings.get_active_vehicle().soc_entity or ha.vehicle_soc_entity
        if reports and snap.timestamp - self._active_session.started_at < timedelta(minutes=2):
            return
        session_id, service = self._active_session.id, ha.notify_service
        fi = self.settings.site.language == "fi"
        late = plan.deadline_warning
        title = "Lataamo · Syötä akun varaus" if fi else "Lataamo · Enter the battery level"
        if fi:
            text = "Auto on kytketty, mutta sen varausta ei tiedetä. " + (
                "Tyhjää akkua ei ehdi ladata tavoitteeseen ennen lähtöä." if late
                else "Lataamo varaa aikaa tyhjän akun lataamiseen, kunnes syötät varauksen.")
        else:
            text = "The car is plugged in, but its battery level is unknown. " + (
                "An empty battery cannot reach the target before departure." if late
                else "Lataamo allows time for an empty battery until you enter the level.")

        async def ask():
            if not await self.ha_client.notify_phone(service, title, text, "lataamo_battery"):
                return
            tracker.asked = True
            self._phone_question = service
            if self._soc_tracker is tracker:
                await self.repo.save_soc_tracker(session_id, self._soc_payload())
            await self._record_event("battery_asked", "Asked for the battery level on the phone")

        self._phone_after = snap.timestamp + timedelta(minutes=5)
        self._phone_task = asyncio.create_task(ask())

    async def run_once(self) -> LiveSnapshot:
        async with self._tick_lock:
            now = self.clock.now()
            smart = self.settings.smart
            if (
                smart.planner_enabled
                and "T" in smart.planner_departure_time
                and resolve_departure_time(
                    smart.planner_departure_time, now, self.settings.site.timezone
                )
                <= now
            ):
                smart.planner_departure_time = (
                    datetime.fromisoformat(smart.planner_departure_time)
                    .astimezone(ZoneInfo(self.settings.site.timezone))
                    .strftime("%H:%M")
                )
                smart.planner_enabled = False
                await self.repo.save_settings(self.settings)
                self.settings_revision = uuid4().hex
            if (
                smart.guest_plan_enabled
                and "T" in smart.guest_departure_time
                and resolve_departure_time(
                    smart.guest_departure_time, now, self.settings.site.timezone
                )
                <= now
            ):
                smart.guest_plan_enabled = False
                await self.repo.save_settings(self.settings)
                self.settings_revision = uuid4().hex
            driver = self.active_driver
            charger = await driver.get_state()

            self._ensure_vehicle_selected(charger)
            control = self.settings
            access = driver.access if smart.require_approval else None
            opened_by = await self.tags.process(access)
            if self._temporary and (
                now >= self._temporary.until or not self._can_override(charger)
                or (access and not access.approved)
            ):
                self._temporary = None
            if self._temporary:
                override = smart.model_copy(update={"active_mode": self.effective_mode})
                control = self.settings.model_copy(update={"smart": override})

            if self.settings.home_assistant.enabled:
                telemetry = self.ha_client.build_telemetry(now, charger.power_w)
            elif self.settings.charger.driver != ChargerDriverType.MOCK:
                telemetry = SiteTelemetry(timestamp=now, sensor_age_s=9999)
            else:
                telemetry = self.mock_driver.build_simulated_telemetry(
                    now, charger, self.settings.site.timezone
                )

            current_price = self._current_price_slot(now)
            if current_price is None and (self.demo or self.settings.tariff.price_source == "fixed"):
                await self._reload_price_cache()
                current_price = self._current_price_slot(now)
            if self._unsettled:
                await self._settle_months()

            session_kwh = self._session_kwh

            phases = self.settings.charger.phases_configured or charger.active_phases
            await self.current_learning.refresh(self.settings, phases, now)
            profile_hour = now.replace(minute=0, second=0, microsecond=0)
            if self._profile_hour != profile_hour:
                await self._refresh_profiles(now)
                vehicle = self.settings.get_active_vehicle()
                self._efficiency = None
                if vehicle.adaptive_charging and vehicle.id != "guest":
                    history = await self.repo.list_sessions(
                        since_utc=now - timedelta(days=90), vehicle_id=vehicle.id,
                    )
                    self._efficiency = estimate_efficiency(self.settings, history)
                self._profile_hour = profile_hour
            goal = None
            if self.settings.smart.active_mode not in (ChargeMode.PV, ChargeMode.SCHEDULE):
                goal = resolve_active_goal(now, self.settings)
            previous_tracker = self._soc_tracker
            self._soc_tracker = update_soc(
                previous_tracker, self.settings, telemetry, charger, self.effective_efficiency,
                preheating=bool(goal and goal.preheating_at(now) and self.effective_mode == ChargeMode.SMART),
                session_kwh=session_kwh,
                goal_pct=goal.target_value if goal and goal.target_type == PlannerTargetType.SOC else None,
            )
            plan: ChargePlan | None = None
            self.recent_power.observe(
                self.settings, charger, telemetry, self._last_snapshot, self._baseline_power(charger),
                active=bool(goal and not goal.preheating_at(now) and smart.active_mode == ChargeMode.SMART
                            and not self._temporary and (not access or access.approved)),
            )
            if goal is not None:
                plan = self._plan(now, self.settings, telemetry, charger, session_kwh)
                previous = self._last_snapshot.plan if self._last_snapshot else None
                if not previous or previous.departure_at != plan.departure_at:
                    self._schedule_change = "departure"
                elif previous.target_value != plan.target_value or previous.target_type != plan.target_type:
                    self._schedule_change = "target"
                elif previous.strategy != plan.strategy:
                    self._schedule_change = "strategy"
                elif previous.planning_power_kw != plan.planning_power_kw:
                    self._schedule_change = "power"
                elif previous.awaiting_tomorrow_prices and not plan.awaiting_tomorrow_prices:
                    self._schedule_change = "prices"
                elif previous.deadline_warning != plan.deadline_warning:
                    self._schedule_change = "capacity" if plan.deadline_warning else "recovered"
                elif (previous.estimated_finish_at and plan.estimated_finish_at
                      and plan.estimated_finish_at > previous.estimated_finish_at + timedelta(minutes=1)):
                    self._schedule_change = "later"
                elif {k: v for k, v in previous.amps_by_slot.items() if k >= floor_to_slot(now)} != plan.amps_by_slot:
                    self._schedule_change = "energy"

            decision = self.state_machine.evaluate(
                now=now,
                approved=bool(access and access.approved),
                settings=control,
                telemetry=telemetry,
                charger=charger,
                current_price=current_price,
                plan=plan,
                session_kwh=session_kwh,
            )

            # Match measured power to the current already offered before this tick's command.
            power_sample = power_observation(self.settings, telemetry, charger, decision.target_current_a)
            battery = self.settings.battery
            shadow = smart.shadow_mode
            if not shadow:
                lock = (
                    self.settings.charger.driver != ChargerDriverType.MOCK
                    and battery.enabled
                    and battery.grid_charge_lock
                    and bool(battery.discharge_lock_entity)
                    and decision.charge_source in ("price", "co2", "precondition", "schedule")
                    and decision.target_current_a > 0
                )
                if not await self._battery_lock(lock):
                    decision = decision.model_copy(
                        update=dict(
                            state=ControlState.FAULT,
                            target_current_a=0,
                            reason_code="battery_lock_failed",
                            reason="Battery switch not confirmed",
                            urgent=True,
                        )
                    )
                if charger.connected or (
                    access and not access.approved
                    and self.settings.charger.driver == ChargerDriverType.HA_ENTITY
                    and self.ha_client.connected
                ):
                    try:
                        accepted = await driver.set_current_limit(
                            decision.target_current_a, urgent=decision.urgent,
                            **({"phases": decision.solar_phases} if decision.solar_phases else {}),
                        )
                    except Exception:
                        logger.exception("Charger command failed")
                        accepted = False
                    if not accepted and not (charger.meter_stale or charger.current_mismatch):
                        decision = decision.model_copy(
                            update=dict(
                                state=ControlState.FAULT,
                                target_current_a=0,
                                reason_code="command_failed",
                                reason="Charger command not acknowledged",
                            )
                        )
                        self.state_machine.state = ControlState.FAULT
                    charger = await driver.get_state()
            if (
                self.settings.charger.driver != ChargerDriverType.MOCK
                and telemetry.ha_connected
                and (
                    telemetry.sensor_age_s <= self.settings.control.stale_sensor_timeout_s
                    or power_sample
                    or telemetry.solar_valid
                    or telemetry.solar_forecast_w_by_slot
                )
                and self._last_record != floor_to_slot(now)
            ):
                await self._record_site(
                    now, telemetry, charger, decision, current_price, session_kwh, plan, power_sample
                )
                self._last_record = floor_to_slot(now)
                if self.profiles.sample_count < 96 or power_sample:
                    await self._refresh_profiles(now)

            if decision.state != decision.previous_state:
                await self.repo.add_control_event(
                    timestamp=now,
                    event_type="state_change",
                    from_state=decision.previous_state.value,
                    to_state=decision.state.value,
                    reason=decision.reason,
                    metadata={
                        "reason_code": decision.reason_code,
                        "target_current_a": decision.target_current_a,
                        "pv_surplus_a": decision.pv_surplus_a,
                    },
                )

            await self._sync_session(now, charger, telemetry, current_price, decision, plan)
            # Energy samples checkpoint the estimate. Save a new baseline even while idle.
            if self._active_session and previous_tracker is not self._soc_tracker:
                await self.repo.save_soc_tracker(self._active_session.id, self._soc_payload())
            smart = self.settings.smart
            if smart.active_vehicle_id == "guest" and not smart.guest_plan_enabled:
                plan = None

            # Refresh savings period summary every 60s
            if (
                self._savings_cached_at is None
                or (now - self._savings_cached_at).total_seconds() >= 60.0
            ):
                self._savings_cache = await self.repo.get_savings_periods(
                    now, self.settings.site.timezone
                )
                self._savings_cached_at = now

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

            vehicle = self.settings.get_active_vehicle()
            session_duration_s = (
                int(max(0.0, (now - live_session.started_at).total_seconds())) if live_session else 0
            )

            # Estimate remaining charging seconds to active vehicle limit SoC / plan target
            est_remaining_s: int | None = None
            if charger.power_w > 200.0:
                rem_kwh: float | None = None
                soc = telemetry.planning_soc_pct
                if soc is not None:
                    target_soc = vehicle.limit_soc_pct
                    if (
                        self.effective_mode == ChargeMode.SMART
                        and plan
                        and plan.target_type == PlannerTargetType.SOC
                        and plan.departure_at
                    ):
                        target_soc = plan.target_value
                    delta_soc = max(0.0, target_soc - soc)
                    rem_kwh = (
                        (delta_soc / 100.0)
                        * vehicle.capacity_kwh
                        / self.effective_efficiency
                    )
                elif self.settings.smart.limit_energy_kwh > 0:
                    rem_kwh = max(0.0, self.settings.smart.limit_energy_kwh - session_kwh)
                if rem_kwh is not None and rem_kwh > 0:
                    est_remaining_s = int((rem_kwh / (charger.power_w / 1000.0)) * 3600)

            active, transition = schedule_state(now, smart.schedule, self.settings.site.timezone)
            snapshot = LiveSnapshot(
                access=access.status if access else "open",
                connection_id=access.connection_id if access else None,
                settings_revision=self.settings_revision,
                schedule=smart.schedule,
                schedule_active=active,
                schedule_transition_at=transition,
                temporary=self._temporary,
                power_estimate=self._power_estimate(
                    self.settings, telemetry, charger,
                    plan if control.smart.active_mode == ChargeMode.SMART else None,
                ),
                shadow_mode=shadow,
                schedule_change=self._schedule_change if plan else "",
                timestamp=now,
                mode=control.smart.active_mode,
                control_state=decision.state,
                target_current_a=decision.target_current_a,
                pv_surplus_w=decision.pv_surplus_w,
                pv_surplus_a=decision.pv_surplus_a,
                reason=decision.reason,
                reason_code=decision.reason_code,
                reason_params=decision.reason_params,
                countdown_s=decision.countdown_s,
                charge_source=decision.charge_source,
                enable_timer_s=decision.enable_timer_s,
                disable_timer_s=decision.disable_timer_s,
                estimated_remaining_s=est_remaining_s,
                session_duration_s=session_duration_s,
                active_vehicle=vehicle,
                current_price=current_price,
                telemetry=telemetry,
                charger=charger,
                plan=plan,
                active_session=live_session,
                savings_summary=self._savings_cache,
                **self.profiles.summary(),
                mqtt_connected=bool(self.mqtt_bridge and self.mqtt_bridge.connected),
                ocpp_diagnostics=(
                    self.ocpp_driver.get_diagnostics()
                    if self.ocpp_driver is not None
                    else driver.get_diagnostics()
                ),
            )
            previous = self._last_snapshot
            if (previous and previous.access != snapshot.access) or (
                snapshot.access in ("pending", "approved")
                and (not previous or previous.connection_id != snapshot.connection_id)
            ):
                await self.repo.add_control_event(
                    timestamp=now, event_type="charging_access",
                    from_state=previous.access if previous else "locked", to_state=snapshot.access,
                    reason={
                        "open": "Charging approval disabled", "locked": "Charging locked",
                        "pending": "Waiting for charging approval", "approved": "Charging approved for this connection",
                    }[snapshot.access],
                    metadata={"tag": opened_by} if opened_by else {},
                )
            snapshot.load_management = load_management_hint(snapshot, self.settings, previous, self.effective_efficiency)
            await self.current_learning.observe(snapshot, self.settings)
            snapshot.current_estimate = self.current_learning.estimate(self.settings, phases)
            snapshot.alerts = active_alerts(snapshot, self.settings, previous)
            snapshot.plan_on_track = plan_on_track(snapshot, self.settings)
            self._notify_risk(snapshot)
            self._ask_level(snapshot)
            before = {a.code: a for a in previous.alerts} if previous else {}
            after = {a.code: a for a in snapshot.alerts}
            for code in sorted(before.keys() ^ after.keys()):
                alert = after.get(code) or before[code]
                await self.repo.add_control_event(
                    timestamp=now,
                    event_type="alert_opened" if code in after else "alert_resolved",
                    from_state=decision.previous_state.value,
                    to_state=decision.state.value,
                    reason=code,
                    metadata={"alert_code": code, "severity": alert.severity, "since": alert.since.isoformat()},
                )
            self._last_snapshot = snapshot
            await self._record_journal(snapshot, previous)

            for cb in list(self._ws_subscribers):
                try:
                    await cb(snapshot)
                except Exception:
                    self._ws_subscribers.discard(cb)

            if self.mqtt_bridge is not None:
                await self.mqtt_bridge.publish_snapshot(snapshot, self.settings)

            return snapshot
