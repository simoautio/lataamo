from __future__ import annotations

import math
from datetime import datetime
from typing import Any, Literal
from zoneinfo import ZoneInfo

from app.core.models import (
    AppSettings,
    ChargeMode,
    ChargePlan,
    ChargerDriverType,
    ChargerHardwareStatus,
    ChargerState,
    ControlDecision,
    ControlState,
    PlannerTargetType,
    PriceSlot,
    SiteTelemetry,
)
from app.core.planner import floor_to_slot


class ControlStateMachine:
    """
    Deterministic evcc-parity EV charging state machine:
    - Modes: Off, PV, Schedule, Smart, Now
    - Per-vehicle Min SoC (emergency floor) & Limit SoC / Limit kWh cutoff
    - Home Battery coordination (priority SoC, buffer SoC, Battery Boost)
    - Negative feed-in price protection
    - Anti-flapping PV hysteresis (enable_delay_s / disable_delay_s)
    - Structured reason_code + reason_params for 100% native UI localization
    """

    def __init__(self) -> None:
        self.state: ControlState = ControlState.DISCONNECTED
        self._enable_since: datetime | None = None
        self._disable_since: datetime | None = None
        self._buffer_start_active: bool = False
        self._three_phase_since: datetime | None = None
        self._last_charge_source: Literal[
            "none", "pv", "price", "co2", "now", "schedule", "min_soc", "battery_boost", "precondition"
        ] = "none"

    def reset_timers(self) -> None:
        self._enable_since = None
        self._disable_since = None

    def _effective_phases(self, settings: AppSettings, charger: ChargerState) -> int:
        if settings.charger.phases_configured in (1, 3):
            return settings.charger.phases_configured
        return max(1, min(3, charger.active_phases or settings.charger.default_phases))

    def _effective_limits(self, settings: AppSettings) -> tuple[int, int]:
        veh = settings.get_active_vehicle()
        min_a = max(settings.charger.min_current_a, veh.min_current_a or settings.charger.min_current_a)
        max_a = min(settings.charger.max_current_a, veh.max_current_a or settings.charger.max_current_a)
        return min_a, max_a

    def charge_limit_a(self, settings: AppSettings) -> int:
        """Highest current Lataamo may offer: charger and vehicle limits only.

        House fuse protection is left to an external load-management meter.
        """
        return self._effective_limits(settings)[1]

    def compute_pv_surplus_a(
        self,
        settings: AppSettings,
        telemetry: SiteTelemetry,
        charger: ChargerState,
    ) -> float:
        """
        Available EV current (A) from solar surplus, coordinating with an optional Home Battery:
        - battery_power_w > 0 = discharging to house, < 0 = charging battery from solar
        - When battery SoC >= priority_soc_pct, power currently charging the battery (-battery_power_w)
          can be redirected to the EV.
        - When battery SoC < priority_soc_pct, home battery gets priority (do not steal its charge power).
        - When battery SoC >= buffer_soc_pct, battery discharge can additionally buffer clouds.
        """
        # A missing meter reads as zero import. Adding the EV's own draw to
        # that would count all ongoing grid charging as solar generation.
        ha = settings.home_assistant
        simulated_grid = settings.charger.driver == ChargerDriverType.MOCK and not ha.enabled
        if not simulated_grid and (
            not ha.grid_entities or not ha.enabled
            or telemetry.sensor_age_s > settings.control.stale_sensor_timeout_s
        ):
            return 0.0
        voltage = settings.site.nominal_voltage_v
        active_phases = self._effective_phases(settings, charger)
        solar_only = settings.smart.active_mode == ChargeMode.PV
        if solar_only and not simulated_grid and (not telemetry.ha_connected or telemetry.grid_import_only):
            return 0.0
        reserve = settings.control.residual_grid_w
        available_w = charger.power_w - telemetry.grid_power_w + (min(0, reserve) if solar_only else reserve)
        if solar_only:
            # Never treat battery discharge or energy imported to charge it as PV.
            if settings.battery.enabled:
                available_w -= max(0, telemetry.battery_power_w)
            if telemetry.solar_valid:
                available_w = min(available_w, telemetry.solar_power_w)
            return max(0, available_w) / (voltage * active_phases)

        bat = settings.battery
        if bat.enabled and telemetry.battery_soc_pct is not None:
            bat_w = telemetry.battery_power_w  # <0 charging, >0 discharging
            if telemetry.battery_soc_pct >= bat.priority_soc_pct and bat_w < 0:
                # Reclaim solar power currently charging the home battery for the EV
                available_w += abs(bat_w)
            elif telemetry.battery_soc_pct < bat.buffer_soc_pct and bat_w > 0:
                # Avoid unintentionally draining the home battery below buffer_soc_pct
                available_w -= bat_w

        return available_w / (voltage * active_phases)

    def _elapsed(self, since: datetime | None, now: datetime) -> float:
        if since is None:
            return 0.0
        return max(0.0, (now - since).total_seconds())

    def evaluate(
        self,
        now: datetime,
        settings: AppSettings,
        telemetry: SiteTelemetry,
        charger: ChargerState,
        current_price: PriceSlot | None = None,
        plan: ChargePlan | None = None,
        session_kwh: float = 0.0,
        approved: bool = False,
    ) -> ControlDecision:
        prev_state = self.state
        min_a, _ = self._effective_limits(settings)
        mode = settings.smart.active_mode
        if mode != ChargeMode.SMART:
            plan = None  # The dashboard can still display a preview.
        vehicle = settings.get_active_vehicle()
        limit_a = self.charge_limit_a(settings)
        pv_surplus_a = self.compute_pv_surplus_a(settings, telemetry, charger)
        watts = pv_surplus_a * self._effective_phases(settings, charger) * settings.site.nominal_voltage_v
        solar_only = mode == ChargeMode.PV
        pv_start_threshold_a = min_a if solar_only else min_a * (settings.control.min_solar_share_pct / 100.0)
        if not solar_only or not charger.vehicle_plugged or watts < 3 * min_a * settings.site.nominal_voltage_v:
            self._three_phase_since = None
        pv_enough = pv_surplus_a >= pv_start_threshold_a - 1e-6
        threshold_display = (
            int(pv_start_threshold_a)
            if abs(pv_start_threshold_a - round(pv_start_threshold_a)) < 1e-6
            else round(pv_start_threshold_a, 1)
        )

        requested = None

        def make_decision(
            next_state: ControlState,
            target_a: int,
            reason: str,
            reason_code: str,
            reason_params: dict[str, Any] | None = None,
            urgent: bool = False,
            source: Literal[
                "none", "pv", "price", "co2", "now", "schedule", "min_soc", "battery_boost", "precondition"
            ] = "none",
            countdown_s: int = 0,
        ) -> ControlDecision:
            self.state = next_state
            if next_state in (ControlState.CHARGING, ControlState.DISABLE_PENDING):
                self._last_charge_source = source
            elif next_state != ControlState.VEHICLE_FULL:
                self._last_charge_source = "none"
            return ControlDecision(
                timestamp=now,
                state=next_state,
                previous_state=prev_state,
                target_current_a=target_a,
                pv_surplus_w=round(watts, 1),
                pv_surplus_a=round(pv_surplus_a, 2),
                reason=reason,
                reason_code=reason_code,
                reason_params=reason_params or {},
                urgent=urgent,
                charge_source=source,
                solar_phases=requested if target_a and source == "pv" else None,
                enable_timer_s=round(self._elapsed(self._enable_since, now), 1),
                disable_timer_s=round(self._elapsed(self._disable_since, now), 1),
                countdown_s=max(0, countdown_s),
            )

        # 1. Charger disconnected / hardware fault
        if not charger.connected:
            self.reset_timers()
            if settings.charger.driver == ChargerDriverType.OCPP:
                return make_decision(ControlState.DISCONNECTED, 0, "Charger offline, cannot control charging", "ocpp_offline")
            return make_decision(ControlState.DISCONNECTED, 0, "Charger offline", "charger_offline")

        if charger.meter_stale or charger.current_mismatch:
            self.reset_timers()
            if charger.meter_stale:
                return make_decision(ControlState.FAULT, 0, "Charger meter stale, pause requested", "meter_stale", urgent=True)
            return make_decision(ControlState.FAULT, 0, "Measured current exceeds limit, pause requested", "current_mismatch", urgent=True)

        if not charger.status_known:
            # The charger has not reported its state yet (a reconnected charger often stays
            # silent). That is not a fault: the driver asks for the state itself.
            self.reset_timers()
            return make_decision(
                ControlState.IDLE, 0, "Waiting for the charger to report its status", "charger_status_unknown"
            )

        if charger.status in (ChargerHardwareStatus.FAULTED, ChargerHardwareStatus.UNAVAILABLE):
            self.reset_timers()
            return make_decision(
                ControlState.FAULT, 0, "Charger reported hardware fault", "charger_fault", urgent=True
            )

        # 2. Vehicle not plugged in
        if not charger.status_known or not charger.vehicle_plugged or charger.status == ChargerHardwareStatus.AVAILABLE:
            self.reset_timers()
            return make_decision(ControlState.IDLE, 0, "No vehicle connected", "unplugged")

        # No plan, low-SoC rule, temporary action or fallback current can override the gate.
        if settings.smart.require_approval and not approved:
            self.reset_timers()
            return make_decision(
                ControlState.CONNECTED_STANDBY, 0, "Charging approval required", "approval_required",
                urgent=charger.offered_current_a > 0 or charger.power_w > 50,
            )

        # 3. Mode = OFF always pauses immediately
        if mode == ChargeMode.OFF:
            self.reset_timers()
            return make_decision(ControlState.CONNECTED_STANDBY, 0, "Mode is Off", "mode_off")

        # 4. Vehicle Limit SoC / Limit Energy kWh cutoff (unless an active plan targets higher or preconditioning)
        preconditioning = bool(
            mode == ChargeMode.SMART and plan and plan.preconditioning_active
        )
        effective_limit_soc = vehicle.limit_soc_pct
        if plan and plan.target_type == PlannerTargetType.SOC and plan.departure_at:
            effective_limit_soc = max(effective_limit_soc, int(round(plan.target_value)))

        if (
            not preconditioning
            and telemetry.vehicle_soc_pct is not None
            and effective_limit_soc < 100
            and telemetry.vehicle_soc_pct >= effective_limit_soc
        ):
            self.reset_timers()
            return make_decision(
                ControlState.VEHICLE_FULL,
                0,
                f"Reached target SoC limit ({effective_limit_soc}%)",
                "limit_soc_reached",
                {"limit_soc": effective_limit_soc, "soc": round(telemetry.vehicle_soc_pct, 0)},
            )

        if (
            not preconditioning
            and telemetry.vehicle_soc_pct is None
            and settings.smart.limit_energy_kwh > 0
            and session_kwh >= settings.smart.limit_energy_kwh
        ):
            self.reset_timers()
            return make_decision(
                ControlState.VEHICLE_FULL,
                0,
                f"Reached session energy limit ({settings.smart.limit_energy_kwh:.1f} kWh)",
                "limit_energy_reached",
                {"limit_kwh": settings.smart.limit_energy_kwh},
            )

        # 5. Stale grid sensor fail-safe
        # Only when a grid sensor is configured: without one Lataamo does not follow the
        # house load and charges from the charger limits and the plan alone.
        ha = settings.home_assistant
        import_only = ha.grid_meter_mode == "split" and telemetry.grid_import_only
        net_stale = telemetry.sensor_age_s > settings.control.stale_sensor_timeout_s
        if mode == ChargeMode.SCHEDULE:
            self.reset_timers()
            local = now.astimezone(ZoneInfo(settings.site.timezone))
            if not any(window.includes(local) for window in settings.smart.schedule):
                return make_decision(
                    ControlState.CONNECTED_STANDBY, 0, "Outside charging schedule",
                    "standby_schedule" if settings.smart.schedule else "schedule_empty",
                    urgent=charger.offered_current_a > 0,
                )
        if ha.grid_entities and (not ha.enabled or (net_stale and not import_only)):
            self.reset_timers()
            failsafe_a = (
                min(limit_a, settings.site.failsafe_current_a)
                if settings.home_assistant.enabled and not solar_only
                else 0
            )
            if 0 < failsafe_a < min_a:
                failsafe_a = 0
            return make_decision(
                ControlState.FAULT,
                failsafe_a,
                f"Grid sensor stale ({int(telemetry.sensor_age_s)}s); failsafe {failsafe_a}A",
                "sensor_stale",
                {"age_s": int(telemetry.sensor_age_s), "failsafe_a": failsafe_a},
                urgent=True,
            )

        if mode == ChargeMode.SCHEDULE:
            return make_decision(
                ControlState.VEHICLE_FULL if charger.status == ChargerHardwareStatus.SUSPENDED_EV
                else ControlState.CHARGING,
                limit_a, f"Scheduled charging at {limit_a}A", "charging_schedule",
                {"amps": limit_a}, source="schedule",
            )

        # Update home battery buffer-start hysteresis (evcc bufferStartSoc)
        bat = settings.battery
        if bat.enabled and telemetry.battery_soc_pct is not None and bat.buffer_start_soc_pct > 0:
            if telemetry.battery_soc_pct >= bat.buffer_start_soc_pct:
                self._buffer_start_active = True
            elif telemetry.battery_soc_pct <= bat.buffer_soc_pct:
                self._buffer_start_active = False
        else:
            self._buffer_start_active = False

        # 6. Determine immediate charging triggers (Min SoC, Preconditioning, Plan, Battery Boost/Buffer, Now, Schedule, Smart price/CO2/negative feed-in)
        immediate_wanted = False
        immediate_source: Literal[
            "none", "pv", "price", "co2", "now", "schedule", "min_soc", "battery_boost", "precondition"
        ] = "none"
        immediate_reason = ""
        immediate_code = "charging_now"
        immediate_params: dict[str, Any] = {"amps": limit_a}
        immediate_target_a = limit_a

        # Only Smart/Now may override a solar shortfall to reach the minimum SoC.
        soc = telemetry.planning_soc_pct
        if (
            not solar_only
            and soc is not None
            and vehicle.min_soc_pct > 0
            and soc < vehicle.min_soc_pct
        ):
            immediate_wanted = True
            immediate_source = "min_soc"
            immediate_target_a = limit_a
            immediate_code = "charging_min_soc"
            immediate_params = {
                "soc": round(soc, 1),
                "estimated": telemetry.vehicle_soc_estimated_pct is not None,
                "min_soc": vehicle.min_soc_pct,
                "amps": limit_a,
            }
            immediate_reason = f"Min SoC active ({soc:.1f}% → {vehicle.min_soc_pct}%) at {limit_a}A"
        elif preconditioning:
            immediate_wanted = True
            immediate_source = "precondition"
            immediate_target_a = limit_a
            immediate_code = "charging_precondition"
            immediate_params = {
                "amps": limit_a,
                "minutes": plan.precondition_min if plan else 0,
            }
            immediate_reason = f"Preconditioning active before departure at {limit_a}A"
        elif mode == ChargeMode.SMART and plan and (plan.departure_at or plan.is_current_slot_planned):
            # Unforecast solar between planned slots is free: let the PV logic below use it.
            # Its enable/disable delays keep a passing cloud from toggling the charger.
            solar_run = math.floor(pv_surplus_a) >= min_a or (
                prev_state
                in (ControlState.CHARGING, ControlState.DISABLE_PENDING, ControlState.VEHICLE_FULL)
                and self._last_charge_source == "pv"
            )
            if plan.is_current_slot_planned or solar_run:
                pass
            else:
                self.reset_timers()
                if plan.next_planned_start:
                    return make_decision(
                        ControlState.CONNECTED_STANDBY,
                        0,
                        f"Waiting for planned charging at {plan.next_planned_start.isoformat()}",
                        "standby_smart_plan",
                        {"next_start": plan.next_planned_start.isoformat()},
                    )
                if plan.deadline_warning:
                    return make_decision(
                        ControlState.FAULT,
                        0,
                        plan.message,
                        "plan_blocked",
                        urgent=True,
                    )
                return make_decision(
                    ControlState.CONNECTED_STANDBY, 0, "Plan target reached", "plan_complete"
                )
            if plan.is_current_slot_planned:
                immediate_wanted = True
                immediate_target_a = min(
                    limit_a, plan.amps_by_slot.get(floor_to_slot(now), limit_a)
                )
                immediate_source = "pv" if pv_surplus_a >= immediate_target_a else "price"
                immediate_params = {"amps": immediate_target_a}
                immediate_code = "charging_plan_slot"
                immediate_reason = f"Departure plan at {immediate_target_a}A"
        # 6b. Home Battery Boost override
        elif (
            not solar_only
            and settings.battery.enabled
            and settings.battery.boost_active
            and telemetry.battery_soc_pct is not None
            and telemetry.battery_soc_pct > settings.battery.boost_min_soc_pct
        ):
            immediate_wanted = True
            immediate_source = "battery_boost"
            immediate_target_a = limit_a
            immediate_code = "charging_battery_boost"
            immediate_params = {
                "battery_soc": round(telemetry.battery_soc_pct, 0),
                "amps": limit_a,
            }
            immediate_reason = f"Battery Boost active at {limit_a}A"
        elif mode == ChargeMode.NOW:
            immediate_wanted = True
            immediate_source = "now"
            immediate_target_a = limit_a
            immediate_code = "charging_now"
            immediate_params = {"amps": limit_a}
            immediate_reason = f"Fast mode (Now) at {limit_a}A"
        elif mode == ChargeMode.SMART:
            neg_feedin_hit = (
                settings.tariff.smart_feedin_negative_price
                and current_price is not None
                and current_price.feedin_price_c_kwh < 0.0
                and pv_enough
            )
            if neg_feedin_hit:
                immediate_wanted = True
                immediate_source = "price"
                immediate_target_a = min(limit_a, max(min_a, math.floor(pv_surplus_a)))
                immediate_code = "charging_negative_feedin"
                immediate_params = {
                    "amps": immediate_target_a,
                    "feedin": round(current_price.feedin_price_c_kwh, 2) if current_price else 0,
                }
                immediate_reason = "Smart: negative export price — absorbing solar into EV"
            elif self._buffer_start_active and telemetry.battery_soc_pct is not None:
                immediate_wanted = True
                immediate_source = "battery_boost"
                immediate_target_a = min(limit_a, max(min_a, math.floor(pv_surplus_a)))
                immediate_code = "charging_battery_buffer"
                immediate_params = {
                    "battery_soc": round(telemetry.battery_soc_pct, 0),
                    "buffer_soc": bat.buffer_soc_pct,
                    "amps": immediate_target_a,
                }
                immediate_reason = f"Home battery buffer start active at {immediate_target_a}A"
        # 8. Execute immediate modes
        if immediate_wanted:
            self._enable_since = None
            self._disable_since = None
            target_a = max(min_a, min(immediate_target_a, limit_a))
            if charger.status == ChargerHardwareStatus.SUSPENDED_EV and prev_state in (
                ControlState.CHARGING,
                ControlState.VEHICLE_FULL,
            ):
                return make_decision(
                    ControlState.VEHICLE_FULL,
                    target_a,
                    "Vehicle paused charging (battery full or car schedule)",
                    "vehicle_full",
                    source=immediate_source,
                )
            urgent = prev_state == ControlState.CHARGING and target_a < charger.offered_current_a
            return make_decision(
                ControlState.CHARGING,
                target_a,
                immediate_reason,
                immediate_code,
                immediate_params,
                urgent=urgent,
                source=immediate_source,
            )

        # Never extend a solar session on unverified export during the usual cloud delay.
        if import_only and not solar_only:
            self.reset_timers()
            return make_decision(
                ControlState.CONNECTED_STANDBY, 0, "Waiting for confirmed solar surplus", "standby",
                urgent=charger.offered_current_a > 0,
            )

        if solar_only:
            phases = self._effective_phases(settings, charger)
            if not charger.solar_switch_enabled(settings):
                self._three_phase_since = None
            else:
                # The station owns phase switching. Request changes only at rest.
                enough_for_three = watts >= 3 * min_a * settings.site.nominal_voltage_v
                current = charger.requested_phases or phases
                if current == 1 and enough_for_three:
                    self._three_phase_since = self._three_phase_since or now
                else:
                    self._three_phase_since = None
                upgrade = self._elapsed(self._three_phase_since, now) >= 120
                requested = 3 if enough_for_three and (current != 1 or upgrade) else 1
                if (requested != current and watts >= min_a * settings.site.nominal_voltage_v
                        and not charger.at_rest()):
                    self.reset_timers()
                    return make_decision(ControlState.CONNECTED_STANDBY, 0, "Waiting for zero current",
                                         "phase_pause", urgent=True)
                pv_surplus_a = watts / (requested * settings.site.nominal_voltage_v)
                pv_enough = pv_surplus_a >= min_a
            if not pv_enough:
                self.reset_timers()
                return make_decision(
                    ControlState.CONNECTED_STANDBY, 0, "Waiting for solar surplus", "standby_pv",
                    {"pv_a": round(pv_surplus_a, 1), "min_a": min_a}, urgent=charger.offered_current_a > 0,
                )

        # 9. PV Surplus logic (used by PV mode and Smart mode outside cheap slots)
        pv_amps = math.floor(pv_surplus_a)
        was_charging = prev_state in (
            ControlState.CHARGING,
            ControlState.DISABLE_PENDING,
            ControlState.VEHICLE_FULL,
        ) and self._last_charge_source != "now" and (not solar_only or self._last_charge_source == "pv")

        # Exit price/CO2 slot immediately when it ends at night (avoid 180s peak grid draw)
        if was_charging and self._last_charge_source in ("price", "co2", "precondition") and not pv_enough:
            self.reset_timers()
            return make_decision(
                ControlState.CONNECTED_STANDBY,
                0,
                "Cheap price slot ended and no solar surplus",
                "price_slot_ended",
            )

        if pv_enough:
            self._disable_since = None
            target_a = min(limit_a, max(min_a, pv_amps))
            if was_charging:
                if charger.status == ChargerHardwareStatus.SUSPENDED_EV:
                    return make_decision(
                        ControlState.VEHICLE_FULL,
                        target_a,
                        "Vehicle full (SuspendedEV) during solar surplus",
                        "vehicle_full",
                        source="pv",
                    )
                urgent = target_a < charger.offered_current_a and (solar_only or target_a == limit_a)
                return make_decision(
                    ControlState.CHARGING,
                    target_a,
                    f"PV surplus charging at {target_a}A (surplus {pv_surplus_a:.1f}A)",
                    "charging_pv",
                    {"amps": target_a, "pv_a": round(pv_surplus_a, 1)},
                    urgent=urgent,
                    source="pv",
                )

            if self._enable_since is None:
                self._enable_since = now
            elapsed = self._elapsed(self._enable_since, now)
            if elapsed >= settings.control.enable_delay_s:
                self._enable_since = None
                return make_decision(
                    ControlState.CHARGING,
                    target_a,
                    f"PV surplus sustained; starting at {target_a}A",
                    "charging_pv",
                    {"amps": target_a, "pv_a": round(pv_surplus_a, 1)},
                    source="pv",
                )
            remaining = int(settings.control.enable_delay_s - elapsed)
            return make_decision(
                ControlState.ENABLE_PENDING,
                0,
                f"PV surplus {pv_surplus_a:.1f}A; starting in {remaining}s",
                "pv_enable_pending",
                {"pv_a": round(pv_surplus_a, 1), "seconds": remaining},
                countdown_s=remaining,
            )

        # PV surplus below minimum 6A
        self._enable_since = None
        if was_charging:
            if prev_state == ControlState.VEHICLE_FULL:
                self.reset_timers()
                return make_decision(
                    ControlState.CONNECTED_STANDBY,
                    0,
                    "Vehicle full and solar surplus ended",
                    "standby",
                )
            if self._disable_since is None:
                self._disable_since = now
            elapsed = self._elapsed(self._disable_since, now)
            if elapsed >= settings.control.disable_delay_s:
                self._disable_since = None
                return make_decision(
                    ControlState.CONNECTED_STANDBY,
                    0,
                    "Solar surplus deficit exceeded delay; pausing",
                    "pv_paused_deficit",
                )
            remaining = int(settings.control.disable_delay_s - elapsed)
            return make_decision(
                ControlState.DISABLE_PENDING,
                min_a,
                f"Cloud/deficit ({pv_surplus_a:.1f}A); holding {min_a}A for {remaining}s",
                "pv_disable_pending",
                {"pv_a": round(pv_surplus_a, 1), "min_a": min_a, "seconds": remaining},
                source="pv",
                countdown_s=remaining,
            )

        # Standby waiting for solar or cheap slot
        if mode == ChargeMode.SMART:
            if plan and plan.next_planned_start:
                return make_decision(
                    ControlState.CONNECTED_STANDBY,
                    0,
                    f"Smart standby: waiting for solar or planned slot at {plan.next_planned_start.strftime('%H:%M')} UTC",
                    "standby_smart_plan",
                    {"next_start": plan.next_planned_start.isoformat()},
                )
            return make_decision(
                ControlState.CONNECTED_STANDBY,
                0,
                "Smart standby: no departure plan; waiting for solar surplus",
                "standby_smart_waiting",
            )

        return make_decision(
            ControlState.CONNECTED_STANDBY,
            0,
            f"PV standby: surplus {pv_surplus_a:.1f}A (< {threshold_display}A)",
            "standby_pv",
            {"pv_a": round(pv_surplus_a, 1), "min_a": threshold_display},
        )
