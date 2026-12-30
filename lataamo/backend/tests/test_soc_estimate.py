from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import HTTPException

from app.core.clock import ManualClock
from app.core.controller import ChargingController
from app.core.models import (
    ChargerDriverType,
    ChargerHardwareStatus,
    ChargerState,
    PlannerTargetType,
    PlanStrategy,
)
from app.core.soc import SocTracker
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
    assert missing.telemetry.vehicle_soc_source == "last"
    assert missing.telemetry.planning_soc_pct == pytest.approx(20.039, abs=0.001)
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


@pytest.fixture
async def unknown(car):
    """The car reports nothing. The goal is 80 % with cheap prices all day."""
    c, meter = car
    c.settings.get_active_vehicle().soc_entity = ""
    c.settings.smart.planner_target_value = 80
    c.settings.smart.planner_departure_time = "16:00"
    c._price_slots = _make_slots(NOW, [2] * 40)
    yield c, meter


async def charge(c, meter, minutes, kw=10):
    snap = None
    for _ in range(minutes):
        c.clock.advance(60)
        meter.meter_total_wh += kw * 1000 / 60
        snap = await c.run_once()
    return snap


async def test_unknown_level_plans_for_an_empty_battery(unknown):
    c, meter = unknown
    snap = await c.run_once()
    assert snap.telemetry.vehicle_soc_source == "assumed"
    assert snap.telemetry.planning_soc_pct is None  # Never shown or used as a real level
    assert snap.plan.target_kwh_remaining == pytest.approx(0.8 * 77)
    # The minimum level of 20 % must not start expensive charging from an assumption.
    assert snap.reason_code == "charging_plan_slot"
    plans = [e.reason for e in await c.repo.list_control_events(limit=50) if e.event_type == "plan_changed"]
    assert "assumed empty at plug-in" in plans[-1]
    snap = await charge(c, meter, 60)
    assert snap.plan.target_kwh_remaining == pytest.approx(0.8 * 77 - 10 * c.effective_efficiency, abs=0.2)


async def test_assumption_works_before_plugging_in(unknown):
    c, meter = unknown
    meter.vehicle_plugged, meter.status, meter.power_w = False, ChargerHardwareStatus.AVAILABLE, 0
    snap = await c.run_once()
    assert snap.plan.target_kwh_remaining == pytest.approx(0.8 * 77)
    with pytest.raises(HTTPException) as error:
        await c.set_vehicle_soc(50)
    assert error.value.status_code == 409


async def test_entered_level_counts_energy_and_survives_restart(unknown):
    c, meter = unknown
    await charge(c, meter, 10)
    await c.set_vehicle_soc(50)
    snap = await c.run_once()
    assert (snap.telemetry.vehicle_soc_source, snap.telemetry.vehicle_soc_base_pct) == ("entered", 50)
    assert snap.telemetry.planning_soc_pct == pytest.approx(50, abs=0.1)
    # An entered level has no time limit, unlike a car report that should have changed.
    snap = await charge(c, meter, 90)
    expected = 50 + 100 * 15 * c.effective_efficiency / 77
    assert snap.telemetry.planning_soc_pct == pytest.approx(expected, abs=0.3)
    await c._flush_pending_sample(c.clock.now(), meter, snap.telemetry, snap.current_price)
    c._soc_tracker = None
    await c._restore_session()
    snap = await c.run_once()
    assert snap.telemetry.vehicle_soc_source == "entered"
    assert snap.telemetry.planning_soc_pct == pytest.approx(expected, abs=0.3)
    events = [e.reason for e in await c.repo.list_control_events(limit=50)]
    assert "Battery level entered: 50 %" in events

    await c.set_vehicle_soc(None)
    snap = await c.run_once()
    assert snap.telemetry.vehicle_soc_source == "assumed"
    assert snap.telemetry.vehicle_soc_assumed_pct < 25


async def test_entered_level_is_for_one_connection(unknown):
    c, meter = unknown
    await c.run_once()
    await c.set_vehicle_soc(60)
    await c.run_once()
    meter.vehicle_plugged, meter.status, meter.power_w = False, ChargerHardwareStatus.AVAILABLE, 0
    await c.run_once()
    meter.vehicle_plugged, meter.status = True, ChargerHardwareStatus.PREPARING
    assert (await c.run_once()).telemetry.vehicle_soc_source == "assumed"


async def test_entered_level_can_trigger_minimum_charging(unknown):
    c, _ = unknown
    c._price_slots = _make_slots(NOW, [30] * 20 + [2] * 20)
    await c.run_once()
    await c.set_vehicle_soc(10)
    assert (await c.run_once()).charge_source == "min_soc"


async def test_car_report_replaces_entered_level(unknown):
    c, _ = unknown
    c.settings.get_active_vehicle().soc_entity = "sensor.cupra"
    report(c, "unavailable")
    await c.run_once()
    await c.set_vehicle_soc(40)
    await c.run_once()
    report(c, 40)
    snap = await c.run_once()
    assert snap.telemetry.vehicle_soc_source is None
    assert snap.telemetry.vehicle_soc_pct == 40
    with pytest.raises(HTTPException) as error:
        await c.set_vehicle_soc(50)
    assert error.value.status_code == 409


@pytest.mark.parametrize("age_min", [0, 300])
async def test_lost_report_continues_from_last_reading(car, age_min):
    c, meter = car
    c.settings.smart.planner_target_value = 80
    report(c, 50, NOW - timedelta(minutes=age_min))
    await c.run_once()
    await charge(c, meter, 90)
    report(c, "unavailable")
    snap = await c.run_once()
    assert (snap.telemetry.vehicle_soc_source, snap.telemetry.vehicle_soc_base_pct) == ("last", 50)
    # Includes the energy delivered after the live estimate stopped at one hour.
    assert snap.telemetry.planning_soc_pct == pytest.approx(50 + 100 * 15 * c.effective_efficiency / 77, abs=0.3)


async def refuse(c, meter, minutes):
    meter.status, meter.power_w, meter.offered_current_a = ChargerHardwareStatus.SUSPENDED_EV, 0, 16
    return await charge(c, meter, minutes, kw=0)


async def test_goal_is_reached_when_the_car_stops_by_itself(unknown):
    c, meter = unknown
    await charge(c, meter, 60)
    snap = await refuse(c, meter, 10)
    assert snap.plan.target_kwh_remaining > 40 and snap.target_current_a > 0
    snap = await refuse(c, meter, 10)
    assert snap.plan.target_kwh_remaining == 0 and snap.reason_code == "plan_complete"
    assert not {"deadline_warning", "departure_soc"} & {a.code for a in snap.alerts}
    # A higher goal gives the car a new chance.
    c.settings.smart.planner_target_value = 100
    assert (await c.run_once()).plan.target_kwh_remaining == pytest.approx(0.2 * 77)


async def test_car_that_never_started_is_not_ready(unknown):
    c, meter = unknown
    await c.run_once()
    snap = await refuse(c, meter, 60)
    assert snap.plan.target_kwh_remaining == pytest.approx(0.8 * 77)


async def test_car_stopping_far_below_the_goal_is_not_ready(unknown):
    c, meter = unknown
    await c.run_once()
    await c.set_vehicle_soc(40)
    await charge(c, meter, 60)
    snap = await refuse(c, meter, 60)
    assert snap.plan.target_kwh_remaining > 15


async def test_too_little_time_asks_for_the_level(unknown):
    c, _ = unknown
    c.settings.smart.planner_departure_time = "08:30"
    snap = await c.run_once()
    assert snap.plan.deadline_warning and snap.target_current_a > 0
    assert "departure_soc" in {a.code for a in snap.alerts}
    await c.set_vehicle_soc(70)
    snap = await c.run_once()
    assert not snap.plan.deadline_warning and not snap.alerts


@pytest.fixture
async def old_reading(car):
    """The car still reports 62 %, but the value is three hours old and wrong."""
    c, meter = car
    c.settings.smart.planner_target_value = 80
    c.settings.smart.planner_departure_time = "16:00"
    c._price_slots = _make_slots(NOW, [2] * 40)
    report(c, 62, NOW - timedelta(hours=3))
    yield c, meter


async def test_fresh_reading_cannot_be_corrected(car):
    c, _ = car
    snap = await c.run_once()
    assert snap.telemetry.vehicle_soc_source is None
    with pytest.raises(HTTPException) as error:
        await c.set_vehicle_soc(50)
    assert error.value.status_code == 409


async def test_old_reading_can_be_corrected(old_reading):
    c, meter = old_reading
    snap = await c.run_once()
    assert (snap.telemetry.vehicle_soc_source, snap.telemetry.vehicle_soc_base_pct) == ("outdated", 62)
    assert snap.plan.target_kwh_remaining == pytest.approx(0.18 * 77)  # Used as before until corrected
    await c.set_vehicle_soc(40)
    snap = await c.run_once()
    assert snap.telemetry.vehicle_soc_source == "entered"
    assert snap.telemetry.vehicle_soc_overridden_pct == 62
    assert snap.plan.target_kwh_remaining == pytest.approx(0.4 * 77)
    snap = await charge(c, meter, 30)
    assert snap.telemetry.planning_soc_pct == pytest.approx(40 + 500 * c.effective_efficiency / 77, abs=0.3)


async def test_correction_survives_repeats_of_the_old_value_and_a_restart(old_reading):
    c, _ = old_reading
    await c.run_once()
    await c.set_vehicle_soc(40)
    for value in ("unavailable", 62):  # A restarted Home Assistant repeats the old value as new.
        c.clock.advance(60)
        report(c, value)
        assert (await c.run_once()).telemetry.vehicle_soc_source == "entered"
    c._soc_tracker = SocTracker.model_validate_json(await c.repo.get_soc_tracker(c._active_session.id))
    assert (await c.run_once()).telemetry.planning_soc_pct == pytest.approx(40)


async def test_new_reading_replaces_a_correction(old_reading):
    c, _ = old_reading
    await c.run_once()
    await c.set_vehicle_soc(40)
    c.clock.advance(60)
    report(c, 43)
    snap = await c.run_once()
    assert snap.telemetry.vehicle_soc_source is None
    assert snap.telemetry.planning_soc_pct == 43


async def test_clearing_a_correction_restores_the_reading(old_reading):
    c, _ = old_reading
    await c.run_once()
    await c.set_vehicle_soc(40)
    await c.run_once()
    await c.set_vehicle_soc(None)
    snap = await c.run_once()
    assert (snap.telemetry.vehicle_soc_source, snap.telemetry.planning_soc_pct) == ("outdated", 62)


async def test_old_full_reading_no_longer_blocks_charging_after_a_correction(old_reading):
    c, _ = old_reading
    report(c, 95, NOW - timedelta(hours=3))
    assert (await c.run_once()).reason_code == "limit_soc_reached"
    await c.set_vehicle_soc(40)
    assert (await c.run_once()).target_current_a > 0
