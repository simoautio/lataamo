from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.core.models import AppSettings, PlannerTargetType, PriceSlot
from app.core.planner import compute_charge_plan


def _make_slots(start_utc: datetime, prices_c: list[float]) -> list[PriceSlot]:
    slots: list[PriceSlot] = []
    for idx, price in enumerate(prices_c):
        st = start_utc + timedelta(minutes=15 * idx)
        slots.append(
            PriceSlot(
                slot_start=st,
                slot_end=st + timedelta(minutes=15),
                spot_price_c_kwh=price - 4.0,
                fees_c_kwh=4.0,
                total_price_c_kwh=price,
            )
        )
    return slots


def test_planner_picks_strictly_cheapest_slots_across_midnight() -> None:
    # 22:00 UTC to 05:00 UTC (7 hours = 28 slots of 15 min)
    now = datetime(2026, 12, 12, 22, 0, tzinfo=UTC)
    # Expensive 22-24 (20c), very cheap 01-03 (2c), medium 03-05 (10c)
    prices = [20.0] * 8 + [12.0] * 4 + [2.0] * 8 + [10.0] * 8
    slots = _make_slots(now, prices)

    settings = AppSettings()
    settings.site.timezone = "UTC"
    settings.charger.max_current_a = 16
    settings.charger.default_phases = 3
    settings.site.nominal_voltage_v = 230.0
    settings.smart.planner_enabled = True
    settings.smart.planner_target_type = PlannerTargetType.KWH
    settings.smart.planner_target_value = 20.0  # ~22.22 kWh grid at 90% eff -> 9 slots at 11.04 kW (2.76 kWh/slot)
    settings.smart.planner_departure_time = "05:00"
    settings.smart.charging_efficiency = 0.90

    plan = compute_charge_plan(
        now_utc=now,
        settings=settings,
        price_slots=slots,
        session_kwh_charged=0.0,
        vehicle_soc_pct=None,
        active_phases=3,
    )

    assert plan.slots_required == 9
    assert plan.is_current_slot_planned is False
    # All 8 cheapest 2c slots (01:00..02:45) must be picked + 1 slot from 03:00 (10c)
    picked_hours = [s.hour for s in plan.selected_slot_starts]
    assert picked_hours.count(1) == 4
    assert picked_hours.count(2) == 4
    assert picked_hours.count(3) == 1
    assert plan.deadline_warning is False


def test_planner_does_not_burn_expensive_afternoon_when_tomorrow_prices_missing() -> None:
    # 11:00 UTC today; departure tomorrow 06:00 UTC; only today's slots up to 23:00 known (expensive 18c)
    now = datetime(2026, 12, 12, 11, 0, tzinfo=UTC)
    slots = _make_slots(now, [18.0] * 48)  # 12 hours of expensive slots

    settings = AppSettings()
    settings.site.timezone = "UTC"
    settings.tariff.fallback_night_price_c = 5.0
    settings.smart.planner_enabled = True
    settings.smart.planner_target_type = PlannerTargetType.KWH
    settings.smart.planner_target_value = 15.0
    settings.smart.planner_departure_time = "06:00"

    plan = compute_charge_plan(
        now_utc=now,
        settings=settings,
        price_slots=slots,
        session_kwh_charged=0.0,
        vehicle_soc_pct=None,
        active_phases=3,
    )

    assert plan.awaiting_tomorrow_prices is True
    assert plan.is_current_slot_planned is False


def test_planner_soc_target_and_deadline_warning() -> None:
    now = datetime(2026, 12, 12, 5, 30, tzinfo=UTC)
    slots = _make_slots(now, [10.0] * 4)  # Only 1 hour left until 06:30

    settings = AppSettings()
    settings.site.timezone = "UTC"
    settings.smart.planner_enabled = True
    settings.smart.planner_target_type = PlannerTargetType.SOC
    settings.smart.planner_target_value = 80.0
    settings.smart.vehicle_battery_kwh = 60.0
    settings.smart.planner_departure_time = "06:30"

    # Needs 50% of 60 kWh = 30 kWh (> 11 kWh possible in 1 hour)
    plan = compute_charge_plan(
        now_utc=now,
        settings=settings,
        price_slots=slots,
        session_kwh_charged=0.0,
        vehicle_soc_pct=30.0,
        active_phases=3,
    )
    assert plan.deadline_warning is True
    assert plan.is_current_slot_planned is True
    assert len(plan.selected_slot_starts) == 4
