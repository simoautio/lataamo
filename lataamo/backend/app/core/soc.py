"""Interpolate vehicle SoC between reports, only within a single plug-in session.

Without a report, continue from the level the user entered, the last reading of the
session or an empty battery, using the energy delivered since.
"""

from datetime import timedelta
from math import isfinite
from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from app.core.models import (
    AppSettings,
    ChargerDriverType,
    ChargerHardwareStatus,
    ChargerState,
    SiteTelemetry,
    VehicleProfile,
)

MAX_REPORT_AGE = timedelta(minutes=30)
# A car that refuses offered current this long has reached its own limit.
CAR_STOPPED_S = 900
CAR_STOPPED_MIN_KWH = 0.5
# An entered level can be this far off when the car stops before the goal.
CAR_STOPPED_TOLERANCE_PCT = 10


class SocTracker(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    vehicle_id: str
    entity: str
    capacity_kwh: float = Field(gt=0)
    reported_pct: float = Field(ge=0, le=100)
    reported_at: AwareDatetime
    battery_wh: float = Field(default=0, ge=0)
    meter_wh: float | None = None
    meter_at: AwareDatetime
    transaction: str | None = None
    source: Literal["car", "entered", "assumed"] = "car"
    # The old car reading the user corrected. Repeats of the same value are not news.
    overridden_pct: float | None = None
    asked: bool = False  # The phone has been asked for the level of this connection
    # The report was already old, so it must not be interpolated while it is live.
    outdated: bool = False
    session_kwh: float | None = None  # Delivered in this session when the level was known
    refused_s: float = 0
    reached_pct: float = 0  # The goal in force when the car stopped by itself
    refused_at: AwareDatetime | None = Field(default=None, exclude=True)
    # Never integrate instantaneous power across a process restart.
    power_w: float | None = Field(default=None, exclude=True)
    power_at: AwareDatetime | None = Field(default=None, exclude=True)

    @property
    def estimate(self) -> float | None:
        if self.battery_wh <= 0 or self.reported_pct >= 100:
            return None
        return min(100, self.reported_pct + self.battery_wh / (10 * self.capacity_kwh))

    def observe(
        self, settings: AppSettings, telemetry: SiteTelemetry, charger: ChargerState,
        efficiency: float, preheating: bool,
    ) -> None:
        now = telemetry.timestamp
        cfg = settings.charger
        phases = cfg.phases_configured or cfg.default_phases
        max_w = cfg.max_current_a * settings.site.nominal_voltage_v * phases * 1.15
        tx = str(charger.transaction_id) if charger.transaction_id is not None else None
        changed_tx = tx is not None and tx != self.transaction
        if tx is not None:
            self.transaction = tx
        # Keep earned energy through a pause. Do not extrapolate indefinitely
        # or count a known preconditioning interval as battery charging.
        valid = (
            not preheating and not charger.meter_stale and not charger.current_mismatch
            and charger.status == ChargerHardwareStatus.CHARGING
            and now - self.reported_at <= timedelta(hours=1)
        )
        meter = charger.meter_total_wh
        if charger.meter_available:
            self.power_at = self.power_w = None
            if not isfinite(meter) or meter < 0:
                self.meter_wh = None
                return
            # Controller ticks and meter reports have different cadences.
            stamp = charger.last_meter_at
            if stamp is None or stamp.tzinfo is None or not self.meter_at < stamp <= now:
                stamp = now
            if valid and not changed_tx and self.meter_wh is not None:
                seconds = (stamp - self.meter_at).total_seconds()
                delta = meter - self.meter_wh
                # Reject resets and jumps. Some chargers send a whole Wh at a time.
                if seconds > 0 and 0 < delta <= max_w * seconds / 3600 + 1:
                    self.battery_wh += delta * efficiency
            if meter != self.meter_wh or not valid or changed_tx:
                self.meter_at = stamp
            self.meter_wh = meter
            return

        self.meter_wh = None
        # Power-only chargers need fresh measured watts on both sides.
        fresh = (
            charger.last_meter_at is not None
            and -5 <= (now - charger.last_meter_at).total_seconds() <= 60
        ) or any(s.key == "charger_power" and s.status == "fresh" for s in telemetry.sensor_health)
        watts = charger.power_w
        if not (valid and fresh and 50 < watts <= max_w):
            self.power_at = self.power_w = None
            return
        if self.power_at and self.power_w and not changed_tx:
            seconds = (now - self.power_at).total_seconds()
            if 0 < seconds <= 60:
                self.battery_wh += (self.power_w + watts) / 2 * seconds / 3600 * efficiency
        self.power_at, self.power_w = now, watts


def known_level(
    vehicle: VehicleProfile, now: AwareDatetime, session_kwh: float,
    entered_pct: float | None = None,
) -> SocTracker:
    """Start from an entered level, or from an empty battery at plug-in."""
    entered = entered_pct is not None
    return SocTracker(
        vehicle_id=vehicle.id, entity="", capacity_kwh=vehicle.capacity_kwh,
        source="entered" if entered else "assumed", reported_pct=entered_pct if entered else 0,
        reported_at=now, meter_at=now, session_kwh=session_kwh if entered else 0,
    )


def _without_report(
    tracker: SocTracker | None, vehicle: VehicleProfile, telemetry: SiteTelemetry,
    charger: ChargerState, efficiency: float, session_kwh: float, goal_pct: float | None,
) -> SocTracker:
    now = telemetry.timestamp
    tracker = tracker or known_level(vehicle, now, 0)
    if tracker.session_kwh is None:  # Saved by a version that did not store it
        tracker.session_kwh = max(0, session_kwh - tracker.battery_wh / 1000 / efficiency)
    delivered = max(0, session_kwh - tracker.session_kwh)
    level = min(100, tracker.reported_pct + 100 * delivered * efficiency / vehicle.capacity_kwh)
    assumed = tracker.source == "assumed"

    # Energy alone cannot tell that the battery is full. The car can, by refusing current.
    refusing = (
        charger.connected and charger.status_known and charger.vehicle_plugged
        and charger.status == ChargerHardwareStatus.SUSPENDED_EV and charger.offered_current_a > 0
        and session_kwh >= CAR_STOPPED_MIN_KWH
    )
    if refusing and tracker.refused_at:
        tracker.refused_s += min(60, max(0, (now - tracker.refused_at).total_seconds()))
    elif charger.status == ChargerHardwareStatus.CHARGING and charger.power_w > 50:
        tracker.refused_s = 0
    tracker.refused_at = now if refusing else None
    if (tracker.refused_s >= CAR_STOPPED_S and goal_pct is not None
            and (assumed or level >= goal_pct - CAR_STOPPED_TOLERANCE_PCT)):
        tracker.reached_pct = max(tracker.reached_pct, goal_pct)
        tracker.refused_s = 0
    level = max(level, tracker.reached_pct)

    if assumed:
        telemetry.vehicle_soc_source = "assumed"
        telemetry.vehicle_soc_assumed_pct = level
    else:
        telemetry.vehicle_soc_source = "entered" if tracker.source == "entered" else "last"
        telemetry.vehicle_soc_base_pct = tracker.reported_pct
        telemetry.vehicle_soc_estimated_pct = level
    return tracker


def update_soc(
    tracker: SocTracker | None, settings: AppSettings, telemetry: SiteTelemetry,
    charger: ChargerState, efficiency: float, preheating: bool,
    session_kwh: float = 0, goal_pct: float | None = None,
) -> SocTracker | None:
    vehicle = settings.get_active_vehicle()
    entity = vehicle.soc_entity or settings.home_assistant.vehicle_soc_entity
    if vehicle.id == "guest":
        return None
    if tracker and (tracker.vehicle_id != vehicle.id or tracker.source == "car" and (
            tracker.entity != entity or tracker.capacity_kwh != vehicle.capacity_kwh)):
        tracker = None

    now = telemetry.timestamp
    soc, stamp = telemetry.vehicle_soc_pct, telemetry.vehicle_soc_updated_at
    if soc is not None and tracker and tracker.overridden_pct == soc:
        telemetry.vehicle_soc_overridden_pct = soc
        telemetry.vehicle_soc_pct = telemetry.vehicle_soc_updated_at = soc = None
    if soc is None:
        return _without_report(tracker, vehicle, telemetry, charger, efficiency, session_kwh, goal_pct)
    if settings.charger.driver == ChargerDriverType.MOCK or not entity:
        return None
    if (not charger.connected or not charger.status_known or not charger.vehicle_plugged
            or stamp is None
            or stamp.tzinfo is None or stamp > now + timedelta(seconds=5)
            or not 0 <= soc <= 100):
        return tracker

    # HA can update attributes without changing the car reading. A new
    # percentage replaces the baseline, including a downward correction.
    outdated = now - stamp > MAX_REPORT_AGE
    if (tracker is None or tracker.source != "car" or tracker.reported_pct != soc
            or tracker.outdated and not outdated):
        if not telemetry.ha_connected:
            return tracker
        if tracker and tracker.source == "car" and stamp < tracker.reported_at:
            return tracker
        tracker = SocTracker(
            vehicle_id=vehicle.id, entity=entity, capacity_kwh=vehicle.capacity_kwh,
            reported_pct=soc, reported_at=stamp, meter_at=now, outdated=outdated,
            session_kwh=session_kwh,
        )
    if outdated:
        telemetry.vehicle_soc_source = "outdated"
        telemetry.vehicle_soc_base_pct = soc
    if tracker.outdated:
        return tracker
    tracker.observe(settings, telemetry, charger, efficiency, preheating)
    telemetry.vehicle_soc_estimated_pct = tracker.estimate
    return tracker
