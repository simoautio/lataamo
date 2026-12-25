from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any

import pytest
import websockets
from ocpp.routing import on
from ocpp.v16 import ChargePoint as ClientChargePoint
from ocpp.v16 import call, call_result
from ocpp.v16.enums import (
    Action,
    ChargingProfileStatus,
    ConfigurationStatus,
    RemoteStartStopStatus,
)
from websockets.typing import Subprotocol

from app.core.models import (
    AppSettings,
    ChargerHardwareStatus,
    OcppPauseStrategy,
)
from app.drivers.ha_charger import HAChargerDriver
from app.drivers.ocpp.server import OcppChargerDriver


class SimulatedWallboxPulsarPlus(ClientChargePoint):
    """Simulated Wallbox Pulsar Plus OCPP 1.6J client for end-to-end tests."""

    def __init__(self, cp_id: str, connection: Any) -> None:
        super().__init__(cp_id, connection)
        self.received_profiles: list[dict[str, Any]] = []
        self.received_configs: list[tuple[str, str]] = []
        self.remote_starts: list[str] = []
        self.remote_stops: list[int] = []

    @on(Action.change_configuration)
    async def on_change_configuration(self, key: str, value: str, **kwargs: Any):
        self.received_configs.append((key, value))
        return call_result.ChangeConfiguration(status=ConfigurationStatus.accepted)

    @on(Action.set_charging_profile)
    async def on_set_charging_profile(
        self, connector_id: int, cs_charging_profiles: dict[str, Any], **kwargs: Any
    ):
        self.received_profiles.append(cs_charging_profiles)
        return call_result.SetChargingProfile(status=ChargingProfileStatus.accepted)

    @on(Action.remote_start_transaction)
    async def on_remote_start_transaction(self, id_tag: str, **kwargs: Any):
        self.remote_starts.append(id_tag)
        return call_result.RemoteStartTransaction(status=RemoteStartStopStatus.accepted)

    @on(Action.remote_stop_transaction)
    async def on_remote_stop_transaction(self, transaction_id: int, **kwargs: Any):
        self.remote_stops.append(transaction_id)
        return call_result.RemoteStopTransaction(status=RemoteStartStopStatus.accepted)


@pytest.mark.asyncio
async def test_ocpp_wallbox_full_lifecycle_and_phase_detection() -> None:
    settings = AppSettings()
    settings.charger.ocpp_charge_point_id = "wallbox-pulsar"
    settings.charger.ocpp_pause_strategy = OcppPauseStrategy.ZERO_AMP
    settings.control.min_profile_interval_s = 1

    driver = OcppChargerDriver(host="127.0.0.1", port=0, get_settings=lambda: settings)
    await driver.start()
    try:
        uri = f"ws://127.0.0.1:{driver.port}/wallbox-pulsar"
        async with websockets.connect(uri, subprotocols=[Subprotocol("ocpp1.6")]) as ws:
            cp = SimulatedWallboxPulsarPlus("wallbox-pulsar", ws)
            listen_task = asyncio.create_task(cp.start())
            try:
                # 1. BootNotification
                boot_resp = await cp.call(
                    call.BootNotification(
                        charge_point_model="Pulsar Plus",
                        charge_point_vendor="Wallbox",
                        firmware_version="6.4.14",
                    )
                )
                assert str(boot_resp.status) == "Accepted"

                # 2. Plug-in + StartTransaction
                await cp.call(
                    call.StatusNotification(
                        connector_id=1, error_code="NoError", status="Preparing"
                    )
                )
                tx_resp = await cp.call(
                    call.StartTransaction(
                        connector_id=1,
                        id_tag="wallbox-local",
                        meter_start=10000,
                        timestamp=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
                    )
                )
                assert tx_resp.transaction_id > 0

                await cp.call(
                    call.StatusNotification(
                        connector_id=1, error_code="NoError", status="Charging"
                    )
                )

                # 3. Dynamic current control: 12A -> urgent throttle 6A -> 0A pause
                ok_12 = await driver.set_current_limit(12, urgent=True)
                assert ok_12 is True
                assert cp.received_profiles[-1]["charging_schedule"]["charging_schedule_period"][0]["limit"] == 12.0
                assert cp.received_profiles[-1]["charging_profile_purpose"] == "TxProfile"
                assert cp.received_profiles[-1]["transaction_id"] == tx_resp.transaction_id

                ok_6 = await driver.set_current_limit(6, urgent=True)
                assert ok_6 is True
                assert cp.received_profiles[-1]["charging_schedule"]["charging_schedule_period"][0]["limit"] == 6.0

                ok_0 = await driver.set_current_limit(0, urgent=True)
                assert ok_0 is True
                assert cp.received_profiles[-1]["charging_schedule"]["charging_schedule_period"][0]["limit"] == 0.0

                # 4. MeterValues with 1-phase draw (only L1 > 0.5A) -> auto-detects active_phases=1
                await cp.call(
                    call.MeterValues(
                        connector_id=1,
                        transaction_id=tx_resp.transaction_id,
                        meter_value=[
                            {
                                "timestamp": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
                                "sampledValue": [
                                    {
                                        "value": "12.5",
                                        "measurand": "Energy.Active.Import.Register",
                                        "unit": "kWh",
                                    },
                                    {
                                        "value": "10.0",
                                        "measurand": "Current.Import",
                                        "phase": "L1",
                                        "unit": "A",
                                    },
                                    {
                                        "value": "0.0",
                                        "measurand": "Current.Import",
                                        "phase": "L2",
                                        "unit": "A",
                                    },
                                    {
                                        "value": "0.0",
                                        "measurand": "Current.Import",
                                        "phase": "L3",
                                        "unit": "A",
                                    },
                                    {
                                        "value": "230.0",
                                        "measurand": "Voltage",
                                        "unit": "V",
                                    },
                                ],
                            }
                        ],
                    )
                )

                state = await driver.get_state()
                assert state.connected is True
                assert state.vendor == "Wallbox"
                assert state.model == "Pulsar Plus"
                assert state.active_phases == 1
                assert state.meter_total_wh == 12500.0
                assert state.energy_session_wh == 2500.0
                assert abs(state.power_w - 2300.0) < 1.0  # derived from 10A * 230V

                diag = driver.get_diagnostics()
                assert diag["connected"] is True
                assert diag["protocol_version"] == "ocpp1.6"
                assert len(diag["logs"]) >= 4
                assert set(diag["logs"][0]) == {"timestamp", "direction", "action", "summary"}
                assert diag["logs"][-1]["action"] == "ServerStart"  # newest first
            finally:
                listen_task.cancel()
    finally:
        await driver.stop()


@pytest.mark.asyncio
async def test_ocpp_adopts_transaction_id_after_restart() -> None:
    settings = AppSettings()
    settings.charger.ocpp_charge_point_id = "wallbox-pulsar"
    driver = OcppChargerDriver(host="127.0.0.1", port=0, get_settings=lambda: settings)
    await driver.start()
    try:
        uri = f"ws://127.0.0.1:{driver.port}/wallbox-pulsar"
        async with websockets.connect(uri, subprotocols=[Subprotocol("ocpp1.6")]) as ws:
            cp = SimulatedWallboxPulsarPlus("wallbox-pulsar", ws)
            listen_task = asyncio.create_task(cp.start())
            try:
                await cp.call(
                    call.StatusNotification(connector_id=1, error_code="NoError", status="Charging")
                )
                # Send MeterValues with pre-existing tx=777 (no StartTransaction after server restart)
                await cp.call(
                    call.MeterValues(
                        connector_id=1,
                        transaction_id=777,
                        meter_value=[
                            {
                                "timestamp": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
                                "sampledValue": [
                                    {"value": "4140", "measurand": "Power.Active.Import", "unit": "W"}
                                ],
                            }
                        ],
                    )
                )
                state = await driver.get_state()
                assert state.transaction_id == 777
                assert state.status == ChargerHardwareStatus.CHARGING
                assert state.power_w == 4140.0
            finally:
                listen_task.cancel()
    finally:
        await driver.stop()


class _FakeHAClient:
    def __init__(self) -> None:
        self.connected = True
        self.calls: list[tuple[str, str, dict[str, Any]]] = []
        self.states: dict[str, dict[str, Any]] = {
            "switch.wallbox_pause": {"state": "on", "attributes": {}},
            "number.wallbox_current": {"state": "10", "attributes": {}},
            "sensor.wallbox_power": {"state": "6.9", "attributes": {"unit_of_measurement": "kW"}},
            "sensor.wallbox_status": {"state": "Charging", "attributes": {}},
        }

    def get_entity_state(self, entity_id: str):
        return self.states.get(entity_id)

    async def call_service(self, domain: str, service: str, data: dict[str, Any]) -> bool:
        self.calls.append((domain, service, data))
        return True


@pytest.mark.asyncio
async def test_ha_entity_fallback_driver() -> None:
    settings = AppSettings()
    settings.home_assistant.enabled = True
    settings.charger.ha_switch_entity = "switch.wallbox_pause"
    settings.charger.ha_current_entity = "number.wallbox_current"
    settings.charger.ha_power_entity = "sensor.wallbox_power"
    settings.charger.ha_status_entity = "sensor.wallbox_status"

    fake_ha = _FakeHAClient()
    drv = HAChargerDriver(get_settings=lambda: settings, get_ha_client=lambda: fake_ha)  # type: ignore[arg-type]

    st = await drv.get_state()
    assert st.connected is True
    assert st.status == ChargerHardwareStatus.CHARGING
    assert st.power_w == 6900.0
    assert st.offered_current_a == 10
    fake_ha.states["sensor.wallbox_power"]["state"] = "NaN"
    fake_ha.states["number.wallbox_current"]["state"] = "inf"
    assert (await drv.get_state()).power_w == 0

    await drv.set_current_limit(14, urgent=True)
    assert ("number", "set_value", {"entity_id": "number.wallbox_current", "value": 14}) in fake_ha.calls
    assert ("switch", "turn_on", {"entity_id": "switch.wallbox_pause"}) in fake_ha.calls

    await drv.set_current_limit(0, urgent=True)
    assert ("switch", "turn_off", {"entity_id": "switch.wallbox_pause"}) in fake_ha.calls


@pytest.mark.asyncio
async def test_ha_status_unavailable_is_offline_not_unplugged() -> None:
    from app.drivers.ha_charger import _map_ha_status

    settings = AppSettings()
    settings.home_assistant.enabled = True
    settings.charger.ha_switch_entity = "switch.wallbox_pause"
    settings.charger.ha_status_entity = "sensor.wallbox_status"
    fake_ha = _FakeHAClient()
    drv = HAChargerDriver(get_settings=lambda: settings, get_ha_client=lambda: fake_ha)  # type: ignore[arg-type]
    for raw in ("unavailable", "unknown"):
        fake_ha.states["sensor.wallbox_status"]["state"] = raw
        st = await drv.get_state()
        assert st.connected is False and st.status == ChargerHardwareStatus.UNAVAILABLE

    assert _map_ha_status("not_charging", 0, True) == (ChargerHardwareStatus.PREPARING, True)
    assert _map_ha_status("Discharging", 0, True)[0] != ChargerHardwareStatus.CHARGING
    assert _map_ha_status("Charging", 0, True) == (ChargerHardwareStatus.CHARGING, True)
    assert _map_ha_status("Ready", 0, True) == (ChargerHardwareStatus.AVAILABLE, False)
    assert _map_ha_status("Locked, car connected", 0, False)[0] == ChargerHardwareStatus.SUSPENDED_EVSE


@pytest.mark.asyncio
async def test_ha_cable_sensor_distinguishes_plugged_idle_unplugged_and_offline() -> None:
    settings = AppSettings()
    settings.home_assistant.enabled = True
    ch = settings.charger
    ch.ha_status_entity = "binary_sensor.ev_cable"
    ch.ha_power_entity = "sensor.wallbox_power"
    ha = _FakeHAClient()
    driver = HAChargerDriver(lambda: settings, lambda: ha)
    for raw in (None, "unavailable", "unknown", "invalid"):
        if raw is not None:
            ha.states[ch.ha_status_entity] = {"state": raw}
        state = await driver.get_state()
        assert not state.connected and not state.status_known

    ha.states[ch.ha_status_entity] = {"state": "on"}
    assert (await driver.get_state()).status == ChargerHardwareStatus.CHARGING
    ha.states[ch.ha_power_entity]["state"] = "0"
    state = await driver.get_state()
    assert state.vehicle_plugged and state.status == ChargerHardwareStatus.PREPARING
    ha.states[ch.ha_status_entity]["state"] = "off"
    state = await driver.get_state()
    assert state.connected and state.status_known and not state.vehicle_plugged
    assert state.status == ChargerHardwareStatus.AVAILABLE
    assert not ha.calls


async def test_charger_lock_detects_ha_replug_between_samples():
    settings = AppSettings()
    settings.smart.require_approval = True
    settings.home_assistant.enabled = True
    settings.charger.ha_status_entity = "binary_sensor.cable"
    settings.charger.ha_switch_entity = "switch.wallbox_pause"
    settings.charger.ha_current_entity = "number.wallbox_current"
    ha = _FakeHAClient()
    ha.states["binary_sensor.cable"] = {"state": "on", "last_changed": "2026-01-01T10:11:12Z"}
    driver = HAChargerDriver(lambda: settings, lambda: ha)
    await driver.get_state()
    assert not await driver.set_current_limit(10)
    assert driver.access.allow(driver.access.connection_id)
    assert await driver.set_current_limit(10)
    ha.states["binary_sensor.cable"]["last_changed"] = "2026-01-01T10:11:14Z"
    assert not await driver.set_current_limit(10)
    assert not driver.access.approved


@pytest.mark.parametrize("selector", [False, True], ids=["v2c-pause", "go-e-force-state"])
async def test_ha_charger_controls_and_lock(selector):
    settings = AppSettings()
    settings.home_assistant.enabled = True
    settings.smart.require_approval = True
    ch = settings.charger
    ch.ha_current_entity = "number.amps"
    ch.ha_status_entity = "binary_sensor.connected"
    ha = _FakeHAClient()
    ha.states[ch.ha_status_entity] = {"state": "on", "last_changed": "plug-1"}
    ha.states[ch.ha_current_entity] = {"state": "8", "attributes": {"unit_of_measurement": "A"}}
    if selector:
        ch.ha_switch_entity = "select.force_state"
        ch.ha_enable_option = "charge"
        ch.ha_pause_option = "dont_charge"
        control = {"state": "neutral", "attributes": {"options": ["neutral", "charge", "dont_charge"]}}
        start = ("select", "select_option", {"entity_id": ch.ha_switch_entity, "option": "charge"})
        stop = ("select", "select_option", {"entity_id": ch.ha_switch_entity, "option": "dont_charge"})
    else:
        ch.ha_switch_entity = "switch.pause_session"
        ch.ha_switch_inverted = True
        control = {"state": "off"}
        start = ("switch", "turn_off", {"entity_id": ch.ha_switch_entity})
        stop = ("switch", "turn_on", {"entity_id": ch.ha_switch_entity})
    ha.states[ch.ha_switch_entity] = control
    driver = HAChargerDriver(lambda: settings, lambda: ha)
    assert not await driver.set_current_limit(10)
    assert await driver.set_current_limit(0)
    assert ha.calls == [stop]
    control["state"] = "dont_charge" if selector else "on"
    assert (await driver.get_state()).offered_current_a == 0
    assert driver.access.allow(driver.access.connection_id)
    assert await driver.set_current_limit(10)
    assert ha.calls[1:] == [("number", "set_value", {"entity_id": "number.amps", "value": 10}), start]
    control["state"] = "charge" if selector else "off"
    assert (await driver.get_state()).offered_current_a == 8
    ha.calls.clear()
    assert await driver.set_current_limit(8)
    assert not ha.calls

    async def fail_current(domain, service, data):
        ha.calls.append((domain, service, data))
        return domain != "number"

    ha.call_service = fail_current
    assert not await driver.set_current_limit(12)
    assert ha.calls[-1] == stop and start not in ha.calls
    ha.calls.clear()
    if selector:
        control["attributes"]["options"].remove("dont_charge")
        assert not await driver.set_current_limit(8)
        assert not ha.calls
    else:
        ha.states[ch.ha_current_entity]["attributes"]["unit_of_measurement"] = "%"
        assert not await driver.set_current_limit(8)
        assert ha.calls == [stop]
