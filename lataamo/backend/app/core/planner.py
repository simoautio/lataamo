from __future__ import annotations

import math
from dataclasses import dataclass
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


@dataclass(frozen=True)
class _GridCandidate:
    slot_start: datetime
    effective_price_c_kwh: float
    grid_price_c_kwh: float
    capacity_kwh: float
    is_known: bool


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


def compute_effective_slot_price(
    grid_price_c_kwh: float,
    predicted_solar_w: float,
    charge_power_kw: float,
    settings: AppSettings,
) -> tuple[float, float]:
    """
    Compute (effective_blended_price_c_kwh, net_solar_surplus_kw) for a single 15-min slot.
    Subtracting expected daytime house baseload and scaling by forecast confidence gives
    realistic net solar surplus available to the EV.
    """
    if not settings.smart.solar_forecast_enabled or predicted_solar_w <= 0 or charge_power_kw <= 0:
        return round(grid_price_c_kwh, 3), 0.0

    adjusted_w = predicted_solar_w * settings.smart.solar_forecast_confidence
    surplus_w = max(0.0, adjusted_w - settings.smart.expected_house_baseload_w)
    surplus_kw = min(surplus_w / 1000.0, charge_power_kw)
    if surplus_kw <= 0:
        return round(grid_price_c_kwh, 3), 0.0

    # Grid fraction needed when charging at full power during this slot
    grid_fraction = max(0.0, (charge_power_kw - surplus_kw) / charge_power_kw)
    effective_c = grid_price_c_kwh * grid_fraction
    return round(effective_c, 3), surplus_kw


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
    Compute the lowest-cost 15-minute charging schedule before departure, combining:
    - Spot + transfer electricity prices (today & tomorrow)
    - Predicted solar output (Solcast / Forecast.Solar / Open-Meteo):
      * Tranche 1 (Free PV): Slots where net predicted solar surplus >= min EV power (6A)
        harvest free 0 c/kWh energy automatically and reduce grid kWh needed.
      * Tranche 2 (Blended Grid/Partial-Solar): Remaining required kWh is scheduled in the
        lowest effective-cost slots, where partial solar (< 6A) lowers a slot's blended
        per-kWh cost (`grid_price * (1 - solar_surplus / charge_power)`).
    - Missing tomorrow spot prices heuristic (avoids burning expensive afternoon slots early).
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

    # 1. Determine required battery energy and total grid-equivalent energy
    if smart.planner_target_type == PlannerTargetType.SOC:
        if vehicle_soc_pct is not None:
            delta_soc = max(0.0, smart.planner_target_value - vehicle_soc_pct)
            target_kwh_total = (smart.planner_target_value / 100.0) * smart.vehicle_battery_kwh
            battery_kwh_remaining = (delta_soc / 100.0) * smart.vehicle_battery_kwh
        else:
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

    total_kwh_needed = battery_kwh_remaining / smart.charging_efficiency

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
    min_ev_kw = (settings.charger.min_current_a * settings.site.nominal_voltage_v * phases) / 1000.0
    kwh_per_slot = charge_power_kw * SLOT_HOURS

    # 3. Build 15-min timeline from current slot up to departure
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
    while cursor < departure_utc:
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
            # Tranche 1: Free PV-only charging harvests `surplus_kw` automatically
            free_kwh_here = min(surplus_kw, charge_power_kw) * SLOT_HOURS
            expected_free_solar_kwh += free_kwh_here
            # Tranche 2: Optional top-up grid capacity in this slot at full grid_price_c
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
            # Tranche 2: Sub-threshold solar (< 6A) or night slot.
            # Charging here captures `surplus_kw` for free -> blended_price_c!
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

    # 4. Deduct expected free PV-only energy before scheduling grid slots
    usable_free_solar_kwh = min(total_kwh_needed, expected_free_solar_kwh)
    net_kwh_to_schedule = max(0.0, total_kwh_needed - usable_free_solar_kwh)

    if net_kwh_to_schedule <= 0.05:
        return ChargePlan(
            generated_at=now_utc,
            departure_at=departure_utc,
            target_kwh_total=round(target_kwh_total, 2),
            target_kwh_remaining=round(battery_kwh_remaining, 2),
            expected_solar_kwh=round(usable_free_solar_kwh, 2),
            slots_required=0,
            effective_price_by_slot=effective_price_map,
            awaiting_tomorrow_prices=awaiting_tomorrow,
            message=f"Predicted solar surplus ({usable_free_solar_kwh:.1f} kWh) covers target",
        )

    # 5. Select lowest effective-cost slots until remaining energy is covered
    ranked = sorted(candidates, key=lambda c: (c.effective_price_c_kwh, c.slot_start))
    chosen: list[_GridCandidate] = []
    remaining = net_kwh_to_schedule
    est_cost_cents = 0.0
    for cand in ranked:
        if remaining <= 1e-6:
            break
        chosen.append(cand)
        energy_here = min(cand.capacity_kwh, remaining)
        est_cost_cents += energy_here * cand.effective_price_c_kwh
        remaining = max(0.0, remaining - energy_here)

    deadline_warning = remaining > 0.1
    chosen.sort(key=lambda c: c.slot_start)

    selected_starts = [c.slot_start for c in chosen]
    is_current_planned = current_slot_start in selected_starts
    future_planned = [s for s in selected_starts if s >= current_slot_start]
    next_planned_start = future_planned[0] if future_planned else None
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
        departure_at=departure_utc,
        target_kwh_total=round(target_kwh_total, 2),
        target_kwh_remaining=round(battery_kwh_remaining, 2),
        expected_solar_kwh=round(usable_free_solar_kwh, 2),
        slots_required=slots_required,
        selected_slot_starts=selected_starts,
        effective_price_by_slot=effective_price_map,
        is_current_slot_planned=is_current_planned,
        next_planned_start=next_planned_start,
        estimated_cost=round(est_cost_cents / 100.0, 3),
        deadline_warning=deadline_warning,
        awaiting_tomorrow_prices=awaiting_tomorrow,
        message=msg,
    )
