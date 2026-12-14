from __future__ import annotations

import math
from datetime import datetime
from typing import Any, Literal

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
    - Modes: Off, PV, Min+PV, Smart, Now
    - Per-vehicle Min SoC (emergency floor) & Limit SoC / Limit kWh cutoff
    - Home Battery coordination (priority SoC, buffer SoC, Battery Boost)
    - Negative feed-in price protection
    - Per-phase & total-power main house fuse protection
    - Anti-flapping PV hysteresis (enable_delay_s / disable_delay_s)
    - Structured reason_code + reason_params for 100% native UI localization
    """

    def __init__(self) -> None:
        self.state: ControlState = ControlState.DISCONNECTED
        self._enable_since: datetime | None = None
        self._disable_since: datetime | None = None
        self._fuse_ok_since: datetime | None = None
        self._buffer_start_active: bool = False
        self._last_charge_source: Literal[
            "none", "pv", "price", "co2", "now", "min_pv", "min_soc", "battery_boost", "precondition"
        ] = "none"

    def reset_timers(self) -> None:
        self._enable_since = None
        self._disable_since = None
        self._fuse_ok_since = None

    def _effective_phases(self, settings: AppSettings, charger: ChargerState) -> int:
        if settings.charger.phases_configured in (1, 3):
            return settings.charger.phases_configured
        return max(1, min(3, charger.active_phases or settings.charger.default_phases))

    def _effective_limits(self, settings: AppSettings) -> tuple[int, int]:
        veh = settings.get_active_vehicle()
        min_a = max(settings.charger.min_current_a, veh.min_current_a or settings.charger.min_current_a)
        max_a = min(settings.charger.max_current_a, veh.max_current_a or settings.charger.max_current_a)
        return min_a, max_a

    def compute_fuse_limit_a(
        self,
        settings: AppSettings,
        telemetry: SiteTelemetry,
        charger: ChargerState,
    ) -> int:
        _, max_a = self._effective_limits(settings)
        effective_fuse_a = settings.site.main_fuse_a * settings.site.fuse_safety_margin
        voltage = settings.site.nominal_voltage_v
        active_phases = self._effective_phases(settings, charger)

        if telemetry.grid_phase_currents_a is not None:
            grid_i = telemetry.grid_phase_currents_a
            if charger.phase_currents_a is not None:
                ev_i = charger.phase_currents_a
                drawing_indices = [idx for idx, val in enumerate(ev_i) if val > 0.5]
                # Until the EV draws, its phases are unknown: every site phase counts.
                phase_indices = drawing_indices or list(range(len(grid_i)))
                per_phase_limits = [
                    ev_i[idx] + (effective_fuse_a - grid_i[idx]) for idx in phase_indices
                ]
            else:
                ev_per_phase = (
                    charger.power_w / (voltage * active_phases) if charger.power_w > 0 else 0.0
                )
                # Unknown EV phases: the min over all phases includes the one the EV is on.
                per_phase_limits = [ev_per_phase + (effective_fuse_a - g) for g in grid_i]
            max_ev_fuse_a = math.floor(min(per_phase_limits))
        else:
            max_site_w = effective_fuse_a * voltage * settings.site.site_phases
            headroom_w = max_site_w - telemetry.grid_power_w
            max_ev_w = charger.power_w + headroom_w
            max_ev_fuse_a = math.floor(max_ev_w / (voltage * active_phases))

        return min(max_a, max(0, max_ev_fuse_a))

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
        voltage = settings.site.nominal_voltage_v
        active_phases = self._effective_phases(settings, charger)
        available_w = charger.power_w - telemetry.grid_power_w + settings.control.residual_grid_w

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
    ) -> ControlDecision:
        prev_state = self.state
        min_a, _ = self._effective_limits(settings)
        mode = settings.smart.active_mode
        vehicle = settings.get_active_vehicle()
        fuse_limit_a = self.compute_fuse_limit_a(settings, telemetry, charger)
        pv_surplus_a = self.compute_pv_surplus_a(settings, telemetry, charger)

        def make_decision(
            next_state: ControlState,
            target_a: int,
            reason: str,
            reason_code: str,
            reason_params: dict[str, Any] | None = None,
            urgent: bool = False,
            source: Literal[
                "none", "pv", "price", "co2", "now", "min_pv", "min_soc", "battery_boost", "precondition"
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
                fuse_limit_a=fuse_limit_a,
                pv_surplus_a=round(pv_surplus_a, 2),
                reason=reason,
                reason_code=reason_code,
                reason_params=reason_params or {},
                urgent=urgent,
                charge_source=source,
                enable_timer_s=round(self._elapsed(self._enable_since, now), 1),
                disable_timer_s=round(self._elapsed(self._disable_since, now), 1),
                fuse_recovery_timer_s=round(self._elapsed(self._fuse_ok_since, now), 1),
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

        if charger.status in (ChargerHardwareStatus.FAULTED, ChargerHardwareStatus.UNAVAILABLE):
            self.reset_timers()
            return make_decision(
                ControlState.FAULT, 0, "Charger reported hardware fault", "charger_fault", urgent=True
            )

        # 2. Vehicle not plugged in
        if not charger.status_known or not charger.vehicle_plugged or charger.status == ChargerHardwareStatus.AVAILABLE:
            self.reset_timers()
            return make_decision(ControlState.IDLE, 0, "No vehicle connected", "unplugged")

        # 3. Mode = OFF always pauses immediately
        if vehicle.id == "guest" and mode != ChargeMode.NOW:
            self.reset_timers()
            return make_decision(
                ControlState.CONNECTED_STANDBY, 0,
                "Select a vehicle or choose Charge now for this connection.",
                "unknown_vehicle", urgent=True,
            )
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

        # 5. Stale grid/fuse sensor fail-safe
        ha_grid_monitored = (
            settings.charger.driver != ChargerDriverType.MOCK
            or settings.home_assistant.enabled
            and bool(
                settings.home_assistant.grid_power_entity
                or settings.home_assistant.phase_l1_current_entity
            )
        )
        if ha_grid_monitored and (
            telemetry.sensor_age_s > settings.control.stale_sensor_timeout_s
            or not settings.home_assistant.enabled
        ):
            self.reset_timers()
            failsafe_a = (
                min(fuse_limit_a, settings.site.failsafe_current_a)
                if settings.home_assistant.enabled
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

        # Update home battery buffer-start hysteresis (evcc bufferStartSoc)
        bat = settings.battery
        if bat.enabled and telemetry.battery_soc_pct is not None and bat.buffer_start_soc_pct > 0:
            if telemetry.battery_soc_pct >= bat.buffer_start_soc_pct:
                self._buffer_start_active = True
            elif telemetry.battery_soc_pct <= bat.buffer_soc_pct:
                self._buffer_start_active = False
        else:
            self._buffer_start_active = False

        # 6. Determine immediate charging triggers (Min SoC, Preconditioning, Plan, Battery Boost/Buffer, Now, Min+PV, Smart price/CO2/negative feed-in)
        immediate_wanted = False
        immediate_source: Literal[
            "none", "pv", "price", "co2", "now", "min_pv", "min_soc", "battery_boost", "precondition"
        ] = "none"
        immediate_reason = ""
        immediate_code = "charging_now"
        immediate_params: dict[str, Any] = {"amps": fuse_limit_a}
        immediate_target_a = fuse_limit_a

        # 6a. Min SoC emergency floor (highest priority when mode != OFF)
        if (
            telemetry.vehicle_soc_pct is not None
            and vehicle.min_soc_pct > 0
            and telemetry.vehicle_soc_pct < vehicle.min_soc_pct
        ):
            immediate_wanted = True
            immediate_source = "min_soc"
            immediate_target_a = fuse_limit_a
            immediate_code = "charging_min_soc"
            immediate_params = {
                "soc": round(telemetry.vehicle_soc_pct, 0),
                "min_soc": vehicle.min_soc_pct,
                "amps": fuse_limit_a,
            }
            immediate_reason = f"Min SoC active ({telemetry.vehicle_soc_pct:.0f}% < {vehicle.min_soc_pct}%) at {fuse_limit_a}A"
        elif preconditioning:
            immediate_wanted = True
            immediate_source = "precondition"
            immediate_target_a = fuse_limit_a
            immediate_code = "charging_precondition"
            immediate_params = {
                "amps": fuse_limit_a,
                "minutes": plan.precondition_min if plan else 0,
            }
            immediate_reason = f"Preconditioning active before departure at {fuse_limit_a}A"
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
            elif fuse_limit_a < min_a and plan.target_kwh_remaining > 0:
                self.reset_timers()
                return make_decision(
                    ControlState.FUSE_PAUSED,
                    0,
                    "Insufficient fuse headroom",
                    "fuse_paused",
                    {"headroom_a": fuse_limit_a, "min_a": min_a},
                    urgent=True,
                )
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
                        ControlState.FUSE_PAUSED if fuse_limit_a < min_a else ControlState.FAULT,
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
                    fuse_limit_a, plan.amps_by_slot.get(floor_to_slot(now), fuse_limit_a)
                )
                immediate_source = "pv" if pv_surplus_a >= immediate_target_a else "price"
                immediate_params = {"amps": immediate_target_a}
                immediate_code = "charging_plan_slot"
                immediate_reason = f"Departure plan at {immediate_target_a}A"
        # 6b. Home Battery Boost override
        elif (
            settings.battery.enabled
            and settings.battery.boost_active
            and telemetry.battery_soc_pct is not None
            and telemetry.battery_soc_pct > settings.battery.boost_min_soc_pct
        ):
            immediate_wanted = True
            immediate_source = "battery_boost"
            immediate_target_a = fuse_limit_a
            immediate_code = "charging_battery_boost"
            immediate_params = {
                "battery_soc": round(telemetry.battery_soc_pct, 0),
                "amps": fuse_limit_a,
            }
            immediate_reason = f"Battery Boost active at {fuse_limit_a}A"
        elif mode == ChargeMode.NOW:
            immediate_wanted = True
            immediate_source = "now"
            immediate_target_a = fuse_limit_a
            immediate_code = "charging_now"
            immediate_params = {"amps": fuse_limit_a}
            immediate_reason = f"Fast mode (Now) at {fuse_limit_a}A"
        elif mode == ChargeMode.MIN_PV:
            immediate_wanted = True
            immediate_source = "min_pv"
            desired_a = max(min_a, math.floor(pv_surplus_a))
            immediate_target_a = min(desired_a, fuse_limit_a)
            immediate_code = "charging_min_pv"
            immediate_params = {"amps": immediate_target_a, "pv_a": round(pv_surplus_a, 1)}
            immediate_reason = (
                f"Min+PV charging at {immediate_target_a}A (PV surplus {pv_surplus_a:.1f}A)"
            )
        elif mode == ChargeMode.SMART:
            co2_mode = settings.smart.smart_cost_type == "co2"
            price_hit = (
                settings.smart.price_threshold_enabled
                and not co2_mode
                and current_price is not None
                and current_price.total_price_c_kwh <= settings.smart.price_threshold_c
            )
            co2_hit = (
                settings.smart.price_threshold_enabled
                and co2_mode
                and telemetry.co2_g_kwh is not None
                and telemetry.co2_g_kwh <= settings.smart.co2_threshold_g_kwh
            )
            neg_feedin_hit = (
                settings.tariff.smart_feedin_negative_price
                and current_price is not None
                and current_price.feedin_price_c_kwh < 0.0
                and pv_surplus_a >= min_a
            )
            if price_hit or co2_hit or neg_feedin_hit:
                immediate_wanted = True
                immediate_source = "co2" if co2_hit and not price_hit else "price"
                immediate_target_a = fuse_limit_a
                if neg_feedin_hit and not price_hit and not co2_hit:
                    immediate_target_a = min(fuse_limit_a, math.floor(pv_surplus_a))
                    immediate_code = "charging_negative_feedin"
                    immediate_params = {
                        "amps": immediate_target_a,
                        "feedin": round(current_price.feedin_price_c_kwh, 2) if current_price else 0,
                    }
                    immediate_reason = "Smart: negative export price — absorbing solar into EV"
                elif co2_hit:
                    assert telemetry.co2_g_kwh is not None
                    immediate_code = "charging_co2_limit"
                    immediate_params = {
                        "co2": round(telemetry.co2_g_kwh),
                        "limit": round(settings.smart.co2_threshold_g_kwh),
                        "amps": fuse_limit_a,
                    }
                    immediate_reason = (
                        f"Smart: CO2 intensity {telemetry.co2_g_kwh:.0f} <= "
                        f"{settings.smart.co2_threshold_g_kwh:.0f} g/kWh"
                    )
                else:
                    assert current_price is not None
                    immediate_code = "charging_price_limit"
                    immediate_params = {
                        "price": round(current_price.total_price_c_kwh, 2),
                        "limit": round(settings.smart.price_threshold_c, 2),
                        "amps": fuse_limit_a,
                    }
                    immediate_reason = (
                        f"Smart: spot price {current_price.total_price_c_kwh:.2f} <= "
                        f"{settings.smart.price_threshold_c:.2f} c/kWh"
                    )
            elif self._buffer_start_active and telemetry.battery_soc_pct is not None:
                immediate_wanted = True
                immediate_source = "battery_boost"
                immediate_target_a = min(fuse_limit_a, max(min_a, math.floor(pv_surplus_a)))
                immediate_code = "charging_battery_buffer"
                immediate_params = {
                    "battery_soc": round(telemetry.battery_soc_pct, 0),
                    "buffer_soc": bat.buffer_soc_pct,
                    "amps": immediate_target_a,
                }
                immediate_reason = f"Home battery buffer start active at {immediate_target_a}A"
        elif mode == ChargeMode.PV and self._buffer_start_active and telemetry.battery_soc_pct is not None:
            immediate_wanted = True
            immediate_source = "battery_boost"
            immediate_target_a = min(fuse_limit_a, max(min_a, math.floor(pv_surplus_a)))
            immediate_code = "charging_battery_buffer"
            immediate_params = {
                "battery_soc": round(telemetry.battery_soc_pct, 0),
                "buffer_soc": bat.buffer_soc_pct,
                "amps": immediate_target_a,
            }
            immediate_reason = f"Home battery buffer start active at {immediate_target_a}A"

        # 7. House Fuse Protection check (hard safety ceiling)
        if fuse_limit_a < min_a:
            self._enable_since = None
            self._disable_since = None
            self._fuse_ok_since = None
            if (
                prev_state
                in (
                    ControlState.CHARGING,
                    ControlState.DISABLE_PENDING,
                    ControlState.FUSE_PAUSED,
                    ControlState.VEHICLE_FULL,
                )
                or immediate_wanted
                or pv_surplus_a >= min_a
            ):
                return make_decision(
                    ControlState.FUSE_PAUSED,
                    0,
                    f"House fuse protection: only {fuse_limit_a}A headroom (< {min_a}A min)",
                    "fuse_paused",
                    {"headroom_a": fuse_limit_a, "min_a": min_a},
                    urgent=True,
                )
            return make_decision(
                ControlState.CONNECTED_STANDBY,
                0,
                f"Standby (fuse headroom {fuse_limit_a}A)",
                "standby_fuse_low",
                {"headroom_a": fuse_limit_a},
            )

        # Fuse recovery delay after an emergency fuse pause
        if prev_state == ControlState.FUSE_PAUSED:
            if not immediate_wanted and pv_surplus_a < min_a:
                self._fuse_ok_since = None
                return make_decision(
                    ControlState.CONNECTED_STANDBY,
                    0,
                    "Fuse headroom restored; no active charge demand",
                    "standby",
                )
            if self._fuse_ok_since is None:
                self._fuse_ok_since = now
            recovery_elapsed = self._elapsed(self._fuse_ok_since, now)
            if recovery_elapsed < settings.control.fuse_recovery_delay_s:
                remaining = int(settings.control.fuse_recovery_delay_s - recovery_elapsed)
                return make_decision(
                    ControlState.FUSE_PAUSED,
                    0,
                    f"Fuse headroom restored ({fuse_limit_a}A); waiting {remaining}s before resume",
                    "fuse_recovering",
                    {"headroom_a": fuse_limit_a, "seconds": remaining},
                    countdown_s=remaining,
                )
            self._fuse_ok_since = None

        # 8. Execute immediate modes
        if immediate_wanted:
            self._enable_since = None
            self._disable_since = None
            target_a = max(min_a, min(immediate_target_a, fuse_limit_a))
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

        # 9. PV Surplus logic (used by PV mode and Smart mode outside cheap slots)
        pv_amps = math.floor(pv_surplus_a)
        was_charging = prev_state in (
            ControlState.CHARGING,
            ControlState.DISABLE_PENDING,
            ControlState.VEHICLE_FULL,
        )

        # Exit price/CO2 slot immediately when it ends at night (avoid 180s peak grid draw)
        if was_charging and self._last_charge_source in ("price", "co2", "precondition") and pv_amps < min_a:
            self.reset_timers()
            return make_decision(
                ControlState.CONNECTED_STANDBY,
                0,
                "Cheap price slot ended and no solar surplus",
                "price_slot_ended",
            )

        if pv_amps >= min_a:
            self._disable_since = None
            target_a = min(pv_amps, fuse_limit_a)
            if was_charging:
                if charger.status == ChargerHardwareStatus.SUSPENDED_EV:
                    return make_decision(
                        ControlState.VEHICLE_FULL,
                        target_a,
                        "Vehicle full (SuspendedEV) during solar surplus",
                        "vehicle_full",
                        source="pv",
                    )
                urgent = target_a < charger.offered_current_a and target_a == fuse_limit_a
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
            if (
                settings.smart.smart_cost_type == "co2"
                and settings.smart.price_threshold_enabled
                and telemetry.co2_g_kwh is not None
            ):
                return make_decision(
                    ControlState.CONNECTED_STANDBY,
                    0,
                    f"Smart standby: CO2 {telemetry.co2_g_kwh:.0f} > {settings.smart.co2_threshold_g_kwh:.0f} g/kWh",
                    "standby_smart_co2",
                    {
                        "co2": round(telemetry.co2_g_kwh),
                        "limit": round(settings.smart.co2_threshold_g_kwh),
                    },
                )
            if current_price is not None:
                return make_decision(
                    ControlState.CONNECTED_STANDBY,
                    0,
                    f"Smart standby: price {current_price.total_price_c_kwh:.2f} > {settings.smart.price_threshold_c:.2f} c/kWh",
                    "standby_smart_price",
                    {
                        "price": round(current_price.total_price_c_kwh, 2),
                        "limit": round(settings.smart.price_threshold_c, 2),
                    },
                )
            return make_decision(
                ControlState.CONNECTED_STANDBY,
                0,
                "Smart standby: awaiting solar or spot prices",
                "standby_smart_waiting",
            )

        return make_decision(
            ControlState.CONNECTED_STANDBY,
            0,
            f"PV standby: surplus {pv_surplus_a:.1f}A (< {min_a}A)",
            "standby_pv",
            {"pv_a": round(pv_surplus_a, 1), "min_a": min_a},
        )
