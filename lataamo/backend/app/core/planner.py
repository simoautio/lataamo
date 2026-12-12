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
    grid_price_c_kwh: float
    capacity_kwh: float
    is_known: bool


@dataclass(frozen=True)
class _ResolvedGoal:
    departure_utc: datetime
    target_type: PlannerTargetType
    target_value: float
    strategy: PlanStrategy
    source_plan_id: str | None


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
    if candidate_local <= now_local + timedelta(minutes=5):
        candidate_local = datetime.combine(
            now_local.date() + timedelta(days=1),
            time(hour, minute),
            tzinfo=tz,
        )
    return candidate_local.astimezone(UTC)


def _next_repeating_departure(
    plan: RepeatingPlan, now_utc: datetime, tz_name: str
) -> datetime | None:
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
        if cand_local > now_local + timedelta(minutes=5):
            return cand_local.astimezone(UTC)
    return None


def resolve_active_goal(now_utc: datetime, settings: AppSettings) -> _ResolvedGoal | None:
    """Pick the soonest active goal across one-time plan and repeating weekly plans."""
    smart = settings.smart
    tz_name = settings.site.timezone
    goals: list[_ResolvedGoal] = []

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
) -> tuple[float, float]:
    if not settings.smart.solar_forecast_enabled or predicted_solar_w <= 0 or charge_power_kw <= 0:
        return round(grid_price_c_kwh, 3), 0.0

    adjusted_w = predicted_solar_w * settings.smart.solar_forecast_confidence
    surplus_w = max(0.0, adjusted_w - settings.smart.expected_house_baseload_w)
    surplus_kw = min(surplus_w / 1000.0, charge_power_kw)
    if surplus_kw <= 0:
        return round(grid_price_c_kwh, 3), 0.0

    grid_fraction = max(0.0, (charge_power_kw - surplus_kw) / charge_power_kw)
    effective_c = grid_price_c_kwh * grid_fraction
    return round(effective_c, 3), surplus_kw


def _select_slots_by_strategy(
    candidates: list[_GridCandidate],
    needed_kwh: float,
    strategy: PlanStrategy,
) -> tuple[list[_GridCandidate], float, float]:
    """Return (chosen_slots_sorted_by_time, remaining_unfilled_kwh, est_cost_cents)."""
    if not candidates or needed_kwh <= 1e-6:
        return [], max(0.0, needed_kwh), 0.0

    if strategy == PlanStrategy.LATE:
        # Fill backwards from departure so battery finishes warm right at departure
        chosen: list[_GridCandidate] = []
        remaining = needed_kwh
        est_cents = 0.0
        for cand in reversed(candidates):
            if remaining <= 1e-6:
                break
            chosen.append(cand)
            e = min(cand.capacity_kwh, remaining)
            est_cents += e * cand.effective_price_c_kwh
            remaining = max(0.0, remaining - e)
        chosen.sort(key=lambda c: c.slot_start)
        return chosen, remaining, est_cents

    if strategy == PlanStrategy.CONTINUOUS:
        # Find cheapest contiguous window that satisfies needed_kwh
        n = len(candidates)
        best_cost = float("inf")
        best_window: list[_GridCandidate] | None = None
        for i in range(n):
            acc_kwh = 0.0
            acc_cents = 0.0
            win: list[_GridCandidate] = []
            for j in range(i, n):
                c = candidates[j]
                win.append(c)
                take = min(c.capacity_kwh, needed_kwh - acc_kwh)
                acc_cents += take * c.effective_price_c_kwh
                acc_kwh += take
                if acc_kwh >= needed_kwh - 1e-6:
                    if acc_cents < best_cost:
                        best_cost = acc_cents
                        best_window = win
                    break
        if best_window is not None:
            return best_window, 0.0, best_cost
        # Not enough total capacity -> take all
        total_cap = sum(c.capacity_kwh for c in candidates)
        est_cents = sum(c.capacity_kwh * c.effective_price_c_kwh for c in candidates)
        return list(candidates), max(0.0, needed_kwh - total_cap), est_cents

    # Default: CHEAPEST (split across lowest effective-cost 15-min slots)
    ranked = sorted(candidates, key=lambda c: (c.effective_price_c_kwh, c.slot_start))
    chosen = []
    remaining = needed_kwh
    est_cents = 0.0
    for cand in ranked:
        if remaining <= 1e-6:
            break
        chosen.append(cand)
        e = min(cand.capacity_kwh, remaining)
        est_cents += e * cand.effective_price_c_kwh
        remaining = max(0.0, remaining - e)
    chosen.sort(key=lambda c: c.slot_start)
    return chosen, remaining, est_cents


def compute_charge_plan(
    now_utc: datetime,
    settings: AppSettings,
    price_slots: list[PriceSlot],
    session_kwh_charged: float,
    vehicle_soc_pct: float | None,
    active_phases: int,
    solar_forecast_w_by_slot: dict[datetime, float] | None = None,
) -> ChargePlan:
    goal = resolve_active_goal(now_utc, settings)
    if goal is None:
        return ChargePlan(generated_at=now_utc, message="Departure planner disabled")

    smart = settings.smart
    vehicle = settings.get_active_vehicle()
    battery_capacity_kwh = vehicle.capacity_kwh or smart.vehicle_battery_kwh

    if goal.target_type == PlannerTargetType.SOC:
        if vehicle_soc_pct is not None:
            delta_soc = max(0.0, goal.target_value - vehicle_soc_pct)
            target_kwh_total = (goal.target_value / 100.0) * battery_capacity_kwh
            battery_kwh_remaining = (delta_soc / 100.0) * battery_capacity_kwh
        else:
            target_kwh_total = (goal.target_value / 100.0) * battery_capacity_kwh
            battery_kwh_remaining = max(0.0, target_kwh_total - session_kwh_charged)
    else:
        target_kwh_total = goal.target_value
        battery_kwh_remaining = max(0.0, target_kwh_total - session_kwh_charged)

    if battery_kwh_remaining <= 0.05:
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
            message="Target already reached",
        )

    total_kwh_needed = battery_kwh_remaining / smart.charging_efficiency

    max_a = min(settings.charger.max_current_a, vehicle.max_current_a or settings.charger.max_current_a)
    safe_amps = min(
        max_a,
        max(
            settings.charger.min_current_a,
            int(settings.site.main_fuse_a * settings.site.fuse_safety_margin),
        ),
    )
    phases = max(1, min(3, active_phases or settings.charger.default_phases))
    charge_power_kw = (safe_amps * settings.site.nominal_voltage_v * phases) / 1000.0
    min_ev_kw = (settings.charger.min_current_a * settings.site.nominal_voltage_v * phases) / 1000.0
    kwh_per_slot = charge_power_kw * SLOT_HOURS

    current_slot_start = floor_to_slot(now_utc)
    slot_lookup: dict[datetime, PriceSlot] = {
        floor_to_slot(s.slot_start): s for s in price_slots
    }

    known_prices = [s.total_price_c_kwh for s in price_slots if s.slot_start >= current_slot_start]
    if known_prices:
        sorted_known = sorted(known_prices)
        q25 = sorted_known[max(0, len(sorted_known) // 4 - 1)]
        unknown_slot_price = min(settings.tariff.fallback_night_price_c, q25)
    else:
        unknown_slot_price = settings.tariff.fallback_night_price_c

    solar_forecast = solar_forecast_w_by_slot or {}
    expected_free_solar_kwh = 0.0
    awaiting_tomorrow = False
    effective_price_map: dict[datetime, float] = {}
    candidates: list[_GridCandidate] = []

    cursor = current_slot_start
    while cursor < goal.departure_utc:
        known = slot_lookup.get(cursor)
        if known is not None:
            grid_price_c = known.total_price_c_kwh
            is_known = True
        else:
            awaiting_tomorrow = True
            grid_price_c = unknown_slot_price
            is_known = False

        predicted_w = solar_forecast.get(cursor, 0.0) if smart.solar_forecast_enabled else 0.0
        blended_price_c, surplus_kw = compute_effective_slot_price(
            grid_price_c_kwh=grid_price_c,
            predicted_solar_w=predicted_w,
            charge_power_kw=charge_power_kw,
            settings=settings,
        )
        effective_price_map[cursor] = blended_price_c

        if surplus_kw >= min_ev_kw:
            free_kwh_here = min(surplus_kw, charge_power_kw) * SLOT_HOURS
            expected_free_solar_kwh += free_kwh_here
            topup_kw = max(0.0, charge_power_kw - surplus_kw)
            if topup_kw > 0.25:
                candidates.append(
                    _GridCandidate(
                        slot_start=cursor,
                        effective_price_c_kwh=grid_price_c,
                        grid_price_c_kwh=grid_price_c,
                        capacity_kwh=topup_kw * SLOT_HOURS,
                        is_known=is_known,
                    )
                )
        else:
            candidates.append(
                _GridCandidate(
                    slot_start=cursor,
                    effective_price_c_kwh=blended_price_c,
                    grid_price_c_kwh=grid_price_c,
                    capacity_kwh=kwh_per_slot,
                    is_known=is_known,
                )
            )
        cursor += timedelta(minutes=SLOT_MINUTES)

    usable_free_solar_kwh = min(total_kwh_needed, expected_free_solar_kwh)
    net_kwh_to_schedule = max(0.0, total_kwh_needed - usable_free_solar_kwh)

    if net_kwh_to_schedule <= 0.05:
        return ChargePlan(
            generated_at=now_utc,
            departure_at=goal.departure_utc,
            source_plan_id=goal.source_plan_id,
            strategy=goal.strategy,
            target_type=goal.target_type,
            target_value=goal.target_value,
            target_kwh_total=round(target_kwh_total, 2),
            target_kwh_remaining=round(battery_kwh_remaining, 2),
            expected_solar_kwh=round(usable_free_solar_kwh, 2),
            slots_required=0,
            effective_price_by_slot=effective_price_map,
            awaiting_tomorrow_prices=awaiting_tomorrow,
            message=f"Predicted solar surplus ({usable_free_solar_kwh:.1f} kWh) covers target",
        )

    chosen, remaining, est_cost_cents = _select_slots_by_strategy(
        candidates, net_kwh_to_schedule, goal.strategy
    )

    deadline_warning = remaining > 0.1
    selected_starts = [c.slot_start for c in chosen]
    is_current_planned = current_slot_start in selected_starts
    future_planned = [s for s in selected_starts if s >= current_slot_start]
    next_planned_start = future_planned[0] if future_planned else None
    estimated_finish = (
        selected_starts[-1] + timedelta(minutes=SLOT_MINUTES) if selected_starts else None
    )
    slots_required = math.ceil(net_kwh_to_schedule / kwh_per_slot)

    msg = f"Scheduled {len(selected_starts)} slots ({net_kwh_to_schedule:.1f} kWh grid"
    if usable_free_solar_kwh >= 0.2:
        msg += f" + {usable_free_solar_kwh:.1f} kWh solar forecast)"
    else:
        msg += ")"
    if deadline_warning:
        msg = f"Deadline tight: short by {remaining:.1f} kWh before departure"
    elif awaiting_tomorrow:
        msg += " — awaiting tomorrow's spot prices"

    return ChargePlan(
        generated_at=now_utc,
        departure_at=goal.departure_utc,
        source_plan_id=goal.source_plan_id,
        strategy=goal.strategy,
        target_type=goal.target_type,
        target_value=goal.target_value,
        target_kwh_total=round(target_kwh_total, 2),
        target_kwh_remaining=round(battery_kwh_remaining, 2),
        expected_solar_kwh=round(usable_free_solar_kwh, 2),
        slots_required=slots_required,
        selected_slot_starts=selected_starts,
        effective_price_by_slot=effective_price_map,
        is_current_slot_planned=is_current_planned,
        next_planned_start=next_planned_start,
        estimated_finish_at=estimated_finish,
        estimated_cost=round(est_cost_cents / 100.0, 3),
        deadline_warning=deadline_warning,
        awaiting_tomorrow_prices=awaiting_tomorrow,
        message=msg,
    )
