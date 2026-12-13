from __future__ import annotations

from fastapi.testclient import TestClient

from app.config import runtime_config
from app.main import create_app


def test_api_status_mode_planner_and_sessions(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(runtime_config, "password", "test")
    app = create_app(db_path=tmp_path / "test.db", enable_ocpp=False)
    with TestClient(app) as client:
        assert client.get("/api/settings").status_code == 401
        client.auth = ("lataamo", "test")
        r = client.get("/api/health")
        assert r.status_code == 200
        assert r.json()["status"] == "ok"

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

        # Prices endpoint returns slots
        prices = client.get("/api/prices").json()
        assert len(prices["slots"]) > 20

        # Sessions endpoint works
        sessions = client.get("/api/sessions").json()
        assert "stats" in sessions
        assert len(sessions["sessions"]) >= 1

        # Built React frontend & Home Assistant iframe header served cleanly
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
