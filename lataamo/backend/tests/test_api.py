from __future__ import annotations

import asyncio
import json
from datetime import UTC, datetime
from threading import Event
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi.testclient import TestClient

from app.api.ws import websocket_live
from app.config import runtime_config
from app.core.models import AppSettings, ChargerDriverType
from app.db.database import Database
from app.db.models import SettingsRow
from app.db.repository import Repository
from app.main import create_app


def test_api_status_mode_planner_and_sessions(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(runtime_config, "password", "test")
    # A stand-in for the built frontend, so the test doesn't depend on `npm run build`.
    (tmp_path / "static").mkdir()
    (tmp_path / "static" / "index.html").write_text("<title>Lataamo</title>")
    monkeypatch.setattr(runtime_config, "static_dir", tmp_path / "static")
    app = create_app(db_path=tmp_path / "test.db", enable_ocpp=False)
    with TestClient(app) as client:
        assert client.get("/api/settings").status_code == 401
        assert client.get("/api/diagnostics/report").status_code == 401
        client.auth = ("lataamo", "test")
        r = client.get("/api/health")
        assert r.status_code == 200
        assert r.json()["status"] == "ok"

        report = client.get("/api/diagnostics/report").json()["text"]
        assert report.startswith("Lataamo ") and "== OCPP messages" in report
        assert "== Charging diagnostics ==" in report and "measured" in report
        assert "== Application log" in report and "password" not in report.lower()

        status = client.get("/api/status").json()
        assert status["mode"] == "smart"
        assert status["charger"]["connected"] is True

        # Switch to NOW mode
        now_status = client.post("/api/mode", json={"mode": "now"}).json()
        assert now_status["mode"] == "now"
        assert now_status["control_state"] == "charging"
        assert now_status["target_current_a"] >= 6

        # Enable planner
        plan_status = client.post(
            "/api/planner",
            json={
                "planner_enabled": True,
                "planner_target_type": "kwh",
                "planner_target_value": 20.0,
                "planner_departure_time": "07:00",
            },
        ).json()
        assert plan_status["plan"] is not None
        assert plan_status["plan"]["slots_required"] > 0
        summary = client.get("/api/home-assistant").json()["plan"]
        assert summary["target_type"] == "kwh" and summary["target_value"] == 20
        assert summary["departure_at"] == plan_status["plan"]["departure_at"]
        assert not summary["routine"] and summary["simulated"]
        assert "energy_by_slot" not in summary and "history" not in summary

        # Prices endpoint returns slots
        prices = client.get("/api/prices").json()
        assert len(prices["slots"]) > 20

        # Sessions endpoint works
        sessions = client.get("/api/sessions").json()
        assert "stats" in sessions
        assert len(sessions["sessions"]) >= 1

        # Frontend index & Home Assistant iframe header served cleanly
        index_resp = client.get("/")
        assert index_resp.status_code == 200
        assert "Lataamo" in index_resp.text
        assert "frame-ancestors 'self'" in index_resp.headers.get(
            "content-security-policy", ""
        )


def test_ocpp_listener_and_shadow_isolation(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_config, "password", "test")
    monkeypatch.setattr(runtime_config, "ocpp_host", "127.0.0.1")
    monkeypatch.setattr(runtime_config, "ocpp_port", 0)
    with TestClient(create_app(db_path=tmp_path / "test.db")) as client:
        client.auth = ("lataamo", "test")
        settings = client.get("/api/settings").json()
        driver = client.app.state.controller.ocpp_driver
        assert driver.get_diagnostics()["listening"]
        settings["charger"].update(driver="ocpp", ocpp_protocol="ocpp2.0.1")
        assert client.put("/api/settings", json=settings).status_code == 200
        assert driver.get_diagnostics()["supported_protocols"] == ["ocpp2.0.1"]
        assert (
            client.post(
                "/api/settings/ocpp/command", json={"action": "test_6a"}
            ).status_code
            == 409
        )
        settings["charger"]["driver"] = "ha_entity"
        settings["smart"]["shadow_mode"] = True
        assert client.put("/api/settings", json=settings).status_code == 200
        assert not driver.get_diagnostics()["listening"]
        for action in (
            "ping",
            "trigger_meter",
            "test_pause",
            "test_6a",
            "remote_start",
            "clear_profile",
        ):
            assert (
                client.post(
                    "/api/settings/ocpp/command", json={"action": action}
                ).status_code
                == 409
            )


async def test_old_settings_payload_loads_with_invalid_fields_reset(tmp_path) -> None:
    db = Database(tmp_path / "old.db")
    await db.init()
    old = json.loads(AppSettings().model_dump_json())
    old["charger"].update(driver="ocpp", ocpp_charge_point_id="Wallbox Pulsar", ocpp_id_tag="")
    old["site"]["main_fuse_a"] = 35
    async with db.session_factory() as session:
        session.add(SettingsRow(id=1, schema_version=1, payload_json=json.dumps(old), updated_at=datetime.now(UTC)))
        await session.commit()
    try:
        settings = await Repository(db).load_settings()
    finally:
        await db.close()
    assert settings.charger.driver == ChargerDriverType.OCPP
    assert settings.charger.ocpp_charge_point_id == "ev-charger"
    assert settings.charger.ocpp_id_tag == "lataamo"
    assert not hasattr(settings.site, "main_fuse_a")  # old keys are dropped


def test_settings_save_keeps_dashboard_owned_fields(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(runtime_config, "password", "test")
    app = create_app(db_path=tmp_path / "test.db", enable_ocpp=False)
    with TestClient(app) as client:
        client.auth = ("lataamo", "test")
        stale_form = client.get("/api/settings").json()
        client.post("/api/mode", json={"mode": "now"})
        window = {"start": "22:00", "end": "06:00", "weekdays": [0, 4]}
        assert client.put("/api/schedule", json={"windows": [window]}).status_code == 200
        for bad in [{"start": "24:01"}, {"end": "22:00"}, {"weekdays": [7]}, {"weekdays": []}]:
            assert client.put("/api/schedule", json={"windows": [window | bad]}).status_code == 422
        stale_form["smart"]["expected_house_baseload_w"] = 1234
        stale_form["battery"]["boost_active"] = True
        saved = client.put("/api/settings", json=stale_form)
        assert saved.status_code == 200, saved.text
        body = saved.json()
        assert body["smart"]["active_mode"] == "now"
        assert body["smart"]["expected_house_baseload_w"] == 1234
        assert body["smart"]["schedule"] == [window]
        assert body["battery"]["boost_active"] is False


async def test_today_and_daily_chart_use_site_timezone() -> None:
    from datetime import UTC, datetime

    from app.db.database import Database
    from app.db.repository import Repository

    db = Database(":memory:")
    await db.init()
    repo = Repository(db)
    # 01:30 in Helsinki on 13 Dec is still 12 Dec in UTC.
    await repo.create_session(started_at=datetime(2026, 12, 12, 23, 30, tzinfo=UTC), driver="mock", mode_at_start="smart")
    now = datetime(2026, 12, 13, 6, 0, tzinfo=UTC)
    try:
        periods = await repo.get_savings_periods(now, "Europe/Helsinki")
        chart = await repo.get_session_chart_series("30d", now_utc=now, tz="Europe/Helsinki")
    finally:
        await db.close()
    assert periods["today"]["session_count"] == 1
    assert [row["label"] for row in chart] == ["2026-12-13"]


def test_list_limits_are_bounded(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(runtime_config, "password", "test")
    app = create_app(db_path=tmp_path / "test.db", enable_ocpp=False)
    with TestClient(app) as client:
        client.auth = ("lataamo", "test")
        assert client.get("/api/events?limit=-1").status_code == 422
        assert client.get("/api/sessions?limit=0").status_code == 422
        assert client.get("/api/sessions?offset=-5").status_code == 422
        assert client.get("/api/events?limit=5").status_code == 200


@pytest.mark.parametrize("supervisor", [False, True], ids=["standalone", "supervisor-watchdog"])
def test_health_reports_a_stalled_control_loop(tmp_path, monkeypatch, supervisor) -> None:
    from datetime import timedelta

    monkeypatch.setattr(runtime_config, "password", "test")
    app = create_app(db_path=tmp_path / "test.db", enable_ocpp=False)
    host = "172.30.32.2" if supervisor else "testclient"
    with TestClient(app, client=(host, 1234)) as client:
        if supervisor:
            monkeypatch.setenv("SUPERVISOR_TOKEN", "test")
            assert client.get("/api/settings").status_code == 403
            assert client.post("/api/health").status_code == 403
        else:
            assert client.get("/api/health").status_code == 401
            client.auth = ("lataamo", "test")
        assert client.get("/api/health").status_code == 200
        controller = app.state.controller
        old = controller.last_snapshot.timestamp - timedelta(minutes=5)
        controller._last_snapshot = controller.last_snapshot.model_copy(update={"timestamp": old})
        assert client.get("/api/health").status_code == 503
        if not supervisor:
            summary = client.get("/api/home-assistant").json()["plan"]
            assert summary["stale"] and not summary["on_track"]


async def test_savings_periods_and_lifetime_totals() -> None:
    from datetime import UTC, datetime, timedelta

    from app.db.database import Database
    from app.db.models import ChargingSessionRow
    from app.db.repository import Repository

    db = Database(":memory:")
    await db.init()
    repo = Repository(db)
    now = datetime(2026, 12, 13, 12, 0, tzinfo=UTC)
    async with db.session_factory() as s:
        for days, vehicle in ((0, "a"), (10, "b"), (100, "a"), (500, "a")):
            s.add(ChargingSessionRow(
                started_at=now - timedelta(days=days), driver="mock", vehicle_id=vehicle,
                total_kwh=10.0, solar_kwh=4.0, grid_kwh=6.0, total_cost=1.5, baseline_immediate_cost=2.0,
            ))
        await s.commit()
    try:
        periods = await repo.get_savings_periods(now, "Europe/Helsinki")
        vehicle_a = await repo.get_lifetime_stats(vehicle_id="a")
        recent = await repo.get_lifetime_stats(since_utc=now - timedelta(days=30))
        empty = await repo.get_lifetime_stats(vehicle_id="none")
    finally:
        await db.close()
    assert [periods[k]["session_count"] for k in ("today", "30d", "365d", "total")] == [1, 2, 3, 4]
    assert periods["total"] == {
        "session_count": 4, "total_kwh": 40.0, "solar_kwh": 16.0, "grid_kwh": 24.0,
        "solar_share_pct": 40.0, "total_cost": 6.0, "avg_price_c_kwh": 15.0,
        "baseline_immediate_cost": 8.0, "estimated_savings": 2.0,
    }
    assert vehicle_a["session_count"] == 3 and vehicle_a["total_kwh"] == 30.0
    assert recent["session_count"] == 2
    assert empty["session_count"] == 0 and empty["avg_price_c_kwh"] == 0.0


@pytest.mark.parametrize("needs_salvage", [False, True])
async def test_settings_from_before_the_wizard_count_as_set_up(tmp_path, needs_salvage) -> None:
    db = Database(tmp_path / "old.db")
    await db.init()
    old = json.loads(AppSettings().model_dump_json())
    del old["site"]["setup_complete"]
    if needs_salvage:
        old["charger"]["ocpp_id_tag"] = ""
    async with db.session_factory() as session:
        session.add(SettingsRow(id=1, schema_version=2, payload_json=json.dumps(old), updated_at=datetime.now(UTC)))
        await session.commit()
    try:
        assert (await Repository(db).load_settings()).site.setup_complete is True
    finally:
        await db.close()


def test_setup_flag_on_new_install_and_settings_put(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(runtime_config, "password", "test")
    with TestClient(create_app(db_path=tmp_path / "test.db", enable_ocpp=False)) as client:
        client.auth = ("lataamo", "test")
        form = client.get("/api/settings").json()
        assert form["site"]["setup_complete"] is False
        form["site"]["setup_complete"] = True
        form["battery"]["power_inverted"] = True
        form["smart"]["charging_efficiency"] = 0.85
        body = client.put("/api/settings", json=form).json()
        assert body["site"]["setup_complete"] is True
        assert body["battery"]["power_inverted"] is True
        assert body["smart"]["charging_efficiency"] == 0.85
        del form["site"]["setup_complete"]  # a tab opened before the upgrade
        assert client.put("/api/settings", json=form).json()["site"]["setup_complete"] is True


def test_settings_report_supervisor_management_without_exposing_credentials(tmp_path, monkeypatch):
    from app.api.routes_settings import public_settings
    from app.integrations.supervisor import SUPERVISOR_CORE_URL

    options = tmp_path / "options.json"
    options.write_text("{}")
    monkeypatch.setenv("LATAAMO_HA_OPTIONS_PATH", str(options))
    monkeypatch.setenv("SUPERVISOR_TOKEN", "secret")
    settings = AppSettings()
    assert not public_settings(settings).ha_supervisor_managed
    settings.home_assistant.url = SUPERVISOR_CORE_URL
    settings.home_assistant.token = "secret"
    result = public_settings(settings)
    assert result.ha_supervisor_managed
    assert result.home_assistant.token == ""
    assert settings.home_assistant.token == "secret"
    options.write_text('{"auto_configure_ha": false}')
    assert not public_settings(settings).ha_supervisor_managed


def test_home_assistant_follows_saved_language(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_config, "password", "test")
    with TestClient(create_app(db_path=tmp_path / "test.db", enable_ocpp=False)) as client:
        client.auth = ("lataamo", "test")
        for language in ("fi", "en"):
            assert client.patch("/api/settings/appearance", json={"language": language}).status_code == 200
            data = client.get("/api/home-assistant").json()
            assert data["language"] == language
            assert "language" not in data["entities"]


def test_native_integration_discovery_and_access(tmp_path, monkeypatch):
    import httpx

    options = tmp_path / "options.json"
    options.write_text('{"auto_configure_ha":false}')
    monkeypatch.setenv("LATAAMO_HA_OPTIONS_PATH", str(options))
    monkeypatch.setenv("SUPERVISOR_TOKEN", "supervisor-only")
    keys = []

    async def announce(self, url, *, headers, json):
        assert url == "http://supervisor/discovery"
        assert headers == {"Authorization": "Bearer supervisor-only"}
        assert json["service"] == "lataamo"
        keys.append(json["config"]["token"])
        return httpx.Response(200, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx.AsyncClient, "post", announce)
    for _ in range(2):
        app = create_app(db_path=tmp_path / "test.db", enable_ocpp=False)
        with TestClient(app) as client:
            assert not app.state.controller.settings.mqtt.enabled
            assert client.get("/api/health").status_code == 401
            assert client.get("/api/home-assistant").status_code == 401
            client.headers["Authorization"] = "Bearer supervisor-only"
            assert client.get("/api/home-assistant").status_code == 401
            client.headers["Authorization"] = f"Bearer {keys[-1]}"
            result = client.get("/api/home-assistant")
            assert result.status_code == 200
            assert keys[-1] not in result.text
            assert "supervisor-only" not in result.text
            data = result.json()
            assert data["entities"]["charging_access"]["platform"] == "lock"
            assert len(data["entities"]) == 37
            assert data["entities"]["temporary"]["options"] == ["cancel", "charge_30", "charge_60", "pause_30"]
            assert client.post("/api/temporary", json={"action": "cancel"}).status_code == 200
            assert data["entities"]["charging_problem"]["device_class"] == "problem"
            assert data["state"]["primary_alert"] == "none"
            assert data["entities"].keys() <= data["state"].keys()
            for path in ("settings", "logs", "status", "sessions"):
                assert client.get(f"/api/{path}").status_code == 401
            assert client.post("/api/simulator", json={}).status_code == 401
            assert client.post("/api/vehicle/soc", json={"soc_pct": 50}).status_code == 409  # Simulator reports a level
            assert client.post("/api/mode", json={"mode": "off"}).status_code == 200
            assert client.get("/api/home-assistant").json()["state"]["mode"] == "off"
    assert len(keys) == 2 and keys[0] == keys[1]
    assert (tmp_path / "integration.key").stat().st_mode & 0o077 == 0


async def test_calendar_periods_and_distance_costs() -> None:
    from datetime import UTC, datetime, timedelta

    from app.db.database import Database
    from app.db.models import ChargingSessionRow
    from app.db.repository import Repository, session_period_start

    tz = "Europe/Helsinki"
    now = datetime(2026, 12, 14, 12, tzinfo=UTC)
    since = session_period_start("week", now, tz)
    assert since == session_period_start("day", now, tz) == datetime(2026, 12, 13, 22, tzinfo=UTC)
    assert session_period_start("month", now, tz) == datetime(2026, 11, 30, 22, tzinfo=UTC)
    assert session_period_start("year", now, tz) == datetime(2025, 12, 31, 22, tzinfo=UTC)
    db = Database(":memory:")
    await db.init()
    repo = Repository(db)
    try:
        async with db.session_factory() as session:
            for i, (car, meter, cost) in enumerate([
                ("a", 900, 12), ("a", 1000, 3), ("b", 50, 20), ("a", None, 2), ("a", 1250, 50)
            ]):
                session.add(ChargingSessionRow(
                    started_at=now - timedelta(hours=15 - i), vehicle_id=car, driver="mock",
                    odometer_km=meter, total_cost=cost, total_kwh=20, grid_kwh=20, mode_at_start="smart",
                ))
            await session.commit()
        a, b = await repo.vehicle_costs(since, None)
        assert a["cost_per_100km"] == 2 and a["distance_km"] == 250
        assert b["cost_per_100km"] is None
        assert (await repo.vehicle_costs(since, "b")) == [b]
        chart = await repo.get_session_chart_series("day", "a", now, tz)
        assert [r["label"] for r in chart] == ["00:00", "02:00", "03:00"]
    finally:
        await db.close()


async def test_cancelled_websocket_stops_receiver(monkeypatch):
    monkeypatch.setattr("app.api.ws.authorized", lambda ws: True)
    receiving = asyncio.Event()
    stopped = asyncio.Event()

    async def receive():
        receiving.set()
        try:
            await asyncio.Future()
        finally:
            stopped.set()

    ws = Mock(accept=AsyncMock(), receive_text=receive)
    controller = ws.app.state.controller
    controller.last_snapshot = None
    connection = asyncio.create_task(websocket_live(ws))
    await asyncio.wait_for(receiving.wait(), timeout=2)
    connection.cancel()
    with pytest.raises(asyncio.CancelledError):
        await connection
    controller.unsubscribe_ws.assert_called_once_with(controller.subscribe_ws.call_args.args[0])
    assert stopped.is_set()


def test_ingress_dashboard_permissions(tmp_path, monkeypatch):
    app = create_app(db_path=tmp_path / "roles.db", enable_ocpp=False)
    closed = Event()

    async def tracked_app(scope, receive, send):
        await app(scope, receive, send)
        if scope["type"] == "websocket":
            closed.set()

    with TestClient(tracked_app, client=("172.30.32.2", 1234)) as client:
        monkeypatch.setenv("SUPERVISOR_TOKEN", "test")
        client.headers.update({"X-Remote-User-Id": "member", "X-Remote-User-Groups": "system-users"})
        dashboard = client.get("/api/dashboard").json()
        assert not dashboard["can_admin"]
        assert "mqtt" not in dashboard and "url" not in dashboard["home_assistant"]
        assert "ocpp_id_tag" not in dashboard["charger"]
        for path in ["status", "sessions", "prices"]:
            assert client.get(f"/api/{path}").status_code == 200
        assert client.get("/api/status").json()["ocpp_diagnostics"] == {}
        with client.websocket_connect("/api/ws") as ws:
            assert ws.receive_json()["ocpp_diagnostics"] == {}
            # Finish the ASGI disconnect before TestClient cancels its task.
            ws.close()
            assert closed.wait(timeout=2)
        assert client.post("/api/mode", json={"mode": "schedule"}).json()["mode"] == "schedule"
        assert client.put("/api/schedule", json={"windows": []}).status_code == 200
        other = [{"start": "12:00", "end": "13:00", "weekdays": [0]}]
        assert client.put("/api/schedule", json={"windows": [], "previous": other}).status_code == 409
        assert client.post("/api/planner", json={"expected_revision": dashboard["settings_revision"]}).status_code == 409
        assert client.post("/api/temporary", json={"action": "cancel"}).status_code == 200
        assert client.post("/api/temporary", json={"action": "other"}).status_code == 422
        assert client.post("/api/planner", json={"planner_target_value": 75}).status_code == 200
        assert client.patch("/api/vehicle/limits", json={"limit_soc_pct": 70}).status_code == 200
        # Allowed for household users. The simulator already reports a level.
        assert client.post("/api/vehicle/soc", json={"soc_pct": 50}).status_code == 409
        assert client.post("/api/vehicle/soc", json={"soc_pct": 101}).status_code == 422
        for path in ["settings", "settings/export.json", "settings/ha/phones", "logs", "diagnostics/report", "home-assistant"]:
            assert client.get(f"/api/{path}").status_code == 403
        for path in ["settings/ocpp/command", "settings/ha/entities", "settings/ha/test-phone", "battery/settings", "simulator"]:
            assert client.post(f"/api/{path}", json={}).status_code == 403
        assert client.put("/api/settings", json={}).status_code == 403
        assert client.delete("/api/sessions/1").status_code == 403
        for key in ["max_current_a", "min_current_a", "phases_configured", "min_soc_pct"]:
            assert client.patch("/api/vehicle/limits", json={key: 1, "limit_soc_pct": 65}).status_code == 403
        client.headers["X-Remote-User-Groups"] = "system-read-only"
        assert client.post("/api/mode", json={"mode": "now"}).status_code == 403
        assert client.post("/api/temporary", json={"action": "charge_30"}).status_code == 403
        assert client.get("/api/prices").status_code == 200
        del client.headers["X-Remote-User-Groups"]
        assert client.get("/api/settings").status_code == 403
        client.headers["X-Remote-User-Groups"] = "not-system-admin"
        assert client.get("/api/settings").status_code == 403
        client.headers["X-Remote-User-Groups"] = "system-users,system-admin"
        assert client.get("/api/dashboard").json()["can_admin"]
        assert client.get("/api/settings").status_code == 200
        assert client.patch("/api/vehicle/limits", json={"max_current_a": 13}).status_code == 200
        del client.headers["X-Remote-User-Id"]
        assert client.post("/api/mode", json={"mode": "now"}).status_code == 403
        assert client.post("/api/temporary", json={"action": "charge_30"}).status_code == 403
        assert client.get("/api/settings").status_code == 403
        monkeypatch.delenv("SUPERVISOR_TOKEN")


def test_switch_from_simulation_to_live_starts_off(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_config, "password", "test")
    with TestClient(create_app(db_path=tmp_path / "test.db", enable_ocpp=False)) as client:
        client.auth = ("lataamo", "test")
        settings = client.get("/api/settings").json()
        settings["charger"].update(driver="ha_entity", ha_switch_entity="switch.enable", ha_current_entity="number.amps")
        for shadow in (False, True):
            if shadow:
                settings["smart"]["shadow_mode"] = True
                assert client.put("/api/settings", json=settings).status_code == 200
            assert client.post("/api/mode", json={"mode": "now"}).status_code == 200
            settings["smart"]["shadow_mode"] = False
            assert client.put("/api/settings", json=settings).json()["smart"]["active_mode"] == "off"
            assert client.post("/api/mode", json={"mode": "schedule"}).status_code == 200
            assert client.put("/api/settings", json=settings).json()["smart"]["active_mode"] == "schedule"


def test_charger_lock_is_per_connection_and_survives_restart(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_config, "password", "test")
    db = tmp_path / "lock.db"
    with TestClient(create_app(db_path=db, enable_ocpp=False)) as client:
        client.auth = ("lataamo", "test")
        settings = client.get("/api/settings").json()
        assert client.post("/api/mode", json={"mode": "now"}).json()["target_current_a"] > 0
        protected = client.post("/api/access/settings", json={"enabled": True})
        assert protected.status_code == 200
        snap = protected.json()
        assert snap["access"] == "pending" and snap["target_current_a"] == 0
        assert snap["mode"] == "now" and snap["connection_id"]
        # A stale full settings page must never disable the access policy.
        assert client.put("/api/settings", json=settings).json()["smart"]["require_approval"]
        assert client.post("/api/temporary", json={"action": "charge_30"}).status_code == 409
        allow = {"action": "allow", "connection_id": snap["connection_id"]}
        assert client.post("/api/access", json=allow).json()["target_current_a"] > 0
        assert client.post("/api/access", json={"action": "lock"}).json()["target_current_a"] == 0
        assert client.post("/api/access", json=allow).status_code == 409
        key = client.get("/api/status").json()["connection_id"]
        allow["connection_id"] = key
        assert client.post("/api/access", json=allow).json()["access"] == "approved"
        assert client.post("/api/simulator", json={"plugged": False}).json()["access"] == "locked"
        assert client.post("/api/simulator", json={"plugged": True}).json()["access"] == "pending"
        assert client.post("/api/access", json=allow).status_code == 409
        allow["connection_id"] = client.get("/api/status").json()["connection_id"]
        assert client.post("/api/access", json=allow).json()["access"] == "approved"
    with TestClient(create_app(db_path=db, enable_ocpp=False)) as client:
        client.auth = ("lataamo", "test")
        assert client.post("/api/access", json=allow).status_code == 409
        snap = client.get("/api/status").json()
        assert snap["access"] == "pending" and snap["target_current_a"] == 0
        assert client.post("/api/access/settings", json={"enabled": False}).json()["access"] == "open"


def test_charger_lock_household_permissions(tmp_path, monkeypatch):
    app = create_app(db_path=tmp_path / "access.db", enable_ocpp=False)
    with TestClient(app, client=("172.30.32.2", 1234)) as client:
        monkeypatch.setenv("SUPERVISOR_TOKEN", "test")
        client.headers.update({"X-Remote-User-Id": "member", "X-Remote-User-Groups": "system-admin"})
        response = client.post("/api/access/settings", json={"enabled": True})
        assert response.status_code == 200
        body = {"action": "allow", "connection_id": response.json()["connection_id"]}
        client.headers["X-Remote-User-Groups"] = "system-read-only"
        assert client.post("/api/access", json=body).status_code == 403
        client.headers["X-Remote-User-Groups"] = "system-users"
        assert client.post("/api/access/settings", json={"enabled": False}).status_code == 403
        assert client.post("/api/access", json=body).json()["access"] == "approved"


def test_ha_selector_settings_and_access(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_config, "password", "test")
    with TestClient(create_app(db_path=tmp_path / "ha.db", enable_ocpp=False)) as client:
        client.auth = ("lataamo", "test")
        settings = client.get("/api/settings").json()
        settings["home_assistant"].update(enabled=True, url="", token="")
        ch = settings["charger"]
        ch.update(driver="ha_entity", ha_switch_entity="select.force_state",
                  ha_current_entity="number.amps", ha_status_entity="binary_sensor.car")
        for value in ("", "charge", "unknown"):
            ch.update(ha_enable_option="charge", ha_pause_option=value)
            assert client.put("/api/settings", json=settings).status_code == 422
        ch.update(ha_pause_option="dont_charge")
        assert client.put("/api/settings", json=settings).status_code == 200
        assert client.post("/api/access/settings", json={"enabled": True}).status_code == 200
        assert client.post("/api/mode", json={"mode": "now"}).status_code == 200
        ch.update(ha_enable_option="allow")
        saved = client.put("/api/settings", json=settings).json()
        assert saved["smart"]["active_mode"] == "off" and saved["smart"]["require_approval"]
        ch.update(ha_switch_entity="input_select.helper")
        assert client.put("/api/settings", json=settings).status_code == 409

def test_replacement_must_still_be_in_the_future_when_saved(tmp_path, monkeypatch):
    from datetime import timedelta

    monkeypatch.setattr(runtime_config, "password", "test")
    app = create_app(db_path=tmp_path / "test.db", enable_ocpp=False)
    with TestClient(app) as client:
        client.auth = ("lataamo", "test")
        controller = app.state.controller
        controller.settings.site.timezone = "UTC"
        now = datetime.now(UTC).replace(hour=6, minute=0, second=0, microsecond=0)
        monkeypatch.setattr(controller.clock, "now", lambda: now)
        change = {"day": now.date().isoformat(), "vehicle_id": "default-ev", "departure_time": "06:01",
                  "target_type": "soc", "target_value": 90}
        rule = {"id": "work", "weekdays": list(range(7)), "departure_time": "08:00", "changes": [change]}
        assert client.post("/api/planner", json={"repeating_plans": [rule]}).status_code == 200
        now += timedelta(minutes=3)
        # Keeping an expired replacement prevents the old 08:00 occurrence from firing.
        assert client.post("/api/planner", json={"repeating_plans": [rule]}).status_code == 200
        change["departure_time"] = "06:02"
        assert client.post("/api/planner", json={"repeating_plans": [rule]}).status_code == 422
        assert controller.settings.smart.repeating_plans[0].changes[0].departure_time == "06:01"


def test_readiness_uses_actual_charging_state_and_limits(tmp_path, monkeypatch):
    from app.core.diagnostics import plan_on_track
    from app.core.models import ControlState

    monkeypatch.setattr(runtime_config, "password", "test")
    app = create_app(db_path=tmp_path / "test.db", enable_ocpp=False)
    with TestClient(app) as client:
        client.auth = ("lataamo", "test")
        client.post("/api/planner", json={"planner_enabled": True, "planner_target_type": "kwh",
                                          "planner_target_value": 20, "planner_departure_time": "07:00"})
        controller = app.state.controller
        snap = controller.last_snapshot.model_copy(deep=True)
        cfg = controller.settings.model_copy(deep=True)
        assert not snap.plan_on_track
        assert not client.get("/api/home-assistant").json()["plan"]["on_track"]
        snap.charger.protocol_version = "ocpp1.6"
        cfg.charger.driver = ChargerDriverType.OCPP
        snap.charger.vehicle_plugged = True
        snap.charger.connected = snap.charger.status_known = True
        snap.charger.power_w = 7400
        snap.control_state = ControlState.CHARGING
        snap.reason_code = "charging_plan_slot"
        snap.alerts = []
        snap.plan.deadline_warning = False
        snap.plan.estimated_finish_at = snap.plan.departure_at
        snap.plan.grid_kwh = 20
        cfg.smart.limit_energy_kwh = 0
        assert plan_on_track(snap, cfg)
        snap.charger.power_w = 0
        assert not plan_on_track(snap, cfg)
        snap.control_state = ControlState.CONNECTED_STANDBY
        snap.reason_code = "standby_smart_plan"
        assert plan_on_track(snap, cfg)
        snap.access = "pending"
        assert not plan_on_track(snap, cfg)
        snap.access = "open"
        snap.telemetry.vehicle_soc_pct = None
        cfg.smart.limit_energy_kwh = 5
        assert not plan_on_track(snap, cfg)
        snap.control_state = ControlState.VEHICLE_FULL
        assert not plan_on_track(snap, cfg)


def test_session_history_and_report_explain_a_charge(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(runtime_config, "password", "test")
    app = create_app(db_path=tmp_path / "test.db", enable_ocpp=False)
    with TestClient(app) as client:
        client.auth = ("lataamo", "test")
        client.post("/api/mode", json={"mode": "now"})
        client.post("/api/battery/settings", json={"buffer_start_soc_pct": 95})
        session = client.get("/api/sessions").json()["sessions"][0]
        history = client.get(f"/api/sessions/{session['id']}/history").json()
        assert history["points"] and {"power_w", "requested_w", "soc_pct", "price_c_kwh"} <= set(history["points"][0])
        kinds = [e["event_type"] for e in history["events"]]
        assert "settings_changed" in kinds
        assert history["events"] == sorted(history["events"], key=lambda e: (e["timestamp"], e["id"]))
        assert client.get("/api/sessions/999999/history").status_code == 404

        text = client.get("/api/diagnostics/report").json()["text"]
        for heading in ("== Settings ==", "== Plan now ==", f"== Session #{session['id']} ·",
                        "== Events, last 72 h", "== Prices c/kWh"):
            assert heading in text
        assert "active_mode: smart → now" in text and "kW avg (min–max)" in text
        assert "+00:00" not in text.split("\n", 1)[1]


def test_history_failure_never_stops_charging_control(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(runtime_config, "password", "test")
    app = create_app(db_path=tmp_path / "test.db", enable_ocpp=False)
    with TestClient(app) as client:
        client.auth = ("lataamo", "test")

        async def full_disk(*args, **kwargs):
            raise OSError("disk full")

        monkeypatch.setattr(app.state.controller.repo, "add_session_points", full_disk)
        monkeypatch.setattr(app.state.controller.journal, "observe", lambda *args: 1 / 0)
        status = client.post("/api/mode", json={"mode": "now"}).json()
        assert status["control_state"] == "charging" and status["target_current_a"] >= 6
