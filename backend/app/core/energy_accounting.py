from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from app.core.models import PriceSlot
from app.core.planner import SLOT_HOURS, SLOT_MINUTES, floor_to_slot


@dataclass(frozen=True)
class EnergyAttribution:
    ev_kwh: float
    solar_kwh: float
    grid_kwh: float
    cost: float


def attribute_energy_sample(
    ev_kwh_delta: float,
    solar_power_w: float,
    house_non_ev_power_w: float,
    ev_power_w: float,
    total_price_c_kwh: float,
) -> EnergyAttribution:
    """
    Split an EV energy increment into solar-sourced vs. grid-sourced kWh and compute cost.

    Excess solar available to the EV is max(0, solar_power_w - house_non_ev_power_w).
    Solar energy is priced at 0 c/kWh (self-consumption); grid energy is priced at total_price_c_kwh.
    """
    if ev_kwh_delta <= 0:
        return EnergyAttribution(ev_kwh=0.0, solar_kwh=0.0, grid_kwh=0.0, cost=0.0)

    solar_excess_w = max(0.0, solar_power_w - max(0.0, house_non_ev_power_w))
    if ev_power_w > 1.0:
        solar_ratio = min(1.0, solar_excess_w / ev_power_w)
    else:
        solar_ratio = 0.0

    solar_kwh = ev_kwh_delta * solar_ratio
    grid_kwh = max(0.0, ev_kwh_delta - solar_kwh)
    cost = (grid_kwh * total_price_c_kwh) / 100.0
    return EnergyAttribution(
        ev_kwh=ev_kwh_delta,
        solar_kwh=solar_kwh,
        grid_kwh=grid_kwh,
        cost=cost,
    )


def compute_immediate_baseline_cost(
    started_at: datetime,
    total_kwh: float,
    max_charge_kw: float,
    price_slots: list[PriceSlot],
    fallback_price_c_kwh: float,
) -> float:
    """
    Estimate what this session would have cost if the EV had charged immediately from the grid
    at max_charge_kw starting at plug-in time (started_at).
    """
    if total_kwh <= 0 or max_charge_kw <= 0:
        return 0.0

    slot_lookup = {floor_to_slot(s.slot_start): s.total_price_c_kwh for s in price_slots}
    remaining = total_kwh
    cursor = floor_to_slot(started_at)
    # Account for partial first 15-min slot
    slot_end = cursor + timedelta(minutes=SLOT_MINUTES)
    first_fraction = max(0.0, min(1.0, (slot_end - started_at).total_seconds() / (SLOT_MINUTES * 60)))

    total_cents = 0.0
    is_first = True
    guard_iterations = 0
    while remaining > 1e-6 and guard_iterations < 4 * 24 * 7:
        fraction = first_fraction if is_first else 1.0
        is_first = False
        slot_capacity_kwh = max_charge_kw * SLOT_HOURS * fraction
        energy_here = min(remaining, slot_capacity_kwh)
        price_c = slot_lookup.get(cursor, fallback_price_c_kwh)
        total_cents += energy_here * price_c
        remaining -= energy_here
        cursor += timedelta(minutes=SLOT_MINUTES)
        guard_iterations += 1

    return round(total_cents / 100.0, 4)
