from __future__ import annotations

import math
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from app.core.models import (
    AppSettings,
    ChargePlan,
    PlannerTargetType,
    PriceSlot,
)

SLOT_MINUTES = 15
SLOT_HOURS = SLOT_MINUTES / 60.0


def floor_to_slot(dt: datetime) -> datetime:
    dt_utc = dt.astimezone(UTC)
    minute = (dt_utc.minute // SLOT_MINUTES) * SLOT_MINUTES
    return dt_utc.replace(minute=minute, second=0, microsecond=0)


def resolve_departure_time(departure_str: str, now_utc: datetime, tz_name: str) -> datetime:
    """Resolve either an ISO-8601 timestamp or an HH:MM local time into the next UTC departure."""
    tz = ZoneInfo(tz_name)
    text = departure_str.strip()
    if "T" in text or "-" in text:
        parsed = datetime.fromisoformat(text)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=tz)
        return parsed.astimezone(UTC)

    # Parse HH:MM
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


def compute_charge_plan(
    now_utc: datetime,
    settings: AppSettings,
    price_slots: list[PriceSlot],
    session_kwh_charged: float,
    vehicle_soc_pct: float | None,
    active_phases: int,
    solar_forecast_w_by_slot: dict[datetime, float] | None = None,
) -> ChargePlan:
    """
    Compute the lowest-cost 15-minute charging slots before departure.

    Handles:
    - Target kWh or target SoC (%)
    - Charging efficiency losses
    - Optional expected solar surplus deduction
    - Missing tomorrow spot prices (prices unknown future slots with fallback estimate so
      expensive afternoon slots are not selected prematurely unless forced by deadline)
    """
    smart = settings.smart
    if not smart.planner_enabled:
        return ChargePlan(generated_at=now_utc, message="Departure planner disabled")

    departure_utc = resolve_departure_time(
        smart.planner_departure_time, now_utc, settings.site.timezone
    )
    if departure_utc <= now_utc:
        return ChargePlan(
            generated_at=now_utc,
            departure_at=departure_utc,
            message="Departure time already reached",
        )

    # 1. Determine required battery energy and grid energy
    if smart.planner_target_type == PlannerTargetType.SOC:
        if vehicle_soc_pct is not None:
            delta_soc = max(0.0, smart.planner_target_value - vehicle_soc_pct)
            target_kwh_total = (smart.planner_target_value / 100.0) * smart.vehicle_battery_kwh
            battery_kwh_remaining = (delta_soc / 100.0) * smart.vehicle_battery_kwh
        else:
            # Fallback if vehicle SoC sensor unavailable: treat target_value % of battery minus session kWh
            target_kwh_total = (smart.planner_target_value / 100.0) * smart.vehicle_battery_kwh
            battery_kwh_remaining = max(0.0, target_kwh_total - session_kwh_charged)
    else:
        target_kwh_total = smart.planner_target_value
        battery_kwh_remaining = max(0.0, target_kwh_total - session_kwh_charged)

    if battery_kwh_remaining <= 0.05:
        return ChargePlan(
            generated_at=now_utc,
            departure_at=departure_utc,
            target_kwh_total=round(target_kwh_total, 2),
            target_kwh_remaining=0.0,
            slots_required=0,
            message="Target already reached",
        )

    grid_kwh_needed = battery_kwh_remaining / smart.charging_efficiency

    # 2. Nominal charge power (capped by charger max and safe fuse rating)
    safe_amps = min(
        settings.charger.max_current_a,
        max(
            settings.charger.min_current_a,
            int(settings.site.main_fuse_a * settings.site.fuse_safety_margin),
        ),
    )
    phases = max(1, min(3, active_phases or settings.charger.default_phases))
    charge_power_kw = (safe_amps * settings.site.nominal_voltage_v * phases) / 1000.0
    kwh_per_slot = charge_power_kw * SLOT_HOURS

    # 3. Build complete 15-min slot timeline from current slot up to departure
    current_slot_start = floor_to_slot(now_utc)
    slot_lookup: dict[datetime, PriceSlot] = {
        floor_to_slot(s.slot_start): s for s in price_slots
    }

    # Estimate price for unknown future slots (e.g., tomorrow before ~14:00 Nord Pool publish)
    known_prices = [s.total_price_c_kwh for s in price_slots if s.slot_start >= current_slot_start]
    if known_prices:
        sorted_known = sorted(known_prices)
        q25 = sorted_known[max(0, len(sorted_known) // 4 - 1)]
        unknown_slot_price = min(settings.tariff.fallback_night_price_c, q25)
    else:
        unknown_slot_price = settings.tariff.fallback_night_price_c

    candidates: list[tuple[datetime, float, bool]] = []  # (slot_start, effective_price, is_known)
    solar_forecast = solar_forecast_w_by_slot or {}
    expected_solar_kwh = 0.0
    awaiting_tomorrow = False

    cursor = current_slot_start
    while cursor < departure_utc:
        known = slot_lookup.get(cursor)
        # Optional solar surplus deduction (only if forecast exceeds min charging power)
        min_ev_w = settings.charger.min_current_a * settings.site.nominal_voltage_v * phases
        fc_w = solar_forecast.get(cursor, 0.0)
        if fc_w >= min_ev_w:
            expected_solar_kwh += min(fc_w / 1000.0, charge_power_kw) * SLOT_HOURS

        if known is not None:
            candidates.append((cursor, known.total_price_c_kwh, True))
        else:
            awaiting_tomorrow = True
            candidates.append((cursor, unknown_slot_price, False))
        cursor += timedelta(minutes=SLOT_MINUTES)

    # Subtract expected solar surplus from grid energy needed (conservative 80% factor)
    net_grid_kwh_needed = max(0.0, grid_kwh_needed - expected_solar_kwh * 0.8)
    slots_required = int(math.ceil(net_grid_kwh_needed / kwh_per_slot)) if net_grid_kwh_needed > 0 else 0

    if slots_required == 0:
        return ChargePlan(
            generated_at=now_utc,
            departure_at=departure_utc,
            target_kwh_total=round(target_kwh_total, 2),
            target_kwh_remaining=round(battery_kwh_remaining, 2),
            slots_required=0,
            awaiting_tomorrow_prices=awaiting_tomorrow,
            message="Expected solar surplus covers target",
        )

    deadline_warning = slots_required > len(candidates)
    effective_slots_to_pick = min(slots_required, len(candidates))

    # 4. Pick cheapest slots (tie-break earlier slot_start for completion buffer)
    ranked = sorted(candidates, key=lambda item: (item[1], item[0]))
    chosen = sorted(ranked[:effective_slots_to_pick], key=lambda item: item[0])

    # Only publish known slots + current slot if forced by deadline into selected_slot_starts
    selected_starts = [slot_start for slot_start, _, _ in chosen]
    is_current_planned = current_slot_start in selected_starts

    future_planned = [s for s in selected_starts if s >= current_slot_start]
    next_planned_start = future_planned[0] if future_planned else None

    # Estimated cost in currency units (c/kWh * kWh / 100)
    remaining_for_cost = net_grid_kwh_needed
    est_cost_cents = 0.0
    for _, price_c, _ in chosen:
        slot_energy = min(kwh_per_slot, remaining_for_cost)
        est_cost_cents += slot_energy * price_c
        remaining_for_cost = max(0.0, remaining_for_cost - slot_energy)

    msg = f"Scheduled {len(selected_starts)} slots ({net_grid_kwh_needed:.1f} kWh needed)"
    if deadline_warning:
        msg = f"Deadline tight: need {slots_required} slots, only {len(candidates)} left"
    elif awaiting_tomorrow:
        msg += " (awaiting tomorrow's spot prices)"

    return ChargePlan(
        generated_at=now_utc,
        departure_at=departure_utc,
        target_kwh_total=round(target_kwh_total, 2),
        target_kwh_remaining=round(battery_kwh_remaining, 2),
        slots_required=slots_required,
        selected_slot_starts=selected_starts,
        is_current_slot_planned=is_current_planned,
        next_planned_start=next_planned_start,
        estimated_cost=round(est_cost_cents / 100.0, 3),
        deadline_warning=deadline_warning,
        awaiting_tomorrow_prices=awaiting_tomorrow,
        message=msg,
    )
