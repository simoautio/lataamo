from __future__ import annotations

import asyncio
import json
import logging
import math
import re
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta
from typing import Any
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import httpx
import websockets

from app.core.models import AppSettings, PriceSlot, SiteTelemetry
from app.integrations.price_parser import parse_ha_price_entity, parse_iso
from app.integrations.solar_forecast_parser import parse_ha_solar_forecast_entity
from app.integrations.supervisor import is_running_in_supervisor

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
    if dc == "current" or unit == "a":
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
        and any(k in attrs["data"][0] for k in ("price", "value", "start", "time"))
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
    - WebSocket API (`state_changed` subscription) for real-time sub-second updates
    - REST API for initial state bootstrap, entity picker, auto-detection, validation, and service calls
    """

    def __init__(
        self,
        get_settings: Callable[[], AppSettings],
        on_urgent_update: Callable[[], Awaitable[None]] | None = None,
        on_prices_updated: Callable[[list[PriceSlot]], Awaitable[None]] | None = None,
    ) -> None:
        self._get_settings = get_settings
        self._on_urgent_update = on_urgent_update
        self._on_prices_updated = on_prices_updated
        self._states: dict[str, dict[str, Any]] = {}
        self._connected: bool = False
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()
        self._http = httpx.AsyncClient(timeout=10.0)

    @property
    def connected(self) -> bool:
        return self._connected

    def start(self) -> None:
        self._stop_event.clear()
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._run_loop(), name="ha-client")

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
        config: dict[str, Any] = {}
        try:
            resp = await self._http.get(f"{ha.url.rstrip('/')}/api/config", headers=self._headers(ha.token), timeout=5)
            resp.raise_for_status()
            config = resp.json()
        except Exception:
            pass
        hints["time_zone"] = config.get("time_zone") or None
        if is_running_in_supervisor():
            url = await self._network_internal_url(ha.url, ha.token) or config.get("internal_url")
            hints["lan_host"] = (urlsplit(url).hostname if url else None) or None
        return hints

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
            ha.grid_power_entity,
            ha.phase_l1_current_entity,
            ha.phase_l2_current_entity,
            ha.phase_l3_current_entity,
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
            candidates.extend([v.cable_entity, v.soc_entity, v.target_soc_entity, v.range_entity, v.odometer_entity])
        return {e.strip() for e in candidates if e and e.strip()}

    def get_entity_state(self, entity_id: str) -> dict[str, Any] | None:
        if not entity_id:
            return None
        return self._states.get(entity_id.strip())

    def connected_vehicle_id(self, since: datetime, now: datetime) -> str | None:
        """Accept only a single car-side cable transition near this plug-in."""
        settings = self._get_settings()
        if not settings.home_assistant.enabled or not self.connected:
            return None
        match = None
        for vehicle in settings.vehicles:
            if vehicle.id == "guest" or not vehicle.cable_entity:
                continue
            if (vehicle.cable_entity == settings.charger.ha_status_entity
                    or vehicle.cable_entity.startswith("binary_sensor.lataamo_vehicle_connected")):
                return None
            state = self.get_entity_state(vehicle.cable_entity) or {}
            value = str(state.get("state", "")).lower().replace("_", "").replace(" ", "")
            if value in ("off", "disconnected", "unplugged", "notconnected"):
                continue
            if match or value not in ("on", "connected", "plugged", "pluggedin"):
                return None
            changed = parse_iso(state.get("last_changed"), ZoneInfo(settings.site.timezone))
            if not changed or not since <= changed <= now + timedelta(seconds=5):
                return None
            match = vehicle.id
        return match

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
        ha = self._get_settings().home_assistant
        use_url = (url or ha.url).rstrip("/")
        use_token = token or (ha.token if use_url == ha.url.rstrip("/") else "")
        if not use_url or not use_token:
            return []
        try:
            resp = await self._http.get(f"{use_url}/api/states", headers=self._headers(use_token))
            if resp.status_code != 200:
                return []
            raw_states = resp.json()
        except Exception as exc:
            logger.warning("Failed to list HA entities: %s", exc)
            return []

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
                }
            )
        items.sort(key=lambda x: x["entity_id"])
        return items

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
                    elif value == service.removeprefix("turn_"):
                        return True
            return False
        except Exception as exc:
            logger.warning("HA service call %s.%s failed: %s", domain, service, exc)
            return False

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
        price_eid = settings.home_assistant.price_entity.strip()
        if not price_eid or self._on_prices_updated is None:
            return
        st = self._states.get(price_eid)
        if not st:
            return
        slots = parse_ha_price_entity(st, settings.tariff, settings.site.timezone)
        if slots:
            await self._on_prices_updated(slots)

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
                    self._connected = True
                    backoff = 2.0
                    logger.info("Connected to Home Assistant WebSocket")

                    while not self._stop_event.is_set():
                        raw = await asyncio.wait_for(ws.recv(), timeout=ha.poll_fallback_s)
                        msg = json.loads(raw)
                        if msg.get("type") != "event":
                            continue
                        data = (msg.get("event") or {}).get("data") or {}
                        eid = data.get("entity_id")
                        new_state = data.get("new_state")
                        if not eid:
                            continue

                        cur_settings = self._get_settings()
                        if eid not in self._watched_entities(cur_settings):
                            continue

                        self._states[eid] = new_state or {}
                        grid_eids = {
                            cur_settings.home_assistant.grid_power_entity,
                            cur_settings.home_assistant.phase_l1_current_entity,
                            cur_settings.home_assistant.phase_l2_current_entity,
                            cur_settings.home_assistant.phase_l3_current_entity,
                        }
                        if eid in grid_eids:
                            if self._on_urgent_update is not None:
                                await self._on_urgent_update()
                        elif eid == cur_settings.home_assistant.price_entity:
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
                logger.warning("HA WebSocket disconnected (%s); reconnecting in %.0fs", exc, backoff)
                await asyncio.sleep(backoff)
                backoff = min(60.0, backoff * 2.0)

    def build_telemetry(self, now_utc: datetime, ev_power_w: float) -> SiteTelemetry:
        settings = self._get_settings()
        ha = settings.home_assistant
        bat = settings.battery
        veh = settings.get_active_vehicle()

        def read_watts(entity_id: str, unit: str = "W") -> float:
            st = self.get_entity_state(entity_id)
            if not st:
                return 0.0
            val = _parse_float(st.get("state"))
            if val is None:
                return 0.0
            attrs = st.get("attributes") or {}
            u = str(attrs.get("unit_of_measurement") or unit).lower()
            if u == "kw":
                val *= 1000.0
            return val

        grid_w = read_watts(ha.grid_power_entity, ha.grid_power_unit)
        if ha.grid_power_inverted:
            grid_w = -grid_w
        solar_w = max(0.0, read_watts(ha.solar_power_entity, ha.solar_power_unit))

        battery_w = 0.0
        battery_soc: float | None = None
        if bat.enabled:
            if bat.power_entity:
                battery_w = read_watts(bat.power_entity)
                if bat.power_inverted:
                    battery_w = -battery_w
            if bat.soc_entity:
                battery_soc = _parse_float((self.get_entity_state(bat.soc_entity) or {}).get("state"))

        phase_currents: tuple[float, float, float] | None = None
        if ha.phase_l1_current_entity and ha.phase_l2_current_entity and ha.phase_l3_current_entity:
            i1 = _parse_float((self.get_entity_state(ha.phase_l1_current_entity) or {}).get("state"))
            i2 = _parse_float((self.get_entity_state(ha.phase_l2_current_entity) or {}).get("state"))
            i3 = _parse_float((self.get_entity_state(ha.phase_l3_current_entity) or {}).get("state"))
            if i1 is not None and i2 is not None and i3 is not None:
                phase_currents = (i1, i2, i3)
                if not ha.grid_power_entity:
                    grid_w = (i1 + i2 + i3) * settings.site.nominal_voltage_v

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

        # House non-EV consumption: total supply (grid + solar + battery_discharge) - ev
        house_w = max(0.0, grid_w + solar_w + battery_w - ev_power_w)

        def age(entity: str) -> float:
            state = self.get_entity_state(entity) or {}
            if _parse_float(state.get("state")) is None:
                return 9999
            try:
                stamp = datetime.fromisoformat(state.get("last_reported") or state["last_updated"])
                elapsed = (now_utc - stamp).total_seconds()
                return max(0, elapsed) if elapsed >= -5 else 9999
            except (KeyError, ValueError, TypeError):
                return 9999

        phases = [ha.phase_l1_current_entity, ha.phase_l2_current_entity, ha.phase_l3_current_entity]
        required = [ha.grid_power_entity] if ha.grid_power_entity else []
        if any(phases):
            required.extend(phases)
        sensor_age_s = max((age(e) for e in required), default=9999)

        return SiteTelemetry(
            timestamp=now_utc,
            grid_power_w=round(grid_w, 1),
            solar_power_w=round(solar_w, 1),
            house_power_w=round(house_w, 1),
            battery_power_w=round(battery_w, 1),
            battery_soc_pct=battery_soc,
            grid_phase_currents_a=phase_currents,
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
            solar_valid=age(ha.solar_power_entity) <= settings.control.stale_sensor_timeout_s,
            sensor_age_s=round(sensor_age_s, 1),
            ha_connected=self._connected,
        )
