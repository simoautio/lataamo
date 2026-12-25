"""Run with Home Assistant Core installed and the backend development venv ready."""

import asyncio
import json
import os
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
    assert hass.states.get(ids["charging_problem"]).state == "off"
    assert hass.states.get(ids["primary_alert"]).state == "none"
    controls = {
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
        if info["platform"] not in ("sensor", "binary_sensor")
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
        f"Home Assistant loaded {len(ids)} entities, exercised {len(controls)} controls and unloaded."
    )


async def main():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp)
        (path / "custom_components").symlink_to(Path(os.getenv("HA_COMPONENTS", ROOT / "custom_components")).resolve())
        backend = ROOT / "lataamo/backend"
        addon = "--addon" in sys.argv
        options = path / "options.json"
        options.write_text('{"auto_configure_ha":false,"auto_configure_mqtt":false}')
        server = await asyncio.create_subprocess_exec(
            os.getenv("LATAAMO_TEST_PYTHON", backend / ".venv/bin/python"),
            "-c",
            """import httpx, os, socket, sys, uvicorn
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
