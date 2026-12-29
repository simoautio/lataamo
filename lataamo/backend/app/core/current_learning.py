"""Estimate repeatable AC draw without changing the current offered to the car."""

from datetime import datetime, timedelta
from statistics import median

from app.core.models import (
    AppSettings,
    ChargerDriverType,
    ChargerHardwareStatus,
    ChargerState,
    ControlState,
    CurrentEstimate,
    CurrentProfile,
    CurrentSample,
    LiveSnapshot,
    SiteTelemetry,
)
from app.core.planner import floor_to_slot
from app.db.repository import Repository

MAX_AGE = timedelta(days=28)
HISTORY_SIZE = 24


def _profile(settings: AppSettings, phases: int) -> CurrentProfile | None:
    car, cfg = settings.get_active_vehicle(), settings.charger
    if (not car.learn_max_current or car.id == "guest" or settings.smart.shadow_mode
            or cfg.driver == ChargerDriverType.MOCK or phases not in (1, 2, 3)):
        return None
    station = cfg.ocpp_charge_point_id if cfg.driver == ChargerDriverType.OCPP else cfg.ha_power_entity
    return CurrentProfile(car.id, f"{cfg.driver}:{station}", phases, settings.current_limits_a()[1])


def power_timestamp(settings: AppSettings, state: ChargerState, telemetry: SiteTelemetry) -> datetime | None:
    """Return the meter's report time, never the time of a repeated polling tick."""
    cfg = settings.charger
    if cfg.driver == ChargerDriverType.OCPP:
        stamp = state.last_meter_at
        freshness = max(30, 3 * cfg.ocpp_meter_interval_s)
        if stamp and -5 <= (telemetry.timestamp - stamp).total_seconds() <= freshness:
            return stamp
    elif cfg.driver == ChargerDriverType.HA_ENTITY and telemetry.ha_connected:
        power = next((s for s in telemetry.sensor_health if s.key == "charger_power"), None)
        if power and power.status == "fresh" and power.age_s is not None:
            return telemetry.timestamp - timedelta(seconds=power.age_s)
    return None


def _reading(snap: LiveSnapshot, settings: AppSettings, profile: CurrentProfile) -> CurrentSample | None:
    state = snap.charger
    limit = profile.limit_a
    soc = snap.telemetry.planning_soc_pct
    if (
        snap.control_state != ControlState.CHARGING or snap.charge_source == "precondition"
        or not state.connected or not state.vehicle_plugged or not state.status_known
        or state.status != ChargerHardwareStatus.CHARGING or state.meter_stale or state.current_mismatch
        or snap.target_current_a != limit or snap.load_management or state.pause_reason
        or (soc is not None and not 0 <= soc < 90)
    ):
        return None

    cfg = settings.charger
    if cfg.driver == ChargerDriverType.OCPP:
        # A profile acknowledgement alone does not prove that the station offered
        # full current. Reject explicit reductions, even a fractional amp.
        if (state.acknowledged_current_a != limit or state.requested_current_a != limit
                or 0 < state.offered_current_a < limit
                or (state.reported_offer_a is not None and state.reported_offer_a < limit)):
            return None
    elif state.offered_current_a != limit:
        return None
    stamp = power_timestamp(settings, state, snap.telemetry)
    if stamp is None or floor_to_slot(stamp) != floor_to_slot(snap.timestamp):
        return None

    scale = settings.site.nominal_voltage_v * profile.phases
    amps = state.measured_current_a
    if amps is None:
        amps = state.power_w / scale
    # Ignore start-up, implausible readings and inconsistent phase counts.
    if not 5 <= amps <= limit + 1 or not 0.85 <= state.power_w / (amps * scale) <= 1.15:
        return None
    return CurrentSample(timestamp=stamp, current_a=round(amps, 2), power_kw=state.power_w / 1000)


class CurrentLearning:
    def __init__(self, repo: Repository):
        self.repo = repo
        self.profile: CurrentProfile | None = None
        self.history: list[CurrentSample] = []
        self.pending: list[CurrentSample] = []
        self.transaction = None

    async def refresh(self, settings: AppSettings, phases: int, now: datetime):
        profile = _profile(settings, phases)
        if profile != self.profile:
            self.pending.clear()
            self.history = await self.repo.current_history(profile, now - MAX_AGE, HISTORY_SIZE) if profile else []
            self.profile = profile
        while self.history and self.history[-1].timestamp < now - MAX_AGE:
            self.history.pop()

    async def observe(self, snap: LiveSnapshot, settings: AppSettings):
        profile = self.profile
        slot = floor_to_slot(snap.timestamp)
        if not profile or (self.history and self.history[0].timestamp >= slot):
            return
        reading = _reading(snap, settings, profile)
        if not reading or self.transaction != snap.charger.transaction_id:
            self.pending.clear()
        if not reading:
            return
        self.transaction = snap.charger.transaction_id
        if self.pending:
            gap = (reading.timestamp - self.pending[-1].timestamp).total_seconds()
            if self.pending[0].timestamp < slot or gap > 150:
                self.pending.clear()
            elif gap < 30:
                return
        self.pending.append(reading)
        if len(self.pending) < 3:
            return
        # One median per quarter, including on restarts. Polling a cached meter
        # reading repeatedly cannot create the three independent measurements.
        sample = CurrentSample(
            timestamp=slot,
            current_a=median(s.current_a for s in self.pending),
            power_kw=round(median(s.power_kw for s in self.pending), 3),
        )
        self.pending.clear()
        await self.repo.record_current(profile, sample, snap.timestamp - MAX_AGE)
        self.history = [sample, *self.history[:HISTORY_SIZE - 1]]

    def estimate(self, settings: AppSettings, phases: int) -> CurrentEstimate | None:
        key = self.profile
        if not key or _profile(settings, phases) != key:
            return None
        result = CurrentEstimate(limit_a=key.limit_a, phases=phases, history=self.history)
        if len(self.history) >= 4:
            # Highest level achieved in at least two quarters. A single spike
            # cannot set it, and temporary low readings don't drag down a mean.
            result.peak_a = min(key.limit_a, sorted(s.current_a for s in self.history)[-2])
            result.peak_kw = min(settings.power_range_kw(phases)[1], sorted(s.power_kw for s in self.history)[-2])
        return result
