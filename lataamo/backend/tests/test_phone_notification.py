import json
from datetime import timedelta
from unittest.mock import AsyncMock

import httpx
import pytest
from pydantic import ValidationError

from app.core.models import AppSettings, ChargeMode, ChargerHardwareStatus
from app.core.soc import SocTracker
from app.integrations.ha_client import HomeAssistantClient
from tests.test_soc_estimate import NOW, car, report, unknown  # noqa: F401

PHONE = "notify.mobile_app_test"


@pytest.fixture
async def phone(unknown):  # noqa: F811
    c, meter = unknown
    c.settings.home_assistant.notify_service = PHONE
    c.ha_client.notify_phone = AsyncMock(return_value=True)
    c.ha_client.clear_phone = AsyncMock(return_value=True)
    yield c, meter


async def tick(c, seconds=60):
    c.clock.advance(seconds)
    snap = await c.run_once()
    if c._phone_task:
        await c._phone_task
    return snap


async def test_asks_once_per_connection(phone):
    c, meter = phone
    await tick(c)
    c.ha_client.notify_phone.assert_awaited_once()
    assert c.ha_client.notify_phone.call_args.args[0] == PHONE
    await tick(c)
    await c.set_vehicle_soc(None)  # Clearing the field must not ask again
    await tick(c)
    # A restart continues the same connection.
    c._soc_tracker = SocTracker.model_validate_json(await c.repo.get_soc_tracker(c._active_session.id))
    await tick(c)
    c.ha_client.notify_phone.assert_awaited_once()
    assert [e.event_type for e in await c.repo.list_control_events(limit=50)].count("battery_asked") == 1
    meter.vehicle_plugged, meter.status, meter.power_w = False, ChargerHardwareStatus.AVAILABLE, 0
    await tick(c)
    meter.vehicle_plugged, meter.status = True, ChargerHardwareStatus.CHARGING
    await tick(c)
    await tick(c)
    assert c.ha_client.notify_phone.await_count == 2


async def test_question_is_removed_when_answered(phone):
    c, _ = phone
    await tick(c)
    c.ha_client.clear_phone.assert_not_called()
    await c.set_vehicle_soc(45)
    await tick(c)
    await tick(c)
    c.ha_client.clear_phone.assert_awaited_once()


async def test_question_is_removed_when_unplugged(phone):
    c, meter = phone
    await tick(c)
    meter.vehicle_plugged, meter.status, meter.power_w = False, ChargerHardwareStatus.AVAILABLE, 0
    await tick(c)
    await tick(c)
    c.ha_client.clear_phone.assert_awaited_once()


async def test_failed_question_is_retried_later(phone):
    c, _ = phone
    c.ha_client.notify_phone.return_value = False
    await tick(c)
    await tick(c)
    assert c.ha_client.notify_phone.await_count == 1
    c.ha_client.notify_phone.return_value = True
    await tick(c, 300)
    await tick(c)
    assert c.ha_client.notify_phone.await_count == 2


async def test_waits_for_a_car_that_normally_reports(phone):
    c, _ = phone
    c.settings.get_active_vehicle().soc_entity = "sensor.cupra"
    report(c, "unavailable")
    await tick(c, 0)
    await tick(c, 60)
    c.ha_client.notify_phone.assert_not_called()
    await tick(c, 90)
    c.ha_client.notify_phone.assert_awaited_once()


@pytest.mark.parametrize("case", ["no_phone", "off", "kwh", "shadow", "reported", "old"])
async def test_does_not_ask_when_not_needed(phone, case):
    c, _ = phone
    if case == "no_phone":
        c.settings.home_assistant.notify_service = ""
    elif case == "off":
        c.settings.smart.active_mode = ChargeMode.OFF
    elif case == "kwh":
        c.settings.smart.planner_target_type = "kwh"
        c.settings.smart.planner_target_value = 20
    elif case == "shadow":
        c.settings.smart.shadow_mode = True
    else:
        c.settings.get_active_vehicle().soc_entity = "sensor.cupra"
        report(c, 40, NOW if case == "reported" else NOW - timedelta(hours=3))
    await tick(c, 0)
    await tick(c, 200)
    c.ha_client.notify_phone.assert_not_called()


async def test_risk_reaches_the_phone_but_does_not_repeat_the_question(phone):
    c, _ = phone
    c.settings.home_assistant.notify_deadline = True
    c.ha_client.call_service = AsyncMock(return_value=True)
    c.settings.smart.planner_departure_time = "09:00"  # Too early for an empty battery
    await tick(c)
    await c._notification_task
    c.ha_client.call_service.assert_awaited_once()
    c.ha_client.notify_phone.assert_awaited_once()  # The question only
    await c.set_vehicle_soc(10)  # Now the shortfall is real
    await tick(c, 400)
    await c._notification_task
    assert c.ha_client.notify_phone.await_count == 2
    assert "09:00" in c.ha_client.notify_phone.call_args.args[2]


@pytest.fixture
async def home_assistant(monkeypatch):
    """A client whose Home Assistant and Supervisor answer from memory."""
    settings = AppSettings()
    settings.home_assistant = settings.home_assistant.model_copy(
        update={"enabled": True, "url": "http://supervisor/core", "token": "secret"})
    ha = HomeAssistantClient(lambda: settings)
    ha.version, ha.addon, ha.sent, ha.accept = "2026.12.4", {"slug": "abc_lataamo", "ingress_panel": False}, [], 200

    def answer(request):
        path = request.url.path
        if path == "/core/api/config":
            return httpx.Response(200, json={"version": ha.version})
        if path == "/addons/self/info":
            return httpx.Response(200, json={"data": ha.addon})
        if path == "/core/api/services":
            names = ["notify", "send_message", "persistent_notification", "family", "mobile_app_b", "mobile_app_a"]
            return httpx.Response(200, json=[
                {"domain": "light", "services": {"turn_on": {}}},
                {"domain": "notify", "services": {name: {} for name in names}},
            ])
        ha.sent.append((path, json.loads(request.content)))
        return httpx.Response(ha.accept, json=[])

    await ha._http.aclose()
    ha._http = httpx.AsyncClient(transport=httpx.MockTransport(answer))
    monkeypatch.setenv("SUPERVISOR_TOKEN", "secret")
    yield ha
    await ha.stop()


async def test_lists_companion_apps_first(home_assistant):
    assert await home_assistant.list_phones() == ["notify.mobile_app_a", "notify.mobile_app_b", "notify.family"]


@pytest.mark.parametrize(("version", "sidebar", "page"), [
    ("2026.12.4", False, "/app/abc_lataamo"), ("2026.1.3", False, "/hassio/ingress/abc_lataamo"),
    ("2026.1.3", True, "/abc_lataamo"), ("2027.1.0b2", False, "/app/abc_lataamo"),
])
async def test_tapping_opens_lataamo(home_assistant, version, sidebar, page):
    ha = home_assistant
    ha.version, ha.addon["ingress_panel"] = version, sidebar
    assert await ha.notify_phone(PHONE, "Title", "Text", "tag")
    path, body = ha.sent[-1]
    assert path == "/core/api/services/notify/mobile_app_test"
    assert (body["title"], body["message"], body["data"]["tag"]) == ("Title", "Text", "tag")
    assert body["data"]["url"] == body["data"]["clickAction"] == page


async def test_standalone_notification_has_no_page(home_assistant, monkeypatch):
    monkeypatch.delenv("SUPERVISOR_TOKEN")
    assert await home_assistant.notify_phone(PHONE, "Title", "Text", "tag")
    assert not {"url", "clickAction"} & home_assistant.sent[-1][1]["data"].keys()


async def test_clearing_and_rejected_notifications(home_assistant):
    ha = home_assistant
    assert await ha.clear_phone(PHONE, "tag")
    assert ha.sent[-1][1] == {"message": "clear_notification", "data": {"tag": "tag"}}
    ha.accept = 400  # The phone was removed from Home Assistant
    assert not await ha.notify_phone(PHONE, "Title", "Text", "tag")


@pytest.mark.parametrize("name", ["mobile_app_x", "notify.x/../y", "light.turn_on"])
def test_only_notify_actions_are_accepted(name):
    with pytest.raises(ValidationError):
        AppSettings.model_validate({"home_assistant": {"notify_service": name}})
