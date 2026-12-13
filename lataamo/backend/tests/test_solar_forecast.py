from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.core.models import AppSettings, PlannerTargetType, PriceSlot
from app.core.planner import compute_charge_plan
from app.integrations.solar_forecast_parser import parse_ha_solar_forecast_entity


def test_parse_solcast_detailed_forecast_expands_30min_kw_to_15min_w() -> None:
    ha_state = {
        "state": "28.4",
        "attributes": {
            "unit_of_measurement": "kWh",
            "detailedForecast": [
                {"period_start": "2026-06-15T11:00:00+03:00", "pv_estimate": 4.5},
                {"period_start": "2026-06-15T11:30:00+03:00", "pv_estimate": 6.0},
            ],
        },
    }
    parsed = parse_ha_solar_forecast_entity(ha_state, "Europe/Helsinki")
    assert len(parsed) == 4  # Two 30-min periods -> four 15-min slots
    t0 = datetime(2026, 6, 15, 8, 0, tzinfo=UTC)  # 11:00+03:00
    assert parsed[t0] == 4500.0
    assert parsed[t0 + timedelta(minutes=15)] == 4500.0
    assert parsed[t0 + timedelta(minutes=30)] == 6000.0
    assert parsed[t0 + timedelta(minutes=45)] == 6000.0


def test_parse_forecast_solar_wh_period_mapping() -> None:
    ha_state = {
        "state": "12.0",
        "attributes": {
            "wh_period": {
                "2026-06-15T10:00:00+03:00": 3200,
                "2026-06-15T11:00:00+03:00": 4800,
            }
        },
    }
    parsed = parse_ha_solar_forecast_entity(ha_state, "Europe/Helsinki")
    t0 = datetime(2026, 6, 15, 7, 0, tzinfo=UTC)
    assert len(parsed) == 8
    assert parsed[t0] == 3200.0
    assert parsed[t0 + timedelta(hours=1)] == 4800.0


def test_planner_deducts_free_predicted_solar_surplus() -> None:
    now = datetime(2026, 6, 15, 8, 0, tzinfo=UTC)
    # 8 hours until 16:00 UTC (32 slots), grid price 15 c/kWh everywhere
    slots = [
        PriceSlot(
            slot_start=now + timedelta(minutes=15 * i),
            slot_end=now + timedelta(minutes=15 * (i + 1)),
            spot_price_c_kwh=10.0,
            fees_c_kwh=5.0,
            total_price_c_kwh=15.0,
        )
        for i in range(32)
    ]
    # 4 hours of strong sun (10:00-14:00 UTC): 8000W * 0.8 confidence - 800W baseload = 5600W net (>= 4140W 3P min)
    # 5.6 kW * 4h = 22.4 kWh free solar -> covers a 15 kWh target (16.67 kWh with 90% eff) completely!
    solar_fc = {
        now + timedelta(hours=2, minutes=15 * i): 8000.0 for i in range(16)
    }

    settings = AppSettings()
    settings.site.timezone = "UTC"
    settings.smart.planner_enabled = True
    settings.smart.planner_target_type = PlannerTargetType.KWH
    settings.smart.planner_target_value = 15.0
    settings.smart.planner_departure_time = "16:00"
    settings.smart.solar_forecast_enabled = True
    settings.smart.solar_forecast_confidence = 0.80
    settings.smart.expected_house_baseload_w = 800.0

    plan = compute_charge_plan(
        now_utc=now,
        settings=settings,
        price_slots=slots,
        session_kwh_charged=0.0,
        vehicle_soc_pct=None,
        active_phases=3,
        solar_forecast_w_by_slot=solar_fc,
    )
    assert plan.slots_required == 0
    assert plan.expected_solar_kwh >= 16.0
    assert len(plan.selected_slot_starts) == 0


def test_planner_prefers_partial_solar_slot_when_blended_cost_beats_night() -> None:
    now = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)
    # Hour 10:00 (slots 0..3): grid price 7.5 c/kWh, NO solar -> effective 7.5 c/kWh
    # Hour 11:00 (slots 4..7): grid price 9.0 c/kWh, 5000W solar * 0.8 - 800W = 3200W surplus (< 4140W min)
    #   blended cost = 9.0 * (1 - 3.2/11.04) = 6.39 c/kWh -> CHEAPER than hour 10:00!
    slots = []
    solar_fc: dict[datetime, float] = {}
    for i in range(8):
        st = now + timedelta(minutes=15 * i)
        price = 7.5 if i < 4 else 9.0
        slots.append(
            PriceSlot(
                slot_start=st,
                slot_end=st + timedelta(minutes=15),
                spot_price_c_kwh=price - 3.0,
                fees_c_kwh=3.0,
                total_price_c_kwh=price,
            )
        )
        if i >= 4:
            solar_fc[st] = 5000.0

    settings = AppSettings()
    settings.site.timezone = "UTC"
    settings.smart.planner_enabled = True
    settings.smart.planner_target_type = PlannerTargetType.KWH
    settings.smart.planner_target_value = 9.0  # ~10 kWh grid -> 4 slots at 11.04 kW
    settings.smart.planner_departure_time = "12:00"
    settings.smart.solar_forecast_enabled = True
    settings.smart.solar_forecast_confidence = 0.80
    settings.smart.expected_house_baseload_w = 800.0

    plan = compute_charge_plan(
        now_utc=now,
        settings=settings,
        price_slots=slots,
        session_kwh_charged=0.0,
        vehicle_soc_pct=None,
        active_phases=3,
        solar_forecast_w_by_slot=solar_fc,
    )
    # Six amps harvest all 3.2 kW. Buy the remaining energy in the cheaper hour.
    assert [a for ts,a in plan.amps_by_slot.items() if ts.hour == 11] == [6]*4
    assert plan.expected_solar_kwh == 3.2
    assert plan.estimated_cost == 0.524
    assert abs(sum(plan.energy_by_slot.values()) - 10) < 1e-6
