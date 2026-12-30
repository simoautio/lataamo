import base64
import os
import re
import secrets

from starlette.requests import HTTPConnection

from app.config import runtime_config
from app.core.models import LiveSnapshot

INTEGRATION_ROUTES = {
    ("GET", "/api/home-assistant"),
    ("POST", "/api/mode"),
    ("POST", "/api/temporary"),
    ("POST", "/api/access"),
    ("POST", "/api/vehicle/select"),
    ("PATCH", "/api/vehicle/limits"),
    ("POST", "/api/vehicle/soc"),
    ("POST", "/api/planner"),
    ("POST", "/api/battery/settings"),
}


# Only trust identity forwarded by Supervisor, never a direct client's headers.
def ingress(conn: HTTPConnection) -> bool:
    return bool(os.environ.get("SUPERVISOR_TOKEN") and conn.client and conn.client.host == "172.30.32.2")


def restricted(conn: HTTPConnection) -> bool:
    if not ingress(conn):
        return False  # Standalone Basic auth and the separately scoped integration token.
    groups = conn.headers.get("x-remote-user-groups", "").split(",")
    return not (conn.headers.get("x-remote-user-id") and "system-admin" in (g.strip() for g in groups))


USER_ROUTES = {
    ("GET", "/api/health"),  # Supervisor watchdog probes have no signed-in user.
    ("GET", "/api/dashboard"),
    ("GET", "/api/status"),
    ("GET", "/api/prices"),
    ("GET", "/api/sessions"),
    ("GET", "/api/sessions/export.csv"),
    ("POST", "/api/mode"),
    ("POST", "/api/temporary"),
    ("POST", "/api/access"),
    ("POST", "/api/vehicle/select"),
    ("PATCH", "/api/vehicle/limits"),
    ("POST", "/api/vehicle/soc"),
    ("POST", "/api/planner"),
    ("POST", "/api/planner/preview"),
    ("PUT", "/api/schedule"),
}


def user_route(conn: HTTPConnection) -> bool:
    path = conn.url.path
    method = conn.scope.get("method")
    if method != "GET":
        groups = {g.strip() for g in conn.headers.get("x-remote-user-groups", "").split(",")}
        if not conn.headers.get("x-remote-user-id") or "system-read-only" in groups:
            return False
    return (method, path) in USER_ROUTES or (
        method == "GET" and (path in {"/", "/index.html", "/favicon.png"}
                             or path.startswith("/assets/")
                             or bool(re.fullmatch(r"/api/sessions/[0-9]+/(samples|history)", path)))
    )


def visible_snapshot(conn: HTTPConnection, snapshot: LiveSnapshot) -> LiveSnapshot:
    if not restricted(conn):
        return snapshot
    vehicle = snapshot.active_vehicle
    if vehicle:
        vehicle = vehicle.model_copy(update={
            key: "" for key in type(vehicle).model_fields if key.endswith("_entity")
        })
    charger = snapshot.charger.model_copy(update={"serial_number": None, "charge_point_id": None})
    return snapshot.model_copy(update={"ocpp_diagnostics": {}, "active_vehicle": vehicle, "charger": charger})


def authorized(conn: HTTPConnection) -> bool:
    if conn.url.path == "/api/health" and conn.client and conn.client.host == "127.0.0.1":
        return True
    if os.environ.get("SUPERVISOR_TOKEN"):
        if ingress(conn):
            return True
        if (conn.scope.get("method"), conn.url.path) not in INTEGRATION_ROUTES:
            return False
        key = getattr(conn.app.state, "integration_key", None)
        return bool(key) and secrets.compare_digest(
            conn.headers.get("authorization", "").encode(), f"Bearer {key}".encode()
        )
    origin = conn.headers.get("origin")
    host = conn.headers.get("host")
    if origin and origin not in (f"http://{host}", f"https://{host}"):
        return False
    expected = base64.b64encode(f"lataamo:{runtime_config.password}".encode())
    return bool(runtime_config.password) and secrets.compare_digest(
        conn.headers.get("authorization", "").encode(), b"Basic " + expected
    )
