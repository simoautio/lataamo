from __future__ import annotations

import json
import logging
import os
import secrets
from pathlib import Path
from typing import Any

import httpx

from app.core.models import AppSettings

logger = logging.getLogger(__name__)

SUPERVISOR_CORE_URL = "http://supervisor/core"
SUPERVISOR_MQTT_SERVICE_URL = "http://supervisor/services/mqtt"


def is_running_in_supervisor() -> bool:
    return bool(os.environ.get("SUPERVISOR_TOKEN"))


async def app_page(client: httpx.AsyncClient, ha_version: str) -> str | None:
    """Path of the Lataamo page inside Home Assistant, or None outside the add-on."""
    token = os.environ.get("SUPERVISOR_TOKEN")
    if not token:
        return None
    try:
        resp = await client.get(
            "http://supervisor/addons/self/info", headers={"Authorization": f"Bearer {token}"}, timeout=5)
        resp.raise_for_status()
        info = resp.json()["data"]
        slug = info["slug"]
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        logger.debug("Cannot read the add-on page path: %s", exc)
        return None
    if info.get("ingress_panel"):
        return f"/{slug}"
    try:
        new_path = tuple(int(part) for part in ha_version.split(".")[:2]) >= (2026, 2)
    except ValueError:
        new_path = True
    return f"/app/{slug}" if new_path else f"/hassio/ingress/{slug}"


def load_addon_options(options_path: str | Path | None = None) -> dict[str, Any]:
    path = Path(options_path or os.environ.get("LATAAMO_HA_OPTIONS_PATH", "/data/options.json"))
    try:
        options = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        if not (options_path or os.environ.get("LATAAMO_HA_OPTIONS_PATH") or is_running_in_supervisor()):
            return {}
        raise
    except (OSError, ValueError):
        # Defaulting to empty options here could silently downgrade WSS to plain WS.
        raise ValueError("Cannot read Home Assistant add-on options") from None
    if not isinstance(options, dict):
        raise ValueError("Expected Home Assistant add-on options object")
    return options


async def apply_supervisor_autoconfig(
    settings: AppSettings,
    supervisor_token: str | None = None,
    options: dict[str, Any] | None = None,
    http_client: httpx.AsyncClient | None = None,
) -> tuple[AppSettings, bool]:
    """
    When running as a Home Assistant Add-on (SUPERVISOR_TOKEN present):
    1. Auto-configure Home Assistant Core API via http://supervisor/core and always refresh
       the rotated SUPERVISOR_TOKEN on restart.
    2. Auto-discover Mosquitto MQTT broker credentials via GET http://supervisor/services/mqtt
       when MQTT has not been manually configured yet.
    """
    token = supervisor_token if supervisor_token is not None else os.environ.get("SUPERVISOR_TOKEN", "")
    if not token:
        return settings, False

    opts = options if options is not None else load_addon_options()
    auto_ha = bool(opts.get("auto_configure_ha", True))
    auto_mqtt = bool(opts.get("auto_configure_mqtt", False))

    updated = settings.model_copy(deep=True)
    changed = False

    # 1. Home Assistant Core API auto-config & token refresh
    if auto_ha:
        ha = updated.home_assistant
        # Inside the add-on a missing token means nothing has been set up: a URL typed
        # without a token cannot work, so the Supervisor proxy is the only usable route.
        is_default_unconfigured = not ha.token
        is_using_supervisor = ha.url.rstrip("/") == SUPERVISOR_CORE_URL
        if is_default_unconfigured or is_using_supervisor:
            if not ha.enabled or ha.url != SUPERVISOR_CORE_URL or ha.token != token:
                ha.enabled = True
                ha.url = SUPERVISOR_CORE_URL
                ha.token = token
                changed = True
                logger.info("Configured Home Assistant API via Supervisor proxy (%s)", SUPERVISOR_CORE_URL)

    # 2. MQTT service discovery (Mosquitto add-on)
    if auto_mqtt and not updated.mqtt.enabled:
        own_client = http_client is None
        client = http_client or httpx.AsyncClient(timeout=5.0)
        try:
            resp = await client.get(
                SUPERVISOR_MQTT_SERVICE_URL,
                headers={"Authorization": f"Bearer {token}"},
            )
            if resp.status_code == 200:
                payload = resp.json()
                data = payload.get("data") or {}
                host = data.get("host")
                if host:
                    updated.mqtt.enabled = True
                    updated.mqtt.host = str(host)
                    updated.mqtt.port = int(data.get("port") or 1883)
                    updated.mqtt.username = str(data.get("username") or "")
                    updated.mqtt.password = str(data.get("password") or "")
                    changed = True
                    logger.info(
                        "Auto-discovered Home Assistant MQTT service at %s:%d",
                        updated.mqtt.host,
                        updated.mqtt.port,
                    )
        except Exception as exc:
            logger.debug("Supervisor MQTT service discovery skipped: %s", exc)
        finally:
            if own_client:
                await client.aclose()

    return updated, changed


async def register_integration(key_path: Path) -> str | None:
    """Give Core its own persistent credential through Supervisor discovery."""
    token = os.environ.get("SUPERVISOR_TOKEN")
    if not token:
        return None
    try:
        if not key_path.exists():
            with os.fdopen(os.open(key_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as file:
                file.write(secrets.token_hex(32))
        key = key_path.read_text().strip()
        if len(key) != 64 or not key.isascii():
            raise ValueError
    except (OSError, ValueError):
        logger.error("Cannot load Lataamo integration key")
        return None
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            response = await client.post(
                "http://supervisor/discovery",
                headers={"Authorization": f"Bearer {token}"},
                json={"service": "lataamo", "config": {"token": key}},
            )
            response.raise_for_status()
    except httpx.HTTPError:
        logger.warning("Cannot announce Lataamo to Supervisor. Restart the app to retry discovery.")
    return key
