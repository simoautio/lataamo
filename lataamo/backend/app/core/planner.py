from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from app.core.models import (
    AppSettings,
    ChargePlan,
    PlannerTargetType,
    PlanStrategy,
    PriceSlot,
    RepeatingPlan,
)

SLOT_MINUTES = 15
SLOT_HOURS = SLOT_MINUTES / 60.0


@dataclass(frozen=True)
class _GridCandidate:
    slot_start: datetime
    effective_price_c_kwh: float
    capacity_kwh: float
    is_known: bool


@dataclass(frozen=True)
class _ResolvedGoal:
    departure_utc: datetime
    target_type: PlannerTargetType
    target_value: float
    strategy: PlanStrategy
    source_plan_id: str | None
    precondition_min: int = 0


def floor_to_slot(dt: datetime) -> datetime:
    dt_utc = dt.astimezone(UTC)
    minute = (dt_utc.minute // SLOT_MINUTES) * SLOT_MINUTES
    return dt_utc.replace(minute=minute, second=0, microsecond=0)


def resolve_departure_time(departure_str: str, now_utc: datetime, tz_name: str) -> datetime:
    tz = ZoneInfo(tz_name)
    text = departure_str.strip()
    if "T" in text or "-" in text:
        parsed = datetime.fromisoformat(text)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=tz)
        return parsed.astimezone(UTC)

    parts = text.split(":")
    hour = int(parts[0])
    minute = int(parts[1]) if len(parts) > 1 else 0
    now_local = now_utc.astimezone(tz)
    candidate_local = datetime.combine(now_local.date(), time(hour, minute), tzinfo=tz)
    if candidate_local <= now_local:
        candidate_local = datetime.combine(
            now_local.date() + timedelta(days=1),
            time(hour, minute),
            tzinfo=tz,
        )
    return candidate_local.astimezone(UTC)


def _next_repeating_departure(plan: RepeatingPlan, now_utc: datetime, tz_name: str) -> datetime | None:
    if not plan.active or not plan.weekdays:
        return None
    tz = ZoneInfo(tz_name)
    now_local = now_utc.astimezone(tz)
    parts = plan.departure_time.strip().split(":")
    hour = int(parts[0])
    minute = int(parts[1]) if len(parts) > 1 else 0

    for day_offset in range(8):
        cand_date = now_local.date() + timedelta(days=day_offset)
        if cand_date.weekday() not in plan.weekdays:
            continue
        cand_local = datetime.combine(cand_date, time(hour, minute), tzinfo=tz)
        if cand_local > now_local:
            return cand_local.astimezone(UTC)
    return None


def resolve_active_goal(now_utc: datetime, settings: AppSettings) -> _ResolvedGoal | None:
    """Pick the soonest active goal across one-time plan and repeating weekly plans."""
    smart = settings.smart
    tz_name = settings.site.timezone
    goals: list[_ResolvedGoal] = []

    if smart.active_vehicle_id == "guest":
        # A guest has no battery data: only the per-connection hours plan applies.
        if smart.guest_plan_enabled:
            dep = resolve_departure_time(smart.guest_departure_time, now_utc, tz_name)
            if dep > now_utc:
                return _ResolvedGoal(
                    departure_utc=dep,
                    target_type=PlannerTargetType.HOURS,
                    target_value=smart.guest_hours,
                    strategy=PlanStrategy.CHEAPEST,
                    source_plan_id=None,
                )
        return None

    if smart.planner_enabled:
        dep = resolve_departure_time(smart.planner_departure_time, now_utc, tz_name)
        if dep > now_utc:
            goals.append(
                _ResolvedGoal(
                    departure_utc=dep,
                    target_type=smart.planner_target_type,
                    target_value=smart.planner_target_value,
                    strategy=smart.planner_strategy,
                    source_plan_id=None,
                    precondition_min=smart.planner_precondition_min,
                )
            )

    for rp in smart.repeating_plans:
        dep = _next_repeating_departure(rp, now_utc, tz_name)
        if dep is not None and dep > now_utc:
            goals.append(
                _ResolvedGoal(
                    departure_utc=dep,
                    target_type=rp.target_type,
                    target_value=rp.target_value,
                    strategy=rp.strategy,
                    source_plan_id=rp.id,
                    precondition_min=rp.precondition_min,
                )
            )

    if not goals:
        return None
    goals.sort(key=lambda g: g.departure_utc)
    return goals[0]


def compute_effective_slot_price(
    grid_price_c_kwh: float,
    predicted_solar_w: float,
    charge_power_kw: float,
    settings: AppSettings,
    feedin_c: float = 0,
) -> tuple[float, float]:
    if not settings.smart.solar_forecast_enabled or predicted_solar_w <= 0 or charge_power_kw <= 0:
        return round(grid_price_c_kwh, 3), 0.0

    adjusted_w = predicted_solar_w * settings.smart.solar_forecast_confidence
    surplus_w = max(0.0, adjusted_w - settings.smart.expected_house_baseload_w)
    surplus_kw = min(surplus_w / 1000.0, charge_power_kw)
    if surplus_kw <= 0:
        return round(grid_price_c_kwh, 3), 0.0

    grid_fraction = max(0.0, (charge_power_kw - surplus_kw) / charge_power_kw)
    effective_c = grid_price_c_kwh * grid_fraction + feedin_c * (1 - grid_fraction)
    return round(effective_c, 3), surplus_kw


def estimate_price(prices: list[PriceSlot], fallback: float) -> float:
    known = sorted(p.total_price_c_kwh for p in prices)
    if not known:
        return fallback
    # Shrink the lower quartile toward the configured estimate until prices arrive.
    return (known[len(known) // 4] + fallback) / 2


def compute_charge_plan(
    now_utc: datetime,
    settings: AppSettings,
    price_slots: list[PriceSlot],
    session_kwh_charged: float,
    vehicle_soc_pct: float | None,
    active_phases: int,
    solar_forecast_w_by_slot: dict[datetime, float] | None = None,
    *,
    house_by_slot: dict[datetime, float] | None = None,
    current_limit_a: int | None = None,
    actual_surplus_w: float | None = None,
    calibrated: bool = False,
    measured_limit_a: int | None = None,
) -> ChargePlan:
    goal = resolve_active_goal(now_utc, settings)
    if goal is not None and goal.departure_utc > now_utc + timedelta(days=8):
        return ChargePlan(
            generated_at=now_utc, deadline_warning=True, message="Departure exceeds 8 days"
        )
    if goal is None:
        return ChargePlan(generated_at=now_utc, message="Departure planner disabled")

    smart = settings.smart
    vehicle = settings.get_active_vehicle()
    battery_capacity_kwh = vehicle.capacity_kwh or smart.vehicle_battery_kwh

    max_a = min(settings.charger.max_current_a, vehicle.max_current_a or settings.charger.max_current_a)
    max_a = min(
        max_a,
        measured_limit_a or max_a,
        int(settings.site.main_fuse_a * settings.site.fuse_safety_margin),
    )
    min_a = max(settings.charger.min_current_a, vehicle.min_current_a or 0)
    kw_per_a = settings.site.nominal_voltage_v * max(1, min(3, active_phases)) / 1000

    if goal.target_type == PlannerTargetType.SOC:
        if vehicle_soc_pct is not None:
            delta_soc = max(0.0, goal.target_value - vehicle_soc_pct)
            target_kwh_total = (goal.target_value / 100.0) * battery_capacity_kwh
            battery_kwh_remaining = (delta_soc / 100.0) * battery_capacity_kwh
        else:
            return ChargePlan(
                generated_at=now_utc,
                departure_at=goal.departure_utc,
                target_value=goal.target_value,
                deadline_warning=True,
                message="Vehicle SoC unavailable. Select a kWh goal.",
            )
    elif goal.target_type == PlannerTargetType.HOURS:
        # Hours of charging at full power, expressed as battery-side energy.
        target_kwh_total = goal.target_value * max_a * kw_per_a * smart.charging_efficiency
        battery_kwh_remaining = max(
            0.0, target_kwh_total - session_kwh_charged * smart.charging_efficiency
        )
    else:
        target_kwh_total = goal.target_value
        battery_kwh_remaining = max(
            0.0, target_kwh_total - session_kwh_charged * smart.charging_efficiency
        )

    precond_active = (
        goal.precondition_min > 0
        and now_utc >= goal.departure_utc - timedelta(minutes=goal.precondition_min)
        and now_utc < goal.departure_utc
    )

    if battery_kwh_remaining <= 0.001:
        return ChargePlan(
            generated_at=now_utc,
            departure_at=goal.departure_utc,
            source_plan_id=goal.source_plan_id,
            strategy=goal.strategy,
            target_type=goal.target_type,
            target_value=goal.target_value,
            target_kwh_total=round(target_kwh_total, 2),
            target_kwh_remaining=0.0,
            slots_required=0,
            precondition_min=goal.precondition_min,
            preconditioning_active=precond_active,
            message="Preconditioning active" if precond_active else "Target already reached",
        )

    total_kwh_needed = battery_kwh_remaining / smart.charging_efficiency

    start = floor_to_slot(now_utc)
    step = timedelta(minutes=SLOT_MINUTES)
    prices = {floor_to_slot(p.slot_start): p for p in price_slots if p.slot_end > now_utc}
    estimate = estimate_price(list(prices.values()), settings.tariff.fallback_night_price_c)
    forecast = solar_forecast_w_by_slot or {}
    house = house_by_slot or {}
    durations = {}
    rates = {}
    surplus = {}
    limits = {}
    effective = {}
    candidates = []
    cursor = start
    while cursor < goal.departure_utc:
        hours = (min(cursor + step, goal.departure_utc) - max(cursor, now_utc)).total_seconds() / 3600
        durations[cursor] = hours
        price = prices.get(cursor)
        buy = price.total_price_c_kwh if price else estimate
        sell = (
            price.feedin_price_c_kwh
            if price
            else settings.tariff.feedin_fixed_c
            if settings.tariff.feedin_mode == "fixed"
            else 0
        )
        rates[cursor] = (buy, sell)
        pv = (
            forecast.get(cursor, 0) * (1 if calibrated else smart.solar_forecast_confidence)
            if smart.solar_forecast_enabled
            else 0
        )
        extra = (pv - house.get(cursor, smart.expected_house_baseload_w)) / 1000
        if cursor == start and actual_surplus_w is not None:
            extra = actual_surplus_w / 1000
        # Forecast balanced house loads. Live phase measurements take precedence.
        import_a = max(0, -extra) * 1000 / (settings.site.nominal_voltage_v * settings.site.site_phases)
        limit = min(
            max_a, math.floor(settings.site.main_fuse_a * settings.site.fuse_safety_margin - import_a)
        )
        if cursor == start and current_limit_a is not None:
            limit = min(max_a, current_limit_a)
        limit = limit if limit >= min_a else 0
        limits[cursor] = limit
        peak = limit * kw_per_a
        solar = surplus[cursor] = max(0, min(peak, extra))
        effective[cursor] = round(buy - (buy - sell) * solar / peak, 3) if peak else buy
        # The first block includes the minimum legal current. Rank subsequent amps by marginal cost.
        if limit:
            base = min(limit, max(min_a, math.floor(solar / kw_per_a + 1e-8)))
            if goal.strategy != PlanStrategy.CHEAPEST or sell >= buy or not solar:
                base = limit
            for low, high in ((0, base), (base, min(limit, base + 1)), (min(limit, base + 1), limit)):
                if high <= low:
                    continue
                power = (high - low) * kw_per_a
                solar_kw = min(power, max(0, solar - low * kw_per_a))
                cost = buy + (sell - buy) * solar_kw / power
                candidates.append(
                    _GridCandidate(cursor, round(cost, 6), power * hours, price is not None)
                )
        cursor += step

    def fill(rows):
        left = total_kwh_needed
        allocation = {}
        cost = 0
        for row in rows:
            if left < 1e-8:
                break
            take = min(row.capacity_kwh, left)
            allocation[row.slot_start] = allocation.get(row.slot_start, 0) + take
            cost += take * row.effective_price_c_kwh
            left -= take
        return left, cost, allocation

    if goal.strategy == PlanStrategy.LATE:
        remaining, _, allocation = fill(reversed(candidates))
    elif goal.strategy == PlanStrategy.CONTINUOUS:
        remaining, _, allocation = min(
            (fill(candidates[i:]) for i in range(len(candidates) or 1)),
            key=lambda result: (round(result[0], 6), result[1]),
        )
    else:
        remaining, _, allocation = fill(
            sorted(candidates, key=lambda c: (c.effective_price_c_kwh, not c.is_known, c.slot_start))
        )

    amps = {}
    solar_kwh = cost_c = 0.0
    grid_slots = []
    for ts, energy in sorted(allocation.items()):
        amps[ts] = min(limits[ts], max(min_a, math.ceil(energy / (durations[ts] * kw_per_a) - 1e-8)))
        solar_energy = energy * min(1, surplus[ts] / (amps[ts] * kw_per_a))
        if energy - solar_energy > 1e-6:
            grid_slots.append(ts)
        solar_kwh += solar_energy
        buy, sell = rates[ts]
        cost_c += solar_energy * sell + (energy - solar_energy) * buy
    latest = goal.departure_utc
    outstanding = total_kwh_needed
    for ts in reversed(durations):
        peak = kw_per_a * limits[ts]
        if peak and outstanding <= durations[ts] * peak:
            latest -= timedelta(hours=outstanding / peak)
            break
        outstanding -= durations[ts] * peak
        latest -= timedelta(hours=durations[ts])
    else:
        latest = now_utc - timedelta(hours=outstanding / (kw_per_a * max_a))
    unknown = any(ts not in prices for ts in durations)
    warning = remaining > 0.01
    message = f"Short by {remaining:.2f} kWh" if warning else f"{len(amps)} charging intervals"
    if unknown:
        message += " · provisional prices"
    immediate = total_kwh_needed
    baseline = 0
    for ts, hours in durations.items():
        take = min(immediate, hours * kw_per_a * limits[ts])
        buy, sell = rates[ts]
        peak = kw_per_a * limits[ts]
        solar_now = take * surplus[ts] / peak if peak else 0
        baseline += (take - solar_now) * buy + solar_now * sell
        immediate -= take
        if immediate <= 0:
            break
    return ChargePlan(
        generated_at=now_utc,
        departure_at=goal.departure_utc,
        source_plan_id=goal.source_plan_id,
        strategy=goal.strategy,
        target_type=goal.target_type,
        target_value=goal.target_value,
        target_kwh_total=round(target_kwh_total, 2),
        target_kwh_remaining=round(battery_kwh_remaining, 3),
        expected_solar_kwh=round(solar_kwh, 3),
        grid_kwh=round(sum(allocation.values()) - solar_kwh, 3),
        amps_by_slot=amps,
        energy_by_slot=allocation,
        latest_start=latest,
        shortfall_kwh=round(remaining, 3),
        slots_required=len(grid_slots),
        selected_slot_starts=grid_slots,
        effective_price_by_slot=effective,
        is_current_slot_planned=start in amps,
        next_planned_start=max(now_utc, min(amps)) if amps else None,
        estimated_finish_at=min(goal.departure_utc, max(amps) + step) if amps else None,
        estimated_cost=round(cost_c / 100, 3),
        estimated_savings=round((baseline - cost_c) / 100, 3),
        deadline_warning=warning,
        awaiting_tomorrow_prices=unknown,
        precondition_min=goal.precondition_min,
        preconditioning_active=precond_active,
        message=message,
    )
