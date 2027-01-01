"""RFID tags approve one cable connection. Tags are added and removed in Lataamo."""
import asyncio
import json
from datetime import UTC, datetime

import pytest
import websockets
from fastapi.testclient import TestClient

from app.config import runtime_config
from app.core.clock import ManualClock
from app.core.controller import ChargingController
from app.core.models import AppSettings, ChargeMode
from app.db.database import Database
from app.db.repository import Repository
from app.integrations.ha_client import HomeAssistantClient
from app.main import create_app

NOW = datetime(2027, 1, 4, 16, 0, tzinfo=UTC)
TAG, READER = "rdm6300-hex-0012AB34CD", "a" * 32


@pytest.fixture
async def lock():
    """A locked charger with the car unplugged and one saved tag."""
    db = Database(":memory:")
    await db.init()
    c = ChargingController(Repository(db), ManualClock(NOW))
    c.settings.smart.active_mode = ChargeMode.NOW
    c.mock_driver.set_plugged(False)
    await c.configure_access(True)
    await c.repo.add_tag("Simo", TAG, READER, NOW)
    await c.run_once()
    try:
        yield c
    finally:
        await c.ha_client.stop()
        await db.close()


async def plug(c, plugged=True, seconds=10):
    c.clock.advance(seconds)
    c.mock_driver.set_plugged(plugged)
    return await c.run_once()


async def show(c, tag=TAG, reader=READER, seconds=5):
    c.clock.advance(seconds)
    c.tags.scan(tag, reader)
    return await c.run_once()


async def events(c, kind):
    return [e for e in await c.repo.list_control_events(limit=50) if e.event_type == kind]


async def test_tag_approves_the_connected_car_once(lock):
    assert (await plug(lock)).access == "pending"
    snap = await show(lock)
    assert snap.access == "approved" and snap.target_current_a > 0
    [saved] = await lock.repo.list_tags()
    assert saved.last_used_at == lock.clock.now()
    event = (await events(lock, "charging_access"))[0]
    assert event.to_state == "approved" and event.metadata == {"tag": "Simo"}
    # Approval belongs to this connection only.
    assert (await plug(lock, False)).access == "locked"
    snap = await plug(lock)
    assert snap.access == "pending" and snap.target_current_a == 0


async def test_a_scan_wakes_the_controller(lock):
    lock._wake_event.clear()
    lock.ha_client._on_tag_scanned(TAG, READER)
    assert lock._wake_event.is_set()
    await plug(lock)
    assert lock.last_snapshot.access == "approved"


async def test_button_approval_names_no_tag(lock):
    snap = await plug(lock)
    await lock.set_access("allow", snap.connection_id)
    await lock.run_once()
    assert (await events(lock, "charging_access"))[0].metadata == {}


@pytest.mark.parametrize("tag, reader, rejected", [
    ("rdm6300-hex-FFFFFFFFFF", READER, 1),
    (TAG.lower(), READER, 1),
    (TAG, "b" * 32, 1),  # A phone can report any ID. A reader that is added again also gets a new device ID.
    ("light-switch-sticker", "b" * 32, 0),  # Tags used for other automations are not our business.
])
async def test_other_tags_and_readers_do_not_open(lock, caplog, tag, reader, rejected):
    await plug(lock)
    snap = await show(lock, tag, reader)
    assert snap.access == "pending" and snap.target_current_a == 0
    found = await events(lock, "tag_rejected")
    assert len(found) == rejected
    assert tag not in caplog.text + "".join(e.model_dump_json() for e in found)


async def test_tag_can_be_shown_just_before_plugging_in(lock):
    assert (await show(lock)).access == "locked"
    snap = await plug(lock, seconds=100)
    assert snap.access == "approved" and snap.target_current_a > 0
    event = (await events(lock, "charging_access"))[0]
    assert event.to_state == "approved" and event.metadata == {"tag": "Simo"}
    await plug(lock, False)
    assert (await plug(lock)).access == "pending"


async def test_early_tag_expires(lock):
    await show(lock)
    assert (await plug(lock, seconds=120)).access == "pending"


async def test_approved_replug_within_one_round_is_recorded(lock):
    await plug(lock)
    await show(lock)
    lock.mock_driver.set_plugged(False)
    lock.mock_driver.set_plugged(True)
    lock.tags.scan(TAG, READER)
    assert (await lock.run_once()).access == "approved"
    assert len([e for e in await events(lock, "charging_access") if e.to_state == "approved"]) == 2


async def test_tag_shown_while_charging_does_not_approve_the_next_car(lock):
    await plug(lock)
    await show(lock)
    assert (await show(lock)).access == "approved"
    await plug(lock, False)
    assert (await plug(lock)).access == "pending"


@pytest.mark.parametrize("cancel", ["lock", "remove", "policy"])
async def test_waiting_approval_can_be_cancelled(lock, cancel):
    await show(lock)
    if cancel == "lock":
        await lock.set_access("lock", None)
    elif cancel == "remove":
        [saved] = await lock.repo.list_tags()
        assert await lock.tags.remove(saved.id)
    else:
        await lock.configure_access(False)
        await lock.configure_access(True)
    assert (await plug(lock)).access == "pending"


async def test_removed_tag_no_longer_opens(lock):
    [saved] = await lock.repo.list_tags()
    assert await lock.tags.remove(saved.id)
    assert not await lock.tags.remove(saved.id)
    await plug(lock)
    assert (await show(lock)).access == "pending"


async def test_open_access_ignores_tags(lock):
    await lock.configure_access(False)
    await plug(lock)
    assert (await show(lock)).access == "open"
    await lock.configure_access(True)
    assert (await lock.run_once()).access == "pending"


async def test_tags_are_optional(lock):
    [saved] = await lock.repo.list_tags()
    await lock.tags.remove(saved.id)
    snap = await plug(lock)
    assert snap.access == "pending"
    await lock.set_access("allow", snap.connection_id)
    assert (await lock.run_once()).target_current_a > 0
    await lock.configure_access(False)
    snap = await show(lock)
    assert snap.access == "open" and snap.target_current_a > 0
    assert not await events(lock, "tag_rejected")


async def test_learning_a_tag(lock):
    await plug(lock)
    lock.tags.learn()
    assert (await show(lock, "new", READER)).access == "pending"  # Reading for saving opens nothing.
    assert lock.tags.learning.tag_id == "new"
    assert (await show(lock, "other", READER)).access == "pending"
    assert lock.tags.learning.tag_id == "new"
    lock.clock.advance(300)  # There is time to type a name.
    await lock.tags.save("Anna")
    assert lock.tags.learning is None
    assert [t.name for t in await lock.repo.list_tags()] == ["Anna", "Simo"]
    assert len(await events(lock, "tag_rejected")) == 1  # Only the other tag
    assert (await show(lock, "new", READER)).access == "approved"
    assert (await events(lock, "charging_access"))[0].metadata == {"tag": "Anna"}


async def test_saved_tag_opens_nothing_while_adding(lock):
    await plug(lock)
    lock.tags.learn()
    assert (await show(lock)).access == "pending"
    assert (await lock.tags.known()).name == "Simo"
    lock.tags.stop_learning()
    assert (await show(lock)).access == "approved"


async def test_learning_ends_by_itself(lock):
    await plug(lock)
    lock.tags.learn()
    lock.clock.advance(60)
    assert lock.tags.learning is None
    assert (await show(lock)).access == "approved"
    lock.tags.learn()
    lock.tags.scan("new", READER)
    lock.clock.advance(600)
    assert lock.tags.learning is None


async def test_ha_client_listens_to_tag_events():
    """A real WebSocket conversation with a stand-in for Home Assistant."""
    settings, seen, asked = AppSettings(), [], []
    connected = asyncio.Event()

    async def home_assistant(ws):
        await ws.send(json.dumps({"type": "auth_required"}))
        assert json.loads(await ws.recv())["access_token"] == "secret"
        await ws.send(json.dumps({"type": "auth_ok"}))
        for _ in range(2):
            request = json.loads(await ws.recv())
            asked.append(request["event_type"])
            await ws.send(json.dumps({"id": request["id"], "type": "result", "success": allowed or len(asked) == 1}))
        tag = asked.index("tag_scanned") + 1
        for data in (
            {"tag_id": TAG, "name": "x", "device_id": None},
            {"tag_id": "", "device_id": READER},
            {"tag_id": "x" * 256, "device_id": READER},
            {"device_id": READER},
            {"tag_id": TAG, "name": "x", "device_id": READER},
        ):
            await ws.send(json.dumps({"id": tag, "type": "event", "event": {"event_type": "tag_scanned", "data": data}}))
        await ws.send(json.dumps({"id": 1, "type": "event", "event": {
            "event_type": "state_changed", "data": {"entity_id": "sensor.x", "new_state": None}}}))
        connected.set()
        await ws.wait_closed()

    for allowed in (True, False):
        seen.clear()
        asked.clear()
        connected.clear()
        async with websockets.serve(home_assistant, "127.0.0.1", 0) as server:
            settings.home_assistant.enabled = True
            settings.home_assistant.url = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}"
            settings.home_assistant.token = "secret"
            client = HomeAssistantClient(lambda: settings, on_tag_scanned=lambda *args: seen.append(args))
            assert client.tag_events == "disconnected"
            client.start()
            try:
                async with asyncio.timeout(5):
                    await connected.wait()
                    while not seen:
                        await asyncio.sleep(0.01)
                assert asked == ["state_changed", "tag_scanned"]
                assert seen == [(TAG, READER)]
                assert client.tag_events == ("ready" if allowed else "denied")
            finally:
                await client.stop()


def test_tags_api(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_config, "password", "test")
    app = create_app(db_path=tmp_path / "tags.db", enable_ocpp=False)
    with TestClient(app) as client:
        assert client.get("/api/tags").status_code == 401
        client.auth = ("lataamo", "test")
        controller = app.state.controller
        scan = lambda tag: client.portal.call(controller.tags.scan, tag, READER)  # noqa: E731
        assert client.get("/api/tags").json() == {"tags": [], "learning": None, "reader": "disconnected"}
        assert client.post("/api/tags/learn").status_code == 409
        monkeypatch.setattr(type(controller.ha_client), "tag_events", "denied")
        assert client.post("/api/tags/learn").status_code == 409
        monkeypatch.setattr(type(controller.ha_client), "tag_events", "ready")
        assert client.post("/api/tags", json={"name": "Simo"}).status_code == 409

        state = client.post("/api/tags/learn").json()
        assert state["learning"]["hint"] is None and state["learning"]["until"] and state["reader"] == "ready"
        scan(TAG)
        assert client.get("/api/tags").json()["learning"]["hint"] == "34CD"
        for name in ("", "   ", "x" * 41):
            assert client.post("/api/tags", json={"name": name}).status_code == 422
        response = client.post("/api/tags", json={"name": " Simon avaimenperä "})
        [saved] = response.json()["tags"]
        assert response.json()["learning"] is None
        assert saved["name"] == "Simon avaimenperä" and saved["hint"] == "34CD" and saved["last_used_at"] is None
        # The full ID would be enough to copy the tag.
        assert TAG not in response.text and READER not in response.text

        # The same tag cannot be saved twice.
        client.post("/api/tags/learn")
        scan(TAG)
        assert client.get("/api/tags").json()["learning"]["known"] == "Simon avaimenperä"
        assert client.post("/api/tags", json={"name": "Toinen"}).status_code == 409
        assert client.request("DELETE", "/api/tags/learn").json()["learning"] is None

        # Neither the ID nor the owner's name belongs in a report that is pasted to others.
        client.post("/api/access/settings", json={"enabled": True})
        scan(TAG)
        assert client.get("/api/status").json() and client.post("/api/mode", json={"mode": "now"}).json()["access"] == "approved"
        report = client.get("/api/diagnostics/report").json()["text"]
        assert "approved" in report and TAG not in report and READER not in report and "Simon" not in report
        assert TAG not in client.get("/api/settings/export.json").text

        assert client.request("DELETE", "/api/tags/999").status_code == 404
        assert client.request("DELETE", f"/api/tags/{saved['id']}").json()["tags"] == []
    with TestClient(app) as client:
        client.auth = ("lataamo", "test")
        assert client.get("/api/tags").json()["tags"] == []


def test_only_administrators_manage_tags(tmp_path, monkeypatch):
    app = create_app(db_path=tmp_path / "tags.db", enable_ocpp=False)
    with TestClient(app, client=("172.30.32.2", 1234)) as client:
        monkeypatch.setenv("SUPERVISOR_TOKEN", "test")
        client.headers.update({"X-Remote-User-Id": "member", "X-Remote-User-Groups": "system-users"})
        assert client.get("/api/tags").status_code == 403
        assert client.post("/api/tags/learn").status_code == 403
        assert client.post("/api/tags", json={"name": "x"}).status_code == 403
        assert client.request("DELETE", "/api/tags/1").status_code == 403
        client.headers["X-Remote-User-Groups"] = "system-admin"
        assert client.get("/api/tags").status_code == 200

        # Session history tells an administrator whose tag was used, but not other household members.
        controller = app.state.controller
        client.portal.call(controller.repo.add_tag, "Simo", TAG, READER, NOW)
        client.post("/api/access/settings", json={"enabled": True})
        client.portal.call(controller.tags.scan, TAG, READER)
        assert client.post("/api/mode", json={"mode": "now"}).json()["access"] == "approved"
        session = client.get("/api/sessions").json()["sessions"][0]["id"]
        assert "Simo" in client.get(f"/api/sessions/{session}/history").text
        client.headers["X-Remote-User-Groups"] = "system-users"
        assert "Simo" not in client.get(f"/api/sessions/{session}/history").text


async def test_saved_tags_survive_a_restart_and_an_old_database(tmp_path):
    from sqlalchemy import text

    path = tmp_path / "old.db"
    db = Database(path)
    await db.init()
    async with db.engine.begin() as conn:
        await conn.execute(text("DROP TABLE rfid_tags"))  # A database from 0.36.0
    await db.close()
    db = Database(path)
    await db.init()
    await Repository(db).add_tag("Simo", TAG, READER, NOW)
    await db.close()
    db = Database(path)
    await db.init()
    [saved] = await Repository(db).list_tags()
    assert (saved.name, saved.tag_id, saved.reader_id, saved.added_at) == ("Simo", TAG, READER, NOW)
    await db.close()
