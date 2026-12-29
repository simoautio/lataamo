from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.config import runtime_config
from app.core.models import AppSettings, PlannerTargetType, PlanStrategy, PriceSlot
from app.core.planner import compute_charge_plan
from app.main import create_app

NOW = datetime(2026, 12, 29, 22, tzinfo=UTC)
STEP = timedelta(minutes=15)


def prices(start, totals):
    return [
        PriceSlot(
            slot_start=start + i * STEP,
            slot_end=start + (i + 1) * STEP,
            spot_price_c_kwh=total - 5,
            fees_c_kwh=5,
            total_price_c_kwh=total,
        )
        for i, total in enumerate(totals)
    ]


def site(policy="balanced", strategy=PlanStrategy.CHEAPEST):
    settings = AppSettings()
    settings.site.timezone = "UTC"
    settings.smart.planner_enabled = True
    settings.smart.planner_target_type = PlannerTargetType.KWH
    settings.smart.planner_target_value = 15
    settings.smart.planner_departure_time = "02:00"
    settings.smart.planner_strategy = strategy
    settings.smart.missing_price_policy = policy
    return settings


def plan(settings, slots, **kwargs):
    return compute_charge_plan(NOW, settings, slots, 0, None, 3, **kwargs)


@pytest.mark.parametrize(
    "strategy", [PlanStrategy.CHEAPEST, PlanStrategy.CONTINUOUS, PlanStrategy.SOLAR]
)
def test_prefer_known_balanced_and_forecast(strategy):
    evening = prices(NOW, [10] * 8)
    midnight = NOW + 8 * STEP
    for policy in ("known_first", "balanced", "forecast"):
        result = plan(site(policy, strategy), evening)
        assert not result.deadline_warning
        assert result.awaiting_tomorrow_prices
        assert result.next_planned_start == (midnight if policy == "forecast" else NOW)
        assert result.estimated_grid_kwh == (
            pytest.approx(result.grid_kwh) if policy == "forecast" else 0
        )
        assert result.known_grid_kwh + result.estimated_grid_kwh == pytest.approx(
            result.grid_kwh, abs=0.001
        )
        # Published prices immediately replace the provisional plan.
        updated = plan(site(policy, strategy), evening + prices(midnight, [7] * 8))
        assert not updated.awaiting_tomorrow_prices
        assert updated.next_planned_start == midnight
    expensive = prices(NOW, [18] * 8)
    assert plan(site("known_first", strategy), expensive).next_planned_start == NOW
    assert plan(site("balanced", strategy), expensive).next_planned_start == midnight


@pytest.mark.parametrize("policy", ["known_first", "balanced", "forecast"])
def test_missing_prices_never_remove_capacity_or_inflate_cost(policy):
    settings = site(policy)
    settings.smart.planner_target_value = 36
    result = plan(settings, prices(NOW, [10] * 8))
    assert not result.deadline_warning and result.is_current_slot_planned
    assert result.estimated_grid_kwh > 0 and result.known_grid_kwh > 0
    assert result.estimated_cost == pytest.approx(
        (10 * result.known_grid_kwh + 8 * result.estimated_grid_kwh) / 100, abs=0.001
    )
    unknown = plan(settings, [])
    assert unknown.estimated_cost == pytest.approx(unknown.grid_kwh * 0.06, abs=0.001)
    assert not unknown.deadline_warning
    settings.smart.planner_target_value = 100
    assert plan(settings, []).deadline_warning


def test_history_uses_local_quarter_and_weekday_then_applies_tariff():
    settings = site()
    settings.site.timezone = "Europe/Helsinki"
    settings.smart.planner_departure_time = "12:00"
    history = []
    for days in (7, 14, 21, 28):
        history += prices(NOW - timedelta(days=days), [7, 14])
    history += prices(NOW - timedelta(days=3), [25, 25])
    result = plan(settings, history)
    assert result.effective_price_by_slot[NOW] == pytest.approx(2 + 5.74)
    assert result.effective_price_by_slot[NOW + STEP] == pytest.approx(9 + 5.74)


def test_missing_price_policy_round_trip(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_config, "password", "test")
    app = create_app(db_path=tmp_path / "test.db", enable_ocpp=False)
    with TestClient(app) as client:
        client.auth = ("lataamo", "test")
        form = client.get("/api/settings").json()
        assert form["smart"]["missing_price_policy"] == "balanced"
        form["smart"]["missing_price_policy"] = "known_first"
        assert client.put("/api/settings", json=form).status_code == 200
        assert (
            client.get("/api/settings").json()["smart"]["missing_price_policy"]
            == "known_first"
        )
        # A settings form from an older frontend must not reset the preference.
        del form["smart"]["missing_price_policy"]
        assert (
            client.put("/api/settings", json=form).json()["smart"][
                "missing_price_policy"
            ]
            == "known_first"
        )
        form["smart"]["missing_price_policy"] = "bad"
        assert client.put("/api/settings", json=form).status_code == 422


def test_solar_first_can_use_surplus_without_a_known_purchase_price():
    settings = site("known_first", PlanStrategy.SOLAR)
    settings.smart.planner_target_value = 2
    settings.smart.expected_house_baseload_w = 0
    tomorrow = NOW + 8 * STEP
    result = plan(
        settings, prices(NOW, [8] * 8), solar_forecast_w_by_slot={tomorrow: 16000}
    )
    assert result.next_planned_start == tomorrow
    assert result.expected_solar_kwh == pytest.approx(2 / 0.9, abs=0.001)
    assert result.estimated_grid_kwh == result.known_grid_kwh == 0
    # If production disappears, the goal is still reachable at the available grid power.
    revised = plan(settings, prices(NOW, [8] * 8))
    assert revised.next_planned_start == NOW
    assert revised.known_grid_kwh > 0 and not revised.deadline_warning


@pytest.mark.parametrize("strategy", [PlanStrategy.IMMEDIATE, PlanStrategy.LATE])
def test_explicit_timing_ignores_missing_price_preference(strategy):
    evening = prices(NOW, [18] * 8)
    assert (
        plan(site("known_first", strategy), evening).amps_by_slot
        == plan(site("forecast", strategy), evening).amps_by_slot
    )


def test_price_gaps_and_synthetic_estimates_do_not_become_known_prices():
    slots = prices(NOW, [10, 0, 10, 10])
    slots[1].source = "estimate"
    settings = site("known_first")
    settings.smart.planner_target_value = 6
    result = plan(settings, slots)
    assert NOW + STEP not in result.amps_by_slot
    assert result.estimated_grid_kwh == 0
    assert result.effective_price_by_slot[NOW + STEP] == 8


def test_charger_limited_at_start_must_still_use_unknown_slots():
    settings = site("known_first")
    settings.smart.planner_target_value = 19
    result = plan(settings, prices(NOW, [10] * 8), current_limit_a=0)
    assert NOW not in result.amps_by_slot
    assert result.estimated_grid_kwh > 0
    assert not result.deadline_warning


def test_price_chart_and_planner_share_historical_estimate(tmp_path, monkeypatch):
    from app.core import controller

    monkeypatch.setattr(runtime_config, "password", "test")
    monkeypatch.setattr(controller.SystemClock, "now", lambda self: NOW)
    history = [
        slot
        for day in (7, 14, 21, 28)
        for slot in prices(NOW - timedelta(days=day), [7, 14])
    ]
    monkeypatch.setattr(controller, "generate_demo_price_slots", lambda *args: history)
    app = create_app(db_path=tmp_path / "test.db", enable_ocpp=False)
    with TestClient(app) as client:
        client.auth = ("lataamo", "test")
        slots = client.get("/api/prices").json()["slots"]
        result = plan(site(), history)
        for i in [0, 1]:
            assert slots[i]["known"] is False
            assert (
                slots[i]["total_price_c_kwh"]
                == result.effective_price_by_slot[NOW + i * STEP]
            )
        assert slots[0]["total_price_c_kwh"] != slots[1]["total_price_c_kwh"]
