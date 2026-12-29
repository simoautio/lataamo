"""Interpolate vehicle SoC between reports, only within a single plug-in session."""

from datetime import timedelta
from math import isfinite

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from app.core.models import (
    AppSettings,
    ChargerDriverType,
    ChargerHardwareStatus,
    ChargerState,
    SiteTelemetry,
)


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


def update_soc(
    tracker: SocTracker | None, settings: AppSettings, telemetry: SiteTelemetry,
    charger: ChargerState, efficiency: float, preheating: bool,
) -> SocTracker | None:
    vehicle = settings.get_active_vehicle()
    entity = vehicle.soc_entity or settings.home_assistant.vehicle_soc_entity
    if vehicle.id == "guest" or settings.charger.driver == ChargerDriverType.MOCK or not entity:
        return None
    if tracker and (tracker.vehicle_id != vehicle.id or tracker.entity != entity
                    or tracker.capacity_kwh != vehicle.capacity_kwh):
        tracker = None

    now = telemetry.timestamp
    soc, stamp = telemetry.vehicle_soc_pct, telemetry.vehicle_soc_updated_at
    if (not charger.connected or not charger.status_known or not charger.vehicle_plugged
            or soc is None or stamp is None
            or stamp.tzinfo is None or stamp > now + timedelta(seconds=5)
            or not 0 <= soc <= 100):
        return tracker

    # HA can update attributes without changing the car reading. A new
    # percentage replaces the baseline, including a downward correction.
    if tracker is None or tracker.reported_pct != soc:
        if not telemetry.ha_connected:
            return tracker
        if tracker and stamp < tracker.reported_at:
            return tracker
        if now - stamp > timedelta(minutes=30):
            return None
        tracker = SocTracker(
            vehicle_id=vehicle.id, entity=entity, capacity_kwh=vehicle.capacity_kwh,
            reported_pct=soc, reported_at=stamp, meter_at=now,
        )
    tracker.observe(settings, telemetry, charger, efficiency, preheating)
    telemetry.vehicle_soc_estimated_pct = tracker.estimate
    return tracker
