from __future__ import annotations

import httpx
import pytest

from app.core.models import AppSettings
from app.integrations.ha_client import HomeAssistantClient
from app.integrations.supervisor import (
    SUPERVISOR_CORE_URL,
    apply_supervisor_autoconfig,
    load_addon_options,
)


def test_invalid_addon_options_cannot_disable_wss(tmp_path, monkeypatch):
    path = tmp_path / "options.json"
    monkeypatch.setenv("LATAAMO_HA_OPTIONS_PATH", str(path))
    with pytest.raises(FileNotFoundError):
        load_addon_options()
    path.write_text('{"ocpp_password":"private-value"')
    with pytest.raises(ValueError) as error:
        load_addon_options()
    assert "private-value" not in str(error.value)


def test_ha_client_ws_url_handles_supervisor_and_standard_urls() -> None:
    client = HomeAssistantClient(get_settings=AppSettings)
    assert client._ws_url("http://supervisor/core") == "ws://supervisor/core/websocket"
    assert client._ws_url("http://supervisor/core/") == "ws://supervisor/core/websocket"
    assert client._ws_url("http://homeassistant.local:8123") == "ws://homeassistant.local:8123/api/websocket"
    assert client._ws_url("https://my-ha.duckdns.org/") == "wss://my-ha.duckdns.org/api/websocket"


@pytest.mark.asyncio
async def test_supervisor_autoconfig_enables_ha_and_discovers_mqtt() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("Authorization") == "Bearer test-sup-token"
        if str(request.url) == "http://supervisor/services/mqtt":
            return httpx.Response(
                200,
                json={
                    "result": "ok",
                    "data": {
                        "host": "core-mosquitto",
                        "port": 1883,
                        "username": "addons",
                        "password": "secret",
                    },
                },
            )
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as mock_http:
        settings = AppSettings()
        updated, changed = await apply_supervisor_autoconfig(
            settings=settings,
            supervisor_token="test-sup-token",
            options={"auto_configure_ha": True, "auto_configure_mqtt": True},
            http_client=mock_http,
        )

    assert changed is True
    assert updated.home_assistant.enabled is True
    assert updated.home_assistant.url == SUPERVISOR_CORE_URL
    assert updated.home_assistant.token == "test-sup-token"
    assert updated.mqtt.enabled is True
    assert updated.mqtt.host == "core-mosquitto"
    assert updated.mqtt.port == 1883
    assert updated.mqtt.username == "addons"
    assert updated.mqtt.password == "secret"


@pytest.mark.asyncio
async def test_supervisor_autoconfig_refreshes_rotated_token() -> None:
    settings = AppSettings()
    settings.home_assistant.enabled = True
    settings.home_assistant.url = SUPERVISOR_CORE_URL
    settings.home_assistant.token = "old-token"

    updated, changed = await apply_supervisor_autoconfig(
        settings=settings,
        supervisor_token="fresh-rotated-token",
        options={"auto_configure_ha": True, "auto_configure_mqtt": False},
    )
    assert changed is True
    assert updated.home_assistant.token == "fresh-rotated-token"


async def test_setup_hints_follow_the_fallback_order(monkeypatch) -> None:
    settings = AppSettings()
    settings.home_assistant.url, settings.home_assistant.token = "http://supervisor/core", "t"
    config = {"time_zone": "Europe/Stockholm", "internal_url": "http://ha.lan:8123"}
    ws_internal = "http://192.168.1.20:8123"

    async def network_url(url, token):
        return ws_internal

    client = HomeAssistantClient(get_settings=lambda: settings)
    timeouts = []

    def handler(request):
        timeouts.append(request.extensions.get("timeout"))
        return httpx.Response(200, json=config)

    client._http = httpx.AsyncClient(timeout=10.0, transport=httpx.MockTransport(handler))
    monkeypatch.setattr(client, "_network_internal_url", network_url)
    monkeypatch.setenv("SUPERVISOR_TOKEN", "t")
    assert await client.setup_hints() == {"time_zone": "Europe/Stockholm", "lan_host": "192.168.1.20"}
    assert timeouts[0]["read"] == 5
    ws_internal = None
    assert (await client.setup_hints())["lan_host"] == "ha.lan"
    config["internal_url"] = None
    assert (await client.setup_hints())["lan_host"] is None
    ws_internal, config["internal_url"] = "http://192.168.1.20:8123", "http://ha.lan:8123"
    monkeypatch.delenv("SUPERVISOR_TOKEN")
    assert await client.setup_hints() == {"time_zone": "Europe/Stockholm", "lan_host": None}
    await client._http.aclose()


async def test_setup_hints_survive_unreachable_ha(monkeypatch) -> None:
    settings = AppSettings()
    settings.home_assistant.url, settings.home_assistant.token = "http://supervisor/core", "t"

    def refuse(request):
        raise httpx.ConnectError("refused")

    async def no_url(url, token):
        return None

    client = HomeAssistantClient(get_settings=lambda: settings)
    client._http = httpx.AsyncClient(transport=httpx.MockTransport(refuse))
    monkeypatch.setattr(client, "_network_internal_url", no_url)
    monkeypatch.setenv("SUPERVISOR_TOKEN", "t")
    assert await client.setup_hints() == {"time_zone": None, "lan_host": None}
    settings.home_assistant.token = ""
    assert await client.setup_hints() == {"time_zone": None, "lan_host": None}
    await client._http.aclose()


@pytest.mark.asyncio
async def test_supervisor_autoconfig_replaces_a_typed_url_that_has_no_token() -> None:
    settings = AppSettings()
    settings.home_assistant.url = "http://192.168.1.169:8123"
    settings.home_assistant.token = ""
    updated, changed = await apply_supervisor_autoconfig(
        settings, supervisor_token="sup", options={"auto_configure_ha": True}
    )
    assert changed
    assert updated.home_assistant.enabled
    assert updated.home_assistant.url == SUPERVISOR_CORE_URL
    assert updated.home_assistant.token == "sup"

    # A URL with its own token is the user's choice and stays.
    settings.home_assistant.token = "own-token"
    updated, changed = await apply_supervisor_autoconfig(
        settings, supervisor_token="sup", options={"auto_configure_ha": True}
    )
    assert not changed and updated.home_assistant.url == "http://192.168.1.169:8123"


@pytest.mark.asyncio
async def test_entity_listing_reports_why_it_is_empty() -> None:
    settings = AppSettings()
    client = HomeAssistantClient(get_settings=lambda: settings)

    settings.home_assistant.url = ""
    assert await client.list_entities_with_error() == ([], "no_url")
    settings.home_assistant.url = "http://ha.test:8123"
    assert await client.list_entities_with_error() == ([], "no_token")

    def answer(code: int, body=None):
        return httpx.AsyncClient(
            transport=httpx.MockTransport(lambda request: httpx.Response(code, json=body or []))
        )

    settings.home_assistant.token = "t"
    client._http = answer(401)
    assert await client.list_entities_with_error() == ([], "auth")
    client._http = answer(502)
    assert await client.list_entities_with_error() == ([], "http_502")
    client._http = answer(200, [{"entity_id": "sensor.a", "state": "1", "attributes": {}}])
    items, error = await client.list_entities_with_error()
    assert error is None and [i["entity_id"] for i in items] == ["sensor.a"]

    options = ["neutral", "charge", "dont_charge"]
    client._http = answer(200, [{"entity_id": "select.force_state", "state": "neutral",
                                "attributes": {"options": options}}])
    items, error = await client.list_entities_with_error()
    assert error is None and items[0]["options"] == options

    def refuse(request):
        raise httpx.ConnectError("refused")

    client._http = httpx.AsyncClient(transport=httpx.MockTransport(refuse))
    items, error = await client.list_entities_with_error()
    assert items == [] and error.startswith("connect")
