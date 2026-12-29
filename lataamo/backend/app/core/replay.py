"""Quarter-hour sample replay with no access to live drivers."""

import json
from datetime import datetime, timedelta

from app.core.models import PlannerTargetType, PlanStrategy, PowerBand, PriceSlot
from app.core.planner import compute_charge_plan, floor_to_slot


def replay(rows, settings):
    settings = settings.model_copy(deep=True)
    results = []
    step = timedelta(minutes=15)
    previous = None
    for index, (now, load, pv, _, payload) in enumerate(rows):
        d = json.loads(payload)
        if not d.get("departure") or d["buy"] is None or (d["kind"] == "soc" and d["soc"] is None):
            previous = None
            continue
        slot = floor_to_slot(now)
        departure = datetime.fromisoformat(d["departure"])
        key = (d["departure"], d["kind"], d["target"], d["shadow"], d.get("vehicle"), d.get("driver"))
        if previous != (key, slot):
            initial = d["kwh"]
            soc = d["soc"]
            needed = (
                (d["target"] - soc) * d["capacity"] / 100 / d["efficiency"]
                if d["kind"] == "soc"
                else d["target"] / d["efficiency"] - initial
            )

            def metrics():
                return dict(
                    kwh=0.0, cost=0.0, solar=0.0, grid=0.0, export=0.0, starts=0, stops=0, running=False
                )

            result = dict(
                start=now,
                departure=departure,
                shadow=d["shadow"],
                needed=max(0, needed),
                observed=metrics(),
                simulated=metrics(),
                samples=0,
            )
            results.append(result)
        previous = (key, slot + step)
        simulated = result["simulated"]
        smart = settings.smart
        smart.planner_enabled = True
        smart.planner_departure_time = d["departure"]
        smart.planner_departure_margin_min = d.get("departure_margin_min", 0)
        smart.repeating_plans = []
        smart.planner_target_type = PlannerTargetType(d["kind"])
        smart.planner_target_value = d["target"]
        smart.planner_strategy = PlanStrategy(d["strategy"])
        smart.charging_efficiency = d["efficiency"]
        settings.get_active_vehicle().capacity_kwh = d["capacity"]
        settings.get_active_vehicle().planning_power_kw = d.get("planning_power_kw", 0)
        settings.site.nominal_voltage_v = d["voltage"]
        prices = [
            PriceSlot(
                slot_start=slot + i * step,
                slot_end=slot + (i + 1) * step,
                spot_price_c_kwh=buy,
                fees_c_kwh=0,
                total_price_c_kwh=buy,
                feedin_price_c_kwh=sell,
            )
            for i, buy, sell in d["prices"]
        ]
        surplus = max(0, (pv or 0) - load)
        plan = compute_charge_plan(
            now,
            settings,
            prices,
            initial + simulated["kwh"],
            soc,
            d["phases"],
            {slot + i * step: v for i, v in enumerate(d["pv"])},
            calibrated=True,
            house_by_slot={slot + i * step: v for i, v in enumerate(d["load"])},
            current_limit_a=d["limit"],
            actual_surplus_w=surplus,
            power_bands=[PowerBand(**band) for band in d.get("power_bands", [])],
        )
        hours = (min(departure, slot + step) - now).total_seconds() / 3600
        delta = plan.energy_by_slot.get(slot, 0)
        if soc is not None:
            soc += 100 * delta * d["efficiency"] / d["capacity"]
        result["samples"] += 1
        result["end"] = min(departure, slot + step)
        observed = d["observed_w"] * hours / 1000
        if d.get("meter") is not None and index + 1 < len(rows):
            next_stamp, *_, next_payload = rows[index + 1]
            after = json.loads(next_payload)
            if (
                abs((next_stamp - result["end"]).total_seconds()) <= 60
                and after.get("driver") == d.get("driver")
                and after.get("meter") is not None
                and after["meter"] >= d["meter"] > 0
            ):
                observed = (after["meter"] - d["meter"]) / 1000
        for record, energy in [(result["observed"], observed), (simulated, delta)]:
            running = energy > 0.001
            record["starts"] += int(running and not record["running"])
            record["stops"] += int(record["running"] and not running)
            record["running"] = running
            solar = min(energy, surplus * hours / 1000)
            record["solar"] += solar
            record["grid"] += energy - solar
            record["kwh"] += energy
            record["cost"] += (energy - solar) * d["buy"] / 100
            record["export"] += (surplus * hours / 1000 - solar) * d["sell"] / 100
            record["net"] = record["cost"] - record["export"]
            record["met"] = (
                record["kwh"] + 0.01 >= result["needed"] if result["end"] == departure else None
            )
    return results
