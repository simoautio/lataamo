from __future__ import annotations

import math
from datetime import datetime
from typing import Literal

from app.core.models import (
    AppSettings,
    ChargeMode,
    ChargePlan,
    ChargerHardwareStatus,
    ChargerState,
    ControlDecision,
    ControlState,
    PriceSlot,
    SiteTelemetry,
)


class ControlStateMachine:
    """
    Pure, deterministic EV charging state machine implementing evcc-equivalent logic:
    - 5 modes: Off, Now, PV, Min+PV, Smart Cost (Price Threshold + Departure Planner + PV)
    - House load management (per-phase & total-power main fuse protection)
    - Anti-flapping PV hysteresis (enable_delay_s / disable_delay_s)
    - IEC 61851 6A floor enforcement
    - Stale sensor fail-safe
    """

    def __init__(self) -> None:
        self.state: ControlState = ControlState.DISCONNECTED
        self._enable_since: datetime | None = None
        self._disable_since: datetime | None = None
        self._fuse_ok_since: datetime | None = None
        self._last_charge_source: Literal["none", "pv", "price", "now", "min_pv"] = "none"

    def reset_timers(self) -> None:
        self._enable_since = None
        self._disable_since = None
        self._fuse_ok_since = None

    def compute_fuse_limit_a(
        self,
        settings: AppSettings,
        telemetry: SiteTelemetry,
        charger: ChargerState,
    ) -> int:
        """Calculate the maximum EV charging current (A) allowed by the main house fuse."""
        effective_fuse_a = settings.site.main_fuse_a * settings.site.fuse_safety_margin
        voltage = settings.site.nominal_voltage_v
        active_phases = max(1, min(3, charger.active_phases or settings.charger.default_phases))

        if telemetry.grid_phase_currents_a is not None:
            grid_i = telemetry.grid_phase_currents_a
            # Determine which phases the EV uses
            if charger.phase_currents_a is not None:
                ev_i = charger.phase_currents_a
                drawing_indices = [idx for idx, val in enumerate(ev_i) if val > 0.5]
                if drawing_indices:
                    phase_indices = drawing_indices
                else:
                    phase_indices = list(range(active_phases))
                per_phase_limits = [
                    ev_i[idx] + (effective_fuse_a - grid_i[idx]) for idx in phase_indices
                ]
            else:
                ev_per_phase = (
                    charger.power_w / (voltage * active_phases) if charger.power_w > 0 else 0.0
                )
                phase_indices = list(range(active_phases))
                per_phase_limits = [
                    ev_per_phase + (effective_fuse_a - grid_i[idx]) for idx in phase_indices
                ]
            max_ev_fuse_a = math.floor(min(per_phase_limits))
        else:
            max_site_w = effective_fuse_a * voltage * settings.site.site_phases
            headroom_w = max_site_w - telemetry.grid_power_w
            max_ev_w = charger.power_w + headroom_w
            max_ev_fuse_a = math.floor(max_ev_w / (voltage * active_phases))

        max_ev_fuse_a = max(0, max_ev_fuse_a)
        return min(settings.charger.max_current_a, max_ev_fuse_a)

    def compute_pv_surplus_a(
        self,
        settings: AppSettings,
        telemetry: SiteTelemetry,
        charger: ChargerState,
    ) -> float:
        """Available EV current (A) strictly from solar surplus (+ residual grid allowance)."""
        voltage = settings.site.nominal_voltage_v
        active_phases = max(1, min(3, charger.active_phases or settings.charger.default_phases))
        # grid_power_w > 0 = import, < 0 = export
        available_w = charger.power_w - telemetry.grid_power_w + settings.control.residual_grid_w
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
    ) -> ControlDecision:
        prev_state = self.state
        min_a = settings.charger.min_current_a
        mode = settings.smart.active_mode
        fuse_limit_a = self.compute_fuse_limit_a(settings, telemetry, charger)
        pv_surplus_a = self.compute_pv_surplus_a(settings, telemetry, charger)

        def make_decision(
            next_state: ControlState,
            target_a: int,
            reason: str,
            urgent: bool = False,
            source: Literal["none", "pv", "price", "now", "min_pv"] = "none",
        ) -> ControlDecision:
            self.state = next_state
            if next_state in (ControlState.CHARGING, ControlState.DISABLE_PENDING):
                self._last_charge_source = source
            elif next_state not in (ControlState.VEHICLE_FULL,):
                self._last_charge_source = "none"
            return ControlDecision(
                timestamp=now,
                state=next_state,
                previous_state=prev_state,
                target_current_a=target_a,
                fuse_limit_a=fuse_limit_a,
                pv_surplus_a=round(pv_surplus_a, 2),
                reason=reason,
                urgent=urgent,
                charge_source=source,
                enable_timer_s=round(self._elapsed(self._enable_since, now), 1),
                disable_timer_s=round(self._elapsed(self._disable_since, now), 1),
                fuse_recovery_timer_s=round(self._elapsed(self._fuse_ok_since, now), 1),
            )

        # 1. Charger disconnected / hardware fault
        if not charger.connected:
            self.reset_timers()
            return make_decision(ControlState.DISCONNECTED, 0, "Charger offline")

        if charger.status == ChargerHardwareStatus.FAULTED:
            self.reset_timers()
            return make_decision(ControlState.FAULT, 0, "Charger reported hardware fault", urgent=True)

        # 2. Vehicle not plugged in
        if not charger.vehicle_plugged or charger.status == ChargerHardwareStatus.AVAILABLE:
            self.reset_timers()
            return make_decision(ControlState.IDLE, 0, "No vehicle connected")

        # 3. Mode = OFF always pauses immediately
        if mode == ChargeMode.OFF:
            self.reset_timers()
            return make_decision(ControlState.CONNECTED_STANDBY, 0, "Mode is Off")

        # 4. Stale grid/fuse sensor fail-safe (only when HA grid monitoring is enabled)
        ha_grid_monitored = settings.home_assistant.enabled and bool(
            settings.home_assistant.grid_power_entity
            or settings.home_assistant.phase_l1_current_entity
        )
        if ha_grid_monitored and telemetry.sensor_age_s > settings.control.stale_sensor_timeout_s:
            self.reset_timers()
            failsafe_a = settings.site.failsafe_current_a
            if 0 < failsafe_a < min_a:
                failsafe_a = 0
            return make_decision(
                ControlState.FAULT,
                failsafe_a,
                f"Grid sensor stale ({int(telemetry.sensor_age_s)}s > {settings.control.stale_sensor_timeout_s}s); failsafe {failsafe_a}A",
                urgent=True,
            )

        # 5. Determine whether the mode wants immediate charging vs. PV hysteresis
        immediate_wanted = False
        immediate_source: Literal["none", "pv", "price", "now", "min_pv"] = "none"
        immediate_reason = ""
        immediate_target_a = fuse_limit_a

        if mode == ChargeMode.NOW:
            immediate_wanted = True
            immediate_source = "now"
            immediate_target_a = fuse_limit_a
            immediate_reason = f"Fast mode (Now) at {fuse_limit_a}A"
        elif mode == ChargeMode.MIN_PV:
            immediate_wanted = True
            immediate_source = "min_pv"
            desired_a = max(min_a, math.floor(pv_surplus_a))
            immediate_target_a = min(desired_a, fuse_limit_a)
            immediate_reason = (
                f"Min+PV charging at {immediate_target_a}A (PV surplus {pv_surplus_a:.1f}A)"
            )
        elif mode == ChargeMode.SMART:
            price_hit = (
                settings.smart.price_threshold_enabled
                and current_price is not None
                and current_price.total_price_c_kwh <= settings.smart.price_threshold_c
            )
            plan_hit = (
                settings.smart.planner_enabled
                and plan is not None
                and plan.is_current_slot_planned
            )
            if price_hit or plan_hit:
                immediate_wanted = True
                immediate_source = "price"
                immediate_target_a = fuse_limit_a
                if plan_hit and price_hit:
                    immediate_reason = (
                        f"Smart: planned cheap slot & below threshold ({current_price.total_price_c_kwh:.2f} c/kWh)"
                        if current_price
                        else "Smart: planned cheap slot"
                    )
                elif plan_hit:
                    immediate_reason = "Smart: departure planner cheap slot active"
                else:
                    assert current_price is not None
                    immediate_reason = (
                        f"Smart: spot price {current_price.total_price_c_kwh:.2f} <= "
                        f"{settings.smart.price_threshold_c:.2f} c/kWh"
                    )

        # 6. House Fuse Protection check (hard safety ceiling)
        if fuse_limit_a < min_a:
            self._enable_since = None
            self._disable_since = None
            self._fuse_ok_since = None
            if prev_state in (
                ControlState.CHARGING,
                ControlState.DISABLE_PENDING,
                ControlState.FUSE_PAUSED,
                ControlState.VEHICLE_FULL,
            ) or immediate_wanted or pv_surplus_a >= min_a:
                return make_decision(
                    ControlState.FUSE_PAUSED,
                    0,
                    f"House fuse protection: only {fuse_limit_a}A headroom (< {min_a}A min)",
                    urgent=True,
                )
            return make_decision(
                ControlState.CONNECTED_STANDBY,
                0,
                f"Standby (fuse headroom {fuse_limit_a}A)",
            )

        # Fuse recovery delay after an emergency fuse pause
        if prev_state == ControlState.FUSE_PAUSED:
            if not immediate_wanted and pv_surplus_a < min_a:
                self._fuse_ok_since = None
                return make_decision(
                    ControlState.CONNECTED_STANDBY,
                    0,
                    "Fuse headroom restored; no active charge demand",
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
                )
            self._fuse_ok_since = None

        # 7. Execute immediate modes (Now / Min+PV / Smart cheap slot)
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
                    source=immediate_source,
                )
            urgent = prev_state == ControlState.CHARGING and target_a < charger.offered_current_a
            return make_decision(
                ControlState.CHARGING,
                target_a,
                immediate_reason,
                urgent=urgent,
                source=immediate_source,
            )

        # 8. PV Surplus logic (used by PV mode and Smart mode outside cheap slots)
        pv_amps = math.floor(pv_surplus_a)
        was_charging = prev_state in (
            ControlState.CHARGING,
            ControlState.DISABLE_PENDING,
            ControlState.VEHICLE_FULL,
        )

        # If we just exited a Smart cheap-price slot and there is no solar surplus,
        # pause immediately instead of burning 180s of peak electricity.
        if was_charging and self._last_charge_source == "price" and pv_amps < min_a:
            self.reset_timers()
            return make_decision(
                ControlState.CONNECTED_STANDBY,
                0,
                "Cheap price slot ended and no solar surplus",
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
                        source="pv",
                    )
                urgent = target_a < charger.offered_current_a and target_a == fuse_limit_a
                return make_decision(
                    ControlState.CHARGING,
                    target_a,
                    f"PV surplus charging at {target_a}A (surplus {pv_surplus_a:.1f}A)",
                    urgent=urgent,
                    source="pv",
                )

            # Not yet charging: require sustained surplus for enable_delay_s
            if self._enable_since is None:
                self._enable_since = now
            elapsed = self._elapsed(self._enable_since, now)
            if elapsed >= settings.control.enable_delay_s:
                self._enable_since = None
                return make_decision(
                    ControlState.CHARGING,
                    target_a,
                    f"PV surplus sustained; starting at {target_a}A",
                    source="pv",
                )
            remaining = int(settings.control.enable_delay_s - elapsed)
            return make_decision(
                ControlState.ENABLE_PENDING,
                0,
                f"PV surplus {pv_surplus_a:.1f}A; starting in {remaining}s",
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
                )
            remaining = int(settings.control.disable_delay_s - elapsed)
            return make_decision(
                ControlState.DISABLE_PENDING,
                min_a,
                f"Cloud/deficit ({pv_surplus_a:.1f}A); holding {min_a}A for {remaining}s",
                source="pv",
            )

        # Standby waiting for solar or cheap price slot
        if mode == ChargeMode.SMART:
            if plan and plan.next_planned_start:
                reason = (
                    f"Smart standby: waiting for solar or planned slot at "
                    f"{plan.next_planned_start.strftime('%H:%M')} UTC"
                )
            elif current_price is not None:
                reason = (
                    f"Smart standby: price {current_price.total_price_c_kwh:.2f} > "
                    f"{settings.smart.price_threshold_c:.2f} c/kWh, PV {pv_surplus_a:.1f}A"
                )
            else:
                reason = f"Smart standby: awaiting solar or spot prices (PV {pv_surplus_a:.1f}A)"
        else:
            reason = f"PV standby: surplus {pv_surplus_a:.1f}A (< {min_a}A)"

        return make_decision(ControlState.CONNECTED_STANDBY, 0, reason)
