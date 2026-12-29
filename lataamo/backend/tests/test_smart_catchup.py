from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.api.routes_prices import get_prices
from app.core.models import (
    ChargeMode,
    ChargerDriverType,
    ChargerHardwareStatus,
    PlannerTargetType,
    PlanStrategy,
    SensorHealth,
    SiteTelemetry,
)
from app.core.replay import replay
from tests.test_planner import _make_slots
from tests.test_soc_estimate import NOW, report
from tests.test_soc_estimate import car as car


@pytest.fixture
def limited(car):
    c, meter = car
    cfg = c.settings
    cfg.smart.planner_departure_time = "07:30"
    cfg.smart.planner_target_value = 90
    cfg.smart.charging_efficiency = 1
    cfg.charger.max_current_a = 13
    cfg.home_assistant.grid_power_entity = "sensor.grid"
    cfg.get_active_vehicle().capacity_kwh = 55.2
    cfg.get_active_vehicle().learn_max_current = True
    report(c, 80)
    meter.requested_current_a = meter.acknowledged_current_a = 13
    c._price_slots = _make_slots(NOW, [2, 30, 4, 5])
    return c, meter


async def tick(pair, minute, amps=8):
    c, meter = pair
    c.clock.set(NOW + timedelta(minutes=minute))
    meter.last_meter_at = c.clock.now()
    c.ha_client._states["sensor.grid"] = {
        "state": "12000", "last_updated": meter.last_meter_at.isoformat(),
        "attributes": {"unit_of_measurement": "W"},
    }
    meter.power_w = amps * 690
    meter.measured_current_a = meter.offered_current_a = meter.reported_offer_a = amps
    meter.meter_total_wh = 10000 + minute * 92  # 5.52 kW
    return await c.run_once()


async def test_sustained_load_keeps_expensive_quarter_and_full_request(limited):
    c, _ = limited
    expensive = NOW + timedelta(minutes=15)
    for minute in range(16):
        snap = await tick(limited, minute)
        if minute < 5:
            assert expensive not in snap.plan.amps_by_slot
    # 4.14 kWh still needed. Two cheap quarters suffice at 8.97 kW, but not at 5.52 kW.
    assert snap.target_current_a == 13
    assert snap.plan.recent_power_kw == pytest.approx(5.52)
    assert snap.plan.configured_power_kw == 8.97
    assert snap.plan.energy_by_slot[expensive] == pytest.approx(1.38)
    assert not snap.plan.deadline_warning
    assert snap.current_estimate.history == []
    assert snap.load_management.source == "offer"
    assert c.settings.current_limits_a() == (6, 13)
    for strategy in PlanStrategy:
        preview = c.preview_plan(PlannerTargetType.SOC, 90, "07:30", strategy)
        assert preview.amps_by_slot[expensive] == 13
        assert preview.recent_power_kw == pytest.approx(5.52)
    prices = await get_prices(SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(controller=c))))
    assert prices["slots"][0]["planned_w"] == pytest.approx(5520)
    rows = await c.repo.site_history(expensive, replay=True)
    assert replay(rows, c.settings)[0]["simulated"]["kwh"] == pytest.approx(1.38)


async def test_recent_draw_adjusts_kwh_projections_and_clears_on_recovery(limited):
    c, meter = limited
    cfg = c.settings
    cfg.smart.planner_target_type = PlannerTargetType.KWH
    cfg.smart.planner_target_value = 6.5
    cfg.get_active_vehicle().planning_power_kw = 7.5
    cfg.get_active_vehicle().limit_soc_pct = 90
    for minute in range(8):
        snap = await tick(limited, minute)
    assert snap.plan.deadline_warning
    assert snap.plan.recent_power_kw == 5.52
    assert snap.plan.configured_power_kw == 7.5
    assert snap.target_current_a == 13
    for minute in range(8, 11):
        recovered = await tick(limited, minute, 11)
    assert recovered.plan.recent_power_kw is None
    assert not recovered.plan.deadline_warning
    assert recovered.plan.configured_power_kw == 7.5
    assert meter.requested_current_a == 13


async def test_preserve_cheap_schedule_if_ample_time_or_brief_dip(limited):
    c, _ = limited
    c.settings.smart.planner_departure_time = "10:00"
    for minute in range(10):
        snap = await tick(limited, minute)
    assert snap.plan.recent_power_kw is None
    assert NOW + timedelta(minutes=15) not in snap.plan.amps_by_slot
    assert c.preview_plan(PlannerTargetType.SOC, 90, "07:30", PlanStrategy.CHEAPEST).recent_power_kw == 5.52
    for minute in range(10, 15):
        await tick(limited, minute, 13)
    c.settings.smart.planner_departure_time = "07:30"
    for minute in range(15, 19):
        snap = await tick(limited, minute)
    assert snap.plan.recent_power_kw is None


@pytest.mark.parametrize("change", ["unplug", "mode", "ack", "stale", "transaction", "vehicle", "phases"])
async def test_do_not_carry_reduced_power_to_another_context(limited, change):
    c, meter = limited
    for minute in range(8):
        snap = await tick(limited, minute)
    assert snap.plan.recent_power_kw == 5.52
    if change == "unplug":
        meter.vehicle_plugged = False
        meter.status = ChargerHardwareStatus.AVAILABLE
    elif change == "mode":
        c.settings.smart.active_mode = ChargeMode.NOW
    elif change == "ack":
        meter.acknowledged_current_a = 6
    elif change == "stale":
        meter.meter_stale = True
    elif change == "transaction":
        meter.transaction_id = 43
    elif change == "vehicle":
        c.settings.get_active_vehicle().id = c.settings.smart.active_vehicle_id = "other"
    else:
        meter.active_phases = 1
    changed = await tick(limited, 8)
    assert changed.plan.recent_power_kw is None
    if change in ("unplug", "stale"):
        assert changed.target_current_a == 0


async def test_partial_quarter_at_requested_power_does_not_trigger_compensation(limited):
    c, meter = limited
    # The first slot is expensive and only has to deliver 1.38 kWh.
    c._price_slots = _make_slots(NOW, [30, 2, 4, 5])
    c.settings.smart.planner_departure_time = "07:00"
    c.settings.get_active_vehicle().capacity_kwh = 36.225
    meter.requested_current_a = meter.acknowledged_current_a = 8
    for minute in range(10):
        snap = await tick(limited, minute)
        assert snap.target_current_a == 8
        assert snap.plan.recent_power_kw is None


async def test_stale_repeated_measurements_cannot_confirm_delay(limited):
    c, meter = limited
    await tick(limited, 0)
    for _ in range(20):
        c.clock.advance(20)
        c.ha_client._states["sensor.grid"]["last_updated"] = c.clock.now().isoformat()
        snap = await c.run_once()
        assert meter.last_meter_at == NOW
        assert snap.target_current_a == 13
        assert snap.plan.recent_power_kw is None


async def test_confirmed_slowdown_expires_during_a_pause(limited):
    c, meter = limited
    for minute in range(8):
        snap = await tick(limited, minute)
    assert snap.plan.recent_power_kw == 5.52
    meter.status = ChargerHardwareStatus.SUSPENDED_EVSE
    meter.power_w = 0
    c.clock.advance(60)
    assert (await c.run_once()).plan.recent_power_kw == 5.52
    c.clock.advance(14 * 60)
    assert (await c.run_once()).plan.recent_power_kw is None


async def test_home_assistant_uses_fresh_power_without_ocpp_or_learning(limited):
    c, meter = limited
    c.settings.get_active_vehicle().learn_max_current = False
    c.settings.charger.driver = ChargerDriverType.HA_ENTITY
    c.settings.charger.ha_power_entity = "sensor.wallbox_power"
    driver = c.ha_charger_driver = AsyncMock()
    driver.name = "ha_entity"
    driver.get_diagnostics = lambda: {}
    driver.get_state.return_value = meter
    meter.requested_current_a = meter.acknowledged_current_a = None
    meter.offered_current_a = 13
    meter.power_w = 5520
    sensor = SensorHealth(key="charger_power", status="fresh", age_s=0, limit_s=60)
    c.ha_client.build_telemetry = lambda t, p: SiteTelemetry(
        timestamp=t, ha_connected=True, vehicle_soc_pct=80, vehicle_soc_updated_at=t,
        sensor_health=[sensor],
    )
    for _ in range(8):
        snap = await c.run_once()
        c.clock.advance(60)
    assert snap.plan.recent_power_kw == 5.52
    assert snap.target_current_a == 13
    sensor.status = "stale"
    assert (await c.run_once()).plan.recent_power_kw is None


async def test_slowdown_can_raise_a_partial_request_to_vehicle_limit(limited):
    c, meter = limited
    c.settings.charger.max_current_a = 16
    c.settings.get_active_vehicle().max_current_a = 13
    c.settings.get_active_vehicle().learn_max_current = False
    c.settings.get_active_vehicle().capacity_kwh = 70
    for minute in range(16):
        snap = await tick(limited, minute)
    assert snap.plan.recent_power_kw == 5.52
    assert snap.target_current_a == 13
    assert snap.plan.shortfall_kwh == 1.48
    assert snap.plan.deadline_warning
    # With the same remaining energy and rated power, only 7 A would be requested.
    meter.last_meter_at = None
    nominal = await c.run_once()
    assert nominal.plan.recent_power_kw is None
    assert nominal.target_current_a == 7


async def test_live_correction_and_power_history_are_independent(limited):
    c, _ = limited
    c.settings.get_active_vehicle().predict_charging_power = True
    c.settings.get_active_vehicle().capacity_kwh = 60
    # The 70–90% band lacks history, but the 90–100% band is known.
    for i in range(4):
        stamp = NOW - timedelta(minutes=15 * (i + 1))
        await c.repo.record_site(stamp, c.ha_client.build_telemetry(stamp, 0), {
            "prediction": {"power": {"vehicle": "default-ev", "driver": "ocpp", "phases": 3,
                                     "limit": 13, "soc": 92, "watts": 4000}},
        })
    for minute in range(7):
        await tick(limited, minute)
    preview = c.preview_plan(PlannerTargetType.SOC, 95, "07:30", PlanStrategy.IMMEDIATE)
    assert preview.recent_power_kw == 5.52
    # 5.448 kWh at current pace, followed by 3 kWh at the learned 4 kW.
    assert preview.power_estimate.charge_minutes == 105
