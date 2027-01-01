from __future__ import annotations

import asyncio
import json
import logging
import math
import re
from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Any
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import httpx
import websockets

from app.core.models import (
    AppSettings,
    ChargerDriverType,
    PriceSlot,
    SensorHealth,
    SiteTelemetry,
)
from app.integrations.price_parser import parse_ha_price_entity, parse_iso
from app.integrations.solar_forecast_parser import parse_ha_solar_forecast_entity
from app.integrations.supervisor import app_page, is_running_in_supervisor

logger = logging.getLogger(__name__)


def _parse_float(value: Any) -> float | None:
    if value is None:
        return None
    s = str(value).strip().lower()
    if s in ("", "unknown", "unavailable", "none"):
        return None
    try:
        number = float(s)
        return number if math.isfinite(number) else None
    except ValueError:
        return None


def _percentage(state: dict[str, Any]) -> float | None:
    unit = (state.get("attributes") or {}).get("unit_of_measurement")
    if unit not in (None, "", "%"):
        return None
    value = _parse_float(str(state.get("state")).strip().removesuffix("%"))
    return value if value is not None and 0 <= value <= 100 else None


def _distance_km(state: dict[str, Any]) -> float | None:
    value = _parse_float(state.get("state"))
    unit = str((state.get("attributes") or {}).get("unit_of_measurement") or "km").strip().lower()
    factor = {"km": 1, "mi": 1.609344, "m": 0.001}.get(unit)
    if value is None or value < 0 or factor is None:
        return None
    return value * factor


_NON_BATTERY_PCT_TOKENS = (
    "humidity",
    "moisture",
    "cpu",
    "memory",
    "ram",
    "disk",
    "swap",
    "signal",
    "wifi",
    "rssi",
    "linkquality",
    "brightness",
    "volume",
    "valve",
    "fan",
    "cloud",
    "rain",
    "precipitation",
)

_PRICE_EID_TOKENS = (
    "price",
    "nordpool",
    "entsoe",
    "spot",
    "tariff",
    "tibber",
    "sahko",
    "sähkö",
    "porssi",
    "pörssi",
)


def _categorize_entity(st: dict[str, Any]) -> list[str]:
    eid = str(st.get("entity_id") or "").lower()
    domain = eid.split(".")[0] if "." in eid else ""
    attrs = st.get("attributes") or {}
    dc = str(attrs.get("device_class") or "").lower()
    unit = str(attrs.get("unit_of_measurement") or "").lower()
    cats: list[str] = [domain]

    if domain in ("sensor", "number", "input_number", "select", "input_select") and (
        unit == "%" or any(word in eid for word in ("target_soc", "charge_limit", "target_charge", "charging_limit", "soc_target", "target_battery"))
    ):
        cats.append("vehicle_target_soc")
    if domain == "input_number" and unit == "%":
        cats.append("vehicle_soc_helper")
    if domain != "sensor":
        return cats

    if dc == "power" or unit in ("w", "kw", "mw"):
        cats.append("power")
    if dc == "current" or unit in ("a", "ma"):
        cats.append("current")
    if dc == "battery" or (
        unit == "%" and dc == "" and not any(tok in eid for tok in _NON_BATTERY_PCT_TOKENS)
    ):
        cats.append("battery_soc")
        name = f"{eid} {attrs.get('friendly_name', '')}".lower().replace("_", " ")
        if re.search(r"\b(cupra|jeep|uconnect|vehicle|ev|phev|car|auto|hv)\b", name):
            cats.append("vehicle_battery")
    if dc == "distance" or unit in ("km", "mi", "m"):
        cats.append("distance")
    if dc == "energy" or unit in ("kwh", "wh", "mwh"):
        cats.append("energy")

    has_price_attrs = any(
        k in attrs for k in ("raw_today", "raw_tomorrow", "prices_today", "prices_tomorrow", "today", "prices")
    )
    has_price_data = (
        isinstance(attrs.get("data"), list)
        and bool(attrs["data"])
        and isinstance(attrs["data"][0], dict)
        and any(
            k in attrs["data"][0]
            for k in ("price", "value", "start", "time", "PriceWithTax", "PriceNoTax", "DateTime")
        )
    )
    has_price_unit = any(
        tok in unit for tok in ("/kwh", "/mwh", "snt", "cent", "¢", "öre", "ore")
    )
    if (
        has_price_attrs
        or has_price_data
        or (
            (dc == "monetary" or has_price_unit)
            and any(tok in eid for tok in _PRICE_EID_TOKENS)
        )
    ):
        cats.append("price")

    if any(k in attrs for k in ("detailedForecast", "detailedHourly", "wh_period", "wh_hours", "watts")) or any(
        tok in eid
        for tok in ("solcast", "solar_forecast", "pv_forecast", "energy_production", "forecast_solar")
    ):
        cats.append("solar_forecast")

    if (
        dc == "carbon_dioxide"
        or "co2" in eid
        or "carbon" in eid
        or "g/kwh" in unit
        or "gco2" in unit
    ):
        cats.append("co2")

    if dc == "enum" or (
        not unit and dc == "" and _parse_float(st.get("state")) is None
    ):
        cats.append("status")

    return cats


class HomeAssistantClient:
    """
    Async Home Assistant client combining:
    - WebSocket API (`state_changed` and `tag_scanned` subscriptions) for real-time sub-second updates
    - REST API for initial state bootstrap, entity picker, auto-detection, validation, and service calls
    """

    def __init__(
        self,
        get_settings: Callable[[], AppSettings],
        on_urgent_update: Callable[[], Awaitable[None]] | None = None,
        on_prices_updated: Callable[[list[PriceSlot]], Awaitable[None]] | None = None,
        on_tag_scanned: Callable[[str, str], None] | None = None,
    ) -> None:
        self._get_settings = get_settings
        self._on_urgent_update = on_urgent_update
        self._on_prices_updated = on_prices_updated
        self._on_tag_scanned = on_tag_scanned
        self._tag_events = "disconnected"
        self._states: dict[str, dict[str, Any]] = {}
        self._connected: bool = False
        self.disconnects = 0
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()
        self._http = httpx.AsyncClient(timeout=10.0)

    @property
    def connected(self) -> bool:
        return self._connected

    @property
    def tag_events(self) -> str:
        """Home Assistant sends tag events only to administrators."""
        return self._tag_events if self._connected else "disconnected"

    def start(self) -> None:
        self._stop_event.clear()
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._run(), name="ha-client")

    async def _run(self) -> None:
        async with asyncio.TaskGroup() as group:
            group.create_task(self._run_loop())
            group.create_task(self._poll_sensor_reports())

    async def _poll_sensor_reports(self) -> None:
        # HA may update last_reported without sending state_changed for a constant value.
        # A busy websocket can also prevent the idle fallback from ever running.
        while not self._stop_event.is_set():
            cfg = self._get_settings()
            before = self._states.copy()
            await asyncio.sleep(min(cfg.home_assistant.poll_fallback_s, cfg.control.stale_sensor_timeout_s / 2))
            if self._connected:
                await self._refresh_sensor_reports(cfg, before)

    async def _refresh_sensor_reports(self, cfg: AppSettings, before: dict[str, dict[str, Any]]) -> None:
        ha = cfg.home_assistant
        vehicle = cfg.get_active_vehicle()
        entities = {
            *ha.grid_entities, *ha.phase_entities, ha.solar_power_entity,
            vehicle.soc_entity or (ha.vehicle_soc_entity if vehicle.id != "guest" else ""),
        }
        if cfg.battery.enabled:
            entities.update([cfg.battery.power_entity, cfg.battery.soc_entity])
        if cfg.charger.driver == ChargerDriverType.HA_ENTITY:
            entities.add(cfg.charger.ha_power_entity)

        async def refresh(entity: str) -> None:
            if before.get(entity) is not self._states.get(entity):
                return
            try:
                state = await self.fetch_entity_rest(ha.url, ha.token, entity)
            except Exception as exc:
                logger.debug("Sensor refresh failed for %s: %s", entity, exc)
                return
            # A websocket update received during the HTTP request takes precedence.
            if state is not None and before.get(entity) is self._states.get(entity):
                self._states[entity] = state

        await asyncio.gather(*(refresh(e.strip()) for e in entities if e.strip()))

    async def stop(self) -> None:
        self._stop_event.set()
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
        await self._http.aclose()

    async def restart(self) -> None:
        if self._task is not None and not self._task.done():
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
        self._connected = False
        self._states.clear()
        self.start()

    def _headers(self, token: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }

    def _ws_url(self, base_url: str) -> str:
        u = base_url.rstrip("/")
        ws_suffix = "/websocket" if u.endswith("/core") else "/api/websocket"
        if u.startswith("https://"):
            return "wss://" + u[len("https://") :] + ws_suffix
        if u.startswith("http://"):
            return "ws://" + u[len("http://") :] + ws_suffix
        return f"ws://{u}{ws_suffix}"

    async def setup_hints(self) -> dict[str, str | None]:
        hints: dict[str, str | None] = {"time_zone": None, "lan_host": None}
        ha = self._get_settings().home_assistant
        if not ha.url or not ha.token:
            return hints
        config = await self._config()
        hints["time_zone"] = config.get("time_zone") or None
        if is_running_in_supervisor():
            url = await self._network_internal_url(ha.url, ha.token) or config.get("internal_url")
            hints["lan_host"] = (urlsplit(url).hostname if url else None) or None
        return hints

    async def _config(self) -> dict[str, Any]:
        ha = self._get_settings().home_assistant
        try:
            resp = await self._http.get(f"{ha.url.rstrip('/')}/api/config", headers=self._headers(ha.token), timeout=5)
            resp.raise_for_status()
            return resp.json()
        except Exception:
            return {}

    async def _network_internal_url(self, url: str, token: str) -> str | None:
        # Unverified whether the Supervisor proxy token may call the admin-only
        # network/url command, so callers must treat None as normal.
        try:
            async with asyncio.timeout(5):
                async with websockets.connect(self._ws_url(url)) as ws:
                    if json.loads(await ws.recv()).get("type") == "auth_required":
                        await ws.send(json.dumps({"type": "auth", "access_token": token}))
                        if json.loads(await ws.recv()).get("type") != "auth_ok":
                            return None
                    await ws.send(json.dumps({"id": 1, "type": "network/url"}))
                    msg = json.loads(await ws.recv())
                    if msg.get("success"):
                        return (msg.get("result") or {}).get("internal") or None
        except Exception:
            pass
        return None

    def _watched_entities(self, settings: AppSettings) -> set[str]:
        ha = settings.home_assistant
        ch = settings.charger
        bat = settings.battery
        candidates = [
            *ha.grid_entities,
            *ha.phase_entities,
            ha.solar_power_entity,
            ha.price_entity,
            ha.vehicle_soc_entity,
            ha.solar_forecast_entity,
            ha.solar_forecast_tomorrow_entity,
            ha.co2_entity,
            bat.discharge_lock_entity,
            bat.power_entity,
            bat.soc_entity,
            ch.ha_switch_entity,
            ch.ha_current_entity,
            ch.ha_power_entity,
            ch.ha_status_entity,
            ch.ha_energy_entity,
        ]
        for v in settings.vehicles:
            candidates.extend([v.soc_entity, v.target_soc_entity, v.range_entity, v.odometer_entity])
        return {e.strip() for e in candidates if e and e.strip()}

    def get_entity_state(self, entity_id: str) -> dict[str, Any] | None:
        if not entity_id:
            return None
        return self._states.get(entity_id.strip())

    async def fetch_entity_rest(self, url: str, token: str, entity_id: str) -> dict[str, Any] | None:
        endpoint = f"{url.rstrip('/')}/api/states/{entity_id.strip()}"
        resp = await self._http.get(endpoint, headers=self._headers(token))
        if resp.status_code == 200:
            return resp.json()
        return None

    async def list_all_entities(
        self, url: str | None = None, token: str | None = None
    ) -> list[dict[str, Any]]:
        """Fetch all HA entities for searchable Entity Picker dropdowns in Settings."""
        items, _ = await self.list_entities_with_error(url, token)
        return items

    async def list_entities_with_error(
        self, url: str | None = None, token: str | None = None
    ) -> tuple[list[dict[str, Any]], str | None]:
        """Entities plus the reason none were loaded: no_url, no_token, auth, http_<code> or connect: <why>."""
        ha = self._get_settings().home_assistant
        use_url = (url or ha.url).rstrip("/")
        use_token = token or (ha.token if use_url == ha.url.rstrip("/") else "")
        if not use_url:
            return [], "no_url"
        if not use_token:
            return [], "no_token"
        try:
            resp = await self._http.get(f"{use_url}/api/states", headers=self._headers(use_token))
        except Exception as exc:
            logger.warning("Failed to list HA entities from %s: %s", use_url, exc)
            return [], f"connect: {type(exc).__name__}"
        if resp.status_code in (401, 403):
            logger.warning("Home Assistant at %s rejected the token (HTTP %s)", use_url, resp.status_code)
            return [], "auth"
        if resp.status_code != 200:
            logger.warning("Home Assistant at %s answered HTTP %s", use_url, resp.status_code)
            return [], f"http_{resp.status_code}"
        try:
            raw_states = resp.json()
        except ValueError:
            return [], "http_invalid_json"

        items: list[dict[str, Any]] = []
        for st in raw_states:
            eid = str(st.get("entity_id") or "")
            domain = eid.split(".")[0] if "." in eid else ""
            if domain not in ("sensor", "binary_sensor", "number", "input_number", "select", "input_select", "switch", "input_boolean"):
                continue
            attrs = st.get("attributes") or {}
            items.append(
                {
                    "entity_id": eid,
                    "domain": domain,
                    "friendly_name": str(attrs.get("friendly_name") or eid),
                    "state": str(st.get("state") or ""),
                    "unit": str(attrs.get("unit_of_measurement") or ""),
                    "device_class": str(attrs.get("device_class") or ""),
                    "categories": _categorize_entity(st),
                    **({"options": [v for v in attrs["options"] if isinstance(v, str)]}
                       if domain in ("select", "input_select") and isinstance(attrs.get("options"), list) else {}),
                }
            )
        items.sort(key=lambda x: x["entity_id"])
        return items, None

    async def autodetect_entities(
        self, url: str | None = None, token: str | None = None
    ) -> dict[str, str]:
        """Heuristic scan of Home Assistant entities to prefill common Nordic/EU energy sensors."""
        entities = await self.list_all_entities(url=url, token=token)
        if not entities:
            return {}

        suggestions: dict[str, str] = {}

        def find_best(predicate) -> str | None:
            for item in entities:
                if predicate(item):
                    return item["entity_id"]
            return None

        # Spot price (Nord Pool / ENTSO-E)
        price = find_best(
            lambda e: (
                "price" in e["categories"]
                and any(k in e["entity_id"] for k in ("nordpool", "entsoe", "spot", "electricity_price"))
            )
        ) or find_best(lambda e: "price" in e["categories"])
        if price:
            suggestions["price_entity"] = price

        # Solar forecast today & tomorrow (Solcast / Forecast.Solar)
        sf_today = find_best(
            lambda e: "solar_forecast" in e["categories"] and "today" in e["entity_id"]
        ) or find_best(lambda e: "solar_forecast" in e["categories"])
        if sf_today:
            suggestions["solar_forecast_entity"] = sf_today
        sf_tom = find_best(
            lambda e: "solar_forecast" in e["categories"] and "tomorrow" in e["entity_id"]
        )
        if sf_tom:
            suggestions["solar_forecast_tomorrow_entity"] = sf_tom

        # Grid power
        grid = find_best(
            lambda e: (
                "power" in e["categories"]
                and any(
                    k in e["entity_id"]
                    for k in (
                        "grid_power",
                        "grid_active",
                        "shelly_3em_total",
                        "em3_total",
                        "power_import",
                        "p1_power",
                        "tibber_power",
                    )
                )
            )
        )
        if grid:
            suggestions["grid_power_entity"] = grid

        # Per-phase currents
        for idx in (1, 2, 3):
            phase = find_best(
                lambda e, n=idx: (
                    "current" in e["categories"]
                    and any(
                        tok in e["entity_id"]
                        for tok in (f"_l{n}", f"phase_{n}", f"phase{n}", f"channel_{chr(96 + n)}")
                    )
                )
            )
            if phase:
                suggestions[f"phase_l{idx}_current_entity"] = phase

        # Solar PV power
        solar = find_best(
            lambda e: (
                "power" in e["categories"]
                and any(
                    k in e["entity_id"] for k in ("solar", "pv_power", "inverter_power", "pv_active")
                )
                and "forecast" not in e["entity_id"]
            )
        )
        if solar:
            suggestions["solar_power_entity"] = solar

        # Home battery power & SoC
        settings = self._get_settings()
        vehicle_sensors = {v.soc_entity for v in settings.vehicles} | {settings.home_assistant.vehicle_soc_entity}
        bat_soc = find_best(
            lambda e: (
                "battery_soc" in e["categories"]
                and "vehicle_battery" not in e["categories"]
                and e["entity_id"] not in vehicle_sensors
                and any(
                    k in e["entity_id"]
                    for k in ("battery_soc", "battery_level", "battery_capacity", "ess_soc")
                )
                and not any(
                    k in e["entity_id"]
                    for k in ("phone", "iphone", "ipad", "watch", "pixel", "car", "ev_")
                )
            )
        )
        if bat_soc:
            suggestions["battery_soc_entity"] = bat_soc

        bat_pwr = find_best(
            lambda e: (
                "power" in e["categories"]
                and any(
                    k in e["entity_id"]
                    for k in ("battery_power", "battery_charge_discharge", "ess_power")
                )
            )
        )
        if bat_pwr:
            suggestions["battery_power_entity"] = bat_pwr

        # CO2 intensity
        co2 = find_best(lambda e: "co2" in e["categories"])
        if co2:
            suggestions["co2_entity"] = co2

        return suggestions

    async def call_service(self, domain: str, service: str, data: dict[str, Any]) -> bool:
        ha = self._get_settings().home_assistant
        if not ha.enabled or not ha.url or not ha.token:
            return False
        endpoint = f"{ha.url.rstrip('/')}/api/services/{domain}/{service}"
        try:
            resp = await self._http.post(endpoint, headers=self._headers(ha.token), json=data)
            if resp.status_code not in (200, 201):
                return False
            if domain in ("persistent_notification", "notify"):
                return True
            entity = data["entity_id"]
            for delay in (0, 0.3, 0.7):
                if delay:
                    await asyncio.sleep(delay)
                state = await self.fetch_entity_rest(ha.url, ha.token, entity)
                if state:
                    self._states[entity] = state
                    value = state.get("state")
                    if service == "set_value":
                        if _parse_float(value) == data["value"]:
                            return True
                    elif service == "select_option":
                        if value == data["option"]:
                            return True
                    elif value == service.removeprefix("turn_"):
                        return True
            return False
        except Exception as exc:
            logger.warning("HA service call %s.%s failed: %s", domain, service, exc)
            return False

    async def list_phones(self) -> list[str]:
        """Notify actions that can reach a phone: Companion apps first, then groups and others."""
        ha = self._get_settings().home_assistant
        if not ha.enabled or not ha.url or not ha.token:
            return []
        resp = await self._http.get(f"{ha.url.rstrip('/')}/api/services", headers=self._headers(ha.token))
        resp.raise_for_status()
        names = {name for item in resp.json() if item.get("domain") == "notify" for name in item.get("services", {})}
        names -= {"notify", "send_message", "persistent_notification"}
        return [f"notify.{name}" for name in sorted(names, key=lambda n: (not n.startswith("mobile_app_"), n))]

    async def notify_phone(self, service: str, title: str, message: str, tag: str) -> bool:
        """Notify a phone. Tapping opens Lataamo. A new message replaces the previous one with the same tag."""
        page = await app_page(self._http, str((await self._config()).get("version") or ""))
        sent = await self.call_service("notify", service.removeprefix("notify."), {
            "title": title, "message": message,
            # Android delays normal messages while the phone sleeps. iOS ignores ttl and priority.
            "data": {"tag": tag, "ttl": 0, "priority": "high", **({"url": page, "clickAction": page} if page else {})},
        })
        if not sent:
            logger.warning("Home Assistant did not accept a notification for %s", service)
        return sent

    async def clear_phone(self, service: str, tag: str) -> bool:
        return await self.call_service(
            "notify", service.removeprefix("notify."), {"message": "clear_notification", "data": {"tag": tag}})

    async def validate_connection_and_entities(
        self, url: str, token: str, entities: dict[str, str]
    ) -> dict[str, Any]:
        base = url.rstrip("/")
        result: dict[str, Any] = {"ok": False, "ha_message": "", "entities": {}}
        try:
            api_resp = await self._http.get(f"{base}/api/", headers=self._headers(token))
            if api_resp.status_code != 200:
                result["ha_message"] = f"HTTP {api_resp.status_code}: check URL/token"
                return result
            result["ok"] = True
            result["ha_message"] = api_resp.json().get("message", "Connected to Home Assistant")
        except Exception as exc:
            result["ha_message"] = f"Connection failed: {exc}"
            return result

        for key, entity_id in entities.items():
            eid = (entity_id or "").strip()
            if not eid:
                continue
            try:
                st = await self.fetch_entity_rest(base, token, eid)
                if st is None:
                    result["entities"][key] = {
                        "entity_id": eid,
                        "valid": False,
                        "error": "Entity not found",
                    }
                else:
                    attrs = st.get("attributes") or {}
                    result["entities"][key] = {
                        "entity_id": eid,
                        "valid": True,
                        "state": st.get("state"),
                        "unit": attrs.get("unit_of_measurement", ""),
                        "friendly_name": attrs.get("friendly_name", eid),
                    }
            except Exception as exc:
                result["entities"][key] = {
                    "entity_id": eid,
                    "valid": False,
                    "error": str(exc),
                }
        return result

    async def _bootstrap_states(self, settings: AppSettings) -> None:
        ha = settings.home_assistant
        watched = self._watched_entities(settings)
        for entity_id in watched:
            try:
                st = await self.fetch_entity_rest(ha.url, ha.token, entity_id)
                if st is not None:
                    self._states[entity_id] = st
            except Exception as exc:
                logger.debug("Bootstrap fetch failed for %s: %s", entity_id, exc)

        await self._maybe_emit_prices(settings)

    async def _maybe_emit_prices(self, settings: AppSettings) -> None:
        if settings.tariff.price_source != "home_assistant":
            return
        price_eid = settings.home_assistant.price_entity.strip()
        if not price_eid or self._on_prices_updated is None:
            return
        st = self._states.get(price_eid)
        if not st:
            return
        slots = parse_ha_price_entity(st, settings.tariff, settings.site.timezone)
        if slots:
            await self._on_prices_updated(slots)
        else:
            keys = sorted((st.get("attributes") or {}).keys())[:15]
            logger.warning(
                "Price entity %s yielded no forecast slots (attributes: %s)",
                price_eid,
                ", ".join(keys) or "none",
            )

    async def _run_loop(self) -> None:
        backoff = 2.0
        while not self._stop_event.is_set():
            settings = self._get_settings()
            ha = settings.home_assistant
            if not ha.enabled or not ha.url or not ha.token:
                self._connected = False
                await asyncio.sleep(3.0)
                continue

            try:
                await self._bootstrap_states(settings)
                ws_url = self._ws_url(ha.url)
                logger.info("Connecting to Home Assistant WebSocket at %s", ws_url)
                async with websockets.connect(
                    ws_url, ping_interval=30, ping_timeout=15, max_size=8 * 1024 * 1024
                ) as ws:
                    hello = json.loads(await ws.recv())
                    if hello.get("type") == "auth_required":
                        await ws.send(json.dumps({"type": "auth", "access_token": ha.token}))
                        auth_resp = json.loads(await ws.recv())
                        if auth_resp.get("type") != "auth_ok":
                            raise RuntimeError(f"HA auth failed: {auth_resp}")

                    await ws.send(
                        json.dumps({"id": 1, "type": "subscribe_events", "event_type": "state_changed"})
                    )
                    self._tag_events = "disconnected"
                    await ws.send(
                        json.dumps({"id": 2, "type": "subscribe_events", "event_type": "tag_scanned"})
                    )
                    self._connected = True
                    backoff = 2.0
                    logger.info("Connected to Home Assistant WebSocket")

                    while not self._stop_event.is_set():
                        raw = await asyncio.wait_for(ws.recv(), timeout=ha.poll_fallback_s)
                        msg = json.loads(raw)
                        if msg.get("type") == "result" and msg.get("id") == 2:
                            self._tag_events = "ready" if msg.get("success") else "denied"
                        if msg.get("type") != "event":
                            continue
                        data = (msg.get("event") or {}).get("data") or {}
                        if msg.get("id") == 2:
                            self._handle_tag(data)
                            continue
                        eid = data.get("entity_id")
                        new_state = data.get("new_state")
                        if not eid:
                            continue

                        cur_settings = self._get_settings()
                        if eid not in self._watched_entities(cur_settings):
                            continue

                        self._states[eid] = new_state or {}
                        if (eid in cur_settings.home_assistant.grid_entities
                                or eid == cur_settings.charger.ha_status_entity):
                            if self._on_urgent_update is not None:
                                await self._on_urgent_update()
                        elif eid == cur_settings.home_assistant.price_entity.strip():
                            await self._maybe_emit_prices(cur_settings)
            except TimeoutError:
                try:
                    await self._bootstrap_states(self._get_settings())
                except Exception:
                    pass
            except asyncio.CancelledError:
                self._connected = False
                raise
            except Exception as exc:
                self._connected = False
                self.disconnects += 1
                logger.warning("HA WebSocket disconnected (%s); reconnecting in %.0fs", exc, backoff)
                await asyncio.sleep(backoff)
                backoff = min(60.0, backoff * 2.0)

    def _handle_tag(self, data: dict[str, Any]) -> None:
        tag, reader = data.get("tag_id"), data.get("device_id")
        if self._on_tag_scanned and all(isinstance(v, str) and 0 < len(v) <= 255 for v in (tag, reader)):
            self._on_tag_scanned(tag, reader)

    def build_telemetry(self, now_utc: datetime, ev_power_w: float) -> SiteTelemetry:
        settings = self._get_settings()
        ha = settings.home_assistant
        bat = settings.battery
        veh = settings.get_active_vehicle()

        issues: dict[str, str] = {}

        def watts(entity_id: str, unit: str = "W", *, directional: bool = False) -> float | None:
            st = self.get_entity_state(entity_id)
            if not st:
                return None
            val = _parse_float(st.get("state"))
            if val is None:
                return None
            attrs = st.get("attributes") or {}
            u = str(attrs.get("unit_of_measurement") or unit).strip().lower()
            if directional and (val < 0 or u not in ("w", "kw")):
                issues[entity_id] = "negative" if val < 0 else "unit"
                return None
            if u == "kw":
                val *= 1000.0
            return val if math.isfinite(val) else None

        import_w = export_w = None
        if ha.grid_meter_mode == "split":
            import_w = watts(ha.grid_import_entity, ha.grid_power_unit, directional=True)
            export_w = watts(ha.grid_export_entity, ha.grid_power_unit, directional=True)
        else:
            grid_w = watts(ha.grid_power_entity, ha.grid_power_unit) or 0.0
            if ha.grid_power_inverted:
                grid_w = -grid_w
        solar_w = max(0.0, watts(ha.solar_power_entity, ha.solar_power_unit) or 0.0)

        battery_w = 0.0
        battery_soc: float | None = None
        if bat.enabled:
            if bat.power_entity:
                battery_w = watts(bat.power_entity) or 0.0
                if bat.power_inverted:
                    battery_w = -battery_w
            if bat.soc_entity:
                battery_soc = _parse_float((self.get_entity_state(bat.soc_entity) or {}).get("state"))

        # Vehicle telemetry (prefer active vehicle entity, fall back to legacy ha.vehicle_soc_entity)
        soc_eid = veh.soc_entity or (ha.vehicle_soc_entity if veh.id != "guest" else "")
        soc_state = self.get_entity_state(soc_eid) or {}
        soc_pct = _percentage(soc_state)
        target_soc = _percentage(self.get_entity_state(veh.target_soc_entity) or {})
        range_km = _distance_km(self.get_entity_state(veh.range_entity) or {})
        odometer_km = _distance_km(self.get_entity_state(veh.odometer_entity) or {})
        co2_g = (
            _parse_float((self.get_entity_state(ha.co2_entity) or {}).get("state"))
            if ha.co2_entity
            else None
        )

        # Predicted solar output (Solcast / Forecast.Solar / Open-Meteo today + tomorrow)
        solar_forecast: dict[datetime, float] = {}
        if ha.solar_forecast_entity:
            solar_forecast.update(
                parse_ha_solar_forecast_entity(
                    self.get_entity_state(ha.solar_forecast_entity), settings.site.timezone
                )
            )
        if ha.solar_forecast_tomorrow_entity:
            solar_forecast.update(
                parse_ha_solar_forecast_entity(
                    self.get_entity_state(ha.solar_forecast_tomorrow_entity), settings.site.timezone
                )
            )

        health: list[SensorHealth] = []
        timeout = settings.control.stale_sensor_timeout_s

        def check(key: str, entity: str, *, percent: bool = False, valid: bool = True) -> float:
            if not entity:
                return 9999
            state = self.get_entity_state(entity) or {}
            value = _percentage(state) if percent else _parse_float(state.get("state"))
            if not valid:
                value = None
            age = None
            try:
                stamp = datetime.fromisoformat(state.get("last_reported") or state["last_updated"])
                elapsed = (now_utc - stamp).total_seconds()
                if elapsed >= -5:
                    age = max(0, elapsed)
            except (KeyError, ValueError, TypeError):
                pass
            limit = 1800 if percent else timeout
            health.append(SensorHealth(
                key=key, age_s=age, limit_s=limit, issue=issues.get(entity) if not valid else None,
                status="offline" if not self._connected else
                "unavailable" if value is None else
                "unknown" if age is None else
                "stale" if age > limit else "fresh",
            ))
            # Preserve the controller's existing fail-safe sentinel and timing.
            return age if value is not None and age is not None else 9999

        # Optional phase sensors are diagnostic only. They never substitute for grid power.
        currents = []
        for phase, entity in enumerate(ha.phase_entities, start=1):
            state = self.get_entity_state(entity) or {}
            unit = str((state.get("attributes") or {}).get("unit_of_measurement") or "").strip()
            amps = _parse_float(state.get("state"))
            if amps is not None and (amps < 0 or unit not in ("A", "mA")):
                issues[entity] = "negative" if amps < 0 else "unit"
                amps = None
            if amps is not None and unit == "mA":
                amps /= 1000
            check(f"grid_l{phase}", entity, valid=amps is not None)
            currents.append(amps)

        grid_import_only = False
        if ha.grid_meter_mode == "split":
            import_age = check("grid_import", ha.grid_import_entity, valid=import_w is not None)
            export_age = check("grid_export", ha.grid_export_entity, valid=export_w is not None)
            # Net power must remain invalid for surplus control and history until both reports recover.
            sensor_age_s = max(import_age, export_age) if self._connected else 9999
            grid_w = 0.0
            if self._connected and import_w is not None and import_age <= timeout:
                grid_import_only = export_age > timeout
                grid_w = import_w if grid_import_only or export_w is None else import_w - export_w
        else:
            sensor_age_s = check("grid", ha.grid_power_entity)
        house_w = max(0.0, grid_w + solar_w + battery_w - ev_power_w)
        solar_age_s = check("solar", ha.solar_power_entity)
        check("vehicle_soc", soc_eid, percent=True)
        if bat.enabled:
            check("battery_power", bat.power_entity)
            check("battery_soc", bat.soc_entity, percent=True)
        if settings.charger.driver == ChargerDriverType.HA_ENTITY:
            check("charger_power", settings.charger.ha_power_entity)

        return SiteTelemetry(
            sensor_health=health,
            timestamp=now_utc,
            grid_power_w=round(grid_w, 1),
            grid_currents_a=currents or None,
            grid_import_only=grid_import_only,
            grid_import_w=import_w,
            grid_export_w=export_w,
            solar_power_w=round(solar_w, 1),
            house_power_w=round(house_w, 1),
            battery_power_w=round(battery_w, 1),
            battery_soc_pct=battery_soc,
            vehicle_soc_pct=soc_pct,
            vehicle_soc_updated_at=(
                parse_iso(soc_state.get("last_updated"), ZoneInfo(settings.site.timezone))
                if soc_pct is not None else None
            ),
            vehicle_target_soc_pct=target_soc,
            vehicle_range_km=range_km,
            vehicle_odometer_km=odometer_km,
            co2_g_kwh=co2_g,
            solar_forecast_w_by_slot=solar_forecast,
            solar_valid=solar_age_s <= timeout,
            sensor_age_s=round(sensor_age_s, 1),
            ha_connected=self._connected,
        )
