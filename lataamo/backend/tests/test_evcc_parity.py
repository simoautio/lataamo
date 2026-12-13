from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from app.config import runtime_config
from app.core.clock import ManualClock
from app.core.models import (
    AppSettings,
    ChargeMode,
    ChargerHardwareStatus,
    ChargerState,
    ControlState,
    PlannerTargetType,
    PlanStrategy,
    PriceSlot,
    RepeatingPlan,
    SiteTelemetry,
)
from app.core.planner import compute_charge_plan
from app.core.state_machine import ControlStateMachine
from app.main import create_app


def _slots(start: datetime, prices: list[float]) -> list[PriceSlot]:
    return [
        PriceSlot(
            slot_start=start + timedelta(minutes=15 * i),
            slot_end=start + timedelta(minutes=15 * (i + 1)),
            spot_price_c_kwh=p - 3.0,
            fees_c_kwh=3.0,
            total_price_c_kwh=p,
            feedin_price_c_kwh=p - 4.0,
        )
        for i, p in enumerate(prices)
    ]


def test_min_soc_emergency_and_limit_soc_cutoff() -> None:
    clock = ManualClock(datetime(2026, 12, 12, 18, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = AppSettings()
    settings.smart.active_mode = ChargeMode.PV  # No solar at night!
    veh = settings.get_active_vehicle()
    veh.min_soc_pct = 25
    veh.limit_soc_pct = 80

    charger = ChargerState(
        connected=True,
        vehicle_plugged=True,
        status=ChargerHardwareStatus.SUSPENDED_EVSE,
        active_phases=3,
    )

    # SoC 15% < Min SoC 25% -> charges immediately even in PV mode with 0 solar!
    tel_low = SiteTelemetry(timestamp=clock.now(), grid_power_w=800.0, vehicle_soc_pct=15.0)
    d1 = sm.evaluate(clock.now(), settings, tel_low, charger)
    assert d1.state == ControlState.CHARGING
    assert d1.charge_source == "min_soc"
    assert d1.reason_code == "charging_min_soc"

    # SoC reaches 80% Limit SoC -> stops cleanly even in NOW mode!
    settings.smart.active_mode = ChargeMode.NOW
    tel_limit = SiteTelemetry(timestamp=clock.now(), grid_power_w=800.0, vehicle_soc_pct=80.0)
    d2 = sm.evaluate(clock.now(), settings, tel_limit, charger)
    assert d2.state == ControlState.VEHICLE_FULL
    assert d2.target_current_a == 0
    assert d2.reason_code == "limit_soc_reached"


def test_home_battery_priority_and_boost() -> None:
    clock = ManualClock(datetime(2026, 6, 15, 11, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = AppSettings()
    settings.smart.active_mode = ChargeMode.PV
    settings.control.enable_delay_s = 0
    settings.battery.enabled = True
    settings.battery.priority_soc_pct = 60
    settings.battery.boost_min_soc_pct = 20

    charger = ChargerState(
        connected=True,
        vehicle_plugged=True,
        status=ChargerHardwareStatus.SUSPENDED_EVSE,
        active_phases=3,
    )

    # Solar 6 kW currently charging Home Battery (-5 kW) so grid is 0W.
    # Battery SoC = 75% >= priority 60% -> EV can reclaim the 5 kW charging battery!
    tel_reclaim = SiteTelemetry(
        timestamp=clock.now(),
        grid_power_w=0.0,
        solar_power_w=6000.0,
        battery_power_w=-5000.0,
        battery_soc_pct=75.0,
    )
    d1 = sm.evaluate(clock.now(), settings, tel_reclaim, charger)
    assert d1.state == ControlState.CHARGING
    assert d1.target_current_a == 7  # 5000 / 690 = 7.2A

    # Battery Boost enabled at night -> charges immediately while battery SoC > 20%
    settings.battery.boost_active = True
    tel_night = SiteTelemetry(
        timestamp=clock.now(),
        grid_power_w=500.0,
        solar_power_w=0.0,
        battery_power_w=0.0,
        battery_soc_pct=55.0,
    )
    d2 = sm.evaluate(clock.now(), settings, tel_night, charger)
    assert d2.state == ControlState.CHARGING
    assert d2.charge_source == "battery_boost"


def test_repeating_weekly_plan_and_continuous_and_late_strategies() -> None:
    # 2026-12-14 is Monday 00:00 UTC
    now = datetime(2026, 12, 14, 0, 0, tzinfo=UTC)
    # 6 hours until Monday 06:00 UTC (24 slots):
    # Cheap isolated slot at 00:00 (1c), expensive 00:15..01:45 (25c), cheap contiguous block 02:00..04:00 (3c), medium 04:00..06:00 (10c)
    prices = [1.0] + [25.0] * 7 + [3.0] * 8 + [10.0] * 8
    slots = _slots(now, prices)

    settings = AppSettings()
    settings.site.timezone = "UTC"
    settings.smart.planner_enabled = False
    settings.smart.repeating_plans = [
        RepeatingPlan(
            id="workday",
            active=True,
            weekdays=[0, 1, 2, 3, 4],  # Mon-Fri
            departure_time="06:00",
            target_type=PlannerTargetType.KWH,
            target_value=10.0,  # ~11.1 kWh -> 5 slots at 11.04 kW
            strategy=PlanStrategy.CONTINUOUS,
        )
    ]

    plan_cont = compute_charge_plan(now, settings, slots, 0.0, None, 3)
    assert plan_cont.source_plan_id == "workday"
    assert len(plan_cont.selected_slot_starts) == 5
    # Continuous must pick 5 consecutive slots inside 02:00..03:15 (3c) instead of jumping to isolated 00:00
    assert all(s.hour in (2, 3) for s in plan_cont.selected_slot_starts)

    # Late strategy -> picks last 5 slots right before 06:00 (04:45..05:45)
    settings.smart.repeating_plans[0].strategy = PlanStrategy.LATE
    plan_late = compute_charge_plan(now, settings, slots, 0.0, None, 3)
    assert plan_late.selected_slot_starts[-1] == datetime(2026, 12, 14, 5, 45, tzinfo=UTC)
    assert plan_late.estimated_finish_at == datetime(2026, 12, 14, 6, 0, tzinfo=UTC)


def test_api_vehicle_limits_preview_logs_and_csv_export(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(runtime_config, "password", "test")
    app = create_app(db_path=tmp_path / "parity.db", enable_ocpp=False)
    with TestClient(app) as client:
        assert client.get("/api/settings").status_code == 401
        client.auth = ("lataamo", "test")
        # Vehicle selection & Limit SoC update
        r1 = client.patch("/api/vehicle/limits", json={"limit_soc_pct": 85, "min_soc_pct": 15})
        assert r1.status_code == 200
        assert r1.json()["active_vehicle"]["limit_soc_pct"] == 85
        assert r1.json()["active_vehicle"]["min_soc_pct"] == 15

        # Live planner preview endpoint
        r2 = client.post(
            "/api/planner/preview",
            json={
                "target_type": "soc",
                "target_value": 90,
                "departure_time": "07:00",
                "strategy": "cheapest",
            },
        )
        assert r2.status_code == 200
        assert r2.json()["slots_required"] >= 0

        # Logs endpoint
        r3 = client.get("/api/logs?category=all")
        assert r3.status_code == 200
        assert "entries" in r3.json()

        # Sessions analytics + CSV export
        r4 = client.get("/api/sessions?period=30d")
        assert r4.status_code == 200
        body = r4.json()
        assert "savings_periods" in body
        assert "chart_series" in body

        r5 = client.get("/api/sessions/export.csv?period=all")
        assert r5.status_code == 200
        assert "text/csv" in r5.headers["content-type"]
        assert "Total kWh" in r5.text

        # Sanitized CSV Content-Disposition ignores invalid period values
        r6 = client.get("/api/sessions/export.csv?period=bad%22header")
        assert r6.status_code == 200
        assert 'filename="lataamo-sessions-all.csv"' in r6.headers["content-disposition"]

        # Sanitized settings JSON export
        r7 = client.get("/api/settings/export.json")
        assert r7.status_code == 200
        assert r7.json()["home_assistant"]["token"] == ""
        assert r7.json()["mqtt"]["password"] == ""

        # Phase override & battery buffer_start_soc_pct via quick endpoints
        r8 = client.patch("/api/vehicle/limits", json={"phases_configured": 1})
        assert r8.status_code == 200
        assert r8.json()["charger"]["active_phases"] == 1

        r9 = client.post("/api/battery/settings", json={"buffer_start_soc_pct": 95})
        assert r9.status_code == 200

        # CO2 smart limit & preconditioning via /api/planner
        r10 = client.post(
            "/api/planner",
            json={
                "smart_cost_type": "co2",
                "co2_threshold_g_kwh": 120.0,
                "planner_precondition_min": 30,
            },
        )
        assert r10.status_code == 200

        # Deleting a non-existent session returns 404
        r11 = client.delete("/api/sessions/999999")
        assert r11.status_code == 404

        # Unplug to complete active mock session, then edit odometer & delete it
        client.post("/api/simulator", json={"plugged": False})
        sessions = client.get("/api/sessions?period=all").json()["sessions"]
        completed = [s for s in sessions if s["status"] == "completed"]
        assert completed
        sid = completed[0]["id"]
        patched = client.patch(
            f"/api/sessions/{sid}", json={"odometer_km": 42500, "notes": "home charge"}
        )
        assert patched.status_code == 200
        assert patched.json()["odometer_km"] == 42500
        assert client.get(f"/api/sessions/{sid}/samples").status_code == 200
        assert client.delete(f"/api/sessions/{sid}").status_code == 200
        assert client.delete(f"/api/sessions/{sid}").status_code == 404


def test_battery_buffer_start_soc_hysteresis() -> None:
    clock = ManualClock(datetime(2026, 6, 15, 19, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = AppSettings()
    settings.smart.active_mode = ChargeMode.PV
    settings.battery.enabled = True
    settings.battery.buffer_soc_pct = 80
    settings.battery.buffer_start_soc_pct = 90
    charger = ChargerState(
        connected=True,
        vehicle_plugged=True,
        status=ChargerHardwareStatus.SUSPENDED_EVSE,
        active_phases=3,
    )

    # Below buffer_start_soc_pct (85% < 90%) -> does NOT start from battery
    d1 = sm.evaluate(
        clock.now(),
        settings,
        SiteTelemetry(timestamp=clock.now(), grid_power_w=400.0, battery_soc_pct=85.0),
        charger,
    )
    assert d1.state == ControlState.CONNECTED_STANDBY

    # Reaches 92% >= 90% -> starts buffer charging
    d2 = sm.evaluate(
        clock.now(),
        settings,
        SiteTelemetry(timestamp=clock.now(), grid_power_w=400.0, battery_soc_pct=92.0),
        charger,
    )
    assert d2.state == ControlState.CHARGING
    assert d2.reason_code == "charging_battery_buffer"

    # Drops to 84% (still > 80% buffer_soc_pct) -> keeps charging via hysteresis
    d3 = sm.evaluate(
        clock.now(),
        settings,
        SiteTelemetry(timestamp=clock.now(), grid_power_w=400.0, battery_soc_pct=84.0),
        charger,
    )
    assert d3.state == ControlState.CHARGING
    assert d3.reason_code == "charging_battery_buffer"

    # Drops to 80% (<= buffer_soc_pct) -> stops buffer charging
    d4 = sm.evaluate(
        clock.now(),
        settings,
        SiteTelemetry(timestamp=clock.now(), grid_power_w=400.0, battery_soc_pct=80.0),
        charger,
    )
    assert d4.state != ControlState.CHARGING


def test_departure_preconditioning_keeps_charger_enabled_at_limit_soc() -> None:
    # 20 minutes before 07:00 UTC departure with 30-min preconditioning window
    now = datetime(2026, 12, 14, 6, 40, tzinfo=UTC)
    sm = ControlStateMachine()
    settings = AppSettings()
    settings.site.timezone = "UTC"
    settings.smart.active_mode = ChargeMode.SMART
    settings.smart.planner_enabled = True
    settings.smart.planner_departure_time = "2026-12-14T07:00:00+00:00"
    settings.smart.planner_target_type = PlannerTargetType.SOC
    settings.smart.planner_target_value = 80.0
    settings.smart.planner_precondition_min = 30
    settings.get_active_vehicle().limit_soc_pct = 80

    charger = ChargerState(
        connected=True,
        vehicle_plugged=True,
        status=ChargerHardwareStatus.SUSPENDED_EV,
        active_phases=3,
    )
    tel = SiteTelemetry(timestamp=now, grid_power_w=600.0, vehicle_soc_pct=80.0)
    plan = compute_charge_plan(now, settings, _slots(now, [10.0] * 8), 0.0, 80.0, 3)
    assert plan.preconditioning_active is True

    decision = sm.evaluate(now, settings, tel, charger, plan=plan)
    assert decision.state == ControlState.CHARGING
    assert decision.charge_source == "precondition"
    assert decision.reason_code == "charging_precondition"
    assert decision.target_current_a >= 6


def test_co2_smart_cost_limit() -> None:
    now = datetime(2026, 12, 14, 12, 0, tzinfo=UTC)
    sm = ControlStateMachine()
    settings = AppSettings()
    settings.smart.active_mode = ChargeMode.SMART
    settings.smart.price_threshold_enabled = True
    settings.smart.smart_cost_type = "co2"
    settings.smart.co2_threshold_g_kwh = 100.0
    charger = ChargerState(
        connected=True,
        vehicle_plugged=True,
        status=ChargerHardwareStatus.SUSPENDED_EVSE,
        active_phases=3,
    )

    d_high = sm.evaluate(
        now,
        settings,
        SiteTelemetry(timestamp=now, grid_power_w=500.0, co2_g_kwh=180.0),
        charger,
    )
    assert d_high.state == ControlState.CONNECTED_STANDBY
    assert d_high.reason_code == "standby_smart_co2"

    d_low = sm.evaluate(
        now,
        settings,
        SiteTelemetry(timestamp=now, grid_power_w=500.0, co2_g_kwh=75.0),
        charger,
    )
    assert d_low.state == ControlState.CHARGING
    assert d_low.charge_source == "co2"
    assert d_low.reason_code == "charging_co2_limit"


def test_phase_override_changes_pv_surplus_calculation() -> None:
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    sm = ControlStateMachine()
    settings = AppSettings()
    charger = ChargerState(connected=True, vehicle_plugged=True, active_phases=3)
    # 2300 W solar export -> 3.33 A on 3P (< 6A), but 10 A on 1P (>= 6A)!
    tel = SiteTelemetry(timestamp=now, grid_power_w=-2300.0, solar_power_w=2800.0)

    assert sm.compute_pv_surplus_a(settings, tel, charger) < 4.0
    settings.charger.phases_configured = 1
    assert sm.compute_pv_surplus_a(settings, tel, charger) == 10.0
