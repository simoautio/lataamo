import asyncio
import base64
import json
import sqlite3
import ssl
import subprocess
from contextlib import asynccontextmanager, suppress
from datetime import UTC, datetime, timedelta

import pytest
import websockets
from websockets.exceptions import ConnectionClosed, InvalidStatus

from app.core.models import (
    AppSettings,
    ChargeMode,
    ChargerDriverType,
    ChargerHardwareStatus,
    OcppPauseStrategy,
)
from app.db.database import Database
from app.db.repository import Repository
from app.drivers.ocpp.commands import Commands
from app.drivers.ocpp.server import OcppChargerDriver

VERSIONS = ["ocpp1.6", "ocpp2.0.1", "ocpp2.1"]
STATION = "ev-charger"


def stamp(seconds=0):
    return (datetime.now(UTC) + timedelta(seconds=seconds)).isoformat()


class Simulator:
    """Independent JSON peer, including delayed and missing CALLRESULTs."""

    def __init__(self, socket):
        self.socket = socket
        self.responses = asyncio.Queue()
        self.requests = []
        self.profiles = []
        self.reply = "Accepted"
        self.trigger_status = "Accepted"
        self.wait = asyncio.Event()
        self.wait.set()
        self.received = asyncio.Event()
        self.configured = asyncio.Event()
        self.counter = 0
        self.silent = set()
        # Quirks of a real charger: lowest refused stack level, a refused measurand and the
        # answer to ChangeAvailability.
        self.max_stack = 99
        self.stack_reject = "Rejected"
        self.reject_measurand = None
        self.availability_reply = "Accepted"
        self.stack_levels = []
        self.config_values = []

    async def listen(self):
        async for message in self.socket:
            kind, uid, *rest = json.loads(message)
            if kind != 2:
                await self.responses.put((kind, rest))
                continue
            action, payload = rest
            self.requests.append(action)
            if action in self.silent:
                continue
            reply = {"status": "Accepted"}
            if action == "SetChargingProfile":
                profile = (
                    payload.get("chargingProfile") or payload["csChargingProfiles"]
                )
                schedule = profile["chargingSchedule"]
                if isinstance(schedule, list):
                    schedule = schedule[0]
                self.profiles.append(schedule["chargingSchedulePeriod"][0]["limit"])
                level = profile.get("stackLevel", 0)
                self.stack_levels.append(level)
                self.received.set()
                await self.wait.wait()
                if self.reply is None:
                    continue
                reply = {
                    "status": self.stack_reject if level > self.max_stack else self.reply
                }
            elif action == "SetVariables":
                reply = {
                    "setVariableResult": [
                        {
                            "attributeStatus": "Accepted",
                            "component": v["component"],
                            "variable": v["variable"],
                        }
                        for v in payload["setVariableData"]
                    ]
                }
                self.configured.set()
            elif action == "TriggerMessage":
                reply = {"status": self.trigger_status}
            elif action == "ChangeConfiguration":
                self.configured.set()
                if payload["key"] == "MeterValuesSampledData":
                    self.config_values.append(payload["value"])
                    if self.reject_measurand and self.reject_measurand in payload["value"]:
                        reply = {"status": "Rejected"}
            elif action == "ChangeAvailability":
                reply = {"status": self.availability_reply}
            await self.socket.send(json.dumps([3, uid, reply]))

    async def call(self, action, **payload):
        self.counter += 1
        await self.socket.send(json.dumps([2, str(self.counter), action, payload]))
        kind, rest = await asyncio.wait_for(self.responses.get(), 3)
        assert kind == 3, rest
        return rest[0]

    async def event(self, seq, kind="Updated", tx="TX-a", state="Charging", **kwargs):
        return await self.call(
            "TransactionEvent",
            eventType=kind,
            seqNo=seq,
            timestamp=stamp(),
            triggerReason="ChargingStateChanged",
            evse={"id": 1},
            transactionInfo={"transactionId": tx, "chargingState": state},
            **kwargs,
        )


def url(driver, station=STATION):
    return f"ws://127.0.0.1:{driver.port}/{station}"


@asynccontextmanager
async def connect(driver, version):
    async with websockets.connect(url(driver), subprotocols=[version]) as socket:
        cp = Simulator(socket)
        task = asyncio.create_task(cp.listen())
        try:
            yield cp
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError, ConnectionClosed):
                await task


@pytest.fixture
async def station(tmp_path):
    settings = AppSettings()
    settings.charger.driver = ChargerDriverType.OCPP
    db = Database(tmp_path / "station.db")
    await db.init()
    driver = OcppChargerDriver("127.0.0.1", 0, lambda: settings, db)
    await driver.start()
    try:
        yield driver, settings
    finally:
        await driver.stop()
        await db.close()


@pytest.mark.parametrize("version", VERSIONS[1:])
async def test_transaction_lifecycle(station, version):
    driver, settings = station
    settings.charger.ocpp_experimental_21 = True
    async with connect(driver, version) as cp:
        boot = await cp.call(
            "BootNotification",
            reason="PowerUp",
            chargingStation={
                "vendorName": "Home",
                "model": "AC",
                "serialNumber": "123",
                "firmwareVersion": "1.1",
            },
        )
        assert boot["status"] == "Accepted"
        assert (
            await cp.call(
                "Authorize", idToken={"type": "Local", "idToken": "private-tag"}
            )
        )["idTokenInfo"]["status"] == "Accepted"
        await cp.call("Heartbeat")
        await cp.call(
            "StatusNotification",
            timestamp=stamp(),
            evseId=1,
            connectorId=1,
            connectorStatus="Occupied",
        )
        assert await driver.set_current_limit(10)
        assert await driver.set_current_limit(10)
        assert cp.requests.count("RequestStartTransaction") == 1
        await cp.event(0, "Started")
        assert await driver.set_current_limit(12, True)
        await cp.event(
            2,
            meterValue=[
                {
                    "timestamp": stamp(),
                    "sampledValue": [
                        {"value": 20, "unitOfMeasure": {"unit": "Wh", "multiplier": 3}},
                        *[
                            {
                                "value": 10,
                                "measurand": "Current.Import",
                                "phase": p,
                                "unitOfMeasure": {"unit": "A"},
                            }
                            for p in ("L1", "L2", "L3")
                        ],
                    ],
                }
            ],
        )
        await cp.event(2, "Ended")
        await cp.event(1, "Ended")
        state = await driver.get_state()
        assert state.transaction_id == "TX-a"
        assert state.active_phases == 3 and state.power_w == 6900
        assert state.meter_total_wh == 20000 and state.measured_current_a == 10
        assert state.requested_current_a == state.acknowledged_current_a == 12
        assert state.serial_number == "123" and state.last_heartbeat_at
        assert await driver.set_current_limit(0)
        assert await driver.set_current_limit(10)
        assert cp.profiles[-2:] == [0, 10]
        assert (await driver.run_diagnostic_command("trigger_meter"))["ok"]
        assert (await driver.run_diagnostic_command("ping"))["ok"]
        await asyncio.wait_for(cp.configured.wait(), 2)
        await cp.call("Heartbeat")
        settings.charger.ocpp_pause_strategy = OcppPauseStrategy.REMOTE_STOP
        assert await driver.set_current_limit(0)
        assert await driver.set_current_limit(0)
        assert cp.requests.count("RequestStopTransaction") == 1
        await cp.event(3, "Ended")
        await cp.event(4)
        assert (await driver.get_state()).transaction_id is None
        assert await driver.set_current_limit(10)
        assert cp.requests.count("RequestStartTransaction") == 2
        await cp.call(
            "StatusNotification",
            timestamp=stamp(),
            evseId=1,
            connectorId=1,
            connectorStatus="Available",
        )
        assert not (await driver.get_state()).vehicle_plugged
        diag = driver.get_diagnostics()
        assert diag["command_failures"] == 0 and all(
            v for k, v in diag["capabilities"].items() if k != "availability"
        )
        assert "private-tag" not in str(diag)


async def test_negotiation_paths_and_shadow(station):
    driver, settings = station
    async with websockets.connect(url(driver), subprotocols=VERSIONS) as ws:
        assert ws.subprotocol == "ocpp2.0.1"
    for path, versions in [
        ("", VERSIONS),
        ("bad/" + STATION, VERSIONS),
        ("unknown", VERSIONS),
        (STATION, None),
        (STATION, ["ocpp2.1"]),
        (STATION, ["ocpp1.5"]),
    ]:
        with pytest.raises(InvalidStatus):
            await websockets.connect(url(driver, path), subprotocols=versions)
    settings.charger.ocpp_experimental_21 = True
    async with websockets.connect(url(driver), subprotocols=VERSIONS) as ws:
        assert ws.subprotocol == "ocpp2.1"
    settings.charger.ocpp_protocol = "ocpp1.6"
    async with websockets.connect(url(driver), subprotocols=VERSIONS) as ws:
        assert ws.subprotocol == "ocpp1.6"
        settings.smart.shadow_mode = True
        assert not await driver.set_current_limit(16)
        assert not (await driver.run_diagnostic_command("test_6a"))["ok"]
        with pytest.raises(InvalidStatus):
            await websockets.connect(url(driver), subprotocols=VERSIONS)


def test_local_address_check():
    from app.drivers.ocpp.server import is_local_address

    local = ("127.0.0.1", "192.168.1.10", "10.0.0.5", "172.30.32.1", "fe80::1%eth0", "fd00::1",
             "::ffff:192.168.1.10", "100.101.102.103")
    public = ("8.8.8.8", "2a00:1450::1", "::ffff:8.8.8.8", "", "not-an-ip")
    assert all(is_local_address(h) for h in local)
    assert not any(is_local_address(h) for h in public)


async def test_public_clients_rejected_without_wss(station, monkeypatch):
    driver, settings = station
    monkeypatch.setattr("app.drivers.ocpp.server.is_local_address", lambda host: False)
    opted_in = OcppChargerDriver("127.0.0.1", 0, lambda: settings, driver._db, allow_public=True)
    await opted_in.start()
    try:
        for d in (driver, opted_in):  # plain WS has no authentication, so never public
            with pytest.raises(InvalidStatus) as exc:
                await websockets.connect(url(d), subprotocols=VERSIONS)
            assert exc.value.response.status_code == 403
    finally:
        await opted_in.stop()


async def test_authenticated_wss(tmp_path, monkeypatch):
    cert, key = tmp_path / "station.pem", tmp_path / "key.pem"
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-days",
            "1",
            "-keyout",
            key,
            "-out",
            cert,
            "-subj",
            "/CN=localhost",
            "-addext",
            "subjectAltName=IP:127.0.0.1",
        ],
        check=True,
        capture_output=True,
    )
    password = "dedicated-station-password"
    with pytest.raises(ValueError):
        OcppChargerDriver("127.0.0.1", 0, AppSettings, password=password)
    # WSS with the opt-in accepts public clients, still behind the password.
    monkeypatch.setattr("app.drivers.ocpp.server.is_local_address", lambda host: False)
    driver = OcppChargerDriver(
        "127.0.0.1", 0, AppSettings, cert=cert, key=key, password=password, allow_public=True
    )
    await driver.start()
    try:
        context = ssl.create_default_context(cafile=str(cert))

        def dial(credentials):
            headers = (
                {}
                if not credentials
                else {
                    "Authorization": "Basic "
                    + base64.b64encode(credentials.encode()).decode()
                }
            )
            return websockets.connect(
                url(driver).replace("ws:", "wss:"),
                ssl=context,
                subprotocols=VERSIONS,
                additional_headers=headers,
            )

        for credentials in ("", STATION + ":wrong", "other:" + password):
            with pytest.raises(InvalidStatus) as exc:
                await dial(credentials)
            assert exc.value.response.status_code == 401
        async with dial(STATION + ":" + password) as ws:
            assert ws.subprotocol == "ocpp2.0.1"
            assert password not in str(driver.get_diagnostics())
    finally:
        await driver.stop()


async def test_queue_and_command_failures(station, monkeypatch):
    driver, settings = station
    monkeypatch.setattr(Commands, "timeout", 0.15)
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call("Heartbeat")
        assert not (await driver.run_diagnostic_command("test_6a"))["ok"]
        assert not (await driver.run_diagnostic_command("clear_profile"))["ok"]
        assert await driver.set_current_limit(6)
        cp.received.clear()
        cp.wait.clear()
        first = asyncio.create_task(driver.set_current_limit(12, urgent=True))
        await asyncio.wait_for(cp.received.wait(), 1)
        normal = asyncio.create_task(driver.set_current_limit(10))
        await asyncio.sleep(0)
        reduce = asyncio.create_task(driver.set_current_limit(6, urgent=True))
        await asyncio.sleep(0)
        cp.wait.set()
        assert (await asyncio.gather(first, normal, reduce))[-1]
        assert cp.profiles == [6, 12, 6]
        cp.reply = "Rejected"
        assert not await driver.set_current_limit(10, urgent=True)
        assert (await driver.get_state()).acknowledged_current_a == 6
        cp.reply = None
        assert not await driver.set_current_limit(11, urgent=True)
        assert cp.profiles[-2:] == [11, 11]
        assert driver.get_diagnostics()["command_failures"] == 3


async def test_restart_reboot_and_duplicate_sockets(station):
    driver, settings = station
    async with connect(driver, "ocpp2.0.1") as cp:
        await cp.event(0, "Started")
        await cp.event(
            3, meterValue=[{"timestamp": stamp(), "sampledValue": [{"value": 500}]}]
        )
        async with connect(driver, "ocpp2.0.1") as other:
            await other.call("Heartbeat")
            await asyncio.wait_for(cp.socket.wait_closed(), 2)
            assert driver.get_diagnostics()["reconnect_count"] == 1
            assert (await driver.get_state()).transaction_id == "TX-a"
            other.socket.transport.abort()
    await driver.stop()
    restarted = OcppChargerDriver("127.0.0.1", 0, lambda: settings, driver._db)
    await restarted.start()
    try:
        async with connect(restarted, "ocpp2.0.1") as cp:
            await cp.call(
                "BootNotification",
                reason="PowerUp",
                chargingStation={"vendorName": "Home", "model": "AC"},
            )
            assert not await restarted.set_current_limit(10)
            await cp.event(2, "Ended")
            await cp.event(
                4,
                meterValue=[
                    {
                        "timestamp": stamp(),
                        "sampledValue": [
                            {"value": 600},
                            {
                                "value": 2.3,
                                "measurand": "Power.Active.Import",
                                "unitOfMeasure": {"unit": "kW"},
                            },
                        ],
                    }
                ],
            )
            state = await restarted.get_state()
            assert state.transaction_id == "TX-a" and state.energy_session_wh == 100
            assert not state.meter_stale and state.power_w == 2300
            assert await restarted.set_current_limit(10)
    finally:
        await restarted.stop()


async def test_stale_missing_invalid_and_excess_draw(station, monkeypatch):
    from app.drivers.ocpp import common

    driver, settings = station
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call(
            "StatusNotification", connectorId=1, status="Charging", errorCode="NoError"
        )
        assert await driver.set_current_limit(12)
        h = driver._station
        h.draw_since -= 60
        await cp.call("Heartbeat")
        assert (await driver.get_state()).meter_stale

        async def sample(value, at):
            await cp.call(
                "MeterValues",
                connectorId=1,
                meterValue=[
                    {
                        "timestamp": at,
                        "sampledValue": [
                            {"value": value, "measurand": "Current.Import", "unit": "A"}
                        ],
                    }
                ],
            )

        for bad in ("NaN", "inf", "-10", "bogus"):
            await sample(bad, stamp())
        assert not await driver.set_current_limit(10)
        await sample("6", stamp(-120))
        assert (await driver.get_state()).meter_stale
        cp.received.clear()
        await asyncio.wait_for(cp.received.wait(), 2)
        assert cp.profiles[-1] == 0
        await cp.call("Heartbeat")
        await sample("0", stamp())
        assert await driver.set_current_limit(6)
        h.commands.ack_at -= 10
        await sample("11", stamp())
        assert (await driver.get_state()).current_mismatch
        assert not await driver.set_current_limit(16)
        await sample("0", stamp())
        last = (await driver.get_state()).last_meter_at
        await sample("11", stamp(-20))
        assert (await driver.get_state()).last_meter_at == last
        monkeypatch.setattr(common, "time", lambda: last.timestamp() + 40)
        await cp.call("Heartbeat")
        assert (await driver.get_state()).meter_stale
        h.seen -= 200
        await asyncio.wait_for(cp.socket.wait_closed(), 3)
        assert not await driver.set_current_limit(0)


async def test_v030_upgrade_and_duplicate_16_messages(tmp_path):
    path = tmp_path / "old.db"
    with sqlite3.connect(path) as old:
        old.executescript("""
        CREATE TABLE charging_sessions (
          id INTEGER PRIMARY KEY, started_at DATETIME, ended_at DATETIME, status VARCHAR(24),
          driver VARCHAR(24), ocpp_transaction_id INTEGER, mode_at_start VARCHAR(24),
          vehicle_id VARCHAR(64), vehicle_name VARCHAR(120), start_soc_pct FLOAT, end_soc_pct FLOAT,
          odometer_km FLOAT, notes TEXT, meter_start_wh FLOAT, meter_end_wh FLOAT, total_kwh FLOAT,
          solar_kwh FLOAT, grid_kwh FLOAT, total_cost FLOAT, baseline_immediate_cost FLOAT);
        INSERT INTO charging_sessions VALUES(1,'2026-01-01 10:00:00','2026-01-01 11:00:00',
          'completed','ocpp',999999,'now',NULL,NULL,NULL,NULL,NULL,'old',100,1100,1,0,1,0.2,0.2);
        """)
    db = Database(path)
    await db.init()
    await db.init()
    history = await Repository(db).list_sessions()
    assert (
        history[0].ocpp_transaction_id == 999999
        and history[0].ocpp_transaction_id_text == "999999"
    )
    assert history[0].ocpp_protocol_version == "ocpp1.6" and history[0].notes == "old"
    driver = OcppChargerDriver("127.0.0.1", 0, AppSettings, db)
    await driver.start()
    payload = dict(connectorId=1, idTag="private", meterStart=1100, timestamp=stamp())
    try:
        async with connect(driver, "ocpp1.6") as cp:
            tx = (await cp.call("StartTransaction", **payload))["transactionId"]
            assert tx > 999999
            assert (await cp.call("StartTransaction", **payload))["transactionId"] == tx
        for _ in range(10):
            async with connect(driver, "ocpp1.6") as cp:
                assert (await cp.call("StartTransaction", **payload))[
                    "transactionId"
                ] == tx
                assert (await driver.get_state()).transaction_id == tx
        async with connect(driver, "ocpp1.6") as cp:
            await cp.call(
                "StopTransaction", transactionId=tx, meterStop=1200, timestamp=stamp()
            )
            assert (await cp.call("StartTransaction", **payload))["transactionId"] == tx
            assert (await driver.get_state()).transaction_id is None
            payload.update(timestamp=stamp(), meterStart=1200)
            tx2 = (await cp.call("StartTransaction", **payload))["transactionId"]
            assert tx2 > tx
            await cp.call(
                "StopTransaction", transactionId=tx, meterStop=9900, timestamp=stamp()
            )
            assert (await driver.get_state()).transaction_id == tx2
            assert (await driver.get_state()).meter_total_wh == 1200
    finally:
        await driver.stop()
        await db.close()


async def test_24_hour_run_and_session_recovery(station, monkeypatch):
    from app.core.clock import ManualClock
    from app.core.controller import ChargingController
    from app.core.models import ChargeMode, SiteTelemetry
    from app.drivers.ocpp import common

    driver, settings = station
    repo = Repository(driver._db)
    settings.smart.active_mode = ChargeMode.NOW
    settings.home_assistant.enabled = True
    await repo.save_settings(settings)
    now = datetime.now(UTC)
    clock = ManualClock(now)

    def create_controller():
        controller = ChargingController(repo, clock=clock, ocpp_driver=driver)
        controller.settings = settings
        controller.ha_client._connected = True
        controller.ha_client.start = lambda: None
        controller.ha_client.build_telemetry = lambda when, power: SiteTelemetry(
            timestamp=when, grid_power_w=power, ha_connected=True
        )
        return controller

    controller = create_controller()
    monkeypatch.setattr(common, "time", lambda: now.timestamp())
    for half in range(2):
        async with connect(driver, "ocpp2.0.1") as cp:
            if half == 0:
                await cp.call(
                    "TransactionEvent",
                    eventType="Started",
                    seqNo=0,
                    timestamp=now.isoformat(),
                    triggerReason="Authorized",
                    transactionInfo={
                        "transactionId": "TX-a",
                        "chargingState": "Charging",
                    },
                )
            for index in range(half * 144 + half, (half + 1) * 144 + 1):
                if index:
                    now = clock.advance(300)
                await cp.call(
                    "MeterValues",
                    evseId=1,
                    meterValue=[
                        {
                            "timestamp": now.isoformat(),
                            "sampledValue": [
                                {"value": 1000 + index * 200},
                                {"value": 2400, "measurand": "Power.Active.Import"},
                            ],
                        }
                    ],
                )
                if index % 12 == 0:
                    snap = await controller.run_once()
                    assert snap.active_session.ocpp_transaction_id_text == "TX-a"
                    assert snap.active_session.ocpp_charge_point_id == STATION
                    assert not snap.charger.meter_stale and snap.target_current_a > 0
                    assert snap.active_session.total_kwh == pytest.approx(index * 0.2)
            if half == 1:
                await cp.call(
                    "TransactionEvent",
                    eventType="Ended",
                    seqNo=1,
                    timestamp=now.isoformat(),
                    triggerReason="EVDeparted",
                    transactionInfo={"transactionId": "TX-a"},
                )
                await cp.call(
                    "StatusNotification",
                    timestamp=now.isoformat(),
                    evseId=1,
                    connectorId=1,
                    connectorStatus="Available",
                )
                await controller.run_once()
        if half == 0:
            await controller.stop()
            controller = create_controller()
            await controller.start()
            assert controller.last_snapshot.reason_code == "ocpp_offline"
    await controller.stop()
    history = await repo.list_sessions()
    assert len(history) == 1 and history[0].status == "completed"
    assert history[0].total_kwh == pytest.approx(57.6)


async def test_unplug_resets_baseline_and_remote_start_guard(station):
    driver, settings = station
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call(
            "StatusNotification", connectorId=1, status="Preparing", errorCode="NoError"
        )
        assert await driver.set_current_limit(10)
        assert await driver.set_current_limit(10)
        assert cp.requests.count("RemoteStartTransaction") == 1
        tx = await cp.call(
            "StartTransaction",
            connectorId=1,
            idTag="tag",
            meterStart=100,
            timestamp=stamp(),
        )
        await cp.call(
            "StopTransaction",
            transactionId=tx["transactionId"],
            timestamp=stamp(),
            meterStop=700,
        )
        await cp.call(
            "StatusNotification", connectorId=1, status="Available", errorCode="NoError"
        )
        await cp.call(
            "StatusNotification", connectorId=1, status="Preparing", errorCode="NoError"
        )
        state = await driver.get_state()
        assert state.energy_session_wh == 0 and state.meter_total_wh == 700
        assert state.meter_start_wh is None


async def test_wallbox_commissioning_and_pause_fallback(station):
    driver, settings = station
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call(
            "BootNotification",
            chargePointVendor="Wallbox",
            chargePointModel="Pulsar Plus",
        )
        assert (await cp.call("Authorize", idTag="secret"))["idTagInfo"][
            "status"
        ] == "Accepted"
        await cp.call(
            "StartTransaction",
            connectorId=1,
            idTag="secret",
            meterStart=100,
            timestamp=stamp(),
        )
        await asyncio.wait_for(cp.configured.wait(), 2)
        assert (await driver.run_diagnostic_command("trigger_meter"))["ok"]
        cp.trigger_status = "NotImplemented"
        assert not (await driver.run_diagnostic_command("trigger_meter"))["ok"]
        assert driver.get_diagnostics()["capabilities"]["trigger_meter"] is False
        assert await driver.set_current_limit(10)
        assert (await driver.run_diagnostic_command("test_6a"))["ok"]
        assert cp.profiles[-1] == 6
        cp.reply = "NotSupported"
        assert (await driver.run_diagnostic_command("test_pause"))["ok"]
        assert cp.requests[-1] == "RemoteStopTransaction"
        assert await driver.set_current_limit(0)
        assert cp.requests.count("RemoteStopTransaction") == 1
        assert "secret" not in str(driver.get_diagnostics())


async def test_malformed_frame_rejected(station):
    driver, _ = station
    async with websockets.connect(url(driver), subprotocols=VERSIONS) as ws:
        await ws.send("invalid-frame")
        await asyncio.wait_for(ws.wait_closed(), 2)
        assert ws.close_code == 1002


def test_phase_energy_and_unit_validation():
    from app.core.models import ChargerState
    from app.drivers.ocpp.metering import normalize

    state = ChargerState()
    readings = [
        {"phase": phase, "value": index, "unit": "kWh"}
        for index, phase in enumerate(["L1", "L2", "L3"], 1)
    ]
    readings.append({"value": 500, "unit": "Wh", "measurand": "Power.Active.Import"})
    assert normalize(readings, state, 230) == (False, 6000)
    readings.append(
        {"value": 12, "unit": "A", "measurand": "Current.Import", "phase": "L2-N"}
    )
    assert normalize(readings, state, 230) == (True, 6000)
    assert state.phase_currents_a == (0, 12, 0) and state.power_w == 2760


async def test_unanswered_stop_still_allows_reductions(station, monkeypatch):
    monkeypatch.setattr(Commands, "timeout", 0.15)
    driver, settings = station
    settings.charger.ocpp_pause_strategy = OcppPauseStrategy.REMOTE_STOP
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call(
            "StartTransaction", connectorId=1, idTag="t", meterStart=0, timestamp=stamp()
        )
        assert await driver.set_current_limit(16)
        cp.silent.add("RemoteStopTransaction")
        assert not await driver.set_current_limit(0)
        assert await driver.set_current_limit(6, urgent=True)
        assert cp.profiles[-1] == 6
        assert await driver.set_current_limit(0)
        assert cp.profiles[-1] == 0
        assert cp.requests.count("RemoteStopTransaction") == 1


async def test_stale_flag_does_not_latch_outside_a_transaction(station):
    from time import monotonic

    driver, settings = station
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call(
            "StatusNotification", connectorId=1, status="Preparing", errorCode="NoError"
        )
        assert await driver.set_current_limit(10)
        h = driver._station
        h.draw_since = monotonic() - 60
        await cp.call("Heartbeat")
        assert not (await driver.get_state()).meter_stale
        # A transaction that ends while stale must not block the next session.
        tx = await cp.call(
            "StartTransaction", connectorId=1, idTag="t", meterStart=0, timestamp=stamp()
        )
        h.draw_since -= 60
        assert (await driver.get_state()).meter_stale
        await cp.call(
            "StopTransaction", transactionId=tx["transactionId"], timestamp=stamp(), meterStop=0
        )
        await cp.call(
            "StatusNotification", connectorId=1, status="SuspendedEVSE", errorCode="NoError"
        )
        assert not (await driver.get_state()).meter_stale
        assert await driver.set_current_limit(10)


async def test_station_fault_clears_on_connector_zero_available(station):
    driver, _ = station
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call(
            "StatusNotification", connectorId=1, status="Preparing", errorCode="NoError"
        )
        await cp.call(
            "StatusNotification", connectorId=0, status="Faulted", errorCode="GroundFailure"
        )
        assert (await driver.get_state()).status == ChargerHardwareStatus.FAULTED
        await cp.call(
            "StatusNotification", connectorId=0, status="Available", errorCode="NoError"
        )
        state = await driver.get_state()
        assert state.status == ChargerHardwareStatus.PREPARING and state.vehicle_plugged


async def test_station_boot_fault_clears_when_connector_one_recovers(station):
    driver, _ = station
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call(
            "StatusNotification", connectorId=0, status="Faulted", errorCode="OtherError"
        )
        await cp.call(
            "StatusNotification", connectorId=1, status="Faulted", errorCode="OtherError"
        )
        assert (await driver.get_state()).status == ChargerHardwareStatus.FAULTED
        await cp.call(
            "StatusNotification", connectorId=1, status="Preparing", errorCode="NoError"
        )
        state = await driver.get_state()
        assert state.status == ChargerHardwareStatus.PREPARING and state.vehicle_plugged
        assert await driver.set_current_limit(10)
        assert "RemoteStartTransaction" in cp.requests


async def test_locked_charger_gets_remote_start_even_when_limit_is_rejected(station):
    driver, settings = station
    async with connect(driver, "ocpp1.6") as cp:
        cp.reply = "Rejected"
        await cp.call(
            "StatusNotification", connectorId=1, status="Preparing", errorCode="NoError"
        )
        assert not await driver.set_current_limit(10)
        assert cp.requests.count("RemoteStartTransaction") == 1


async def test_remote_start_follows_limit_when_auto_start_is_off(station):
    driver, settings = station
    settings.charger.ocpp_auto_start = False
    async with connect(driver, "ocpp1.6") as cp:
        cp.reply = "Rejected"
        await cp.call(
            "StatusNotification", connectorId=1, status="Preparing", errorCode="NoError"
        )
        assert not await driver.set_current_limit(10)
        assert cp.requests.count("RemoteStartTransaction") == 0


async def wait_for(condition, seconds=4.0):
    for _ in range(int(seconds * 20)):
        if condition():
            return True
        await asyncio.sleep(0.05)
    return condition()


async def test_unavailable_charger_is_put_back_into_service(station):
    driver, settings = station
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call(
            "StatusNotification", connectorId=1, status="Unavailable", errorCode="NoError"
        )
        # No charge target is needed: the unlock runs on its own while charging is wanted.
        assert await wait_for(lambda: "ChangeAvailability" in cp.requests)
        await asyncio.sleep(1.5)
        assert cp.requests.count("ChangeAvailability") == 1


async def test_unlock_is_not_sent_when_auto_start_is_off_or_mode_is_off(station):
    driver, settings = station
    settings.charger.ocpp_auto_start = False
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call(
            "StatusNotification", connectorId=1, status="Unavailable", errorCode="NoError"
        )
        await asyncio.sleep(2.5)
        assert "ChangeAvailability" not in cp.requests
        settings.charger.ocpp_auto_start = True
        settings.smart.active_mode = ChargeMode.OFF
        await asyncio.sleep(2.5)
        assert "ChangeAvailability" not in cp.requests



async def test_charger_that_refuses_stack_level_one_gets_level_zero(station):
    driver, settings = station
    async with connect(driver, "ocpp1.6") as cp:
        cp.max_stack = 0
        await cp.call(
            "StatusNotification", connectorId=1, status="Preparing", errorCode="NoError"
        )
        assert await driver.set_current_limit(10)
        assert cp.stack_levels == [1, 0]
        assert await driver.set_current_limit(12, True)
        # Remembered: no further refused attempt at level 1.
        assert cp.stack_levels == [1, 0, 0]
        assert (await driver.get_state()).acknowledged_current_a == 12


async def test_measurand_list_shrinks_until_the_charger_accepts_it(station):
    driver, settings = station
    async with connect(driver, "ocpp1.6") as cp:
        cp.reject_measurand = "Current.Offered"
        await cp.call(
            "BootNotification", chargePointVendor="Wallbox", chargePointModel="Pulsar Plus"
        )
        for _ in range(60):
            if cp.config_values and "Current.Offered" not in cp.config_values[-1]:
                break
            await asyncio.sleep(0.1)
        assert "Current.Offered" in cp.config_values[0]
        assert "Current.Offered" not in cp.config_values[-1]
        assert "Energy.Active.Import.Register" in cp.config_values[-1]
        assert "TriggerMessage" in cp.requests


async def test_rejected_unlock_is_reported_and_not_repeated(station):
    driver, settings = station
    async with connect(driver, "ocpp1.6") as cp:
        cp.availability_reply = "Rejected"
        await cp.call(
            "StatusNotification", connectorId=1, status="Unavailable", errorCode="NoError"
        )
        assert await wait_for(lambda: driver.get_diagnostics().get("advice") == "locked")
        await asyncio.sleep(1.5)
        assert cp.requests.count("ChangeAvailability") == 1
        assert driver.get_diagnostics()["last_status"]["status"] == "Unavailable"
        assert driver.get_diagnostics()["command_results"]["ChangeAvailability"]["status"] == "Rejected"


async def test_silent_charger_is_asked_for_its_status_without_a_boot(station):
    driver, settings = station
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call("Heartbeat")
        assert await wait_for(lambda: "TriggerMessage" in cp.requests, 5)
        state = await driver.get_state()
        assert not state.status_known
        assert driver.get_diagnostics()["incoming"]["Heartbeat"] == 1
        # While the status is unknown nothing is paused with a 0 A profile.
        before = cp.requests.count("SetChargingProfile")
        assert await driver.set_current_limit(0)
        assert cp.requests.count("SetChargingProfile") == before



async def test_unanswered_profiles_back_off(station, monkeypatch):
    driver, settings = station
    monkeypatch.setattr(Commands, "timeout", 0.05)
    settings.charger.ocpp_auto_start = False
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call(
            "StatusNotification", connectorId=1, status="Preparing", errorCode="NoError"
        )
        cp.reply = None
        for _ in range(3):
            await driver.set_current_limit(10)
        sent = cp.requests.count("SetChargingProfile")
        await driver.set_current_limit(10)
        assert cp.requests.count("SetChargingProfile") == sent
        assert driver.get_diagnostics()["advice"] == "no_reply"
        # A reduction to zero is never held back.
        await driver.set_current_limit(0, True)
        assert cp.requests.count("SetChargingProfile") > sent


def test_log_keeps_rare_events_when_a_command_repeats():
    from app.drivers.ocpp.common import OcppLogBuffer

    log = OcppLogBuffer()
    log.add("in", "StatusNotification", "Unavailable")
    for _ in range(500):
        log.add("out", "SetChargingProfile", "Timeout · 4000 ms")
    entries = log.to_list()
    assert len(entries) == 2
    assert entries[0]["summary"].endswith("×500")
    assert entries[1]["action"] == "StatusNotification"
    assert all("_summary" not in e and "_key" not in e for e in entries)

    log.add("out", "TriggerMessage", "Timeout · 10000 ms", key="Timeout")
    log.add("out", "TriggerMessage", "Timeout · 10001 ms", key="Timeout")
    entries = log.to_list()
    assert len(entries) == 3
    assert entries[0]["summary"] == "Timeout · 10001 ms ×2"


async def test_silent_charger_does_not_unlock_or_flood_config_on_timeout(station, monkeypatch):
    driver, _ = station
    monkeypatch.setattr(Commands, "timeout", 0.05)
    async with connect(driver, "ocpp1.6") as cp:
        cp.silent.add("TriggerMessage")
        await cp.call("Heartbeat")
        assert await wait_for(lambda: "TriggerMessage" in cp.requests, 3)
        await asyncio.sleep(0.4)
        # Never send ChangeAvailability before the charger has reported its status,
        # and do not chain ChangeConfiguration timeouts after TriggerMessage times out.
        assert "ChangeAvailability" not in cp.requests
        assert "ChangeConfiguration" not in cp.requests
        assert cp.socket.response.headers.get("Sec-WebSocket-Extensions") is None


async def test_same_timestamp_meter_values_are_merged(station):
    driver, _ = station
    async with connect(driver, "ocpp1.6") as cp:
        tx = (
            await cp.call(
                "StartTransaction",
                connectorId=1,
                idTag="tag",
                meterStart=1000,
                timestamp=stamp(),
            )
        )["transactionId"]
        ts = stamp()
        await cp.call(
            "MeterValues",
            connectorId=1,
            transactionId=tx,
            meterValue=[
                {
                    "timestamp": ts,
                    "sampledValue": [
                        {
                            "value": "1500",
                            "measurand": "Energy.Active.Import.Register",
                            "unit": "Wh",
                        }
                    ],
                },
                {
                    "timestamp": ts,
                    "sampledValue": [
                        {
                            "value": "2300",
                            "measurand": "Power.Active.Import",
                            "unit": "W",
                        },
                        {
                            "value": "10",
                            "measurand": "Current.Import",
                            "phase": "L1",
                            "unit": "A",
                        },
                    ],
                },
            ],
        )
        state = await driver.get_state()
        assert state.meter_total_wh == 1500
        assert state.power_w == 2300
        assert state.measured_current_a == 10
        assert state.last_meter_at is not None


async def test_no_zero_amp_profile_when_available_or_remote_stop_idle(station):
    driver, settings = station
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call(
            "StatusNotification", connectorId=1, status="Available", errorCode="NoError"
        )
        before = cp.requests.count("SetChargingProfile")
        assert await driver.set_current_limit(0)
        assert cp.requests.count("SetChargingProfile") == before

        settings.charger.ocpp_pause_strategy = OcppPauseStrategy.REMOTE_STOP
        await cp.call(
            "StatusNotification", connectorId=1, status="Preparing", errorCode="NoError"
        )
        assert await driver.set_current_limit(0)
        assert cp.requests.count("SetChargingProfile") == before

        tx = (
            await cp.call(
                "StartTransaction",
                connectorId=1,
                idTag="tag",
                meterStart=0,
                timestamp=stamp(),
            )
        )["transactionId"]
        assert await driver.set_current_limit(0)
        assert cp.requests.count("RemoteStopTransaction") == 1
        await cp.call(
            "StopTransaction", transactionId=tx, meterStop=100, timestamp=stamp()
        )
        # Standard 1.6 chargers send StatusNotification(Finishing) right after StopTransaction;
        # after our own remote stop this must stay resumable.
        await cp.call(
            "StatusNotification", connectorId=1, status="Finishing", errorCode="NoError"
        )
        assert (await driver.get_state()).status == ChargerHardwareStatus.SUSPENDED_EVSE
        assert await driver.set_current_limit(10)
        assert "RemoteStartTransaction" in cp.requests


async def test_current_mismatch_waits_for_fresh_meter_before_remote_stop(station):
    driver, _ = station
    async with connect(driver, "ocpp1.6") as cp:
        tx = (
            await cp.call(
                "StartTransaction",
                connectorId=1,
                idTag="tag",
                meterStart=0,
                timestamp=stamp(),
            )
        )["transactionId"]
        assert await driver.set_current_limit(6)
        h = driver._station
        h.commands.ack_at -= 10
        await cp.call(
            "MeterValues",
            connectorId=1,
            transactionId=tx,
            meterValue=[
                {
                    "timestamp": stamp(),
                    "sampledValue": [
                        {"value": "11", "measurand": "Current.Import", "unit": "A"}
                    ],
                }
            ],
        )
        assert (await driver.get_state()).current_mismatch
        # First pause sends 0 A profile; an immediate retry before a new meter sample must not
        # escalate to RemoteStopTransaction.
        assert await driver.set_current_limit(0, urgent=True)
        assert cp.profiles[-1] == 0
        assert cp.requests.count("RemoteStopTransaction") == 0
        assert await driver.set_current_limit(0, urgent=True)
        assert cp.requests.count("RemoteStopTransaction") == 0
        # After a fresh meter reading still showing draw past the 0 A limit, escalate to stop.
        h.commands.ack_at -= 10
        await cp.call(
            "MeterValues",
            connectorId=1,
            transactionId=tx,
            meterValue=[
                {
                    "timestamp": stamp(1),
                    "sampledValue": [
                        {"value": "10", "measurand": "Current.Import", "unit": "A"}
                    ],
                }
            ],
        )
        assert await driver.set_current_limit(0, urgent=True)
        assert cp.requests.count("RemoteStopTransaction") == 1


async def test_ocpp2_occupied_preserves_suspended_ev_and_handles_common_messages(station):
    driver, _ = station
    async with connect(driver, "ocpp2.0.1") as cp:
        await cp.event(0, "Started", state="SuspendedEV")
        assert (await driver.get_state()).status == ChargerHardwareStatus.SUSPENDED_EV
        await cp.call(
            "StatusNotification",
            timestamp=stamp(),
            evseId=1,
            connectorId=1,
            connectorStatus="Occupied",
        )
        assert (await driver.get_state()).status == ChargerHardwareStatus.SUSPENDED_EV
        assert (await cp.call("DataTransfer", vendorId="Wallbox"))["status"] == "UnknownVendorId"
        await cp.call("SecurityEventNotification", type="StartupOfTheDevice", timestamp=stamp())
        await cp.call("FirmwareStatusNotification", status="Idle")


async def test_notsupported_profile_tries_fallbacks_and_subsecond_stop(station):
    from app.core.models import ChargerState
    from app.drivers.ocpp.metering import normalize

    # Null phase/multiplier fields do not crash or drop valid samples; Outlet wins over EV.
    st = ChargerState()
    live, energy = normalize(
        [
            {"value": "5", "unit": "kWh", "phase": None, "unit_of_measure": {"unit": "kWh", "multiplier": None}},
            {"value": "1000", "measurand": "Power.Active.Import", "unit": "W", "location": "EV"},
            {"value": "2300", "measurand": "Power.Active.Import", "unit": "W", "location": "Outlet"},
        ],
        st,
        230,
    )
    assert live is True and energy == 5000 and st.power_w == 2300

    driver, _ = station
    async with connect(driver, "ocpp1.6") as cp:
        cp.max_stack = 0
        cp.stack_reject = "NotSupported"
        tx = (
            await cp.call(
                "StartTransaction",
                connectorId=1,
                idTag="tag",
                meterStart=100,
                timestamp=stamp(),
            )
        )["transactionId"]
        await cp.call(
            "MeterValues",
            connectorId=1,
            transactionId=tx,
            meterValue=[
                {
                    "timestamp": stamp(),
                    "sampledValue": [
                        {"value": "2300", "measurand": "Power.Active.Import", "unit": "W"}
                    ],
                }
            ],
        )
        assert await driver.set_current_limit(10)
        assert driver.get_diagnostics()["capabilities"]["profile"] is True
        # StopTransaction stamped 1 s earlier than MeterValues (whole-second truncation) still ends tx.
        await cp.call(
            "StopTransaction",
            transactionId=tx,
            meterStop=200,
            timestamp=stamp(-1),
        )
        assert (await driver.get_state()).transaction_id is None
        # A future-skewed StartTransaction timestamp is clamped instead of poisoning future starts.
        tx2 = (
            await cp.call(
                "StartTransaction",
                connectorId=1,
                idTag="tag",
                meterStart=200,
                timestamp=stamp(3600),
            )
        )["transactionId"]
        assert tx2 > tx
        await cp.call(
            "StopTransaction", transactionId=tx2, meterStop=300, timestamp=stamp()
        )
        tx3 = (
            await cp.call(
                "StartTransaction",
                connectorId=1,
                idTag="tag",
                meterStart=300,
                timestamp=stamp(),
            )
        )["transactionId"]
        assert tx3 > tx2


async def test_suspended_station_reapplies_same_limit_once_after_three_minutes(station, monkeypatch):
    from app.drivers.ocpp import common

    driver, _ = station
    async with connect(driver, "ocpp1.6") as cp:
        tx = (await cp.call("StartTransaction", connectorId=1, idTag="tag", meterStart=0,
                            timestamp=stamp()))["transactionId"]
        await cp.call("StatusNotification", connectorId=1, status="SuspendedEVSE", errorCode="NoError")
        assert await driver.set_current_limit(13)
        h = driver._station
        initial = cp.requests.count("SetChargingProfile")
        h.commands.wait_since -= 135
        await cp.call("MeterValues", connectorId=1, transactionId=tx, meterValue=[{
            "timestamp": stamp(),
            "sampledValue": [{"value": "0", "measurand": "Current.Import", "unit": "A"}],
        }])
        assert await driver.set_current_limit(13)
        assert cp.requests.count("SetChargingProfile") == initial
        h.commands.wait_since -= 46
        with monkeypatch.context() as patch:
            patch.setattr(common, "time", lambda: h.state.last_meter_at.timestamp() + 120)
            assert not await driver.set_current_limit(13)
            assert cp.requests.count("SetChargingProfile") == initial
        await cp.call("MeterValues", connectorId=1, transactionId=tx, meterValue=[{
            "timestamp": stamp(1),
            "sampledValue": [{"value": "0", "measurand": "Current.Import", "unit": "A"}],
        }])
        assert await driver.set_current_limit(13)
        assert await driver.set_current_limit(13)
        assert cp.requests.count("SetChargingProfile") == initial + 1
        assert (await driver.get_state()).profile_retried
        for status in ("SuspendedEV", "SuspendedEVSE"):
            await cp.call("StatusNotification", connectorId=1, status=status, errorCode="NoError")
        h.commands.wait_since -= 181
        await cp.call("MeterValues", connectorId=1, transactionId=tx, meterValue=[{
            "timestamp": stamp(2),
            "sampledValue": [{"value": "0", "measurand": "Current.Import", "unit": "A"}],
        }])
        assert await driver.set_current_limit(13)
        assert cp.requests.count("SetChargingProfile") == initial + 1
        assert "RemoteStartTransaction" not in cp.requests
        assert "RemoteStopTransaction" not in cp.requests
        await cp.call("StatusNotification", connectorId=1, status="Charging", errorCode="NoError")
        assert (await driver.get_state()).waiting_for_power_s is None


async def test_solar_phase_probe_profile_and_ignored_request():
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.core.models import AppSettings
    from app.drivers.ocpp.common import OcppLogBuffer
    from app.drivers.ocpp.v16 import WallboxOcpp16Handler

    s = AppSettings()
    s.charger.solar_phase_switch = True
    h = WallboxOcpp16Handler("cp", None, lambda: s, OcppLogBuffer(), None)
    h.call = AsyncMock(return_value=SimpleNamespace(configuration_key=[]))
    assert not await h.probe_phase_switch()
    key = "ConnectorSwitch3to1PhaseSupported"
    h.call.return_value = SimpleNamespace(configuration_key=[{"key": key, "value": "true"}])
    assert await h.probe_phase_switch()
    assert h.call.call_args.args[0].key == [key]
    from app.core.models import ChargeMode, ChargerDriverType

    s.smart.active_mode = ChargeMode.PV
    s.charger.driver = ChargerDriverType.OCPP
    h.state.power_w = 5000
    assert not await h.apply_current_limit(6, phases=1)
    h.state.power_w = 0
    h.call.return_value = SimpleNamespace(status="Accepted")

    async def immediate(key, operation, priority):
        return await operation()

    h.commands.submit = immediate
    assert await h.apply_current_limit(6, phases=1)
    assert h.state.requested_phases == 1
    for target, expected in [(0, None), (6, 1)]:
        profile = h.profile(target).cs_charging_profiles
        assert profile["charging_schedule"]["charging_schedule_period"][0]["number_phases"] == expected
    h.state.phase_currents_a = (6, 6, 6)
    assert not h.build_charger_state(3).phase_switch_supported
    h.state.phase_switch_supported = True
    h.state.phase_currents_a = (0, 0, 0)
    h.call.return_value = SimpleNamespace(status="Rejected")
    assert not await h.apply_current_limit(7, phases=3)
    assert h.state.requested_phases is None
    assert not h.state.phase_switch_supported


@pytest.mark.parametrize("version", VERSIONS)
async def test_charger_lock_rejects_unsolicited_start_and_stale_grants(station, version):
    driver, settings = station
    settings.charger.ocpp_experimental_21 = True
    settings.smart.require_approval = True
    async with connect(driver, version) as cp:
        legacy = version == "ocpp1.6"
        tag = {"idTag": "lataamo"} if legacy else {"idToken": {"type": "Local", "idToken": "lataamo"}}
        info = "idTagInfo" if legacy else "idTokenInfo"

        async def report(occupied):
            if legacy:
                await cp.call("StatusNotification", connectorId=1, errorCode="NoError",
                              status="Preparing" if occupied else "Available")
            else:
                await cp.call("StatusNotification", evseId=1, connectorId=1, timestamp=stamp(),
                              connectorStatus="Occupied" if occupied else "Available")

        await report(True)
        assert (await cp.call("Authorize", **tag))[info]["status"] == "Invalid"
        assert not await driver.set_current_limit(10)
        assert not {"RemoteStartTransaction", "RequestStartTransaction"}.intersection(cp.requests)
        if legacy:
            result = await cp.call("StartTransaction", connectorId=1, meterStart=100,
                                   timestamp=stamp(), **tag)
        else:
            result = await cp.event(0, "Started", **tag)
        assert result[info]["status"] == "Invalid"
        await report(False)
        await report(True)
        await driver.get_state()
        key = driver.access.connection_id
        assert key and driver.access.allow(key)
        assert await driver.set_current_limit(10)
        assert (await cp.call("Authorize", **tag))[info]["status"] == "Accepted"
        # Both messages can arrive between two control ticks.
        await report(False)
        await report(True)
        assert not await driver.set_current_limit(10)
        assert not driver.access.allow(key)


async def test_charger_lock_unplug_during_remote_pause_revokes_permission(station):
    driver, settings = station
    settings.smart.require_approval = True
    settings.charger.ocpp_pause_strategy = OcppPauseStrategy.REMOTE_STOP
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call("StatusNotification", connectorId=1, status="Preparing", errorCode="NoError")
        await driver.get_state()
        key = driver.access.connection_id
        assert driver.access.allow(key)
        assert await driver.set_current_limit(10)
        tx = await cp.call("StartTransaction", connectorId=1, meterStart=100,
                           timestamp=stamp(), idTag=settings.charger.ocpp_id_tag)
        assert tx["idTagInfo"]["status"] == "Accepted"
        assert await driver.set_current_limit(0)
        assert "RemoteStopTransaction" in cp.requests
        await cp.call("StopTransaction", transactionId=tx["transactionId"], timestamp=stamp(),
                      meterStop=700, reason="EVDisconnected")
        await cp.call("StatusNotification", connectorId=1, status="Preparing", errorCode="NoError")
        assert not driver.access.approved
        assert not driver.access.allow(key)
        assert not await driver.set_current_limit(10)


async def test_charger_lock_stops_automatic_station_reactivation(station):
    driver, settings = station
    settings.smart.require_approval = True
    async with connect(driver, "ocpp1.6") as cp:
        await cp.call("StatusNotification", connectorId=1, status="Unavailable", errorCode="NoError")
        handler = driver._station
        handler.poll()
        assert not await handler.commands.unlock()
        assert "ChangeAvailability" not in cp.requests


@pytest.mark.parametrize("unsupported", ["Power.Active.Import", "Energy.Active.Import.Register"])
async def test_ocpp16_negotiates_alternative_meter_sets(station, unsupported):
    driver, _ = station
    async with connect(driver, "ocpp1.6") as cp:
        cp.reject_measurand = unsupported
        await cp.call("BootNotification", chargePointVendor="Test", chargePointModel="AC")
        for _ in range(60):
            if cp.config_values and unsupported not in cp.config_values[-1]:
                break
            await asyncio.sleep(0.05)
        accepted = cp.config_values[-1].split(",")
        assert unsupported not in accepted
        assert "Current.Import" in accepted or "Power.Active.Import" in accepted
        if unsupported == "Power.Active.Import":
            assert "Energy.Active.Import.Register" in accepted
            await cp.call("MeterValues", connectorId=1, meterValue=[{
                "timestamp": stamp(),
                "sampledValue": [
                    {"value": "8", "measurand": "Current.Import", "phase": "L1", "unit": "A"},
                    {"value": "12800", "measurand": "Energy.Active.Import.Register", "unit": "Wh"},
                ],
            }])
            state = await driver.get_state()
            assert state.measured_current_a == 8 and state.power_w == 1840
            assert state.meter_total_wh == 12800 and state.last_meter_at is not None


async def test_pause_reason_requires_explicit_current_connector_report(station):
    driver, _ = station
    async with connect(driver, "ocpp1.6") as cp:
        async def pause(**extra):
            await cp.call("StatusNotification", connectorId=1, status="SuspendedEVSE",
                          errorCode="NoError", **extra)
            return (await driver.get_state()).pause_reason

        assert await pause() is None
        assert await pause(info="Waiting in queue by Power Boost") == "power_boost"
        assert await pause(info="Power Boost disabled") is None
        assert await pause(vendorErrorCode="185") is None
        assert await pause(vendorErrorCode="PowerSharing") == "power_sharing"
        await cp.call("StatusNotification", connectorId=1, status="Charging", errorCode="NoError")
        assert (await driver.get_state()).pause_reason is None


async def test_zero_offer_distinct_from_ack_and_missing_offer(station):
    driver, _ = station
    async with connect(driver, "ocpp1.6") as cp:
        tx = (await cp.call("StartTransaction", connectorId=1, idTag="tag", meterStart=0,
                            timestamp=stamp()))["transactionId"]
        await cp.call("StatusNotification", connectorId=1, status="SuspendedEVSE", errorCode="NoError")
        assert await driver.set_current_limit(13)
        for i, offer in enumerate([0, 8, None]):
            sample = [{"value": "0", "measurand": "Current.Import", "unit": "A"}]
            if offer is not None:
                sample.append({"value": str(offer), "measurand": "Current.Offered", "unit": "A"})
            await cp.call("MeterValues", connectorId=1, transactionId=tx,
                          meterValue=[{"timestamp": stamp(i), "sampledValue": sample}])
            state = await driver.get_state()
            assert state.acknowledged_current_a == 13
            assert state.reported_offer_a == offer
            assert driver.get_diagnostics()["offered_current_a"] == offer
