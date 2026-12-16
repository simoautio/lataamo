from collections import defaultdict
from datetime import timedelta
from statistics import median
from zoneinfo import ZoneInfo

from app.core.planner import floor_to_slot


class Profiles:
    def __init__(self, rows=(), zone="UTC"):
        self.zone = ZoneInfo(zone)
        demand = defaultdict(list)
        demand_hour = defaultdict(list)
        all_house: list[float] = []
        days = set()
        sun = defaultdict(list)
        for stamp, house, solar, forecast in rows:
            local = stamp.astimezone(self.zone)
            if house is not None and house >= 0:
                demand[local.weekday(), local.hour].append(house)
                demand_hour[local.hour].append(house)
                all_house.append(house)
                days.add(local.date())
            if forecast and forecast >= 200 and solar is not None:
                sun[local.hour].append(solar / forecast)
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
            "learned_baseload_w": round(self.demand_overall) if self.demand_overall is not None else None,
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
