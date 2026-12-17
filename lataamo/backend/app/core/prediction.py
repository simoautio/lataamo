from collections import defaultdict
from datetime import timedelta
from math import ceil, isfinite
from statistics import mean, median
from zoneinfo import ZoneInfo

from app.core.models import (
    AppSettings,
    ChargerDriverType,
    ChargerHardwareStatus,
    ChargerState,
    EfficiencyEstimate,
    PowerBand,
    PowerEstimate,
    SessionSummary,
    SiteTelemetry,
)
from app.core.planner import floor_to_slot

SOC_BANDS = ((0, 70), (70, 90), (90, 100))


def power_observation(
    settings: AppSettings, telemetry: SiteTelemetry, charger: ChargerState, requested_a: int
) -> dict | None:
    """Only learn from power measured while the full configured current was offered."""
    vehicle = settings.get_active_vehicle()
    soc = telemetry.vehicle_soc_pct
    updated = telemetry.vehicle_soc_updated_at
    limit = min(settings.charger.max_current_a, vehicle.max_current_a or settings.charger.max_current_a)
    phases = settings.charger.phases_configured or charger.active_phases
    if (
        not vehicle.predict_charging_power
        or vehicle.id == "guest"
        or settings.smart.shadow_mode
        or settings.charger.driver == ChargerDriverType.MOCK
        or not charger.connected
        or not charger.vehicle_plugged
        or not charger.status_known
        or charger.status != ChargerHardwareStatus.CHARGING
        or charger.meter_stale
        or charger.current_mismatch
        or requested_a != limit
        or charger.offered_current_a != limit
        or not 0 < charger.power_w <= limit * phases * settings.site.nominal_voltage_v * 1.15
        or soc is None
        or not 0 <= soc < 100
        or updated is None
        or not -5 <= (telemetry.timestamp - updated).total_seconds() <= 1800
    ):
        return None
    return dict(
        vehicle=vehicle.id,
        driver=settings.charger.driver.value,
        phases=phases,
        limit=limit,
        soc=soc,
        watts=charger.power_w,
    )


def _solar_report(pairs, zone):
    """Positive errors indicate overprediction. Skip dark intervals, including overnight zeros."""
    by_hour = defaultdict(list)
    errors = []
    days = set()
    for stamp, actual, forecast in pairs:
        if actual is None or forecast is None or not isfinite(actual) or not isfinite(forecast):
            continue
        if min(actual, forecast) < 0 or max(actual, forecast) < 200:
            continue
        local = stamp.astimezone(zone)
        error = forecast - actual
        errors.append(error)
        by_hour[local.hour].append(error)
        days.add(local.date())

    def metrics(values):
        return {
            "samples": len(values),
            "mae_w": round(mean(map(abs, values))) if values else None,
            "bias_w": round(mean(values)) if values else None,
        }

    return {
        **metrics(errors),
        "days": len(days),
        "hours": [dict(hour=h, **metrics(values)) for h, values in sorted(by_hour.items())],
    }


def estimate_efficiency(settings: AppSettings, sessions: list[SessionSummary]) -> EfficiencyEstimate:
    """Estimate battery energy gained per metered kWh for one vehicle and driver."""
    vehicle = settings.get_active_vehicle()
    samples = []
    for session in sessions:
        start, end = session.start_soc_pct, session.end_soc_pct
        if (
            session.vehicle_id != vehicle.id
            or session.vehicle_id == "guest"
            or session.driver != settings.charger.driver
            or session.driver == ChargerDriverType.MOCK
            or session.status != "completed"
            or session.total_kwh <= 0
            or start is None
            or end is None
            or not 0 <= start < end <= 100
            or end - start < 10
        ):
            continue
        ratio = (end - start) * vehicle.capacity_kwh / 100 / session.total_kwh
        if 0.7 <= ratio <= 1:
            samples.append(ratio)
    learned = len(samples) >= 3
    return EfficiencyEstimate(
        value=round(median(samples), 4) if learned else settings.smart.charging_efficiency,
        sample_count=len(samples),
        learned=learned,
    )


class Profiles:
    def __init__(self, rows=(), zone="UTC"):
        self.zone = ZoneInfo(zone)
        demand = defaultdict(list)
        demand_hour = defaultdict(list)
        all_house: list[float] = []
        days = set()
        sun = defaultdict(list)
        observed = {}
        ahead = {}
        power_slots = {}
        for stamp, house, solar, forecast, *extra in rows:
            data = extra[0] if extra else {}
            slot = floor_to_slot(stamp)
            # A restart can leave multiple samples in a quarter. Keep the first valid pair.
            if solar is not None and (slot not in observed or observed[slot][1] is None):
                observed[slot] = (solar, forecast)
            if data.get("ahead_w") is not None:
                ahead.setdefault(slot + timedelta(hours=1), data["ahead_w"])
            if data.get("power"):
                power_slots.setdefault(slot, data["power"])
            local = stamp.astimezone(self.zone)
            if data.get("grid_valid", True) and house is not None and house >= 0:
                demand[local.weekday(), local.hour].append(house)
                demand_hour[local.hour].append(house)
                all_house.append(house)
                days.add(local.date())
            if forecast and forecast >= 200 and solar is not None:
                sun[local.hour].append(solar / forecast)
        self.solar_accuracy = {
            "current": _solar_report(
                ((ts, actual, fc) for ts, (actual, fc) in observed.items()), self.zone
            ),
            "ahead": _solar_report(
                ((ts, actual, ahead.get(ts)) for ts, (actual, _) in observed.items()), self.zone
            ),
        }
        groups = defaultdict(list)
        for sample in power_slots.values():
            key = (sample["vehicle"], sample["driver"], sample["phases"], sample["limit"])
            for low, high in SOC_BANDS:
                if low <= sample["soc"] < high:
                    groups[key, low].append(sample["watts"])
        self.power = {
            key: (len(values), median(values) / 1000 if len(values) >= 4 else None)
            for key, values in groups.items()
        }
        self.demand = {key: median(values) for key, values in demand.items() if len(values) >= 3}
        self.demand_by_hour = {
            hour: median(values) for hour, values in demand_hour.items() if len(values) >= 3
        }
        self.demand_overall = median(all_house) if len(all_house) >= 4 else None
        self.sample_count = len(all_house)
        self.day_count = len(days)
        self.confidence = {
            hour: min(1, max(0.1, median(values))) for hour, values in sun.items() if len(values) >= 4
        }

    def power_bands(self, settings: AppSettings, phases: int) -> list[PowerBand]:
        vehicle = settings.get_active_vehicle()
        if not vehicle.predict_charging_power or vehicle.id == "guest":
            return []
        limit = min(
            settings.charger.max_current_a, vehicle.max_current_a or settings.charger.max_current_a
        )
        key = (vehicle.id, settings.charger.driver, phases, limit)
        rated = limit * phases * settings.site.nominal_voltage_v / 1000
        bands = []
        for low, high in SOC_BANDS:
            count, kw = self.power.get((key, low), (0, None))
            if kw is not None:
                kw = min(kw, rated)
            bands.append(PowerBand(start_pct=low, end_pct=high, samples=count, power_kw=kw))
        return bands

    def power_estimate(
        self,
        settings: AppSettings,
        phases: int,
        soc: float | None,
        target: float,
        efficiency: float,
    ) -> PowerEstimate | None:
        bands = self.power_bands(settings, phases)
        if not bands:
            return None
        vehicle = settings.get_active_vehicle()
        limit = min(settings.charger.max_current_a, vehicle.max_current_a or settings.charger.max_current_a)
        rated = limit * phases * settings.site.nominal_voltage_v / 1000
        result = PowerEstimate(bands=bands, target_soc_pct=target)
        hours = 0.0
        learned = False
        for band in bands:
            kw = band.power_kw
            if soc is None:
                continue
            delta = min(band.end_pct, target) - max(band.start_pct, soc)
            if delta > 0:
                learned |= kw is not None
                result.uses_rated_power |= kw is None
                hours += delta * vehicle.capacity_kwh / 100 / efficiency / (kw or rated)
        if learned:
            result.charge_minutes = ceil(hours * 60 - 1e-8)
        return result

    def expected_load(self, local, fallback_w: float) -> float:
        """Tiered house baseload estimate: (weekday, hour) -> hour -> overall median -> manual fallback."""
        by_day_hour = self.demand.get((local.weekday(), local.hour))
        if by_day_hour is not None:
            return by_day_hour
        by_hour = self.demand_by_hour.get(local.hour)
        if by_hour is not None:
            return by_hour
        if self.demand_overall is not None:
            return self.demand_overall
        return fallback_w

    def summary(self) -> dict[str, int | None]:
        return {
            "learned_baseload_w": round(self.demand_overall)
            if self.demand_overall is not None
            else None,
            "baseload_samples": self.sample_count,
            "baseload_days": self.day_count,
        }

    def predict(self, now, settings, telemetry, count=192, plan=None):
        smart, battery = settings.smart, settings.battery
        house, solar, charge = {}, {}, {}
        soc = telemetry.battery_soc_pct if battery.enabled else None
        for i in range(count):
            ts = floor_to_slot(now) + timedelta(minutes=15 * i)
            local = ts.astimezone(self.zone)
            load = self.expected_load(local, smart.expected_house_baseload_w)
            factor = self.confidence.get(local.hour, smart.solar_forecast_confidence)
            watts = telemetry.solar_forecast_w_by_slot.get(ts, 0) * factor
            solar[ts] = watts
            if soc is not None:
                # Reserve PV for the stationary battery until its priority is met.
                hours = 0.25 if i else (ts + timedelta(minutes=15) - now).total_seconds() / 3600
                need = max(0, battery.priority_soc_pct - soc) * battery.capacity_kwh * 10
                reserved = min(max(0, watts - load), need / hours)
                load += reserved
                # Estimate the site's self-consumption after planned EV use.
                ev_wh = plan.energy_by_slot.get(ts, 0) * 1000 if plan else 0
                available = (watts - load) * hours - ev_wh
                change = reserved * hours + max(0, available)
                if watts < load and not reserved:
                    change = -min(
                        (load - watts) * hours,
                        max(0, soc - battery.boost_min_soc_pct) * battery.capacity_kwh * 10,
                    )
                soc = min(100, soc + change / (battery.capacity_kwh * 10))
                charge[ts] = round(soc, 1)
            house[ts] = load
        return solar, house, charge
