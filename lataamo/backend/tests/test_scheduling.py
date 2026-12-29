from datetime import UTC, datetime, timedelta

import pytest

from app.core.models import (
    AppSettings,
    PlannerTargetType,
    PlanStrategy,
    PowerBand,
    RepeatingPlan,
)
from app.core.planner import compute_charge_plan
from tests.test_planner import _make_slots

NOW = datetime(2026, 12, 14, 6, 0, tzinfo=UTC)  # Monday
BANDS = [
    PowerBand(start_pct=0, end_pct=70, samples=0),
    PowerBand(start_pct=70, end_pct=90, samples=6, power_kw=8),
    PowerBand(start_pct=90, end_pct=100, samples=8, power_kw=4),
]


def config():
    cfg = AppSettings()
    cfg.site.timezone = "UTC"
    cfg.smart.planner_enabled = True
    cfg.smart.planner_target_type = PlannerTargetType.SOC
    cfg.smart.planner_target_value = 100
    cfg.smart.planner_departure_time = "09:00"
    cfg.smart.charging_efficiency = 1
    cfg.get_active_vehicle().capacity_kwh = 60
    return cfg


def plan(cfg, now=NOW, soc=80, **kwargs):
    prices = _make_slots(NOW, [15, 8, 21, 12, 5, 23, 3, 9, 6, 2, 1, 1])
    return compute_charge_plan(now, cfg, prices, 0, soc, 3, **kwargs)


@pytest.mark.parametrize("strategy", list(PlanStrategy))
def test_learned_rates_apply_in_battery_order_even_when_prices_are_out_of_order(strategy):
    cfg = config()
    cfg.smart.planner_strategy = strategy
    cfg.smart.planner_departure_margin_min = 30
    result = plan(cfg, power_bands=BANDS)
    assert result.learned_power_used
    assert result.departure_at == NOW.replace(hour=9)
    assert result.charge_by == NOW.replace(hour=8, minute=30)
    assert result.estimated_finish_at <= result.charge_by
    assert result.latest_start == NOW.replace(minute=15)
    assert not result.deadline_warning
    assert list(result.energy_by_slot.values()) == pytest.approx([2] * 3 + [1] * 6)
    assert all(a == 16 for a in result.amps_by_slot.values())
    if strategy == PlanStrategy.IMMEDIATE:
        assert result.estimated_savings == 0
    if strategy == PlanStrategy.CHEAPEST:
        assert NOW.replace(hour=7, minute=15) not in result.amps_by_slot


def test_partial_band_crossing_with_solar_and_current_limit():
    cfg = config()
    cfg.smart.planner_strategy = PlanStrategy.IMMEDIATE
    result = plan(cfg, soc=89, power_bands=BANDS, actual_surplus_w=5000)
    # First 0.6 kWh at 8 kW then 0.7 kWh at 4 kW, within a single quarter.
    assert result.energy_by_slot[NOW] == pytest.approx(1.3)
    assert result.solar_energy_by_slot[NOW] == pytest.approx(1.075)
    assert result.estimated_finish_at == NOW + timedelta(minutes=94, seconds=30)
    assert result.estimated_savings == 0
    limited = plan(cfg, soc=89, power_bands=BANDS, current_limit_a=6)
    assert limited.amps_by_slot[NOW] == 6
    assert limited.energy_by_slot[NOW] == pytest.approx(0.6 + (0.25 - 0.6 / 4.14) * 4)
    assert all(6 <= a <= 16 for a in limited.amps_by_slot.values())


def test_partial_expensive_window_leaves_room_for_cheaper_later_energy():
    cfg = config()
    cfg.smart.planner_departure_time = "06:30"
    cfg.smart.planner_target_value = 85
    result = plan(cfg, power_bands=BANDS)
    assert result.amps_by_slot[NOW] == 6
    assert result.energy_by_slot[NOW] == pytest.approx(1.035)
    assert result.estimated_savings > 0
    assert not result.deadline_warning


def test_solar_can_cover_learned_draw_below_the_minimum_offer():
    cfg = config()
    cfg.smart.planner_departure_time = "06:30"
    prices = _make_slots(NOW, [40, 4])
    slow = [PowerBand(start_pct=90, end_pct=100, samples=8, power_kw=2.5)]
    result = compute_charge_plan(NOW, cfg, prices, 0, 99, 3, power_bands=slow, actual_surplus_w=2600)
    assert result.grid_kwh == 0
    assert result.expected_solar_kwh == pytest.approx(0.6)
    assert result.amps_by_slot == {NOW: 16}
    assert result.effective_price_by_slot[NOW] == 0


def test_margin_shrinks_before_a_real_shortfall_and_preheat_keeps_original_time():
    cfg = config()
    cfg.smart.planner_departure_margin_min = 60
    cfg.smart.planner_precondition_min = 15
    cfg.smart.planner_strategy = PlanStrategy.LATE
    result = plan(cfg, power_bands=BANDS)
    assert result.margin_reduced and result.is_current_slot_planned
    assert result.charge_by == NOW.replace(hour=8, minute=15)
    assert not result.deadline_warning
    short = plan(cfg, now=NOW.replace(hour=8, minute=36), soc=95, power_bands=BANDS)
    assert short.deadline_warning and short.shortfall_kwh == pytest.approx(1.4)
    assert short.is_current_slot_planned and short.charge_by == short.departure_at
    assert not short.preconditioning_active
    done = plan(cfg, now=NOW.replace(hour=8, minute=46), soc=100, power_bands=BANDS)
    assert done.preconditioning_active and not done.amps_by_slot


def test_margin_on_weekly_kwh_goal_and_guest_isolation():
    cfg = config()
    cfg.smart.repeating_plans = [
        RepeatingPlan(
            id="weekly",
            weekdays=[0],
            departure_time="07:10",
            target_type="kwh",
            target_value=2,
            strategy="late",
            departure_margin_min=20,
        )
    ]
    result = plan(cfg, power_bands=BANDS)
    assert result.source_plan_id == "weekly"
    assert result.charge_by == result.estimated_finish_at == NOW.replace(minute=50)
    assert result.departure_margin_min == 20
    assert not result.learned_power_used
    assert result.energy_by_slot[NOW.replace(minute=45)] == pytest.approx(11.04 / 12)
    cfg.smart.active_vehicle_id = "guest"
    cfg.smart.guest_plan_enabled = True
    cfg.smart.guest_departure_time = "07:00"
    cfg.smart.planner_departure_margin_min = 30
    guest = plan(cfg, power_bands=BANDS)
    assert guest.charge_by == guest.departure_at
    assert not guest.learned_power_used and guest.departure_margin_min == 0


def test_no_overlapping_history_uses_the_original_schedule():
    cfg = config()
    cfg.smart.planner_target_value = 68
    assert plan(cfg, soc=60, power_bands=BANDS) == plan(cfg, soc=60)
    cfg.smart.planner_departure_margin_min = 90
    cfg.smart.planner_departure_time = "06:30"
    result = plan(cfg, soc=65, current_limit_a=0)
    assert result.margin_reduced and not result.deadline_warning
    assert result.next_planned_start == NOW.replace(minute=15)
    assert sum(result.energy_by_slot.values()) == pytest.approx(1.8)


def test_auto_margin_only_pays_for_affordable_time():
    cfg = config()
    cfg.smart.planner_auto_margin = True
    cfg.smart.planner_strategy = PlanStrategy.CHEAPEST
    cfg.smart.planner_departure_time = "07:00"
    cfg.smart.planner_target_value = 80
    cfg.get_active_vehicle().capacity_kwh = 64
    cfg.smart.charging_efficiency = 0.9
    start = NOW.replace(hour=22)
    for earlier, expected in [(8.4, 60), (30, 0)]:
        prices = _make_slots(start, [30] * 20 + [earlier] * 8 + [8] * 8)
        result = compute_charge_plan(start, cfg, prices, 0, 50, 3)
        assert result.auto_margin and result.departure_margin_min == expected
        assert result.margin_extra_cost <= 0.05 and not result.deadline_warning


def test_repeating_plan_matches_vehicle():
    cfg = config()
    cfg.smart.planner_enabled = False
    cfg.smart.repeating_plans = [RepeatingPlan(id="a", vehicle_id="other")]
    assert plan(cfg).departure_at is None
    cfg.smart.active_vehicle_id = "other"
    assert plan(cfg).source_plan_id == "a"


def test_overlapping_schedule_crosses_week_and_dst():
    from app.core.models import ChargingWindow
    from app.core.schedule import schedule_state

    windows = [
        ChargingWindow(weekdays=[6], start="23:00", end="07:00"),
        ChargingWindow(weekdays=[0], start="06:00", end="08:00"),
    ]
    assert schedule_state(NOW, windows, "UTC") == (True, NOW.replace(hour=8))
    spring = datetime(2026, 3, 29, 0, 59, tzinfo=UTC)
    skipped = [ChargingWindow(weekdays=[6], start="03:10", end="03:50")]
    assert schedule_state(spring, skipped, "Europe/Helsinki") == (
        False, datetime(2026, 4, 5, 0, 10, tzinfo=UTC)
    )


def test_auto_margin_recovers_when_car_draws_less_than_configured():
    cfg = config()
    cfg.smart.planner_departure_time = "07:00"
    cfg.smart.planner_target_value = 80
    cfg.get_active_vehicle().capacity_kwh = 64
    cfg.smart.charging_efficiency = 0.9
    start = NOW.replace(hour=22)
    prices = _make_slots(start, [20] * 20 + [8.4] * 8 + [8] * 8)

    def simulate(auto):
        cfg.smart.planner_auto_margin = auto
        soc = 50
        for minute in range(9 * 60):
            now = start + timedelta(minutes=minute)
            result = compute_charge_plan(now, cfg, prices, 0, soc, 3)
            amps = result.amps_by_slot.get(prices[minute // 15].slot_start, 0)
            soc += min(8, amps * 0.69) / 60 * 0.9 / 64 * 100
            if soc >= 80:
                return now + timedelta(minutes=1), soc
        return None, soc

    assert simulate(False) == (None, pytest.approx(72.5))
    finish, soc = simulate(True)
    assert finish <= NOW.replace(day=15, minute=25) and soc >= 80


def test_weekly_change_is_local_to_one_car_and_date_even_after_restart():
    from app.core.planner import resolve_active_goal

    cfg = config()
    cfg.smart.planner_enabled = False
    cfg.site.timezone = "Europe/Helsinki"
    cfg.smart.repeating_plans = [RepeatingPlan.model_validate({
        "id": "work", "departure_time": "09:00", "changes": [{
            "vehicle_id": cfg.smart.active_vehicle_id, "day": "2026-12-14",
            "departure_time": "10:00", "target_type": "soc", "target_value": 90,
        }],
    })]
    cfg = AppSettings.model_validate_json(cfg.model_dump_json())
    for now in [NOW, NOW + timedelta(minutes=90)]:
        goal = resolve_active_goal(now, cfg)
        assert goal.target_value == 90
        assert goal.departure_utc == NOW + timedelta(hours=2)
    assert plan(cfg).routine_changed
    assert plan(cfg, soc=None).source_plan_id == "work"
    assert resolve_active_goal(NOW + timedelta(hours=2), cfg).target_value == 80
    cfg.smart.active_vehicle_id = "another"
    assert resolve_active_goal(NOW, cfg).departure_utc == NOW + timedelta(hours=1)


def test_earlier_change_suppresses_original_but_keeps_independent_one_time_plan():
    from app.core.planner import resolve_active_goal

    cfg = config()
    cfg.smart.repeating_plans = [RepeatingPlan.model_validate({
        "id": "work", "departure_time": "08:00", "changes": [{
            "vehicle_id": cfg.smart.active_vehicle_id, "day": "2026-12-14",
            "departure_time": "07:00", "target_type": "kwh", "target_value": 12,
        }],
    })]
    assert resolve_active_goal(NOW, cfg).target_type == PlannerTargetType.KWH
    cfg = AppSettings.model_validate_json(cfg.model_dump_json())
    assert resolve_active_goal(NOW + timedelta(hours=1), cfg).source_plan_id is None
    tomorrow = resolve_active_goal(NOW + timedelta(hours=3), cfg)
    assert tomorrow.departure_utc == NOW + timedelta(hours=26)
    assert tomorrow.target_value == 80
