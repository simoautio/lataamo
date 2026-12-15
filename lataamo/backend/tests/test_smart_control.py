import asyncio
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.config import runtime_config
from app.core.clock import ManualClock
from app.core.controller import ChargingController
from app.core.models import (
    AppSettings,
    ChargerDriverType,
    ChargerHardwareStatus,
    ChargerState,
    ControlState,
    PlannerTargetType,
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


async def test_removing_sensor_or_one_stale_phase_stops_control(controller):
    c = controller
    ha = c.settings.home_assistant
    ha.enabled = True
    ha.grid_power_entity = "grid"
    ha.phase_l1_current_entity, ha.phase_l2_current_entity, ha.phase_l3_current_entity = "a", "b", "c"
    for eid in ["grid", "a", "b", "c"]:
        c.ha_client._states[eid] = {"state": "0", "last_updated": NOW.isoformat()}
    assert c.ha_client.build_telemetry(NOW, 0).sensor_age_s == 0
    c.ha_client._states["c"]["last_updated"] = (NOW - timedelta(seconds=90)).isoformat()
    assert (await c.run_once()).reason_code == "sensor_stale"
    c.ha_client._states["c"]["last_updated"] = NOW.isoformat()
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
        assert len(client.get("/api/prices").json()["slots"]) == 192


async def test_switching_meters_closes_simulated_session(controller):
    c = controller
    before = await c.run_once()
    assert before.active_session.driver == "mock"
    assert before.current_price.source == "demo_nordpool"
    c.ocpp_driver = AsyncMock()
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


def test_solar_shortfall_replans_with_measured_limit():
    cfg = planned()
    cfg.smart.planner_target_value = 2.3
    prices = _make_slots(NOW, [11, 25])
    forecast = {NOW + timedelta(minutes=15): 16000}
    initial = compute_charge_plan(NOW, cfg, prices, 0, None, 3, forecast)
    assert not initial.is_current_slot_planned
    constrained = compute_charge_plan(NOW, cfg, prices, 0, None, 3, forecast, measured_limit_a=10)
    assert constrained.is_current_slot_planned
    assert max(constrained.amps_by_slot.values()) == 10
    last = compute_charge_plan(
        NOW + timedelta(minutes=15), cfg, prices, 0, None, 3, forecast, actual_surplus_w=0
    )
    assert last.is_current_slot_planned and last.grid_kwh > 2.5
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


def test_forecast_large_house_load_forces_an_earlier_start():
    cfg = planned()
    prices = _make_slots(NOW, [15, 2])
    plan = compute_charge_plan(NOW, cfg, prices, 0, None, 3, house_by_slot={prices[1].slot_start: 15500})
    assert plan.is_current_slot_planned
    assert plan.latest_start < prices[1].slot_start
    assert plan.amps_by_slot == {NOW: 13}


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
    from app.core.models import ChargeMode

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


