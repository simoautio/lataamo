from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any

import httpx
import websockets

from app.core.models import AppSettings, PriceSlot, SiteTelemetry
from app.integrations.price_parser import parse_ha_price_entity
from app.integrations.solar_forecast_parser import parse_ha_solar_forecast_entity

logger = logging.getLogger(__name__)


def _parse_float(value: Any) -> float | None:
    if value is None:
        return None
    s = str(value).strip().lower()
    if s in ("", "unknown", "unavailable", "none"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


class HomeAssistantClient:
    """
    Async Home Assistant client combining:
    - WebSocket API (`state_changed` subscription) for real-time sub-second updates
    - REST API for initial state bootstrap, entity validation, service calls, and fallback polling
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
        self._last_grid_update: datetime | None = None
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

    def restart(self) -> None:
        if self._task is not None and not self._task.done():
            self._task.cancel()
        self._connected = False
        self._states.clear()
        self._last_grid_update = None
        self.start()

    def _headers(self, token: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }

    def _ws_url(self, base_url: str) -> str:
        u = base_url.rstrip("/")
        # Home Assistant Supervisor proxy exposes Core WS at /core/websocket (not /core/api/websocket)
        ws_suffix = "/websocket" if u.endswith("/core") else "/api/websocket"
        if u.startswith("https://"):
            return "wss://" + u[len("https://") :] + ws_suffix
        if u.startswith("http://"):
            return "ws://" + u[len("http://") :] + ws_suffix
        return f"ws://{u}{ws_suffix}"

    def _watched_entities(self, settings: AppSettings) -> set[str]:
        ha = settings.home_assistant
        ch = settings.charger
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
            ch.ha_switch_entity,
            ch.ha_current_entity,
            ch.ha_power_entity,
            ch.ha_status_entity,
            ch.ha_energy_entity,
        ]
        return {e.strip() for e in candidates if e and e.strip()}

    def get_entity_state(self, entity_id: str) -> dict[str, Any] | None:
        if not entity_id:
            return None
        return self._states.get(entity_id.strip())

    async def fetch_entity_rest(
        self, url: str, token: str, entity_id: str
    ) -> dict[str, Any] | None:
        endpoint = f"{url.rstrip('/')}/api/states/{entity_id.strip()}"
        resp = await self._http.get(endpoint, headers=self._headers(token))
        if resp.status_code == 200:
            return resp.json()
        return None

    async def call_service(
        self, domain: str, service: str, data: dict[str, Any]
    ) -> bool:
        ha = self._get_settings().home_assistant
        if not ha.enabled or not ha.url or not ha.token:
            return False
        endpoint = f"{ha.url.rstrip('/')}/api/services/{domain}/{service}"
        try:
            resp = await self._http.post(
                endpoint, headers=self._headers(ha.token), json=data
            )
            return resp.status_code in (200, 201)
        except Exception as exc:
            logger.warning("HA service call %s.%s failed: %s", domain, service, exc)
            return False

    async def validate_connection_and_entities(
        self, url: str, token: str, entities: dict[str, str]
    ) -> dict[str, Any]:
        """Used by the Settings UI to validate HA token & preview live sensor values."""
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
        now = datetime.now(UTC)
        for entity_id in watched:
            try:
                st = await self.fetch_entity_rest(ha.url, ha.token, entity_id)
                if st is not None:
                    self._states[entity_id] = st
                    if entity_id in (
                        ha.grid_power_entity,
                        ha.phase_l1_current_entity,
                        ha.phase_l2_current_entity,
                        ha.phase_l3_current_entity,
                    ):
                        self._last_grid_update = now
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
                    # 1. Auth handshake
                    hello = json.loads(await ws.recv())
                    if hello.get("type") == "auth_required":
                        await ws.send(json.dumps({"type": "auth", "access_token": ha.token}))
                        auth_resp = json.loads(await ws.recv())
                        if auth_resp.get("type") != "auth_ok":
                            raise RuntimeError(f"HA auth failed: {auth_resp}")

                    # 2. Subscribe to state_changed events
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
                        if not eid or new_state is None:
                            continue

                        cur_settings = self._get_settings()
                        if eid not in self._watched_entities(cur_settings):
                            continue

                        self._states[eid] = new_state
                        now = datetime.now(UTC)
                        grid_eids = {
                            cur_settings.home_assistant.grid_power_entity,
                            cur_settings.home_assistant.phase_l1_current_entity,
                            cur_settings.home_assistant.phase_l2_current_entity,
                            cur_settings.home_assistant.phase_l3_current_entity,
                        }
                        if eid in grid_eids:
                            self._last_grid_update = now
                            if self._on_urgent_update is not None:
                                await self._on_urgent_update()
                        elif eid == cur_settings.home_assistant.price_entity:
                            await self._maybe_emit_prices(cur_settings)
            except TimeoutError:
                # Quiet period: refresh via REST to keep grid timestamp alive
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

        def read_watts(entity_id: str, unit: str) -> float:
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

        # Per-phase currents if configured
        phase_currents: tuple[float, float, float] | None = None
        if ha.phase_l1_current_entity and ha.phase_l2_current_entity and ha.phase_l3_current_entity:
            i1 = _parse_float((self.get_entity_state(ha.phase_l1_current_entity) or {}).get("state"))
            i2 = _parse_float((self.get_entity_state(ha.phase_l2_current_entity) or {}).get("state"))
            i3 = _parse_float((self.get_entity_state(ha.phase_l3_current_entity) or {}).get("state"))
            if i1 is not None and i2 is not None and i3 is not None:
                phase_currents = (i1, i2, i3)
                # If grid_power_entity isn't configured, estimate grid_w from phases
                if not ha.grid_power_entity:
                    grid_w = (i1 + i2 + i3) * settings.site.nominal_voltage_v

        soc_pct: float | None = None
        if ha.vehicle_soc_entity:
            soc_pct = _parse_float((self.get_entity_state(ha.vehicle_soc_entity) or {}).get("state"))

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

        # House non-EV consumption: total demand = grid_import + solar; house = total - ev
        house_w = max(0.0, grid_w + solar_w - ev_power_w)

        sensor_age_s = 0.0
        if self._last_grid_update is not None:
            sensor_age_s = max(0.0, (now_utc - self._last_grid_update).total_seconds())
        elif ha.enabled and (ha.grid_power_entity or ha.phase_l1_current_entity):
            sensor_age_s = 9999.0

        return SiteTelemetry(
            timestamp=now_utc,
            grid_power_w=round(grid_w, 1),
            solar_power_w=round(solar_w, 1),
            house_power_w=round(house_w, 1),
            grid_phase_currents_a=phase_currents,
            vehicle_soc_pct=soc_pct,
            solar_forecast_w_by_slot=solar_forecast,
            sensor_age_s=round(sensor_age_s, 1),
            ha_connected=self._connected,
        )
