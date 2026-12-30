from __future__ import annotations

import math
from dataclasses import dataclass, replace
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from app.core.models import (
    AppSettings,
    ChargePlan,
    CurrentEstimate,
    PlannerTargetType,
    PlanStrategy,
    PowerBand,
    PriceSlot,
    RepeatingPlan,
    RoutineChange,
)
from app.core.pricing import PriceForecast

SLOT_MINUTES = 15
SLOT_HOURS = SLOT_MINUTES / 60.0
CATCHUP_SLACK = timedelta(minutes=30)


@dataclass(frozen=True)
class _GridCandidate:
    slot_start: datetime
    effective_price_c_kwh: float
    capacity_kwh: float
    is_known: bool
    solar_share: float
    amps: int


@dataclass(frozen=True)
class _ResolvedGoal:
    departure_utc: datetime
    target_type: PlannerTargetType
    target_value: float
    strategy: PlanStrategy
    source_plan_id: str | None
    routine_changed: bool = False
    precondition_min: int = 0
    departure_margin_min: int = 0
    auto_margin: bool = False

    def preheating_at(self, now: datetime) -> bool:
        return self.departure_utc - timedelta(minutes=self.precondition_min) <= now < self.departure_utc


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


def _next_repeating_departure(
    plan: RepeatingPlan, now_utc: datetime, tz_name: str, vehicle_id: str,
) -> tuple[datetime, RepeatingPlan | RoutineChange] | None:
    if not plan.active or not plan.weekdays:
        return None
    tz = ZoneInfo(tz_name)
    now_local = now_utc.astimezone(tz)

    for day_offset in range(8):
        cand_date = now_local.date() + timedelta(days=day_offset)
        if cand_date.weekday() not in plan.weekdays:
            continue
        # Replace this local occurrence before checking the time. An earlier
        # replacement must still suppress today's original departure after it passes.
        occurrence = next((change for change in plan.changes
                           if change.day == cand_date and change.vehicle_id == vehicle_id), plan)
        clock = time.fromisoformat(occurrence.departure_time)
        departure = datetime.combine(cand_date, clock, tzinfo=tz).astimezone(UTC)
        if departure > now_utc:
            return departure, occurrence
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
                    departure_margin_min=smart.planner_departure_margin_min,
                    auto_margin=smart.planner_auto_margin,
                )
            )

    for rp in smart.repeating_plans:
        if rp.vehicle_id and rp.vehicle_id != smart.active_vehicle_id:
            continue
        candidate = _next_repeating_departure(rp, now_utc, tz_name, smart.active_vehicle_id)
        if candidate:
            dep, occurrence = candidate
            goals.append(
                _ResolvedGoal(
                    departure_utc=dep,
                    target_type=occurrence.target_type,
                    target_value=occurrence.target_value,
                    strategy=rp.strategy,
                    source_plan_id=rp.id,
                    routine_changed=occurrence is not rp,
                    precondition_min=rp.precondition_min,
                    departure_margin_min=rp.departure_margin_min,
                    auto_margin=rp.auto_margin,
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
    house_baseload_w: float | None = None,
) -> tuple[float, float]:
    if not settings.smart.solar_forecast_enabled or predicted_solar_w <= 0 or charge_power_kw <= 0:
        return round(grid_price_c_kwh, 3), 0.0

    adjusted_w = predicted_solar_w * settings.smart.solar_forecast_confidence
    baseload_w = (
        settings.smart.expected_house_baseload_w
        if house_baseload_w is None
        else max(0.0, house_baseload_w)
    )
    surplus_w = max(0.0, adjusted_w - baseload_w)
    surplus_kw = min(surplus_w / 1000.0, charge_power_kw)
    if surplus_kw <= 0:
        return round(grid_price_c_kwh, 3), 0.0

    grid_fraction = max(0.0, (charge_power_kw - surplus_kw) / charge_power_kw)
    effective_c = grid_price_c_kwh * grid_fraction + feedin_c * (1 - grid_fraction)
    return round(effective_c, 3), surplus_kw


@dataclass(frozen=True)
class _ChargeCurve:
    # Each step holds AC energy in kWh and the corresponding acceptance rate in kW.
    steps: tuple[tuple[float, float], ...]

    def time_needed(self, charged: float, offered_kw: float) -> float:
        hours = 0.0
        for energy, rate in self.steps:
            hours += max(0, energy - charged) / min(rate, offered_kw)
            charged = max(0, charged - energy)
        return hours

    def deliver(self, charged: float, hours: float, offered_kw: float, solar_kw: float = 0):
        """Integrate across battery ranges without changing the offered current."""
        energy = solar = elapsed = 0.0
        if offered_kw > 0:
            for size, rate in self.steps:
                available = max(0, size - charged)
                charged = max(0, charged - size)
                power = min(rate, offered_kw)
                duration = min(available / power, hours - elapsed)
                energy += duration * power
                solar += duration * min(power, solar_kw)
                elapsed += duration
                if elapsed >= hours:
                    break
        return energy, solar, elapsed


def _battery_curve(bands, soc, target, kwh_per_pct, peak_kw):
    """Fill unlearned ranges at rated power. Never increase a measured or configured limit."""
    steps = []
    cursor = soc
    for band in bands:
        if band.power_kw is None or band.power_kw <= 0 or band.samples < 4:
            continue
        low, high = max(cursor, band.start_pct), min(target, band.end_pct)
        if high <= low:
            continue
        if low > cursor:
            steps.append(((low - cursor) * kwh_per_pct, peak_kw))
        steps.append(((high - low) * kwh_per_pct, min(peak_kw, band.power_kw)))
        cursor = high
    if not steps:
        return None
    if cursor < target:
        steps.append(((target - cursor) * kwh_per_pct, peak_kw))
    return _ChargeCurve(tuple(steps))


def _adaptive_allocation(curve, ranked, strategy, durations, rates, surplus, kw_per_a, needed, min_a, avoid_unknown):
    """Rank by the selected strategy, then simulate the chosen intervals in time order."""

    def simulate(offers):
        charged = cost = unknown_grid = 0.0
        allocation = {}
        for ts, amps in offers:
            if charged >= needed - 1e-8:
                break
            energy, solar, elapsed = curve.deliver(charged, durations[ts], amps * kw_per_a, surplus[ts])
            buy, sell = rates[ts]
            cost += (energy - solar) * buy + solar * sell
            if ts in avoid_unknown:
                unknown_grid += energy - solar
            allocation[ts] = (energy, solar, amps, elapsed)
            charged += energy
        return max(0.0, needed - charged), (round(unknown_grid, 6), round(cost, 8)), allocation

    if strategy == PlanStrategy.IMMEDIATE:
        return simulate((row.slot_start, row.amps) for row in ranked)
    if strategy == PlanStrategy.CONTINUOUS:
        best = simulate((row.slot_start, row.amps) for row in ranked)
        if best[0] > 1e-8:
            return best
        for i in range(1, len(ranked)):
            trial = simulate((row.slot_start, row.amps) for row in ranked[i:])
            if trial[0] > 1e-8:
                # All later starts have even less time left.
                break
            if trial[1] < best[1]:
                best = trial
        return best

    def prefix(count, last_amps=None):
        offers = {}
        for i, row in enumerate(ranked[:count]):
            ts = row.slot_start
            amps = last_amps if i == count - 1 and last_amps else row.amps
            offers[ts] = max(offers.get(ts, 0), amps)
        return simulate(sorted(offers.items()))

    # Adding a candidate can only increase the energy achievable by the deadline.
    # Find the smallest feasible set, including marginal solar current blocks.
    low, high = 0, len(ranked)
    while low < high:
        mid = (low + high) // 2
        if prefix(mid)[0] > 1e-8:
            low = mid + 1
        else:
            high = mid
    best = prefix(high)
    if not high or best[0] > 1e-8:
        return best
    # An expensive early interval may only be needed in part. Preserve the full
    # offer when lowering it makes no difference to the car's accepted energy.
    marginal = ranked[high - 1]
    if marginal.slot_start == max(best[2]):
        return best
    for amps in range(min_a, marginal.amps):
        trial = prefix(high, amps)
        if trial[0] > 1e-8:
            continue
        if strategy == PlanStrategy.SOLAR:

            def score(result):
                return (-sum(row[1] for row in result[2].values()), result[1])

            if score(trial) < score(best):
                best = trial
        elif strategy == PlanStrategy.LATE:
            if trial[2][marginal.slot_start][0] < best[2][marginal.slot_start][0] - 1e-8:
                best = trial
        elif trial[1] < best[1]:
            best = trial
        break
    return best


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
    power_bands: list[PowerBand] | None = None,
    current_estimate: CurrentEstimate | None = None,
    recent_power_kw: float | None = None,
) -> ChargePlan:
    goal = resolve_active_goal(now_utc, settings)
    if goal is not None and goal.departure_utc > now_utc + timedelta(days=8):
        return ChargePlan(
            generated_at=now_utc, deadline_warning=True, message="Departure exceeds 8 days"
        )
    if goal is None:
        return ChargePlan(generated_at=now_utc, message="Departure planner disabled")

    def calculate(minutes: int) -> ChargePlan:
        return _build_plan(
            replace(goal, departure_margin_min=minutes), now_utc, settings, price_slots,
            session_kwh_charged, vehicle_soc_pct, active_phases, solar_forecast_w_by_slot,
            house_by_slot, current_limit_a, actual_surplus_w, calibrated, power_bands, current_estimate,
            recent_power_kw,
        )

    if not goal.auto_margin or goal.strategy != PlanStrategy.CHEAPEST:
        return calculate(goal.departure_margin_min)

    # Compare identical inputs on each replan. The budget applies to the remaining energy.
    base = calculate(0)
    base.auto_margin = True
    if base.target_kwh_remaining > 0 and not base.deadline_warning:
        for minutes in (60, 45, 30, 15):
            candidate = calculate(minutes)
            extra = round(candidate.estimated_cost - base.estimated_cost, 3)
            if extra <= 0.05 and not candidate.deadline_warning:
                candidate.auto_margin = True
                candidate.margin_extra_cost = max(0, extra)
                return candidate
    return base


def _build_plan(
    goal: _ResolvedGoal,
    now_utc: datetime,
    settings: AppSettings,
    price_slots: list[PriceSlot],
    session_kwh_charged: float,
    vehicle_soc_pct: float | None,
    active_phases: int,
    solar_forecast_w_by_slot: dict[datetime, float] | None,
    house_by_slot: dict[datetime, float] | None,
    current_limit_a: int | None,
    actual_surplus_w: float | None,
    calibrated: bool,
    power_bands: list[PowerBand] | None,
    current_estimate: CurrentEstimate | None,
    recent_power_kw: float | None,
) -> ChargePlan:
    smart = settings.smart
    vehicle = settings.get_active_vehicle()
    battery_capacity_kwh = vehicle.capacity_kwh or smart.vehicle_battery_kwh

    min_a, max_a = settings.current_limits_a()
    kw_per_a = settings.site.nominal_voltage_v * max(1, min(3, active_phases)) / 1000
    if vehicle.planning_power_kw or not vehicle.learn_max_current:
        current_estimate = None
    learned_kw = current_estimate.peak_kw if current_estimate else None
    configured_kw = peak_kw = settings.planning_peak_kw(active_phases, learned_kw)
    requested_finish = goal.departure_utc - timedelta(minutes=goal.departure_margin_min)

    if goal.target_type == PlannerTargetType.SOC:
        if vehicle_soc_pct is not None:
            delta_soc = max(0.0, goal.target_value - vehicle_soc_pct)
            target_kwh_total = (goal.target_value / 100.0) * battery_capacity_kwh
            battery_kwh_remaining = (delta_soc / 100.0) * battery_capacity_kwh
        else:
            return ChargePlan(
                generated_at=now_utc,
                departure_at=goal.departure_utc,
                source_plan_id=goal.source_plan_id,
                routine_changed=goal.routine_changed,
                charge_by=requested_finish,
                departure_margin_min=goal.departure_margin_min,
                strategy=goal.strategy,
                target_type=goal.target_type,
                target_value=goal.target_value,
                deadline_warning=True,
                message="Vehicle battery level unavailable. Select a kWh goal.",
            )
    elif goal.target_type == PlannerTargetType.HOURS:
        # Hours of charging at full power, expressed as battery-side energy.
        target_kwh_total = goal.target_value * peak_kw * smart.charging_efficiency
        battery_kwh_remaining = max(
            0.0, target_kwh_total - session_kwh_charged * smart.charging_efficiency
        )
    else:
        target_kwh_total = goal.target_value
        battery_kwh_remaining = max(
            0.0, target_kwh_total - session_kwh_charged * smart.charging_efficiency
        )

    precond_active = goal.preheating_at(now_utc)

    if battery_kwh_remaining <= 0.001:
        return ChargePlan(
            generated_at=now_utc,
            departure_at=goal.departure_utc,
            charge_by=requested_finish,
            departure_margin_min=goal.departure_margin_min,
            source_plan_id=goal.source_plan_id,
            routine_changed=goal.routine_changed,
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
    # Protect a tight departure without projecting a brief household load over
    # an entire night. Full slots still request the configured maximum current.
    if (recent_power_kw is not None and 0 < recent_power_kw < configured_kw
            and goal.target_type != PlannerTargetType.HOURS and not precond_active):
        time_needed = timedelta(hours=total_kwh_needed / recent_power_kw)
        if requested_finish - now_utc <= time_needed + CATCHUP_SLACK:
            peak_kw = recent_power_kw

    start = floor_to_slot(now_utc)
    step = timedelta(minutes=SLOT_MINUTES)
    # Only historical replays supply saved power bands.
    learned = None
    if goal.target_type == PlannerTargetType.SOC and power_bands:
        learned = _battery_curve(
            power_bands,
            vehicle_soc_pct,
            goal.target_value,
            battery_capacity_kwh / 100 / smart.charging_efficiency,
            peak_kw,
        )
    curve = learned or _ChargeCurve(((total_kwh_needed, peak_kw),))
    acceptance_kw = max(rate for _, rate in curve.steps)
    first_limit = max_a if current_limit_a is None else min(max_a, current_limit_a)
    first_limit = first_limit if first_limit >= min_a else 0
    charge_by = goal.departure_utc
    if goal.departure_margin_min:
        # A margin is spare time. Use as much as necessary to avoid missing the actual goal.
        first_hours = (start + step - now_utc).total_seconds() / 3600
        gained, _, elapsed = curve.deliver(0, first_hours, first_limit * kw_per_a)
        if gained < total_kwh_needed - 1e-8:
            elapsed = first_hours + curve.time_needed(gained, peak_kw)
        earliest = now_utc + timedelta(hours=min(8 * 24, elapsed))
        charge_by = min(goal.departure_utc, max(requested_finish, earliest))
    prices = {floor_to_slot(p.slot_start): p for p in price_slots if p.slot_end > now_utc and p.source != "estimate"}
    outlook = None
    ranking_rates = {}
    avoid_unknown = set()
    forecast = solar_forecast_w_by_slot or {}
    house = house_by_slot or {}
    durations = {}
    rates = {}
    surplus = {}
    limits = {}
    effective = {}
    candidates = []
    cursor = start
    while cursor < charge_by:
        hours = (min(cursor + step, charge_by) - max(cursor, now_utc)).total_seconds() / 3600
        durations[cursor] = hours
        price = prices.get(cursor)
        reserve = 0.0
        if price is None:
            if outlook is None:
                outlook = PriceForecast(now_utc, price_slots, settings)
            price, uncertainty = outlook.estimate(cursor)
            if smart.missing_price_policy == "known_first":
                avoid_unknown.add(cursor)
            elif smart.missing_price_policy == "balanced":
                reserve = uncertainty
        buy, sell = price.total_price_c_kwh, price.feedin_price_c_kwh
        rates[cursor] = (buy, sell)
        # Only the grid share carries the reserve. Never include it in displayed prices or costs.
        ranking_rates[cursor] = (buy + reserve, sell)
        pv = (
            forecast.get(cursor, 0) * (1 if calibrated else smart.solar_forecast_confidence)
            if smart.solar_forecast_enabled
            else 0
        )
        extra = (pv - house.get(cursor, smart.expected_house_baseload_w)) / 1000
        if cursor == start and actual_surplus_w is not None:
            extra = actual_surplus_w / 1000
        limit = first_limit if cursor == start else max_a
        limit = limit if limit >= min_a else 0
        limits[cursor] = limit
        peak = min(limit * kw_per_a, acceptance_kw)
        solar = surplus[cursor] = max(0, min(peak, extra))
        effective[cursor] = round(buy - (buy - sell) * solar / peak, 3) if peak else buy
        # The first block includes the minimum legal current. Rank subsequent amps by marginal cost.
        if limit:
            base = min(limit, max(min_a, math.floor(solar / kw_per_a + 1e-8)))
            split = goal.strategy == PlanStrategy.SOLAR or (
                goal.strategy == PlanStrategy.CHEAPEST and sell < buy + reserve
            )
            if not split or not solar:
                base = limit
            for low, high in ((0, base), (base, min(limit, base + 1)), (min(limit, base + 1), limit)):
                if high <= low:
                    continue
                power = min(peak, high * kw_per_a) - low * kw_per_a
                if power < 1e-8:
                    continue
                solar_kw = min(power, max(0, solar - low * kw_per_a))
                cost = buy + reserve + (sell - buy - reserve) * solar_kw / power
                candidates.append(
                    _GridCandidate(
                        cursor,
                        round(cost, 6),
                        power * hours,
                        cursor in prices,
                        round(solar_kw / power, 6),
                        limit if high * kw_per_a >= peak else high,
                    )
                )
        cursor += step

    def fill(rows):
        left = total_kwh_needed
        allocation = {}
        cost = unknown_grid = 0.0
        for row in rows:
            if left < 1e-8:
                break
            take = min(row.capacity_kwh, left)
            allocation[row.slot_start] = allocation.get(row.slot_start, 0) + take
            if row.slot_start in avoid_unknown:
                unknown_grid += take * (1 - row.solar_share)
            cost += take * row.effective_price_c_kwh
            left -= take
        return left, (round(unknown_grid, 6), cost), allocation

    if goal.strategy == PlanStrategy.LATE:
        candidates.reverse()
    elif goal.strategy in (PlanStrategy.CHEAPEST, PlanStrategy.SOLAR):
        candidates.sort(
            key=lambda c: (
                -c.solar_share if goal.strategy == PlanStrategy.SOLAR else 0,
                (1 - c.solar_share) if c.slot_start in avoid_unknown else 0,
                c.effective_price_c_kwh,
                not c.is_known,
                c.slot_start,
            )
        )

    if learned is not None:
        remaining, _, simulated = _adaptive_allocation(
            curve,
            candidates,
            goal.strategy,
            durations,
            ranking_rates,
            surplus,
            kw_per_a,
            total_kwh_needed,
            min_a,
            avoid_unknown,
        )
        allocation = {ts: result[0] for ts, result in simulated.items()}
    elif goal.strategy == PlanStrategy.CONTINUOUS:
        remaining, _, allocation = min(
            (fill(candidates[i:]) for i in range(len(candidates) or 1)),
            key=lambda result: (round(result[0], 6), result[1]),
        )
    else:
        remaining, _, allocation = fill(candidates)

    amps = {}
    solar_energy_by_slot = {}
    cost_c = 0.0
    grid_cost_c = 0.0
    estimated_grid = 0.0
    grid_slots = []
    for ts, energy in sorted(allocation.items()):
        if learned is not None:
            _, solar_energy, amps[ts], _ = simulated[ts]
        else:
            required = max(min_a, math.ceil(energy / (durations[ts] * kw_per_a) - 1e-8))
            # A full interval assumes the charger can offer all available amps, even
            # when the vehicle typically draws less. Only trim partial allocations.
            full = energy >= peak_kw * durations[ts] - 1e-8
            amps[ts] = (
                limits[ts] if full or goal.strategy == PlanStrategy.IMMEDIATE else min(limits[ts], required)
            )
            power = min(peak_kw, amps[ts] * kw_per_a)
            solar_energy = energy * min(1, surplus[ts] / power)
        if energy - solar_energy > 1e-6:
            grid_slots.append(ts)
        if solar_energy > 0:
            solar_energy_by_slot[ts] = solar_energy
        buy, sell = rates[ts]
        if ts not in prices:
            estimated_grid += energy - solar_energy
        grid_cost_c += (energy - solar_energy) * buy
        cost_c += solar_energy * sell
    solar_kwh = sum(solar_energy_by_slot.values())
    cost_c += grid_cost_c
    # Walk the acceptance curve backwards to find the last feasible start.
    backwards = _ChargeCurve(tuple(reversed(curve.steps)))
    latest = charge_by
    charged = 0.0
    for ts in reversed(durations):
        take, _, elapsed = backwards.deliver(charged, durations[ts], limits[ts] * kw_per_a)
        charged += take
        if charged >= total_kwh_needed - 1e-8:
            latest -= timedelta(hours=elapsed)
            break
        latest -= timedelta(hours=durations[ts])
    else:
        latest = now_utc - timedelta(hours=min(192, backwards.time_needed(charged, peak_kw)))
    unknown = any(ts not in prices for ts in durations)
    warning = remaining > 0.01
    message = f"Short by {remaining:.2f} kWh" if warning else f"{len(amps)} charging intervals"
    if unknown:
        message += " · provisional prices"
    immediate = 0.0
    baseline = 0.0
    for ts, hours in durations.items():
        take, solar_now, _ = curve.deliver(immediate, hours, limits[ts] * kw_per_a, surplus[ts])
        buy, sell = rates[ts]
        baseline += (take - solar_now) * buy + solar_now * sell
        immediate += take
        if immediate >= total_kwh_needed - 1e-8:
            break
    finish = None
    if amps:
        last = max(amps)
        finish = min(charge_by, last + step)
        if learned is not None or goal.strategy == PlanStrategy.IMMEDIATE:
            hours = (
                simulated[last][3] if learned is not None
                else allocation[last] / min(peak_kw, amps[last] * kw_per_a)
            )
            finish = max(now_utc, last) + timedelta(hours=hours)
    future = [prices.get(start + i * step) for i in range(1, 13)]
    return ChargePlan(
        generated_at=now_utc,
        power_range_kw=settings.power_range_kw(active_phases),
        configured_power_kw=configured_kw,
        recent_power_kw=peak_kw if peak_kw < configured_kw else None,
        power_source="learned" if learned_kw else "manual" if vehicle.planning_power_kw else "rated",
        next_three_hours_c_kwh=(
            sum(p.total_price_c_kwh for p in future) / len(future) if all(future) else None
        ),
        departure_at=goal.departure_utc,
        charge_by=charge_by,
        departure_margin_min=goal.departure_margin_min,
        margin_reduced=charge_by > requested_finish,
        learned_power_used=learned is not None or learned_kw is not None,
        learned_current_a=current_estimate.peak_a if current_estimate else None,
        source_plan_id=goal.source_plan_id,
        routine_changed=goal.routine_changed,
        strategy=goal.strategy,
        target_type=goal.target_type,
        target_value=goal.target_value,
        target_kwh_total=round(target_kwh_total, 2),
        target_kwh_remaining=round(battery_kwh_remaining, 3),
        expected_solar_kwh=round(solar_kwh, 3),
        grid_kwh=round(sum(allocation.values()) - solar_kwh, 3),
        amps_by_slot=amps,
        energy_by_slot=allocation,
        solar_energy_by_slot=solar_energy_by_slot,
        latest_start=latest,
        shortfall_kwh=round(remaining, 3),
        slots_required=len(grid_slots),
        selected_slot_starts=grid_slots,
        effective_price_by_slot=effective,
        is_current_slot_planned=start in amps,
        next_planned_start=max(now_utc, min(amps)) if amps else None,
        estimated_finish_at=finish,
        estimated_cost=round(cost_c / 100, 3),
        estimated_grid_cost=round(grid_cost_c / 100, 3),
        estimated_savings=round((baseline - cost_c) / 100, 3),
        deadline_warning=warning,
        awaiting_tomorrow_prices=unknown,
        known_grid_kwh=round(max(0, sum(allocation.values()) - solar_kwh - estimated_grid), 3),
        estimated_grid_kwh=round(estimated_grid, 3),
        precondition_min=goal.precondition_min,
        preconditioning_active=precond_active,
        message=message,
    )
