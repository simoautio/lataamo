import asyncio
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi.testclient import TestClient

from app.config import runtime_config
from app.core.clock import ManualClock
from app.core.controller import ChargingController
from app.core.models import (
    AppSettings,
    ChargeMode,
    ChargerDriverType,
    ChargerHardwareStatus,
    ChargerState,
    ControlState,
    PlannerTargetType,
    PlanStrategy,
    SessionSummary,
    SiteTelemetry,
)
from app.core.planner import compute_charge_plan
from app.core.prediction import Profiles
from app.core.replay import replay
from app.core.state_machine import ControlStateMachine
from app.db.database import Database
from app.db.repository import Repository
from app.integrations.ha_client import HomeAssistantClient
from app.integrations.mqtt_bridge import MqttBridge
from app.main import create_app
from tests.test_planner import _make_slots

NOW = datetime(2026, 12, 12, 6, 30, tzinfo=UTC)


def planned():
    cfg = AppSettings()
    cfg.site.timezone = "UTC"
    cfg.smart.planner_enabled = True
    cfg.smart.planner_target_type = PlannerTargetType.KWH
    cfg.smart.planner_target_value = 2
    return cfg


def plugged():
    return ChargerState(connected=True, vehicle_plugged=True, status=ChargerHardwareStatus.PREPARING)


@pytest.fixture
async def controller():
    db = Database(":memory:")
    await db.init()
    c = ChargingController(Repository(db), ManualClock(NOW))
    c.settings = planned()
    try:
        yield c
    finally:
        await c.ha_client.stop()
        await db.close()


def test_overnight_threshold_never_overrides_plan():
    cfg = planned()
    cfg.smart.planner_target_type = PlannerTargetType.SOC
    cfg.smart.planner_target_value = 80
    start = NOW.replace(hour=22, minute=0)
    prices = _make_slots(start, [7] * 8 + [2] * 8 + [12] * 20)
    car = plugged()
    sm = ControlStateMachine()
    kwh = cost = 0
    for minute in range(9 * 60):
        now = start + timedelta(minutes=minute)
        soc = 50 + kwh * 0.9 / 64 * 100
        plan = compute_charge_plan(now, cfg, prices, kwh, soc, 3)
        tel = SiteTelemetry(timestamp=now, vehicle_soc_pct=soc)
        price = prices[minute // 15]
        d = sm.evaluate(now, cfg, tel, car, price, plan, kwh)
        if minute < 120:
            assert d.target_current_a == 0
        delta = d.target_current_a * 690 / 60000
        cost += delta * price.total_price_c_kwh / 100
        kwh += delta
    assert 80 <= soc < 80.3
    assert cost == pytest.approx(0.43, abs=0.01)


def test_partial_slots_and_forecast_miss():
    cfg = planned()
    now = NOW.replace(minute=55)
    plan = compute_charge_plan(
        now, cfg, [], 0, None, 3, {now.replace(minute=45): 15000}, actual_surplus_w=0
    )
    assert plan.departure_at == NOW.replace(hour=7, minute=0)
    assert plan.deadline_warning and plan.shortfall_kwh == pytest.approx(1.302)
    assert list(plan.amps_by_slot.values()) == [16]
    assert plan.latest_start < now
    cfg.smart.planner_departure_time = "06:39"
    plan = compute_charge_plan(NOW, cfg, [], 0, None, 3)
    assert sum(plan.energy_by_slot.values()) == pytest.approx(11.04 * 9 / 60)


@pytest.mark.parametrize("driver", [ChargerDriverType.OCPP, ChargerDriverType.HA_ENTITY])
def test_unmetered_charger_stops_at_plan_target(driver):
    cfg = planned()
    cfg.charger.driver = driver
    cfg.home_assistant.enabled = driver == ChargerDriverType.HA_ENTITY
    prices = _make_slots(NOW, [2, 14])
    sm = ControlStateMachine()
    car = plugged()
    tel = SiteTelemetry(timestamp=NOW, sensor_age_s=9999)
    plan = compute_charge_plan(NOW, cfg, prices, 0, None, 3)
    assert sm.evaluate(NOW, cfg, tel, car, plan=plan).target_current_a == 13
    car.power_w = 8970
    car.offered_current_a = 13
    later = NOW + timedelta(minutes=15)
    done = compute_charge_plan(later, cfg, prices, 2.4, None, 3)
    decision = sm.evaluate(later, cfg, tel, car, plan=done, session_kwh=2.4)
    assert decision.target_current_a == 0
    assert decision.reason_code == "plan_complete"
    assert decision.pv_surplus_a == 0


@pytest.mark.parametrize("mode", [ChargeMode.NOW, ChargeMode.SCHEDULE, ChargeMode.PV])
def test_preview_does_not_raise_vehicle_limit(mode):
    cfg = planned()
    cfg.smart.active_mode = mode
    cfg.smart.planner_target_type = PlannerTargetType.SOC
    cfg.smart.planner_target_value = 90
    cfg.control.enable_delay_s = 0
    tel = SiteTelemetry(timestamp=NOW, vehicle_soc_pct=82, grid_power_w=-6000)
    plan = compute_charge_plan(NOW, cfg, [], 0, 82, 3)
    sm = ControlStateMachine()
    decision = sm.evaluate(NOW, cfg, tel, plugged(), plan=plan)
    assert decision.target_current_a == 0
    assert decision.reason_code == "limit_soc_reached"
    cfg.smart.active_mode = ChargeMode.SMART
    assert sm.evaluate(NOW, cfg, tel, plugged(), plan=plan).target_current_a > 0


async def test_now_remaining_time_uses_vehicle_limit_even_with_preview(controller):
    cfg = controller.settings
    cfg.smart.active_mode = ChargeMode.NOW
    cfg.smart.planner_target_type = PlannerTargetType.SOC
    cfg.smart.planner_target_value = 90
    controller.mock_driver.set_soc(70)
    snap = await controller.run_once()
    assert snap.plan.target_value == 90
    # 70% to 80% of 64 kWh, charging at 11.04 kW and 90% efficiency.
    assert snap.estimated_remaining_s == 2318


def test_plan_reports_allocated_solar_energy_for_partial_slots():
    cfg = planned()
    cfg.smart.planner_departure_time = "06:39"
    plan = compute_charge_plan(NOW, cfg, [], 0, None, 3, actual_surplus_w=4000)
    assert plan.solar_energy_by_slot == {NOW: pytest.approx(0.6)}


def test_solar_first_and_immediate_respect_current_limits_and_export_cost():
    cfg = planned()
    cfg.smart.expected_house_baseload_w = 0
    cfg.smart.solar_forecast_confidence = 1
    cfg.smart.planner_target_value = 1
    prices = _make_slots(NOW, [2, 15])
    later = prices[1].slot_start
    prices[1].feedin_price_c_kwh = 18

    def schedule(strategy):
        cfg.smart.planner_strategy = strategy
        return compute_charge_plan(
            NOW, cfg, prices, 0, None, 3, {later: 4830}, current_limit_a=9
        )

    cheap = schedule(PlanStrategy.CHEAPEST)
    assert list(cheap.amps_by_slot) == [NOW]
    solar = schedule(PlanStrategy.SOLAR)
    assert solar.amps_by_slot == {later: 7}
    assert solar.grid_kwh == 0
    assert solar.estimated_cost == pytest.approx(0.2)
    assert solar.estimated_grid_cost == 0
    immediate = schedule(PlanStrategy.IMMEDIATE)
    assert immediate.amps_by_slot == {NOW: 9}
    assert immediate.estimated_finish_at < later
    assert immediate.estimated_savings == 0
    cfg.smart.planner_target_value = 2
    mixed = schedule(PlanStrategy.SOLAR)
    assert mixed.expected_solar_kwh == pytest.approx(1.208, abs=0.001)
    assert mixed.grid_kwh > 0 and not mixed.deadline_warning


async def test_preview_compares_same_goal_without_changing_live_plan(controller):
    c = controller
    before = await c.run_once()
    settings = c.settings.model_copy(deep=True)
    preview = c.preview_plan(PlannerTargetType.KWH, 3, "08:00", PlanStrategy.LATE)
    rows = {r.strategy: r for r in preview.comparisons}
    assert len(rows) == 5
    assert not hasattr(rows[PlanStrategy.LATE], "amps_by_slot")
    assert rows[PlanStrategy.LATE].estimated_cost == preview.estimated_cost
    assert rows[PlanStrategy.IMMEDIATE].estimated_finish_at < preview.estimated_finish_at
    assert all(r.grid_kwh + r.expected_solar_kwh == pytest.approx(3 / 0.9, abs=0.002)
               for r in rows.values())
    assert c.settings == settings and c.last_snapshot == before
    assert not hasattr(before.plan, "comparisons")
    guest = c.preview_plan(PlannerTargetType.HOURS, 1, "08:00", PlanStrategy.CHEAPEST)
    assert not guest.comparisons


async def test_missing_soc_preserves_strategy_without_misleading_comparisons(controller):
    preview = controller.preview_plan(PlannerTargetType.SOC, 80, "08:00", PlanStrategy.SOLAR)
    assert preview.strategy == PlanStrategy.SOLAR
    assert preview.deadline_warning and not preview.comparisons


async def test_switching_cars_does_not_mix_battery_readings(controller):
    c = controller
    first = await c.run_once()
    assert first.active_session.start_soc_pct == 42
    await c.set_active_vehicle("guest")
    await c.set_active_vehicle("default-ev")
    c.mock_driver.set_soc(65)
    await c._close_session(NOW, telemetry=SiteTelemetry(timestamp=NOW, vehicle_soc_pct=65))
    saved = (await c.repo.list_sessions())[0]
    assert saved.start_soc_pct is None


async def test_existing_sessions_upgrade_without_inventing_forecasts(controller):
    repo = controller.repo
    old = await repo.create_session(NOW, "ocpp", "smart", start_soc_pct=35)
    await repo.close_session(old.id, NOW, end_soc_pct=65)
    # Recreate the previous schema in the fixture's private in-memory database.
    async with repo.db.engine.begin() as conn:
        await conn.exec_driver_sql("ALTER TABLE charging_sessions DROP COLUMN planned_grid_cost")
        await conn.exec_driver_sql("ALTER TABLE charging_sessions DROP COLUMN planned_kwh")
    await repo.db.init()
    await repo.db.init()
    saved = (await repo.list_sessions())[0]
    assert saved.start_soc_pct == 35 and saved.end_soc_pct == 65
    assert saved.planned_grid_cost is None and saved.planned_kwh is None


async def test_adaptive_efficiency_is_opt_in_and_isolated_by_vehicle_and_driver(controller):
    c = controller
    c.settings.smart.planner_departure_time = "09:00"
    c.ocpp_driver = AsyncMock()
    c.ocpp_driver.name = "ocpp"
    c.ocpp_driver.get_diagnostics = lambda: {}
    c.ocpp_driver.get_state.return_value = plugged()
    c.settings.charger.driver = ChargerDriverType.OCPP
    vehicle = c.settings.get_active_vehicle()
    sample = SessionSummary(
        id=1, vehicle_id=vehicle.id, driver="ocpp", status="completed",
        mode_at_start="smart", started_at=NOW - timedelta(days=1),
        start_soc_pct=40, end_soc_pct=60, total_kwh=16,
    )
    history = [
        sample,
        sample.model_copy(update={"id": 2, "total_kwh": 14}),
        sample.model_copy(update={"driver": "mock"}),
        sample.model_copy(update={"vehicle_id": "other"}),
        sample.model_copy(update={"status": "active"}),
        sample.model_copy(update={"total_kwh": 50}),
        sample.model_copy(update={"end_soc_pct": None}),
        sample.model_copy(update={"end_soc_pct": 45, "total_kwh": 4}),
    ]
    c.repo.list_sessions = AsyncMock(return_value=history)
    assert (await c.run_once()).plan.grid_kwh == pytest.approx(2.222)
    vehicle.adaptive_charging = True
    await c.update_settings(c.settings)
    cold = (await c.run_once()).plan
    assert cold.efficiency.sample_count == 2 and not cold.efficiency.learned
    assert cold.grid_kwh == pytest.approx(2.222)
    history.append(sample.model_copy(update={"id": 3, "total_kwh": 17}))
    c.clock.advance(3600)
    live = (await c.run_once()).plan
    assert live.efficiency.learned and live.efficiency.value == 0.8
    preview = c.preview_plan(PlannerTargetType.KWH, 2, "09:00", PlanStrategy.CHEAPEST)
    assert preview.efficiency == live.efficiency
    assert preview.grid_kwh == live.grid_kwh == 2.5
    assert c.settings.smart.charging_efficiency == 0.9


async def test_remember_first_feasible_smart_estimate_before_charging(controller):
    c = controller
    c.mock_driver.get_state = AsyncMock(return_value=plugged())
    c.settings.smart.active_mode = ChargeMode.OFF
    first = await c.run_once()
    assert first.active_session.planned_grid_cost is None
    c.settings.smart.active_mode = ChargeMode.SMART
    c.settings.smart.planner_target_value = 100
    short = await c.run_once()
    assert short.plan.deadline_warning and short.active_session.planned_kwh is None
    c.settings.smart.planner_target_value = 2
    planned_session = await c.run_once()
    quote = planned_session.plan.estimated_grid_cost
    assert planned_session.active_session.planned_grid_cost == quote
    c.settings.smart.planner_target_value = 1
    await c.run_once()
    await c._close_session(NOW)
    saved = (await c.repo.list_sessions())[0]
    assert saved.planned_grid_cost == quote
    assert saved.planned_kwh == pytest.approx(2.222)


def test_export_opportunity_and_negative_feed_in():
    cfg = planned()
    prices = _make_slots(NOW, [3, 15])
    prices[1].feedin_price_c_kwh = 10
    plan = compute_charge_plan(NOW, cfg, prices, 0, None, 3, {prices[1].slot_start: 16000})
    assert plan.selected_slot_starts == [NOW]
    cfg.smart.planner_enabled = False
    prices[1].feedin_price_c_kwh = -2
    tel = SiteTelemetry(timestamp=NOW, solar_power_w=600, grid_power_w=400)
    assert ControlStateMachine().evaluate(NOW, cfg, tel, plugged(), prices[1]).target_current_a == 0
    tel.grid_power_w = -5000
    assert ControlStateMachine().evaluate(NOW, cfg, tel, plugged(), prices[1]).target_current_a == 7


async def test_expiry_and_meter(controller):
    c = controller
    await c.update_settings(c.settings)
    assert c.settings.smart.planner_departure_time.endswith("07:00:00+00:00")
    car = plugged()
    car.power_w = 7200
    for seconds, meter in [(0, 10000), (5, 10000), (10, 10020)]:
        car.meter_total_wh = meter
        now = NOW + timedelta(seconds=seconds)
        tel = SiteTelemetry(timestamp=now)
        await c._sync_session(now, car, tel, None, c.state_machine.evaluate(now, c.settings, tel, car))
    assert c._pending_sample_kwh == pytest.approx(0.02)
    c.clock.advance(1800)
    assert (await c.run_once()).plan is None
    assert not (await c.repo.load_settings()).smart.planner_enabled


async def test_vehicle_soc_follows_active_home_assistant_sensor(controller):
    cfg = controller.settings
    cupra, guest = cfg.vehicles
    cupra.soc_entity = "sensor.cupra_battery_level"
    jeep = cupra.model_copy(update={"id": "jeep", "soc_entity": "sensor.jeep_battery_level"})
    cfg.vehicles.append(jeep)
    cfg.home_assistant.vehicle_soc_entity = cupra.soc_entity
    client = controller.ha_client
    client._states[cupra.soc_entity] = {"state": "0", "last_updated": NOW.isoformat()}
    client._states[jeep.soc_entity] = {"state": "72.5", "attributes": {"unit_of_measurement": "%"}}
    assert {cupra.soc_entity, jeep.soc_entity} <= client._watched_entities(cfg)
    telemetry = client.build_telemetry(NOW, 0)
    assert telemetry.vehicle_soc_pct == 0
    assert telemetry.vehicle_soc_updated_at == NOW
    cfg.smart.active_vehicle_id = jeep.id
    assert client.build_telemetry(NOW, 0).vehicle_soc_pct == 72.5
    for invalid in ("unavailable", "unknown", "-1", "101", "nan"):
        client._states[jeep.soc_entity]["state"] = invalid
        assert client.build_telemetry(NOW, 0).vehicle_soc_pct is None
    client._states[jeep.soc_entity] = {"state": "12.5", "attributes": {"unit_of_measurement": "V"}}
    assert client.build_telemetry(NOW, 0).vehicle_soc_pct is None
    cfg.smart.active_vehicle_id = guest.id
    assert client.build_telemetry(NOW, 0).vehicle_soc_pct is None


async def test_removing_or_stale_grid_sensor_stops_control(controller):
    c = controller
    ha = c.settings.home_assistant
    ha.enabled = True
    ha.grid_power_entity = "grid"
    c.ha_client._states["grid"] = {"state": "0", "last_updated": NOW.isoformat()}
    assert c.ha_client.build_telemetry(NOW, 0).sensor_age_s == 0
    c.ha_client._states["grid"]["last_updated"] = (NOW - timedelta(seconds=90)).isoformat()
    assert (await c.run_once()).reason_code == "sensor_stale"
    c.ha_client._states["grid"]["last_updated"] = NOW.isoformat()
    c.ha_client._states["grid"]["state"] = "unavailable"
    assert (await c.run_once()).reason_code == "sensor_stale"


async def test_restart_both_clients(controller):
    for client in (HomeAssistantClient(lambda: controller.settings), MqttBridge(lambda: controller)):
        client.start()
        await asyncio.sleep(0)
        old = client._task
        await client.restart()
        assert old.cancelled() and client._task is not old and not client._task.done()
        await client.stop()


async def test_shadow_never_controls_and_history_replays(controller):
    c = controller
    c.settings.smart.shadow_mode = True
    c.settings.charger.driver = ChargerDriverType.HA_ENTITY
    c.settings.home_assistant.enabled = True
    c.ha_charger_driver = AsyncMock(name="ha")
    c.ha_charger_driver.name = "ha"
    c.ha_charger_driver.get_state.return_value = plugged()
    c.ha_charger_driver.get_diagnostics = lambda: {}
    c.ha_client.build_telemetry = lambda t, p: SiteTelemetry(
        timestamp=t, ha_connected=True, solar_valid=True
    )
    c.ha_client.call_service = AsyncMock()
    c._price_slots = _make_slots(NOW, [7, 2])
    for amps in (0, 13):
        snap = await c.run_once()
        assert snap.shadow_mode and snap.target_current_a == amps
        c.clock.advance(900)
    c.ha_charger_driver.set_current_limit.assert_not_awaited()
    c.ha_client.call_service.assert_not_awaited()
    rows = await c.repo.site_history(NOW, replay=True)
    result = replay(rows, c.settings)[0]
    assert result["samples"] == 2
    assert result["simulated"]["met"] and not result["observed"]["met"]
    assert result["simulated"]["cost"] == pytest.approx(0.04444, abs=0.001)


async def test_predictions_without_grid_meter_are_advisory(controller):
    c = controller
    c.settings.smart.active_mode = ChargeMode.NOW
    c.settings.charger.driver = ChargerDriverType.OCPP
    c.settings.home_assistant.enabled = True
    c.settings.get_active_vehicle().predict_charging_power = True
    c.settings.get_active_vehicle().capacity_kwh = 60
    c.settings.get_active_vehicle().limit_soc_pct = 90
    driver = c.ocpp_driver = AsyncMock()
    driver.name = "ocpp"
    driver.get_diagnostics = lambda: {}
    driver.get_state.return_value = plugged().model_copy(update={
        "status": ChargerHardwareStatus.CHARGING, "offered_current_a": 16, "power_w": 8000,
    })
    c.ha_client.build_telemetry = lambda t, p: SiteTelemetry(
        timestamp=t, ha_connected=True, solar_valid=True, solar_power_w=1500, sensor_age_s=9999,
        solar_forecast_w_by_slot={t: 1600, t + timedelta(hours=1): 1900},
        vehicle_soc_pct=72, vehicle_soc_updated_at=t,
    )
    for _ in range(5):
        snap = await c.run_once()
        assert snap.target_current_a == 16
        c.clock.advance(900)
    assert snap.baseload_samples == 0
    assert snap.power_estimate.charge_minutes == 90
    assert c.profiles.solar_accuracy["ahead"]["mae_w"] == 400
    preview = c.preview_plan(PlannerTargetType.SOC, 84, "08:35", PlanStrategy.IMMEDIATE)
    assert preview.power_estimate.charge_minutes == 60
    assert preview.power_estimate.schedule_risk
    assert preview.estimated_finish_at < preview.departure_at
    assert preview.amps_by_slot[NOW + timedelta(minutes=75)] == 16
    assert not preview.learned_power_used
    assert c.settings.smart.active_mode == ChargeMode.NOW
    assert not replay(await c.repo.site_history(NOW, replay=True), c.settings)


def test_plan_uses_user_limits_without_rewriting_them():
    cfg = planned()
    cfg.smart.planner_departure_time = "10:00"
    cfg.charger.min_current_a = 6
    cfg.charger.max_current_a = 13
    cfg.smart.planner_target_value = 5
    prices = _make_slots(NOW, [10] * 14)
    original = cfg.model_dump()
    plan = compute_charge_plan(NOW, cfg, prices, 0, None, 3)
    assert plan.power_range_kw == pytest.approx((4.14, 8.97))
    assert set(plan.amps_by_slot.values()) == {7, 13}
    assert cfg.model_dump() == original
    car = cfg.get_active_vehicle()
    car.min_current_a, car.max_current_a = 8, 10
    original = cfg.model_dump()
    single = compute_charge_plan(NOW, cfg, prices, 0, None, 1)
    assert single.power_range_kw == pytest.approx((1.84, 2.30))
    assert set(single.amps_by_slot.values()) == {8, 10}
    assert cfg.model_dump() == original


@pytest.mark.parametrize("strategy", list(PlanStrategy))
def test_vehicle_planning_power_reserves_enough_quarters(strategy):
    cfg = planned()
    cfg.charger.max_current_a = 13
    cfg.smart.planner_strategy = strategy
    cfg.smart.planner_target_type = PlannerTargetType.SOC
    cfg.smart.planner_target_value = 90
    cfg.smart.planner_departure_time = "18:30"
    cfg.get_active_vehicle().capacity_kwh = 58
    prices = _make_slots(NOW, [10] * 48)
    nominal = compute_charge_plan(NOW, cfg, prices, 0, 20, 3)
    assert nominal.slots_required == 21

    cfg.get_active_vehicle().planning_power_kw = 5.5
    plan = compute_charge_plan(NOW, cfg, prices, 0, 20, 3)
    assert plan.slots_required == 33 and not plan.deadline_warning
    assert plan.power_range_kw == pytest.approx((4.14, 8.97))
    assert plan.grid_kwh == pytest.approx(40.6 / 0.9, abs=0.001)
    assert max(plan.energy_by_slot.values()) == pytest.approx(1.375)
    assert list(plan.amps_by_slot.values()).count(13) >= 32
    duration = timedelta(hours=40.6 / 0.9 / 5.5)
    assert plan.latest_start == plan.departure_at - duration
    if strategy == PlanStrategy.IMMEDIATE:
        assert plan.estimated_finish_at == NOW + duration

    cfg.smart.planner_departure_time = "11:45"
    short = compute_charge_plan(NOW, cfg, prices, 0, 20, 3)
    assert short.deadline_warning
    assert short.shortfall_kwh == pytest.approx(40.6 / 0.9 - 5.25 * 5.5, abs=0.001)


def test_planning_power_respects_solar_share_and_lower_current_limits():
    cfg = planned()
    cfg.charger.max_current_a = 13
    cfg.get_active_vehicle().planning_power_kw = 5.5
    cfg.smart.planner_strategy = PlanStrategy.SOLAR
    cfg.smart.planner_departure_time = "07:00"
    cfg.smart.planner_target_value = 3
    cfg.smart.solar_forecast_enabled = True
    prices = _make_slots(NOW, [10, 10])
    later = NOW + timedelta(minutes=15)
    plan = compute_charge_plan(NOW, cfg, prices, 0, None, 3, {later: 5500},
                               house_by_slot={later: 0}, calibrated=True, current_limit_a=6)
    assert plan.amps_by_slot == {NOW: 6, later: 13}
    assert plan.grid_kwh == 1.035
    assert plan.expected_solar_kwh == 1.375
    single = compute_charge_plan(NOW, cfg, prices, 0, None, 1)
    assert single.configured_power_kw == pytest.approx(2.99)


@pytest.mark.parametrize("cap, peak, minutes, soc", [(0, 8.97, 45, 73.7), (5.5, 5.5, 60 * 6 / 5.5, 72.3)])
async def test_live_chart_and_replay_use_plan_rates_and_margin(controller, cap, peak, minutes, soc):
    from types import SimpleNamespace

    from app.api.routes_prices import get_prices

    c = controller
    c.settings.smart.planner_target_type = PlannerTargetType.SOC
    c.settings.smart.planner_target_value = 80
    c.settings.smart.planner_departure_time = "08:00"
    c.settings.smart.planner_departure_margin_min = 30
    c.settings.smart.planner_strategy = PlanStrategy.CHEAPEST
    c.settings.smart.charging_efficiency = 1
    vehicle = c.settings.get_active_vehicle()
    vehicle.capacity_kwh = 60
    vehicle.planning_power_kw = cap
    vehicle.predict_charging_power = True
    c.settings.charger.max_current_a = 13
    c.settings.charger.driver = ChargerDriverType.OCPP
    c.settings.home_assistant.enabled = True
    c.settings.home_assistant.grid_power_entity = "sensor.grid"
    driver = c.ocpp_driver = AsyncMock()
    driver.name = "ocpp"
    driver.get_diagnostics = lambda: {}
    driver.get_state.return_value = plugged()
    c.ha_client.build_telemetry = lambda t, p: SiteTelemetry(
        timestamp=t, ha_connected=True, vehicle_soc_pct=70,
    )
    for i in range(1, 5):
        stamp = NOW - timedelta(minutes=15 * i)
        await c.repo.record_site(stamp, SiteTelemetry(timestamp=stamp), {
            "prediction": {"power": {
                "vehicle": vehicle.id, "driver": "ocpp", "phases": 3, "limit": 13,
                "soc": 71, "watts": 6000,
            }},
        })
    c._price_slots = _make_slots(NOW, [10, 12, 14, 16, 18, 20])
    snap = await c.run_once()
    assert not snap.plan.learned_power_used and snap.target_current_a == 13
    assert snap.plan.configured_power_kw == pytest.approx(peak)
    assert snap.plan.estimated_finish_at == NOW + timedelta(minutes=minutes)
    prices = await get_prices(SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(controller=c))))
    assert prices["slots"][0]["planned_w"] == pytest.approx(peak * 1000)
    assert prices["slots"][0]["vehicle_soc"] == soc
    driver.get_state.return_value = plugged().model_copy(update={
        "status": ChargerHardwareStatus.CHARGING, "offered_current_a": 13,
        "measured_current_a": 8, "power_w": 5520,
    })
    await c.run_once()
    c.clock.advance(60)
    updated = await c.run_once()
    assert updated.target_current_a == 13
    assert updated.plan.energy_by_slot[NOW] == pytest.approx(peak * 14 / 60, abs=0.001)
    rows = await c.repo.site_history(NOW, replay=True)
    c.settings.smart.planner_departure_margin_min = 0
    vehicle.planning_power_kw = 3
    result = replay(rows, c.settings)[0]
    assert result["simulated"]["kwh"] == pytest.approx(peak / 4, abs=0.001)


async def test_rejected_command_no_demo_on_hardware(controller):
    c = controller
    c.settings.charger.driver = ChargerDriverType.OCPP
    driver = c.ocpp_driver = AsyncMock()
    driver.name = "ocpp"
    driver.get_state.return_value = plugged()
    driver.get_diagnostics = lambda: {}
    driver.set_current_limit.return_value = False
    snap = await c.run_once()
    assert snap.control_state == ControlState.FAULT and snap.reason_code == "command_failed"
    assert snap.target_current_a == 0 and snap.current_price is None
    assert not snap.telemetry.solar_forecast_w_by_slot


async def test_inverter_restores_only_owned_lock(controller):
    c = controller
    ha = c.ha_client
    ha._connected = True
    c.settings.battery.discharge_lock_entity = "switch.lock"
    ha._states["switch.lock"] = {"state": "on"}
    ha.call_service = AsyncMock(return_value=True)
    assert await c._battery_lock(True)
    assert await c._battery_lock(False)
    ha.call_service.assert_not_awaited()
    ha._states["switch.lock"]["state"] = "off"
    assert await c._battery_lock(True)
    assert (await c.repo.load_settings()).battery.discharge_lock_owned
    ha._states["switch.lock"]["state"] = "on"
    assert await c._battery_lock(False)
    assert not (await c.repo.load_settings()).battery.discharge_lock_owned
    assert [a.args[1] for a in ha.call_service.await_args_list] == ["turn_on", "turn_off"]


def test_profiles_learn_and_reserve():
    data = [(NOW - timedelta(weeks=i), 1200, 3000, 6000) for i in range(4)]
    profiles = Profiles(data)
    cfg = planned()
    cfg.battery.enabled = True
    solar, loads, soc = profiles.predict(
        NOW, cfg, SiteTelemetry(timestamp=NOW, battery_soc_pct=49, solar_forecast_w_by_slot={NOW: 6000})
    )
    assert solar[NOW] == 3000
    assert loads[NOW] == 1600 and soc[NOW] == 53.5
    assert loads[NOW + timedelta(minutes=15)] == 1200


def test_settings_secrets_auth_and_validation(monkeypatch):
    monkeypatch.setattr(runtime_config, "password", "secret")
    with TestClient(create_app(":memory:", enable_ocpp=False)) as client:
        assert client.get("/api/status").status_code == 401
        client.auth = ("lataamo", "secret")
        assert (
            client.get("/api/settings", headers={"Origin": "https://other.invalid"}).status_code == 401
        )
        cfg = client.get("/api/settings").json()
        cfg["home_assistant"]["token"] = "secret-ha"
        cfg["mqtt"]["password"] = "secret-mqtt"
        saved = client.put("/api/settings", json=cfg)
        assert saved.status_code == 200 and "secret-" not in saved.text
        assert client.put("/api/settings", json=saved.json()).status_code == 200
        assert client.app.state.controller.settings.home_assistant.token == "secret-ha"
        assert client.app.state.controller.settings.mqtt.password == "secret-mqtt"
        assert client.post("/api/planner/preview", json={"departure_time": "invalid"}).status_code == 422
        preview = client.post("/api/planner/preview", json={
            "target_type": "kwh", "target_value": 5, "strategy": "solar",
        }).json()
        assert preview["strategy"] == "solar" and len(preview["comparisons"]) == 5
        response = client.post("/api/planner/preview", json={
            "target_type": "kwh", "target_value": 1, "departure_margin_min": 30,
        })
        assert response.json()["departure_margin_min"] == 30
        assert client.get("/api/settings").json()["smart"]["planner_departure_margin_min"] == 0
        assert client.post("/api/planner", json={"planner_departure_margin_min": 30}).is_success
        assert client.get("/api/settings").json()["smart"]["planner_departure_margin_min"] == 30
        assert client.post("/api/planner", json={"planner_departure_margin_min": 121}).status_code == 422
        assert client.post("/api/planner/preview", json={"departure_margin_min": -1}).status_code == 422
        prices = client.get("/api/prices").json()
        assert len(prices["slots"]) == 192
        assert prices["solar_accuracy"]["current"]["samples"] == 0


async def test_switching_meters_closes_simulated_session(controller):
    c = controller
    before = await c.run_once()
    assert before.active_session.driver == "mock"
    assert before.current_price.source == "demo_nordpool"
    c.ocpp_driver = AsyncMock()
    c.ocpp_driver.reconfigure = Mock()
    c.ocpp_driver.name = "ocpp"
    c.ocpp_driver.get_diagnostics = lambda: {}
    c.ocpp_driver.get_state.return_value = plugged().model_copy(update={"meter_total_wh": 5000000})
    cfg = c.settings.model_copy(deep=True)
    cfg.charger.driver = ChargerDriverType.OCPP
    await c.update_settings(cfg)
    after = await c.run_once()
    assert after.current_price is None
    assert after.active_session.id != before.active_session.id
    assert after.active_session.total_kwh == 0
    assert after.active_session.driver == "ocpp"


def test_api_ingress_websocket_and_direct_access(monkeypatch):
    from starlette.requests import HTTPConnection

    from app.api.access import authorized

    monkeypatch.setenv("SUPERVISOR_TOKEN", "fixture")

    def connection(ip, path="/api/ws"):
        return HTTPConnection(
            dict(type="websocket", scheme="ws", path=path, client=(ip, 1234), headers=[])
        )

    assert authorized(connection("172.30.32.2"))
    assert not authorized(connection("127.0.0.1"))
    assert authorized(connection("127.0.0.1", "/api/health"))
    assert not authorized(connection("192.168.10.1", "/api/status"))


def test_solar_shortfall_replans_without_capping_the_offer():
    cfg = planned()
    cfg.smart.planner_target_value = 1.98
    cfg.charger.min_current_a = 8
    cfg.charger.max_current_a = 13
    prices = _make_slots(NOW, [11, 25])
    forecast = {NOW + timedelta(minutes=15): 16000}
    initial = compute_charge_plan(NOW, cfg, prices, 0, None, 3, forecast)
    assert not initial.is_current_slot_planned
    assert initial.amps_by_slot[NOW + timedelta(minutes=15)] == 13
    last = compute_charge_plan(
        NOW + timedelta(minutes=15), cfg, prices, 0, None, 3, forecast, actual_surplus_w=0
    )
    assert last.is_current_slot_planned and last.grid_kwh == pytest.approx(2.2)
    assert last.expected_solar_kwh == 0


async def test_ha_command_needs_readback(controller, monkeypatch):
    cfg = controller.settings.home_assistant
    cfg.enabled = True
    cfg.token = "fixture"
    ha = controller.ha_client
    ha._http.post = AsyncMock(return_value=type("Response", (), {"status_code": 200})())
    ha.fetch_entity_rest = AsyncMock(return_value={"state": "off"})
    monkeypatch.setattr(asyncio, "sleep", AsyncMock())
    assert not await ha.call_service("switch", "turn_on", {"entity_id": "switch.test"})
    ha.fetch_entity_rest.return_value = {"state": "on"}
    assert await ha.call_service("switch", "turn_on", {"entity_id": "switch.test"})
    assert ha.get_entity_state("switch.test")["state"] == "on"
    request = {"entity_id": "select.charger", "option": "charge"}
    assert not await ha.call_service("select", "select_option", request)
    ha.fetch_entity_rest.return_value = {"state": "charge"}
    assert await ha.call_service("select", "select_option", request)


async def test_min_current_above_max_rejected(controller):
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as exc:
        await controller.update_vehicle_limits(max_current_a=8, min_current_a=10)
    assert exc.value.status_code == 422
    assert controller.settings.charger.max_current_a == 16


async def test_vehicle_target_range_and_total_distance_are_read_only(controller):
    cfg = controller.settings
    car, guest = cfg.vehicles
    car.target_soc_entity = "select.cupra_target_soc"
    car.range_entity = "sensor.cupra_range"
    car.odometer_entity = "sensor.cupra_odometer"
    car.limit_soc_pct = 80
    client = controller.ha_client
    assert {car.target_soc_entity, car.range_entity, car.odometer_entity} <= client._watched_entities(cfg)
    client._states.update({
        car.target_soc_entity: {"state": "90 %"},
        car.range_entity: {"state": "100", "attributes": {"unit_of_measurement": "mi"}},
        car.odometer_entity: {"state": "42000.5", "attributes": {"unit_of_measurement": "km"}},
    })
    telemetry = client.build_telemetry(NOW, 0)
    assert telemetry.vehicle_soc_pct is None
    assert telemetry.vehicle_target_soc_pct == 90
    assert car.limit_soc_pct == 80
    assert telemetry.vehicle_range_km == pytest.approx(160.9344)
    assert telemetry.vehicle_odometer_km == 42000.5
    cfg.smart.active_vehicle_id = guest.id
    guest.range_entity = "sensor.jeep_range"
    client._states[guest.range_entity] = {"state": "45000", "attributes": {"unit_of_measurement": "m"}}
    telemetry = client.build_telemetry(NOW, 0)
    assert telemetry.vehicle_range_km == 45
    assert telemetry.vehicle_target_soc_pct is None
    assert telemetry.vehicle_odometer_km is None
    cfg.smart.active_vehicle_id = car.id
    client._states[car.target_soc_entity]["state"] = "101%"
    client._states[car.range_entity]["state"] = "-1"
    client._states[car.odometer_entity]["attributes"]["unit_of_measurement"] = "km/h"
    telemetry = client.build_telemetry(NOW, 0)
    assert telemetry.vehicle_target_soc_pct is None
    assert telemetry.vehicle_range_km is None
    assert telemetry.vehicle_odometer_km is None


async def test_selected_vehicle_is_kept_between_connections(controller):
    c = controller
    cfg = c.settings
    cfg.smart.active_mode = ChargeMode.NOW
    cfg.smart.planner_enabled = False
    cfg.charger.driver = ChargerDriverType.OCPP
    jeep = cfg.vehicles[0].model_copy(update={"id": "jeep", "name": "Jeep"})
    cfg.vehicles.append(jeep)
    driver = c.ocpp_driver = AsyncMock()
    driver.name = "ocpp"
    driver.get_state.return_value = plugged()
    driver.get_diagnostics = lambda: {}
    driver.set_current_limit.return_value = True
    cfg.home_assistant.enabled = True
    cfg.home_assistant.grid_power_entity = "sensor.grid"
    c.ha_client._connected = True
    c.ha_client._states["sensor.grid"] = {"state": "0", "last_updated": NOW.isoformat()}

    await c.set_active_vehicle("jeep")
    snap = await c.run_once()
    assert snap.active_vehicle.id == "jeep" and snap.target_current_a > 0

    driver.get_state.return_value = ChargerState(connected=True, status=ChargerHardwareStatus.AVAILABLE)
    c.clock.advance(1)
    await c.run_once()
    driver.get_state.return_value = plugged()
    snap = await c.run_once()
    assert snap.active_vehicle.id == "jeep" and snap.target_current_a > 0


async def test_guest_hours_plan_uses_cheapest_slots_and_ends_with_connection(controller):
    c = controller
    cfg = c.settings
    cfg.smart.planner_enabled = False
    cfg.charger.driver = ChargerDriverType.OCPP
    driver = c.ocpp_driver = AsyncMock()
    driver.name = "ocpp"
    driver.get_state.return_value = plugged()
    driver.get_diagnostics = lambda: {}
    driver.set_current_limit.return_value = True
    # Eight quarter-hours; the four cheapest (2 c) are the last four.
    c._price_slots = _make_slots(NOW, [9, 9, 9, 9, 2, 2, 2, 2])
    await c.set_active_vehicle("guest")
    await c.update_planner(
        guest_plan_enabled=True,
        guest_hours=1,
        guest_departure_time=(NOW + timedelta(hours=2)).isoformat(),
    )

    snap = await c.run_once()
    assert snap.plan is not None and snap.plan.target_type == PlannerTargetType.HOURS
    starts = sorted(snap.plan.energy_by_slot)
    assert starts == [NOW + timedelta(minutes=15 * i) for i in range(4, 8)]
    assert snap.plan.estimated_cost > 0
    assert snap.target_current_a == 0  # waits for the cheap hour

    driver.get_state.return_value = ChargerState(connected=True, status=ChargerHardwareStatus.AVAILABLE)
    await c.run_once()
    assert not c.settings.smart.guest_plan_enabled
    assert not (await c.repo.load_settings()).smart.guest_plan_enabled


async def test_guest_survives_link_loss_until_confirmed_unplug(controller):
    c = controller
    c.settings.charger.driver = ChargerDriverType.OCPP
    driver = c.ocpp_driver = AsyncMock()
    driver.name = "ocpp"
    driver.get_diagnostics = lambda: {}
    driver.set_current_limit.return_value = True
    driver.get_state.return_value = plugged()
    await c.set_active_vehicle("guest")
    await c.update_planner(guest_plan_enabled=True, guest_hours=1)
    initial = await c.run_once()
    for state in (
        ChargerState(connected=False),
        ChargerState(connected=True, status_known=False),
        ChargerState(connected=True, status=ChargerHardwareStatus.UNAVAILABLE),
        plugged(),
    ):
        driver.get_state.return_value = state
        snap = await c.run_once()
        assert snap.plan is not None
        assert snap.active_session.id == initial.active_session.id
    driver.get_state.return_value = ChargerState(connected=True, status=ChargerHardwareStatus.AVAILABLE)
    assert (await c.run_once()).plan is None
    assert not (await c.repo.load_settings()).smart.guest_plan_enabled


async def test_guest_unplug_detected_from_recovered_session(controller):
    c = controller
    await c.set_active_vehicle("guest")
    await c.update_planner(guest_plan_enabled=True, guest_hours=1)
    await c.run_once()
    restarted = ChargingController(c.repo, c.clock)
    restarted.settings = await c.repo.load_settings()
    restarted._active_session = await c.repo.get_active_session()
    restarted.mock_driver.set_plugged(False)
    assert (await restarted.run_once()).plan is None
    assert not (await c.repo.load_settings()).smart.guest_plan_enabled




async def test_split_grid_charging_needs_import_but_surplus_needs_both(controller):
    c = controller
    ha = c.settings.home_assistant
    ha.enabled = True
    ha.grid_meter_mode = "split"
    ha.grid_import_entity = "buy"
    ha.grid_export_entity = "sell"
    c.settings.smart.active_mode = ChargeMode.SMART
    c.settings.smart.planner_strategy = PlanStrategy.IMMEDIATE
    c.settings.charger.max_current_a = 13
    c.settings.charger.driver = ChargerDriverType.OCPP
    c.settings.site.failsafe_current_a = 0
    c._price_slots = _make_slots(NOW, [10, 15, 20])
    driver = c.ocpp_driver = AsyncMock()
    driver.name = "ocpp"
    driver.get_diagnostics = lambda: {}
    driver.get_state.return_value = plugged()
    c.ha_client._connected = True
    states = c.ha_client._states
    old = (NOW - timedelta(days=60)).isoformat()
    states["buy"] = {"state": "1800", "last_updated": NOW.isoformat()}
    for sell in (None, "0", "9000", "unavailable"):
        if sell is not None:
            states["sell"] = {"state": sell, "last_updated": old}
        snap = await c.run_once()
        assert snap.reason_code == "charging_plan_slot" and snap.target_current_a == 13
        assert snap.telemetry.grid_power_w == 1800 and snap.pv_surplus_a == 0
        assert ("grid_export_sensor", "warning") in [(a.code, a.severity) for a in snap.alerts]
        assert all(a.code != "sensor_stale" for a in snap.alerts)
    c.settings.smart.active_mode = ChargeMode.NOW
    assert (await c.run_once()).target_current_a == 13
    c.settings.smart.active_mode = ChargeMode.PV
    driver.get_state.return_value.power_w = 8500
    assert (await c.run_once()).target_current_a == 0
    states["sell"] = {"state": "7000", "last_updated": NOW.isoformat()}
    recovered = await c.run_once()
    assert recovered.pv_surplus_a > 0 and recovered.telemetry.grid_power_w == -5200
    assert all(a.code != "grid_export_sensor" for a in recovered.alerts)
    c.settings.smart.active_mode = ChargeMode.NOW
    states["buy"]["last_updated"] = old
    blocked = await c.run_once()
    assert blocked.reason_code == "sensor_stale" and blocked.target_current_a == 0
    states["buy"]["last_updated"] = NOW.isoformat()
    c.ha_client._connected = False
    assert (await c.run_once()).target_current_a == 0


async def test_split_grid_identifies_invalid_and_quiet_export(controller):
    ha = controller.settings.home_assistant
    ha.enabled = True
    ha.grid_meter_mode = "split"
    ha.grid_import_entity = "buy"
    ha.grid_export_entity = "sell"
    client = controller.ha_client
    client._connected = True
    client._states["buy"] = {"state": "1800", "last_updated": NOW.isoformat()}
    sell = client._states["sell"] = {
        "state": "0", "last_updated": (NOW - timedelta(minutes=10)).isoformat(),
    }
    telemetry = client.build_telemetry(NOW, 0)
    assert telemetry.sensor_age_s == 600
    sell["last_reported"] = NOW.isoformat()
    telemetry = client.build_telemetry(NOW, 0)
    assert telemetry.sensor_age_s == 0 and telemetry.grid_power_w == 1800
    for value, unit, expected in [("0", "kWh", "unit"), ("-1", "W", "negative"), ("unknown", "W", None)]:
        sell.update(state=value, attributes={"unit_of_measurement": unit})
        telemetry = client.build_telemetry(NOW, 0)
        health = {s.key: s for s in telemetry.sensor_health}
        assert health["grid_import"].status == "fresh"
        assert health["grid_export"].status == "unavailable"
        assert health["grid_export"].issue == expected
        assert telemetry.sensor_age_s == 9999


async def test_sensor_health_distinguishes_zero_stale_invalid_and_disconnected(controller):
    c = controller
    ha = c.settings.home_assistant
    ha.enabled = True
    ha.grid_power_entity = "grid"
    ha.solar_power_entity = "solar"
    ha.vehicle_soc_entity = "soc"
    c.settings.battery.enabled = True
    c.settings.battery.soc_entity = "missing"
    c.settings.battery.power_entity = "invalid"
    client = c.ha_client
    client._connected = True
    old = (NOW - timedelta(minutes=10)).isoformat()
    client._states.update({
        "grid": {"state": "0", "last_updated": old, "last_reported": NOW.isoformat()},
        "solar": {"state": "100", "last_updated": old},
        "soc": {"state": "0%", "last_updated": old},
        "invalid": {"state": "NaN", "last_updated": NOW.isoformat()},
    })
    readings = {s.key: s for s in client.build_telemetry(NOW, 0).sensor_health}
    assert {k: v.status for k, v in readings.items()} == {
        "grid": "fresh", "solar": "stale", "vehicle_soc": "fresh",
        "battery_soc": "unavailable", "battery_power": "unavailable",
    }
    assert readings["grid"].age_s == 0 and readings["solar"].age_s == 600
    assert readings["vehicle_soc"].limit_s == 1800
    client._states["solar"]["last_updated"] = "bad timestamp"
    assert next(s for s in client.build_telemetry(NOW, 0).sensor_health if s.key == "solar").status == "unknown"
    client._connected = False
    snap = await c.run_once()
    assert {s.status for s in snap.telemetry.sensor_health} == {"offline"}
    assert [a.code for a in snap.alerts if a.code != "price_missing"] == ["ha_offline"]


async def test_alert_lifecycle_and_automation_sensors(controller):
    from app.integrations.mqtt_bridge import build_state_payload

    c = controller
    c.settings.smart.planner_departure_time = "10:00"  # No imminent unplug reminder on recovery.
    c.settings.charger.driver = ChargerDriverType.OCPP
    c.settings.tariff.price_source = "fixed"
    driver = c.ocpp_driver = AsyncMock()
    driver.name = "ocpp"
    driver.get_diagnostics = lambda: {}
    driver.set_current_limit.return_value = True
    car = driver.get_state.return_value = plugged()
    car.meter_stale = True
    snap = await c.run_once()
    assert [a.code for a in snap.alerts] == ["meter_stale"]
    assert build_state_payload(snap, c.settings)["charging_problem"] is True
    c.clock.advance(10)
    repeated = await c.run_once()
    assert repeated.alerts[0].since == NOW
    car.meter_stale = False
    car.current_mismatch = True
    c.clock.advance(10)
    changed = await c.run_once()
    assert changed.control_state == snap.control_state == ControlState.FAULT
    assert build_state_payload(changed, c.settings)["primary_alert"] == "current_mismatch"
    driver.get_state.return_value = ChargerState(connected=True, status=ChargerHardwareStatus.AVAILABLE)
    c.clock.advance(10)
    recovered = await c.run_once()
    assert not recovered.alerts
    payload = build_state_payload(recovered, c.settings)
    assert payload["charging_problem"] is False and payload["primary_alert"] == "none"
    events = await c.repo.list_control_events()
    assert sorted((e.event_type, e.metadata["alert_code"]) for e in events if e.event_type.startswith("alert_")) == [
        ("alert_opened", "current_mismatch"), ("alert_opened", "meter_stale"),
        ("alert_resolved", "current_mismatch"), ("alert_resolved", "meter_stale"),
    ]
    driver.get_state.return_value = ChargerState(connected=False)
    assert (await c.run_once()).alerts[0].code == "ocpp_offline"


async def test_alert_priority_and_missing_grid_deduplication(controller):
    c = controller
    c.settings.charger.driver = ChargerDriverType.OCPP
    c.settings.home_assistant.enabled = True
    c.settings.home_assistant.grid_power_entity = "grid"
    c.ha_client._connected = True
    driver = c.ocpp_driver = AsyncMock()
    driver.name = "ocpp"
    driver.get_diagnostics = lambda: {}
    driver.get_state.return_value = plugged()
    driver.set_current_limit.return_value = False
    snap = await c.run_once()
    assert [a.code for a in snap.alerts] == ["command_failed", "sensor_stale", "price_missing"]
    driver.set_current_limit.return_value = True
    snap = await c.run_once()
    assert snap.reason_code == "sensor_stale"
    assert [a.code for a in snap.alerts] == ["sensor_stale", "price_missing"]


async def test_quiet_sensor_refresh_never_overwrites_a_newer_websocket_event(controller):
    cfg = controller.settings
    cfg.home_assistant.enabled = True
    cfg.home_assistant.grid_power_entity = "grid"
    cfg.home_assistant.solar_power_entity = "solar"
    ha = controller.ha_client
    ha._connected = True
    old = (NOW - timedelta(minutes=10)).isoformat()
    ha._states = {key: {"state": "0", "last_updated": old} for key in ("grid", "solar")}

    async def fetch(url, token, entity):
        if entity == "grid":
            ha._states["grid"] = {"state": "4200", "last_updated": NOW.isoformat()}
        return {"state": "0", "last_updated": old, "last_reported": NOW.isoformat()}

    ha.fetch_entity_rest = fetch
    await ha._refresh_sensor_reports(cfg, dict(ha._states))
    telemetry = ha.build_telemetry(NOW, 0)
    assert telemetry.grid_power_w == 4200
    assert telemetry.solar_valid
    assert all(sensor.status == "fresh" for sensor in telemetry.sensor_health)


async def test_forecast_points_survive_replanning_and_notification_is_opt_in(controller):
    c = controller
    c.settings.charger.driver = ChargerDriverType.OCPP
    driver = c.ocpp_driver = AsyncMock()
    driver.name = "ocpp"
    driver.get_state.return_value = plugged()
    driver.get_diagnostics = lambda: {}
    c.settings.home_assistant.enabled = True
    c.ha_client._connected = True
    c.ha_client.call_service = AsyncMock(return_value=True)
    c.settings.smart.planner_departure_time = "07:30"
    c._price_slots = _make_slots(NOW, [20, 15, 10, 5] + [10] * 9)
    first = await c.run_once()
    assert first.plan.next_three_hours_c_kwh == 10
    assert first.active_session.forecast[-1][1] == pytest.approx(first.active_session.planned_kwh, abs=0.001)
    c.settings.smart.planner_target_value = 40
    second = await c.run_once()
    assert second.schedule_change == "target" and second.plan.deadline_warning
    assert second.active_session.forecast == first.active_session.forecast
    c.ha_client.call_service.assert_not_called()
    c.settings.home_assistant.notify_deadline = True
    await c.run_once()
    await c._notification_task
    await c.run_once()
    c.ha_client.call_service.assert_awaited_once()
    assert c.ha_client.call_service.call_args.args[:2] == ("persistent_notification", "create")


def test_export_vat_basis_respects_fee_and_negative_spot():
    from app.integrations.price_parser import compute_feedin_c_kwh

    tariff = planned().tariff
    tariff.feedin_deduction_c = 0
    assert compute_feedin_c_kwh(2.51, tariff) == 2
    tariff.feedin_includes_vat = True
    assert compute_feedin_c_kwh(2.51, tariff) == 2.51
    tariff.feedin_deduction_c = 0.3
    assert compute_feedin_c_kwh(-2.51, tariff) == -2.81


async def test_missed_quarter_moves_energy_to_next_slot_and_preserves_original(controller):
    c = controller
    c.settings.smart.planner_departure_time = "08:00"
    c.settings.charger.max_current_a = 13
    c.settings.charger.driver = ChargerDriverType.OCPP
    driver = c.ocpp_driver = AsyncMock()
    driver.name = "ocpp"
    driver.get_state.return_value = plugged()
    driver.get_diagnostics = lambda: {}
    c._price_slots = _make_slots(NOW, [2, 4, 6, 8, 10, 12])
    first = await c.run_once()
    assert first.plan.amps_by_slot == {NOW: 13}
    c.clock.advance(900)
    second = await c.run_once()
    assert second.plan.amps_by_slot == {NOW + timedelta(minutes=15): 13}
    assert second.schedule_change == "later"
    assert second.active_session.forecast == first.active_session.forecast
    assert second.plan.estimated_finish_at == first.plan.estimated_finish_at + timedelta(minutes=15)


async def test_temporary_action_restores_saved_mode_and_cancels_on_disconnect(controller):
    c = controller
    await c.set_mode(ChargeMode.OFF)
    await c.set_temporary("charge_30")
    live = await c.run_once()
    assert live.mode == ChargeMode.NOW and live.target_current_a > 0
    assert live.temporary.return_mode == c.settings.smart.active_mode == ChargeMode.OFF
    c.clock.advance(1800)
    live = await c.run_once()
    assert live.mode == ChargeMode.OFF and live.target_current_a == 0 and live.temporary is None
    await c.set_mode(ChargeMode.NOW)
    await c.set_temporary("pause_30")
    assert (await c.run_once()).target_current_a == 0
    await c.set_mode(ChargeMode.NOW)
    assert (await c.run_once()).temporary is None
    await c.set_temporary("charge_60")
    c.mock_driver.set_plugged(False)
    assert (await c.run_once()).temporary is None


async def test_departure_watch_and_explicit_activation(controller):
    c = controller
    await c.set_mode(ChargeMode.OFF)
    await c.update_planner(planner_enabled=True, auto_margin=True)
    assert "departure_off" in {a.code for a in (await c.run_once()).alerts}
    await c.set_temporary("charge_30")
    await c.update_planner(activate_smart=True)
    live = await c.run_once()
    assert live.mode == ChargeMode.SMART and live.temporary is None
    assert live.plan.auto_margin
    c.mock_driver.set_plugged(False)
    assert "departure_unplugged" in {a.code for a in (await c.run_once()).alerts}


async def test_temporary_respects_limits_and_resumes_timer(controller):
    from fastapi import HTTPException

    from app.core.models import ChargingWindow
    from app.integrations.mqtt_bridge import build_state_payload

    c = controller
    await c.set_mode(ChargeMode.SCHEDULE)
    await c.set_schedule([ChargingWindow(weekdays=[5], start="10:00", end="12:00")], [])
    c.mock_driver.set_soc(95)
    await c.set_temporary("charge_60")
    assert (await c.run_once()).target_current_a == 0
    c.mock_driver.set_soc(50)
    await c.update_vehicle_limits(max_current_a=10)
    live = await c.run_once()
    assert live.target_current_a == 10
    assert build_state_payload(live, c.settings)["temporary"] == "charge_60"
    await c.set_temporary("cancel")
    live = await c.run_once()
    assert live.mode == ChargeMode.SCHEDULE and live.target_current_a == 0
    assert live.schedule_transition_at == NOW.replace(hour=10, minute=0)
    assert build_state_payload(live, c.settings)["next_planned_start"] == live.schedule_transition_at.isoformat()
    c.settings.smart.shadow_mode = True
    with pytest.raises(HTTPException):
        await c.set_temporary("charge_30")
    c.settings.smart.shadow_mode = False
    c.mock_driver.set_plugged(False)
    with pytest.raises(HTTPException):
        await c.set_temporary("charge_30")


async def test_departure_watch_checks_limits_and_known_connection(controller):
    from app.core.diagnostics import departure_risk

    c = controller
    c.settings.smart.planner_target_type = PlannerTargetType.SOC
    c.settings.smart.planner_target_value = 80
    snap = await c.run_once()
    snap.telemetry.vehicle_target_soc_pct = 70
    assert departure_risk(snap) == "departure_limit"
    snap.charger.vehicle_plugged = False
    snap.charger.status_known = False
    assert departure_risk(snap) is None
    snap.charger.status_known = True
    snap.charger.status = ChargerHardwareStatus.AVAILABLE
    snap.plan.latest_start = NOW + timedelta(hours=2)
    assert departure_risk(snap) is None
    snap.plan.latest_start = NOW + timedelta(minutes=15)
    assert departure_risk(snap) == "departure_unplugged"
    snap.shadow_mode = True
    assert departure_risk(snap) is None


@pytest.mark.parametrize("mode", list(ChargeMode))
async def test_charger_lock_beats_all_modes_and_low_soc(mode):
    cfg = planned()
    cfg.smart.active_mode = mode
    cfg.smart.require_approval = True
    cfg.get_active_vehicle().min_soc_pct = 40
    telemetry = SiteTelemetry(timestamp=NOW, vehicle_soc_pct=10, grid_power_w=-9000)
    decision = ControlStateMachine().evaluate(NOW, cfg, telemetry, plugged(), None)
    assert decision.target_current_a == 0 and decision.reason_code == "approval_required"


async def test_charger_lock_warns_if_power_continues(controller):
    from app.core.diagnostics import active_alerts

    await controller.configure_access(True)
    snap = await controller.run_once()
    snap.charger.power_w = 2300
    alerts = active_alerts(snap, controller.settings, None)
    assert any(a.code == "locked_power" and a.severity == "error" for a in alerts)
