"""Short-lived Smart scheduling estimate, separate from vehicle peak learning."""

from collections import deque
from datetime import datetime, timedelta
from itertools import pairwise

from app.core.current_learning import power_timestamp
from app.core.models import (
    AppSettings,
    ChargeMode,
    ChargerDriverType,
    ChargerHardwareStatus,
    ChargerState,
    ControlState,
    LiveSnapshot,
    SiteTelemetry,
)

WINDOW = timedelta(minutes=15)
MIN_SLOW = timedelta(minutes=5)
RECOVERY = timedelta(minutes=2)
SLOW_FRACTION = 0.90
RECOVERY_FRACTION = 0.95


class RecentPower:
    def __init__(self):
        self._key = None
        self._samples: deque[tuple[datetime, float]] = deque()
        self._recovered_since: datetime | None = None
        self._confirmed_at: datetime | None = None
        self._kw: float | None = None

    def _clear(self, *, keep_estimate=False):
        self._samples.clear()
        self._recovered_since = None
        if not keep_estimate:
            self._confirmed_at = self._kw = None

    def estimate(self, now: datetime) -> float | None:
        if self._confirmed_at and timedelta(seconds=-5) <= now - self._confirmed_at < WINDOW:
            return self._kw
        return None

    def observe(
        self, settings: AppSettings, charger: ChargerState, telemetry: SiteTelemetry,
        previous: LiveSnapshot | None, peak_kw: float, *, active: bool,
    ) -> None:
        cfg = settings.charger
        phases = cfg.phases_configured or charger.active_phases
        limit = settings.current_limits_a()[1]
        key = (settings.smart.active_vehicle_id, cfg.driver, cfg.ocpp_charge_point_id,
               cfg.ha_power_entity, charger.transaction_id, phases, limit, peak_kw)
        if key != self._key:
            self._clear()
            self._key = key
            return
        if (
            not active or settings.smart.active_vehicle_id == "guest" or settings.smart.shadow_mode
            or cfg.driver == ChargerDriverType.MOCK or not charger.connected
            or not charger.status_known or not charger.vehicle_plugged
            or charger.meter_stale or charger.current_mismatch
            or charger.status in (ChargerHardwareStatus.AVAILABLE, ChargerHardwareStatus.FAULTED,
                                  ChargerHardwareStatus.UNAVAILABLE)
            or not previous or previous.mode != ChargeMode.SMART or previous.temporary
            or previous.control_state == ControlState.FAULT or previous.charge_source == "precondition"
        ):
            self._clear()
            return
        # A replan can itself request a partial interval or wait for a cheaper one.
        # Neither is evidence of slow charging or recovery. Don't count idle time.
        if (previous.target_current_a != limit or previous.control_state != ControlState.CHARGING
                or charger.status != ChargerHardwareStatus.CHARGING):
            self._clear(keep_estimate=True)
            return
        # Match the fresh reading to the command in force before this tick. A
        # lower station offer is relevant here, even though peak learning skips it.
        stamp = power_timestamp(settings, charger, telemetry)
        power = charger.power_w / 1000
        if (stamp is None or not 0.1 < power <= settings.power_range_kw(phases)[1] * 1.15
                or (cfg.driver == ChargerDriverType.OCPP and (
                    charger.requested_current_a != limit or charger.acknowledged_current_a != limit
                ))):
            self._clear()
            return
        if self._samples:
            gap = (stamp - self._samples[-1][0]).total_seconds()
            if gap < 10:
                return
            if gap > max(90, 2 * cfg.ocpp_meter_interval_s):
                self._clear()
        if power >= peak_kw * RECOVERY_FRACTION:
            self._recovered_since = self._recovered_since or stamp
            if stamp - self._recovered_since >= RECOVERY:
                self._clear()
                return
        else:
            self._recovered_since = None

        self._samples.append((stamp, power))
        while self._samples[0][0] < stamp - WINDOW:
            self._samples.popleft()
        if stamp - self._samples[0][0] < MIN_SLOW:
            return
        # Weight by meter time so bursts of reports cannot dominate the outlook.
        slow = timedelta()
        energy = 0.0
        for (start, last), (end, kw) in pairwise(self._samples):
            duration = end - start
            if max(last, kw) <= peak_kw * SLOW_FRACTION:
                slow += duration
            energy += duration.total_seconds() * (last + kw) / 2
        average = energy / (stamp - self._samples[0][0]).total_seconds()
        if slow >= MIN_SLOW and average <= peak_kw * SLOW_FRACTION:
            self._kw = round(average, 2)
            self._confirmed_at = stamp
