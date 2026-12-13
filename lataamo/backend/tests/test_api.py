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
        assert "frame-ancestors 'self'" in index_resp.headers.get("content-security-policy", "")
