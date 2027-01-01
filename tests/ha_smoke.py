"""Run with Home Assistant Core installed and the backend development venv ready."""

import asyncio
import base64
import json
import os
import signal
import socket
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

from homeassistant import bootstrap, config_entries, loader
from homeassistant.components.network import async_get_adapters
from homeassistant.auth import auth_manager_from_config
from homeassistant.core import Context, HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry, entity_registry
from homeassistant.helpers.service_info.hassio import HassioServiceInfo

ROOT = Path(__file__).resolve().parents[1]


async def check(hass, url, token):
    if token:
        from custom_components import lataamo

        request = lataamo.request

        async def route_to_loopback(hass, data, *args):
            assert data["url"] == "http://local-lataamo:7070"
            return await request(hass, {**data, "url": url}, *args)

        with (
            patch.object(lataamo, "request", route_to_loopback),
            patch("custom_components.lataamo.config_flow.request", route_to_loopback),
        ):
            await exercise(hass, url, token)
    else:
        await exercise(hass, url, token)


async def exercise(hass, url, token):
    flow = hass.config_entries.flow
    if token:
        discovery = HassioServiceInfo(
            config={"token": token}, name="Lataamo", slug="local_lataamo", uuid="abc"
        )
        result = await flow.async_init("lataamo", context={"source": "hassio"}, data=discovery)
        assert result["step_id"] == "hassio_confirm", result
        result = await flow.async_configure(result["flow_id"], {})
    else:
        result = await flow.async_init("lataamo", context={"source": "user"})
        result = await flow.async_configure(result["flow_id"], {"url": url, "password": "bad"})
        assert result["errors"] == {"base": "invalid_auth"}, result
        result = await flow.async_configure(result["flow_id"], {"url": url, "password": "test"})
    assert result["type"] == "create_entry", result
    entry = result["result"]
    await hass.async_block_till_done()
    assert entry.state == config_entries.ConfigEntryState.LOADED, entry.state
    entries = entity_registry.async_entries_for_config_entry(
        entity_registry.async_get(hass), entry.entry_id
    )
    ids = {e.unique_id.removeprefix(entry.unique_id + "_"): e.entity_id for e in entries}
    data = entry.runtime_data.data
    assert ids.keys() == data["entities"].keys() <= data["state"].keys(), ids
    assert data["version"] == json.loads(
        (Path(hass.config.config_dir) / "custom_components/lataamo/manifest.json").read_text()
    )["version"]
    for key, entity_id in ids.items():
        assert entity_id.split(".")[0] == data["entities"][key]["platform"], key
        assert hass.states.get(entity_id) is not None, key
    assert (
        len(
            device_registry.async_entries_for_config_entry(
                device_registry.async_get(hass), entry.entry_id
            )
        )
        == 1
    )
    assert hass.states.get(ids["ev_power_w"]).attributes["unit_of_measurement"] == "W"
    assert hass.states.get(ids["mode"]).attributes["lataamo_language"] == "fi"
    assert hass.states.get(ids["mode"]).attributes["lataamo_key"] == "mode"
    plan = hass.states.get(ids["mode"]).attributes["lataamo_plan"]
    assert plan["simulated"] and plan["time_zone"] and not plan.get("departure_at")
    assert hass.states.get(ids["charging_problem"]).state == "off"
    assert hass.states.get(ids["primary_alert"]).state == "none"
    lock = {"entity_id": ids["charging_access"]}
    assert hass.states.get(lock["entity_id"]).state == "locked"
    cable = hass.states.get(lock["entity_id"]).attributes["connection_id"]
    assert cable
    await hass.services.async_call("lock", "unlock", {**lock, "code": cable}, blocking=True)
    assert entry.runtime_data.data["state"]["charging_access"] == "approved"
    await hass.services.async_call("lock", "lock", lock, blocking=True)
    assert entry.runtime_data.data["state"]["charging_access"] == "pending"
    try:
        await hass.services.async_call("lock", "unlock", {**lock, "code": cable}, blocking=True)
    except HomeAssistantError:
        pass
    assert entry.runtime_data.data["state"]["charging_access"] == "pending"
    await hass.services.async_call("lock", "unlock", lock, blocking=True)
    assert entry.runtime_data.data["state"]["charging_access"] == "approved"
    if "--automations" in sys.argv:
        await exercise_approvals(hass, lock["entity_id"])
        await exercise_tags(hass, url, entry, lock["entity_id"])
    # The level can be entered only while the car reports none.
    level = ids["battery_level_pct"]
    assert hass.states.get(level).state == "unavailable"
    os.kill(int(os.environ["LATAAMO_TEST_PID"]), signal.SIGUSR1)
    async with asyncio.timeout(20):
        while hass.states.get(level).state == "unavailable":
            await entry.runtime_data.async_refresh()
            await asyncio.sleep(0.1)
    assert hass.states.get(level).state == "unknown"
    assert hass.states.get(level).attributes["mode"] == "box"
    assert hass.states.get(ids["mode"]).attributes["lataamo_plan"]["battery_source"] == "assumed"
    controls = {
        "battery_level_pct": 45,
        "temporary": "charge_30",
        "mode": "off",
        "active_vehicle": "guest",
        "phases": "1",
        "min_current_a": 7,
        "max_current_a": 13,
        "limit_soc_pct": 85,
        "min_soc_pct": 15,
        "limit_energy_kwh": 40,
        "planner_target_value": 75,
        "planner_departure_time": "08:45",
        "battery_boost": True,
        "planner_enabled": True,
    }
    assert controls.keys() == {
        key for key, info in data["entities"].items()
        if info["platform"] not in ("sensor", "binary_sensor", "lock")
    }
    for key, value in controls.items():
        domain = ids[key].split(".")[0]
        service, attrs = {
            "select": ("select_option", {"option": value}),
            "switch": ("turn_on", {}),
            "text": ("set_value", {"value": value}),
            "number": ("set_value", {"value": value}),
        }[domain]
        await hass.services.async_call(
            domain, service, {"entity_id": ids[key], **attrs}, blocking=True
        )
        assert entry.runtime_data.data["state"][key] == value, (
            key,
            entry.runtime_data.data["state"][key],
        )
    assert hass.states.get(ids["mode"]).attributes["options"] == ["off", "pv", "schedule", "smart", "now"]
    admin = await hass.auth.async_create_user("Admin", group_ids=["system-admin"])
    member = await hass.auth.async_create_user("Driver", group_ids=["system-users"])
    assert admin.is_admin and not member.is_admin
    await hass.services.async_call(
        "select", "select_option", {"entity_id": ids["mode"], "option": "schedule"},
        blocking=True, context=Context(user_id=member.id),
    )
    assert entry.runtime_data.data["state"]["mode"] == "schedule"
    limit = {"entity_id": ids["max_current_a"], "value": 12}
    try:
        await hass.services.async_call(
            "number", "set_value", limit, blocking=True, context=Context(user_id=member.id)
        )
    except HomeAssistantError as exc:
        assert "Administrator access required" in str(exc)
    else:
        raise AssertionError("A regular user changed the charger current limit")
    await hass.services.async_call(
        "number", "set_value", limit, blocking=True, context=Context(user_id=admin.id)
    )
    assert entry.runtime_data.data["state"]["max_current_a"] == 12
    assert await hass.config_entries.async_unload(entry.entry_id)
    print(
        f"Home Assistant loaded {len(ids)} entities, exercised {len(controls) + 1} controls and unloaded."
    )


async def exercise_approvals(hass, entity):
    from homeassistant.setup import async_setup_component

    received = []

    async def record(call):
        received.append(call.data["data"]["actions"][0]["action"])

    hass.services.async_register("notify", "mobile_app_test", record)
    inputs = {
        "approve_phone": {"notify_action": "notify.mobile_app_test"},
        "approve_tag": {"reader": "known-reader", "tag_id": "family"},
    }
    config = {"automation": [
        {"alias": name, "use_blueprint": {"path": f"lataamo/{name}.yaml",
         "input": {"charging_lock": entity, **values}}} for name, values in inputs.items()
    ]}
    assert await async_setup_component(hass, "automation", config)
    await hass.async_block_till_done()

    async def lock():
        before = len(received)
        await hass.services.async_call("lock", "lock", {"entity_id": entity}, blocking=True)
        # One automation deliberately remains active while waiting for the phone.
        async with asyncio.timeout(4):
            while len(received) == before:
                await asyncio.sleep(0.01)
        await asyncio.sleep(0.05)
        assert hass.states.get(entity).state == "locked"

    async def event(name, *, unlock=False, **data):
        hass.bus.async_fire(name, data)
        if unlock:
            async with asyncio.timeout(4):
                while hass.states.get(entity).state != "unlocked":
                    await asyncio.sleep(0.01)
        else:
            await asyncio.sleep(0.15)
        return hass.states.get(entity).state

    await lock()
    assert received
    first = received[-1]
    await lock()
    assert received[-1] != first
    assert await event("mobile_app_notification_action", action=first) == "locked"
    assert await event("mobile_app_notification_action", action=received[-1], unlock=True) == "unlocked"
    await lock()
    assert await event("tag_scanned", device_id="other", tag_id="family") == "locked"
    assert await event("tag_scanned", device_id="known-reader", tag_id="unknown") == "locked"
    assert await event("tag_scanned", device_id="known-reader", tag_id="family", unlock=True) == "unlocked"
    await hass.services.async_call("automation", "turn_off", {"entity_id": "all"}, blocking=True)
    print("Phone approval, stale notification, tag and reader checks passed.")


async def exercise_tags(hass, url, entry, entity):
    """Tags read by Home Assistant reach Lataamo, which decides whether they open the lock."""
    from aiohttp import ClientSession
    from homeassistant.components import tag
    from homeassistant.setup import async_setup_component

    with socket.socket() as free:
        free.bind(("127.0.0.1", 0))
        port = free.getsockname()[1]
    assert await async_setup_component(hass, "http", {"http": {"server_host": "127.0.0.1", "server_port": port}})
    for component in ("api", "websocket_api", "tag"):
        assert await async_setup_component(hass, component, {}), component
    await hass.http.start()
    reader = device_registry.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={("test", "reader")}, name="Lataamo RFID"
    ).id

    auth = "Basic " + base64.b64encode(b"lataamo:test").decode()
    async with ClientSession(headers={"Authorization": auth}) as session:
        async def call(method, path, body=None, status=200):
            async with session.request(method, f"{url}/api/{path}", json=body) as response:
                assert response.status == status, (path, response.status, await response.text())
                return await response.json()

        async def until(ready, path="tags"):
            async with asyncio.timeout(10):
                while not ready(data := await call("GET", path)):
                    await asyncio.sleep(0.05)
            return data

        async def connect(user):
            refresh = await hass.auth.async_create_refresh_token(user, client_id="http://test")
            settings = await call("GET", "settings")
            settings["home_assistant"].update(
                enabled=True, url=f"http://127.0.0.1:{port}", token=hass.auth.async_create_access_token(refresh))
            settings["tariff"]["price_source"] = "fixed"  # Do not download real prices.
            await call("PUT", "settings", settings)

        async def state():
            await entry.runtime_data.async_refresh()
            return entry.runtime_data.data["state"]["charging_access"]

        original = await call("GET", "settings")
        admin, member = [  # Home Assistant makes the first user an administrator in any case.
            await hass.auth.async_create_user(group, group_ids=[group]) for group in ("system-admin", "system-users")]
        await connect(member)
        await until(lambda data: data["reader"] == "denied")
        await call("POST", "tags/learn", status=409)
        await connect(admin)
        await until(lambda data: data["reader"] == "ready")

        await hass.services.async_call("lock", "lock", {"entity_id": entity}, blocking=True)
        await call("POST", "tags/learn")
        await tag.async_scan_tag(hass, "rdm6300-hex-0012AB34CD", reader)
        found = await until(lambda data: data["learning"] and data["learning"]["hint"])
        assert found["learning"]["hint"] == "34CD" and await state() == "pending"
        [saved] = (await call("POST", "tags", {"name": "Family"}))["tags"]

        await tag.async_scan_tag(hass, "rdm6300-hex-FFFFFFFFFF", reader)
        await tag.async_scan_tag(hass, "rdm6300-hex-0012AB34CD", "phone")
        await until(lambda events: events[0]["event_type"] == "tag_rejected", "events")
        assert await state() == "pending"
        await tag.async_scan_tag(hass, "rdm6300-hex-0012AB34CD", reader)
        await until(lambda events: events[0]["metadata"] == {"tag": "Family"}, "events")
        assert await state() == "approved" and hass.states.get(entity).state == "unlocked"

        await call("DELETE", f"tags/{saved['id']}")
        await call("PUT", "settings", original)
        # Back in the simulator, whose car reports its battery level again.
        await until(lambda data: not data["state"]["battery_level_editable"], "home-assistant")
        await state()
        await hass.services.async_call("lock", "unlock", {"entity_id": entity}, blocking=True)
    print("Tags were added, recognized, rejected and removed through Home Assistant.")


async def main():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp)
        (path / "custom_components").symlink_to(Path(os.getenv("HA_COMPONENTS", ROOT / "custom_components")).resolve())
        if "--automations" in sys.argv:
            import shutil
            shutil.copytree(ROOT / "blueprints", path / "blueprints")
        backend = ROOT / "lataamo/backend"
        addon = "--addon" in sys.argv
        options = path / "options.json"
        options.write_text('{"auto_configure_ha":false,"auto_configure_mqtt":false}')
        server = await asyncio.create_subprocess_exec(
            os.getenv("LATAAMO_TEST_PYTHON", backend / ".venv/bin/python"),
            "-c",
            """import httpx, os, signal, socket, sys, uvicorn
async def discovery(self, url, *, headers, json):
    assert url == "http://supervisor/discovery"
    print(json["config"]["token"], flush=True)
    return httpx.Response(200, request=httpx.Request("POST", url))
if os.getenv("SUPERVISOR_TOKEN"):
    httpx.AsyncClient.post = discovery
from app.main import create_app
from app.config import runtime_config
runtime_config.password = 'test'
sock = socket.socket()
sock.bind(('127.0.0.1', 0))
class TestServer(uvicorn.Server):
    async def startup(self, sockets=None):
        await super().startup(sockets)
        controller = self.config.app.state.controller
        await controller.configure_access(True)
        controller.settings.site.language = "fi"
        simulate = controller.mock_driver.build_simulated_telemetry
        def without_level(*args):
            telemetry = simulate(*args)
            telemetry.vehicle_soc_pct = None
            return telemetry
        signal.signal(signal.SIGUSR1, lambda *_: setattr(
            controller.mock_driver, "build_simulated_telemetry", without_level))
        await controller.run_once()
        print(sock.getsockname()[1], flush=True)

TestServer(uvicorn.Config(create_app(sys.argv[1], enable_ocpp=False), log_level='warning')).run(sockets=[sock])
""",
            str(path / "test.db"),
            cwd=backend,
            stdout=asyncio.subprocess.PIPE,
            env={
                **os.environ,
                "SUPERVISOR_TOKEN": "fixture" if addon else "",
                "LATAAMO_HA_OPTIONS_PATH": str(options),
            },
        )
        try:
            token = (
                (await asyncio.wait_for(server.stdout.readline(), 10)).decode().strip()
                if addon
                else None
            )
            port = int(await asyncio.wait_for(server.stdout.readline(), 15))
            assert not addon or token
            os.environ["LATAAMO_TEST_PID"] = str(server.pid)
            hass = HomeAssistant(tmp)
            loader.async_setup(hass)
            hass.config.skip_pip = True
            hass.config_entries = config_entries.ConfigEntries(hass, {})
            await bootstrap.async_load_base_functionality(hass)
            hass.auth = await auth_manager_from_config(hass, [], [])
            await async_get_adapters(hass)
            await hass.async_start()
            try:
                await check(hass, f"http://127.0.0.1:{port}", token)
            finally:
                await hass.async_stop()
        finally:
            if server.returncode is None:
                server.terminate()
            await server.wait()


asyncio.run(main())
