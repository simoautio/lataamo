from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.core.energy_accounting import (
    attribute_energy_sample,
    compute_immediate_baseline_cost,
)
from app.core.models import PriceSlot


def test_solar_vs_grid_attribution() -> None:
    # Solar = 6000W, House = 2000W -> 4000W excess solar. EV drawing 8000W -> 50% solar, 50% grid.
    res = attribute_energy_sample(
        ev_kwh_delta=2.0,
        solar_power_w=6000.0,
        house_non_ev_power_w=2000.0,
        ev_power_w=8000.0,
        total_price_c_kwh=10.0,
    )
    assert abs(res.solar_kwh - 1.0) < 1e-6
    assert abs(res.grid_kwh - 1.0) < 1e-6
    assert abs(res.cost - 0.10) < 1e-6  # 1 kWh grid * 10 c/kWh = 0.10 EUR


def test_immediate_baseline_cost_savings() -> None:
    start = datetime(2026, 12, 12, 17, 0, tzinfo=UTC)
    # 17:00-18:00 expensive (25 c/kWh), 02:00-03:00 cheap (5 c/kWh)
    slots = [
        PriceSlot(
            slot_start=start + timedelta(minutes=15 * i),
            slot_end=start + timedelta(minutes=15 * (i + 1)),
            spot_price_c_kwh=20.0,
            fees_c_kwh=5.0,
            total_price_c_kwh=25.0,
        )
        for i in range(4)
    ]
    # 11 kWh charged immediately at 11 kW takes 1 hour -> 11 * 0.25 = 2.75 EUR
    baseline = compute_immediate_baseline_cost(
        started_at=start,
        total_kwh=11.0,
        max_charge_kw=11.0,
        price_slots=slots,
        fallback_price_c_kwh=10.0,
    )
    assert abs(baseline - 2.75) < 1e-3
