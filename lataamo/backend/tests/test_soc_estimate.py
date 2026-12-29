from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, Mock

import pytest

from app.core.clock import ManualClock
from app.core.controller import ChargingController
from app.core.models import (
    ChargerDriverType,
    ChargerHardwareStatus,
    ChargerState,
    PlannerTargetType,
    PlanStrategy,
)
from app.db.database import Database
from app.db.repository import Repository
from tests.test_planner import _make_slots

NOW = datetime(2026, 12, 12, 6, 30, tzinfo=UTC)


def report(c, percent, stamp=None):
    c.ha_client._states["sensor.cupra"] = {
        "state": str(percent), "last_updated": (stamp or c.clock.now()).isoformat(),
    }


@pytest.fixture
async def car():
    db = Database(":memory:")
    await db.init()
    meter = ChargerState(
        connected=True, vehicle_plugged=True, status=ChargerHardwareStatus.CHARGING,
        meter_total_wh=10000, power_w=10000, transaction_id=42, protocol_version="ocpp1.6",
    )
    driver = AsyncMock()
    driver.name = "ocpp"
    driver.get_diagnostics = Mock(return_value={})
    driver.get_state.return_value = meter
    driver.set_current_limit.return_value = True
    c = ChargingController(Repository(db), ManualClock(NOW), ocpp_driver=driver)
    cfg = c.settings
    cfg.charger.driver = ChargerDriverType.OCPP
    cfg.home_assistant.enabled = True
    cfg.home_assistant.grid_power_entity = ""
    cfg.site.timezone = "UTC"
    cfg.smart.planner_enabled = True
    cfg.smart.planner_target_value = 30
    cfg.smart.planner_departure_time = "10:00"
    v = cfg.get_active_vehicle()
    v.capacity_kwh = 77
    v.min_soc_pct = 20
    v.soc_entity = "sensor.cupra"
    c._price_slots = _make_slots(NOW, [30] * 6 + [2] * 8)
    c.ha_client._connected = True
    report(c, 17)
    try:
        yield c, meter
    finally:
        await c.ha_client.stop()
        await db.close()


async def test_minimum_hands_back_to_plan_before_next_car_report(car):
    c, meter = car
    assert (await c.run_once()).charge_source == "min_soc"
    c.clock.advance(600)
    meter.meter_total_wh += 1700
    partial = await c.run_once()
    assert partial.charge_source == "min_soc"
    assert partial.estimated_remaining_s == pytest.approx(3392, abs=1)
    c.clock.advance(300)
    meter.meter_total_wh += 900
    snap = await c.run_once()
    assert snap.reason_code == "standby_smart_plan"
    assert snap.target_current_a == 0
    assert snap.telemetry.vehicle_soc_pct == 17
    assert snap.telemetry.vehicle_soc_estimated_pct == pytest.approx(20.039, abs=0.001)
    assert snap.plan.target_kwh_remaining == 7.67
    assert c.preview_plan(PlannerTargetType.SOC, 30, "10:00", PlanStrategy.CHEAPEST).target_kwh_remaining == 7.67
    assert snap.active_session.end_soc_pct == 17
    assert snap.active_session.total_kwh == 2.6
    # A repeated value with new attributes must not re-enable minimum charging.
    meter.power_w = 0
    c.clock.advance(10)
    report(c, 17)
    assert (await c.run_once()).target_current_a == 0
    c.clock.advance(10)
    report(c, 19)
    corrected = await c.run_once()
    assert corrected.telemetry.vehicle_soc_estimated_pct is None
    assert corrected.charge_source == "min_soc"
    assert corrected.plan.target_kwh_remaining == 8.47


async def test_restart_counts_only_meter_delta_since_latest_report(car):
    c, meter = car
    await c.run_once()
    c.clock.advance(600)
    meter.meter_total_wh += 1500
    report(c, 18)
    await c.run_once()
    c.clock.advance(300)
    meter.meter_total_wh += 800
    await c.run_once()
    c.clock.advance(360)
    meter.meter_total_wh += 1000
    restarted = ChargingController(c.repo, c.clock, ocpp_driver=c.ocpp_driver)
    restarted.settings = c.settings
    restarted._price_slots = c.price_slots
    restarted.ha_client._connected = True
    report(restarted, 18, NOW + timedelta(minutes=10))
    try:
        await restarted._restore_session()
        snap = await restarted.run_once()
        assert snap.target_current_a == 0
        assert snap.plan.target_kwh_remaining == 7.62
        assert snap.active_session.total_kwh == 3.3
    finally:
        await restarted.ha_client.stop()


@pytest.mark.parametrize("case", ["stale", "reset", "jump", "preheat", "old_report", "fault"])
async def test_unreliable_energy_does_not_advance_soc(car, case):
    c, meter = car
    if case == "old_report":
        report(c, 17, NOW - timedelta(hours=2))
    if case == "preheat":
        c.settings.smart.planner_precondition_min = 60
        c.settings.smart.planner_departure_time = "07:00"
    await c.run_once()
    c.clock.advance(300)
    meter.meter_total_wh = {"reset": 50, "jump": 99000}.get(case, 10800)
    meter.meter_stale = case == "stale"
    meter.current_mismatch = case == "fault"
    snap = await c.run_once()
    assert snap.telemetry.vehicle_soc_estimated_pct is None
    assert snap.plan.target_kwh_remaining == 10.01


async def test_unplug_discards_estimate(car):
    c, meter = car
    await c.run_once()
    c.clock.advance(900)
    meter.meter_total_wh += 2600
    assert (await c.run_once()).target_current_a == 0
    meter.vehicle_plugged = False
    meter.status = ChargerHardwareStatus.AVAILABLE
    assert (await c.run_once()).active_session is None
    meter.vehicle_plugged = True
    meter.status = ChargerHardwareStatus.PREPARING
    assert (await c.run_once()).charge_source == "min_soc"


async def test_power_only_needs_two_fresh_measurements_and_short_interval(car):
    c, meter = car
    meter.meter_available = False
    meter.last_meter_at = NOW
    await c.run_once()
    meter.last_meter_at = c.clock.advance(30)
    assert (await c.run_once()).plan.target_kwh_remaining == 9.935
    c.clock.advance(600)
    assert (await c.run_once()).plan.target_kwh_remaining == 9.935


async def test_minimum_does_not_restart_when_ocpp_pauses_transaction(car):
    c, meter = car
    await c.run_once()
    c.clock.advance(900)
    meter.meter_total_wh += 2600
    await c.run_once()
    meter.transaction_id = None
    meter.status = ChargerHardwareStatus.SUSPENDED_EVSE
    meter.power_w = 0
    c.clock.advance(30)
    assert (await c.run_once()).reason_code == "standby_smart_plan"


async def test_irregular_polling_uses_meter_sample_time(car):
    c, meter = car
    meter.last_meter_at = NOW
    await c.run_once()
    c.clock.advance(15)
    meter.last_meter_at = NOW + timedelta(seconds=10)
    meter.meter_total_wh += 30
    await c.run_once()
    meter.last_meter_at = c.clock.advance(5)
    meter.meter_total_wh += 30
    assert (await c.run_once()).plan.target_kwh_remaining == 9.956


async def test_cached_report_during_ha_outage_does_not_restart_minimum(car):
    c, meter = car
    await c.run_once()
    c.clock.advance(900)
    meter.meter_total_wh += 2600
    assert (await c.run_once()).target_current_a == 0
    c.ha_client._connected = False
    c.clock.advance(10)
    assert (await c.run_once()).target_current_a == 0


async def test_missing_sensor_and_switching_profiles_do_not_inherit_soc(car):
    c, meter = car
    await c.run_once()
    c.clock.advance(900)
    meter.meter_total_wh += 2600
    assert (await c.run_once()).target_current_a == 0
    report(c, "unknown")
    missing = await c.run_once()
    assert missing.telemetry.planning_soc_pct is None
    assert missing.charge_source != "min_soc"
    other = c.settings.get_active_vehicle().model_copy(update={"id": "second"})
    c.settings.vehicles.append(other)
    c.settings.smart.active_vehicle_id = "second"
    report(c, 17)
    assert (await c.run_once()).charge_source == "min_soc"


async def test_no_extrapolation_past_one_hour_until_car_updates(car):
    c, meter = car
    await c.run_once()
    c.clock.advance(900)
    meter.meter_total_wh += 2600
    assert (await c.run_once()).plan.target_kwh_remaining == 7.67
    c.clock.advance(3000)
    meter.meter_total_wh += 6000
    assert (await c.run_once()).plan.target_kwh_remaining == 7.67
    report(c, 25)
    assert (await c.run_once()).plan.target_kwh_remaining == 3.85
