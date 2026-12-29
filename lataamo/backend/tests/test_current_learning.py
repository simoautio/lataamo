from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.api.routes_prices import get_prices
from app.core.clock import ManualClock
from app.core.controller import ChargingController
from app.core.models import (
    AppSettings,
    ChargeMode,
    ChargerDriverType,
    ChargerHardwareStatus,
    ChargerState,
    PlannerTargetType,
    PlanStrategy,
    SensorHealth,
    SiteTelemetry,
)
from app.core.replay import replay
from app.db.database import Database
from app.db.repository import Repository

NOW = datetime(2026, 12, 12, 6, 30, tzinfo=UTC)


@pytest.fixture
async def controller():
    db = Database(":memory:")
    await db.init()
    driver = AsyncMock()
    driver.name = "ocpp"
    driver.get_diagnostics = lambda: {}
    c = ChargingController(Repository(db), ManualClock(NOW), ocpp_driver=driver)
    c.settings = AppSettings.model_validate({
        "site": {"timezone": "UTC"},
        "charger": {"driver": "ocpp", "max_current_a": 13},
        "smart": {"active_mode": "now", "active_vehicle_id": "born", "charging_efficiency": 1},
        "vehicles": [
            {"id": "born", "name": "Born", "capacity_kwh": 60, "learn_max_current": True},
            {"id": "guest", "name": "Guest", "learn_max_current": True},
        ],
    })
    try:
        yield c
    finally:
        await c.ha_client.stop()
        await db.close()


async def interval(c, watts=7500, amps=11, **overrides):
    start = c.clock.now()
    for seconds in (0, 30, 60, 90):
        c.clock.set(start + timedelta(seconds=seconds))
        state = ChargerState(
            connected=True, vehicle_plugged=True, status=ChargerHardwareStatus.CHARGING,
            power_w=watts, measured_current_a=amps, last_meter_at=c.clock.now(),
            requested_current_a=13, acknowledged_current_a=13, offered_current_a=13,
        )
        c.ocpp_driver.get_state.return_value = state.model_copy(update=overrides)
        snap = await c.run_once()
    c.clock.set(start + timedelta(minutes=15))
    return snap


async def test_repeated_peak_drives_live_plan_preview_chart_and_replay_after_restart(controller):
    c = controller
    # Ignore a temporary dip and a single high reading. The station omits Current.Offered.
    await interval(c, 5520, 8)
    await interval(c)
    early = await interval(c, 8970, 13)
    assert early.current_estimate.peak_a is None
    assert c.preview_plan(PlannerTargetType.KWH, 8, "08:15", PlanStrategy.IMMEDIATE).configured_power_kw == 8.97
    await interval(c)
    await c.repo.save_settings(c.settings)
    restart = ChargingController(c.repo, c.clock, ocpp_driver=c.ocpp_driver)
    restart.settings = await c.repo.load_settings()
    cfg = restart.settings
    cfg.smart.active_mode = ChargeMode.SMART
    cfg.smart.planner_enabled = True
    cfg.smart.planner_strategy = PlanStrategy.IMMEDIATE
    cfg.smart.planner_target_type = PlannerTargetType.SOC
    cfg.smart.planner_target_value = 80
    cfg.smart.planner_departure_time = "08:30"
    cfg.home_assistant.enabled = True
    restart.ha_client.build_telemetry = lambda t, p: SiteTelemetry(
        timestamp=t, ha_connected=True, vehicle_soc_pct=67, vehicle_soc_updated_at=t,
    )
    cfg.tariff.price_source = "fixed"
    try:
        snap = await restart.run_once()
        assert [s.current_a for s in snap.current_estimate.history] == [11, 13, 11, 8]
        assert snap.current_estimate.peak_a == snap.plan.learned_current_a == 11
        assert snap.plan.learned_power_used and snap.plan.configured_power_kw == 7.5
        assert snap.plan.power_source == "learned"
        assert snap.plan.shortfall_kwh == 0.3 and snap.plan.deadline_warning
        assert snap.target_current_a == 13 and cfg.current_limits_a() == (6, 13)
        assert cfg.get_active_vehicle().planning_power_kw == 0
        for strategy in PlanStrategy:
            preview = restart.preview_plan(PlannerTargetType.KWH, 8, "08:30", strategy)
            assert preview.learned_current_a == 11
            assert preview.configured_power_kw == 7.5 and preview.shortfall_kwh == 0.5
            assert len(preview.comparisons) == 5
            assert all(p.shortfall_kwh == 0.5 for p in preview.comparisons)
        prices = await get_prices(SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(controller=restart))))
        assert prices["slots"][0]["planned_w"] == 7500
        cfg.get_active_vehicle().planning_power_kw = 6
        manual = await restart.run_once()
        assert manual.plan.configured_power_kw == 6 and not manual.plan.learned_power_used
        assert manual.plan.power_source == "manual"
        assert manual.current_estimate.peak_a == 11
        rows = await c.repo.site_history(NOW, replay=True)
        assert replay(rows, cfg)[0]["simulated"]["kwh"] == pytest.approx(1.875)
    finally:
        await restart.ha_client.stop()


async def test_born_preview_and_solar_outlook_use_measured_power_before_saving_plan(controller):
    c = controller
    c.settings.get_active_vehicle().capacity_kwh = 58
    c.settings.smart.charging_efficiency = 0.9
    c.settings.smart.solar_forecast_confidence = 1
    c.settings.smart.expected_house_baseload_w = 0
    c.settings.tariff.price_source = "fixed"
    c.settings.home_assistant.enabled = True
    c.ha_client.build_telemetry = lambda t, p: SiteTelemetry(
        timestamp=t, ha_connected=True, vehicle_soc_pct=20, vehicle_soc_updated_at=t,
        sensor_age_s=9999, solar_forecast_w_by_slot={t: 7500},
    )
    for _ in range(4):
        await interval(c)
    assert (await c.run_once()).plan is None
    preview = c.preview_plan(PlannerTargetType.SOC, 90, "14:30", PlanStrategy.IMMEDIATE)
    # 40.6 kWh in the battery requires 45.11 kWh from the wall, just over 6 hours.
    assert len(preview.amps_by_slot) == 25
    assert preview.estimated_finish_at == c.clock.now() + timedelta(hours=6, seconds=53, microseconds=333333)
    prices = await get_prices(SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(controller=c))))
    slot = prices["slots"][0]
    assert slot["total_price_c_kwh"] > slot["feedin_price_c_kwh"]
    assert slot["effective_price_c_kwh"] == slot["feedin_price_c_kwh"]


async def test_ignore_load_management_stale_and_partial_readings(controller):
    c = controller
    await interval(c, reported_offer_a=11)
    await interval(c, acknowledged_current_a=10)
    await interval(c, requested_current_a=10)
    await interval(c, offered_current_a=9)
    await interval(c, last_meter_at=NOW)
    await interval(c, meter_stale=True)
    await interval(c, watts=100, amps=0.15)
    await interval(c, watts=13000, amps=19)
    await interval(c, watts=2500, amps=11)
    await interval(c, last_meter_at=None)
    c.settings.home_assistant.enabled = True
    c.settings.home_assistant.grid_phase_limit_a = 25
    c.ha_client.build_telemetry = lambda t, p: SiteTelemetry(
        timestamp=t, ha_connected=True, grid_currents_a=(24.5, 14, 14), grid_power_w=13000,
        sensor_health=[SensorHealth(key=f"grid_l{i}", status="fresh", limit_s=60) for i in (1, 2, 3)],
    )
    limited = await interval(c)
    assert limited.load_management.source == "phases"
    c.ha_client.build_telemetry = lambda t, p: SiteTelemetry(
        timestamp=t, ha_connected=True, vehicle_soc_pct=95, vehicle_soc_updated_at=t,
    )
    assert (await interval(c)).current_estimate.history == []
    c.settings.home_assistant.enabled = False
    snap = await interval(c, 7500, None, reported_offer_a=13)
    assert len(snap.current_estimate.history) == 1
    assert snap.current_estimate.history[0].current_a == pytest.approx(10.87, abs=0.01)


async def test_ha_power_reports_need_distinct_timestamps_and_ignore_shadow_mode(controller):
    c = controller
    c.settings.home_assistant.enabled = True
    c.settings.charger.driver = ChargerDriverType.HA_ENTITY
    c.settings.charger.ha_power_entity = "sensor.wallbox_power"
    driver = c.ha_charger_driver = AsyncMock()
    driver.name = "ha_entity"
    driver.get_diagnostics = lambda: {}
    driver.get_state.return_value = ChargerState(
        connected=True, vehicle_plugged=True, status=ChargerHardwareStatus.CHARGING,
        power_w=7500, offered_current_a=13,
    )
    reported = NOW
    c.ha_client.build_telemetry = lambda t, p: SiteTelemetry(
        timestamp=t, ha_connected=True, sensor_age_s=9999,
        sensor_health=[SensorHealth(key="charger_power", status="fresh",
                                    age_s=(t - reported).total_seconds(), limit_s=60)],
    )
    for _ in range(3):
        snap = await c.run_once()
        c.clock.advance(30)
    assert not snap.current_estimate.history
    for watts in (7500, 8970, 7500):
        reported = c.clock.now()
        driver.get_state.return_value.power_w = watts
        snap = await c.run_once()
        c.clock.advance(30)
    assert len(snap.current_estimate.history) == 1
    assert snap.current_estimate.history[0].power_kw == 7.5
    c.settings.smart.shadow_mode = True
    assert (await c.run_once()).current_estimate is None


async def test_relearn_higher_current_but_isolate_car_station_limit_phases_and_old_data(controller):
    c = controller
    for _ in range(4):
        snap = await interval(c)
    assert snap.current_estimate.peak_a == 11
    assert (await interval(c, 8970, 13)).current_estimate.peak_a == 11
    assert (await interval(c, 8970, 13)).current_estimate.peak_a == 13
    assert (await interval(c, 5520, 8)).current_estimate.peak_a == 13
    original = c.settings.model_copy(deep=True)
    for change in (
        {"max_current_a": 16}, {"phases_configured": 1}, {"ocpp_charge_point_id": "second"},
    ):
        c.settings.charger = original.charger.model_copy(update=change)
        assert (await c.run_once()).current_estimate.history == []
    c.settings = original.model_copy(deep=True)
    c.settings.get_active_vehicle().id = c.settings.smart.active_vehicle_id = "other"
    assert (await c.run_once()).current_estimate.history == []
    c.settings.get_active_vehicle().learn_max_current = False
    assert (await c.run_once()).current_estimate is None
    c.settings = original
    assert (await c.run_once()).current_estimate.peak_a == 13
    c.clock.advance(29 * 86400)
    assert (await c.run_once()).current_estimate.history == []
    c.settings.smart.active_vehicle_id = "guest"
    assert (await c.run_once()).current_estimate is None
    c.settings.charger.driver = ChargerDriverType.MOCK
    c.settings.smart.active_vehicle_id = "born"
    assert (await c.run_once()).current_estimate is None
