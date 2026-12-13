import base64
import os
import secrets

from starlette.requests import HTTPConnection

from app.config import runtime_config


def authorized(conn: HTTPConnection) -> bool:
    if conn.url.path == "/api/health" and conn.client and conn.client.host == "127.0.0.1":
        return True
    if os.environ.get("SUPERVISOR_TOKEN"):
        return bool(conn.client and conn.client.host == "172.30.32.2")
    origin = conn.headers.get("origin")
    host = conn.headers.get("host")
    if origin and origin not in (f"http://{host}", f"https://{host}"):
        return False
    expected = base64.b64encode(f"lataamo:{runtime_config.password}".encode())
    return bool(runtime_config.password) and secrets.compare_digest(
        conn.headers.get("authorization", "").encode(), b"Basic " + expected
    )
