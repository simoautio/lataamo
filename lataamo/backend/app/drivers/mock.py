from __future__ import annotations

import math
from datetime import UTC, datetime
from typing import Any

from app.core.models import (
    ChargerHardwareStatus,
    ChargerState,
    SiteTelemetry,
)
from app.drivers.base import ChargerDriver
from app.integrations.solar_forecast_parser import generate_demo_solar_forecast


class MockChargerDriver(ChargerDriver):
    """
    Realistic local simulator for development, demos, and testing without physical hardware.
    Simulates:
    - Wallbox Pulsar Plus 3-phase (or 1-phase) EVSE
    - Vehicle plug/unplug, battery SoC progression, full-battery SuspendedEV
    - Simulated solar PV curve and house loads (including testable sauna spikes!)
    """

    name = "mock"

    def __init__(self, nominal_voltage_v: float = 230.0, phases: int = 3) -> None:
        self._voltage_v = nominal_voltage_v
        self._phases = phases
        self._plugged = True
        self._offered_a = 0
        self._soc_pct = 42.0
        self._battery_kwh = 64.0
        self._session_wh = 0.0
        self._meter_total_wh = 125400.0
        self._tx_id = 1001
        self._last_step_at = datetime.now(UTC)
        # Simulated site environment overrides (can be tweaked via API for testing)
        self.sim_solar_w: float = 5200.0
        self.sim_house_base_w: float = 1400.0
        self.sim_sauna_spike_w: float = 0.0

    async def start(self) -> None:
        self._last_step_at = datetime.now(UTC)

    async def stop(self) -> None:
        pass

    def set_plugged(self, plugged: bool) -> None:
        if plugged and not self._plugged:
            self._session_wh = 0.0
            self._tx_id += 1
        elif not plugged:
            self._offered_a = 0
        self._plugged = plugged

    def set_phases(self, phases: int) -> None:
        self._phases = max(1, min(3, phases))

    def set_soc(self, soc_pct: float) -> None:
        self._soc_pct = max(0.0, min(100.0, soc_pct))

    def set_environment(
        self,
        solar_w: float | None = None,
        house_base_w: float | None = None,
        sauna_spike_w: float | None = None,
    ) -> None:
        if solar_w is not None:
            self.sim_solar_w = max(0.0, solar_w)
        if house_base_w is not None:
            self.sim_house_base_w = max(0.0, house_base_w)
        if sauna_spike_w is not None:
            self.sim_sauna_spike_w = max(0.0, sauna_spike_w)

    def _step_physics(self, now: datetime) -> None:
        dt_s = max(0.0, (now - self._last_step_at).total_seconds())
        self._last_step_at = now
        if self._plugged and self._offered_a >= 6 and self._soc_pct < 100.0:
            power_w = self._offered_a * self._voltage_v * self._phases
            delta_wh = power_w * (dt_s / 3600.0)
            self._session_wh += delta_wh
            self._meter_total_wh += delta_wh
            delta_soc = (delta_wh / 1000.0) / self._battery_kwh * 100.0
            self._soc_pct = min(100.0, self._soc_pct + delta_soc)

    async def get_state(self) -> ChargerState:
        now = datetime.now(UTC)
        self._step_physics(now)

        if not self._plugged:
            status = ChargerHardwareStatus.AVAILABLE
            power_w = 0.0
            phase_i = (0.0, 0.0, 0.0)
        elif self._soc_pct >= 100.0 and self._offered_a >= 6:
            status = ChargerHardwareStatus.SUSPENDED_EV
            power_w = 0.0
            phase_i = (0.0, 0.0, 0.0)
        elif self._offered_a >= 6:
            status = ChargerHardwareStatus.CHARGING
            power_w = self._offered_a * self._voltage_v * self._phases
            i_p = float(self._offered_a)
            phase_i = (i_p, i_p if self._phases >= 2 else 0.0, i_p if self._phases >= 3 else 0.0)
        else:
            status = ChargerHardwareStatus.SUSPENDED_EVSE
            power_w = 0.0
            phase_i = (0.0, 0.0, 0.0)

        return ChargerState(
            connected=True,
            vehicle_plugged=self._plugged,
            status=status,
            power_w=round(power_w, 1),
            phase_currents_a=phase_i,
            active_phases=self._phases,
            offered_current_a=self._offered_a,
            energy_session_wh=round(self._session_wh, 2),
            meter_total_wh=round(self._meter_total_wh, 2),
            transaction_id=self._tx_id if self._plugged else None,
            charge_point_id="mock-wallbox-pulsar",
            vendor="Wallbox (Simulated)",
            model="Pulsar Plus",
            firmware_version="sim-6.4.14",
            protocol_version="mock",
            last_seen_at=now,
        )

    async def set_current_limit(self, amps: int, urgent: bool = False) -> bool:
        self._step_physics(datetime.now(UTC))
        self._offered_a = 0 if amps < 6 else amps
        return True

    def build_simulated_telemetry(
        self, now: datetime, charger: ChargerState, tz_name: str = "Europe/Helsinki"
    ) -> SiteTelemetry:
        # Gentle sinusoidal solar ripple to feel alive in the UI
        ripple = 1.0 + 0.04 * math.sin(now.timestamp() / 20.0)
        solar_w = round(self.sim_solar_w * ripple, 1)
        house_w = round(self.sim_house_base_w + self.sim_sauna_spike_w, 1)
        grid_w = round(house_w + charger.power_w - solar_w, 1)

        # Distribute house + sauna + EV across 3 phases (sauna slightly heavier on L1)
        base_per_phase_a = (self.sim_house_base_w / 3.0) / self._voltage_v
        solar_per_phase_a = (solar_w / 3.0) / self._voltage_v
        sauna_l1_a = (self.sim_sauna_spike_w * 0.45) / self._voltage_v
        sauna_l2_a = (self.sim_sauna_spike_w * 0.30) / self._voltage_v
        sauna_l3_a = (self.sim_sauna_spike_w * 0.25) / self._voltage_v
        ev_i = charger.phase_currents_a or (0.0, 0.0, 0.0)

        grid_phases = (
            round(base_per_phase_a + sauna_l1_a + ev_i[0] - solar_per_phase_a, 2),
            round(base_per_phase_a + sauna_l2_a + ev_i[1] - solar_per_phase_a, 2),
            round(base_per_phase_a + sauna_l3_a + ev_i[2] - solar_per_phase_a, 2),
        )

        return SiteTelemetry(
            timestamp=now,
            grid_power_w=grid_w,
            solar_power_w=solar_w,
            house_power_w=house_w,
            grid_phase_currents_a=grid_phases,
            vehicle_soc_pct=round(self._soc_pct, 1),
            solar_forecast_w_by_slot=generate_demo_solar_forecast(
                now, tz_name, peak_w=max(self.sim_solar_w, 6500.0)
            ),
            sensor_age_s=0.0,
            ha_connected=False,
        )

    def get_diagnostics(self) -> dict[str, Any]:
        return {
            "driver": "mock",
            "plugged": self._plugged,
            "soc_pct": round(self._soc_pct, 1),
            "sim_solar_w": self.sim_solar_w,
            "sim_house_base_w": self.sim_house_base_w,
            "sim_sauna_spike_w": self.sim_sauna_spike_w,
        }
