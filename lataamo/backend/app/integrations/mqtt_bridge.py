from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Callable
from datetime import datetime
from importlib.metadata import version
from typing import Any
from zoneinfo import ZoneInfo

import aiomqtt

from app.core.models import AppSettings, ChargeMode, LiveSnapshot

logger = logging.getLogger(__name__)


def build_discovery_payloads(settings: AppSettings) -> list[tuple[str, dict[str, Any]]]:
    """
    Build Home Assistant MQTT Auto-Discovery payloads for all Lataamo controls & sensors
    under a single unified HA device.
    """
    prefix = settings.mqtt.discovery_prefix.strip("/") or "homeassistant"
    base = settings.mqtt.base_topic.strip("/") or "lataamo"
    avail = f"{base}/availability"
    state_topic = f"{base}/state"

    device = {
        "identifiers": ["lataamo_ev_controller"],
        "name": "Lataamo Smart EV Charger",
        "manufacturer": "Lataamo",
        "model": "Smart EV Controller (OCPP)",
        "sw_version": version("lataamo"),
    }

    def common(obj_id: str, name: str) -> dict[str, Any]:
        return {
            "name": name,
            "unique_id": f"lataamo_{obj_id}",
            "availability_topic": avail,
            "payload_available": "online",
            "payload_not_available": "offline",
            "state_topic": state_topic,
            "device": device,
        }

    entries: list[tuple[str, dict[str, Any]]] = [
        # Controls
        (
            f"{prefix}/select/lataamo/mode/config",
            {
                **common("mode", "Charging Mode"),
                "options": [m.value for m in ChargeMode],
                "value_template": "{{ value_json.mode }}",
                "command_topic": f"{base}/set/mode",
                "icon": "mdi:ev-station",
            },
        ),
        (
            f"{prefix}/switch/lataamo/planner_enabled/config",
            {
                **common("planner_enabled", "Departure Planner"),
                "value_template": "{{ 'ON' if value_json.planner_enabled else 'OFF' }}",
                "command_topic": f"{base}/set/planner_enabled",
                "payload_on": "ON",
                "payload_off": "OFF",
                "icon": "mdi:calendar-clock",
            },
        ),
        (
            f"{prefix}/switch/lataamo/price_threshold_enabled/config",
            {
                **common("price_threshold_enabled", "Price Threshold Charging"),
                "value_template": "{{ 'ON' if value_json.price_threshold_enabled else 'OFF' }}",
                "command_topic": f"{base}/set/price_threshold_enabled",
                "payload_on": "ON",
                "payload_off": "OFF",
                "icon": "mdi:cash-check",
            },
        ),
        (
            f"{prefix}/number/lataamo/price_threshold_c/config",
            {
                **common("price_threshold_c", "Price Threshold"),
                "value_template": "{{ value_json.price_threshold_c }}",
                "command_topic": f"{base}/set/price_threshold_c",
                "unit_of_measurement": "c/kWh",
                "min": -20,
                "max": 100,
                "step": 0.5,
                "mode": "box",
                "icon": "mdi:currency-eur",
            },
        ),
        (
            f"{prefix}/number/lataamo/planner_target_value/config",
            {
                **common("planner_target_value", "Departure Target"),
                "value_template": "{{ value_json.planner_target_value }}",
                "command_topic": f"{base}/set/planner_target_value",
                "min": 1,
                "max": 120,
                "step": 1,
                "mode": "box",
                "icon": "mdi:target",
            },
        ),
        (
            f"{prefix}/number/lataamo/max_current_a/config",
            {
                **common("max_current_a", "Max Charging Current"),
                "value_template": "{{ value_json.max_current_a }}",
                "command_topic": f"{base}/set/max_current_a",
                "unit_of_measurement": "A",
                "min": 6,
                "max": 32,
                "step": 1,
                "icon": "mdi:current-ac",
            },
        ),
        (
            f"{prefix}/text/lataamo/planner_departure_time/config",
            {
                **common("planner_departure_time", "Target Departure Time"),
                "value_template": "{{ value_json.planner_departure_time }}",
                "command_topic": f"{base}/set/planner_departure_time",
                "pattern": r"^([01]\d|2[0-3]):[0-5]\d$",
                "icon": "mdi:clock-outline",
            },
        ),
        # Sensors
        (
            f"{prefix}/sensor/lataamo/control_state/config",
            {
                **common("control_state", "Controller State"),
                "value_template": "{{ value_json.control_state }}",
                "icon": "mdi:state-machine",
            },
        ),
        (
            f"{prefix}/sensor/lataamo/charger_status/config",
            {
                **common("charger_status", "Charger Status"),
                "value_template": "{{ value_json.charger_status }}",
                "icon": "mdi:ev-plug-type2",
            },
        ),
        (
            f"{prefix}/sensor/lataamo/ev_power_w/config",
            {
                **common("ev_power_w", "EV Charging Power"),
                "value_template": "{{ value_json.ev_power_w }}",
                "device_class": "power",
                "state_class": "measurement",
                "unit_of_measurement": "W",
            },
        ),
        (
            f"{prefix}/sensor/lataamo/offered_current_a/config",
            {
                **common("offered_current_a", "Offered Charging Current"),
                "value_template": "{{ value_json.offered_current_a }}",
                "device_class": "current",
                "state_class": "measurement",
                "unit_of_measurement": "A",
            },
        ),
        (
            f"{prefix}/sensor/lataamo/fuse_limit_a/config",
            {
                **common("fuse_limit_a", "Fuse Safe Headroom"),
                "value_template": "{{ value_json.fuse_limit_a }}",
                "device_class": "current",
                "state_class": "measurement",
                "unit_of_measurement": "A",
            },
        ),
        (
            f"{prefix}/sensor/lataamo/active_price_c_kwh/config",
            {
                **common("active_price_c_kwh", "Active Electricity Price"),
                "value_template": "{{ value_json.active_price_c_kwh }}",
                "unit_of_measurement": "c/kWh",
                "icon": "mdi:flash",
            },
        ),
        (
            f"{prefix}/sensor/lataamo/session_energy_kwh/config",
            {
                **common("session_energy_kwh", "Session Energy"),
                "value_template": "{{ value_json.session_energy_kwh }}",
                "device_class": "energy",
                "state_class": "total_increasing",
                "unit_of_measurement": "kWh",
            },
        ),
        (
            f"{prefix}/sensor/lataamo/session_solar_share_pct/config",
            {
                **common("session_solar_share_pct", "Session Solar Share"),
                "value_template": "{{ value_json.session_solar_share_pct }}",
                "unit_of_measurement": "%",
                "icon": "mdi:solar-power",
            },
        ),
        (
            f"{prefix}/sensor/lataamo/session_cost_eur/config",
            {
                **common("session_cost_eur", "Session Cost"),
                "value_template": "{{ value_json.session_cost_eur }}",
                "unit_of_measurement": settings.tariff.currency,
                "icon": "mdi:cash",
            },
        ),
        (
            f"{prefix}/sensor/lataamo/session_savings_eur/config",
            {
                **common("session_savings_eur", "Session Estimated Savings"),
                "value_template": "{{ value_json.session_savings_eur }}",
                "unit_of_measurement": settings.tariff.currency,
                "icon": "mdi:piggy-bank",
            },
        ),
        (
            f"{prefix}/sensor/lataamo/next_planned_start/config",
            {
                **common("next_planned_start", "Next Planned Charge"),
                "value_template": "{{ value_json.next_planned_start }}",
                "icon": "mdi:clock-start",
            },
        ),
    ]
    return entries


def build_state_payload(snapshot: LiveSnapshot, settings: AppSettings) -> dict[str, Any]:
    sess = snapshot.active_session
    departure = settings.smart.planner_departure_time
    if "T" in departure:
        departure = (
            datetime.fromisoformat(departure)
            .astimezone(ZoneInfo(settings.site.timezone))
            .strftime("%H:%M")
        )
    return {
        "mode": snapshot.mode.value,
        "control_state": snapshot.control_state.value,
        "charger_status": snapshot.charger.status.value,
        "ev_power_w": round(snapshot.charger.power_w, 1),
        "offered_current_a": snapshot.charger.offered_current_a,
        "target_current_a": snapshot.target_current_a,
        "fuse_limit_a": snapshot.fuse_limit_a,
        "active_price_c_kwh": (
            round(snapshot.current_price.total_price_c_kwh, 2) if snapshot.current_price else None
        ),
        "planner_enabled": settings.smart.planner_enabled,
        "price_threshold_enabled": settings.smart.price_threshold_enabled,
        "price_threshold_c": settings.smart.price_threshold_c,
        "planner_target_value": settings.smart.planner_target_value,
        "planner_departure_time": departure,
        "shadow_mode": snapshot.shadow_mode,
        "max_current_a": settings.charger.max_current_a,
        "session_energy_kwh": round(sess.total_kwh, 3) if sess else 0.0,
        "session_solar_share_pct": round(sess.solar_share_pct, 1) if sess else 0.0,
        "session_cost_eur": round(sess.total_cost, 3) if sess else 0.0,
        "session_savings_eur": round(sess.estimated_savings, 3) if sess else 0.0,
        "next_planned_start": (
            snapshot.plan.next_planned_start.isoformat()
            if snapshot.plan and snapshot.plan.next_planned_start
            else "none"
        ),
    }


class MqttBridge:
    """Async Home Assistant MQTT Auto-Discovery publisher & bidirectional command listener."""

    def __init__(self, get_controller: Callable[[], Any]) -> None:
        self._get_controller = get_controller
        self._connected = False
        self._client: aiomqtt.Client | None = None
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()
        self._last_payload_json: str = ""

    @property
    def connected(self) -> bool:
        return self._connected

    def start(self) -> None:
        self._stop_event.clear()
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._run_loop(), name="lataamo-mqtt")

    async def stop(self) -> None:
        self._stop_event.set()
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
        self._connected = False

    async def restart(self) -> None:
        if self._task is not None and not self._task.done():
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
        self._connected = False
        self._last_payload_json = ""
        self.start()

    async def publish_snapshot(self, snapshot: LiveSnapshot, settings: AppSettings) -> None:
        if not self._connected or self._client is None:
            return
        payload_json = json.dumps(build_state_payload(snapshot, settings), sort_keys=True)
        if payload_json == self._last_payload_json:
            return
        base = settings.mqtt.base_topic.strip("/") or "lataamo"
        try:
            await self._client.publish(f"{base}/state", payload_json, retain=True)
            self._last_payload_json = payload_json
        except Exception as exc:
            logger.debug("MQTT publish error: %s", exc)

    async def _handle_command(self, subtopic: str, payload: str) -> None:
        controller = self._get_controller()
        val = payload.strip()
        try:
            if subtopic == "mode":
                await controller.set_mode(ChargeMode(val.lower()))
            elif subtopic == "planner_enabled":
                await controller.update_planner(planner_enabled=val.upper() in ("ON", "TRUE", "1"))
            elif subtopic == "price_threshold_enabled":
                await controller.update_planner(
                    price_threshold_enabled=val.upper() in ("ON", "TRUE", "1")
                )
            elif subtopic == "price_threshold_c":
                await controller.update_planner(price_threshold_c=float(val))
            elif subtopic == "planner_target_value":
                await controller.update_planner(target_value=float(val))
            elif subtopic == "planner_departure_time":
                await controller.update_planner(departure_time=val)
            elif subtopic == "max_current_a":
                updated = controller.settings.model_copy(deep=True)
                updated.charger.max_current_a = max(6, min(32, int(round(float(val)))))
                await controller.update_settings(updated)
        except Exception as exc:
            logger.warning("Invalid MQTT command %s=%r: %s", subtopic, val, exc)

    async def _run_loop(self) -> None:
        backoff = 3.0
        while not self._stop_event.is_set():
            controller = self._get_controller()
            settings: AppSettings = controller.settings
            cfg = settings.mqtt
            if not cfg.enabled or not cfg.host:
                self._connected = False
                await asyncio.sleep(3.0)
                continue

            base = cfg.base_topic.strip("/") or "lataamo"
            will = aiomqtt.Will(topic=f"{base}/availability", payload="offline", retain=True)
            try:
                async with aiomqtt.Client(
                    hostname=cfg.host,
                    port=cfg.port,
                    username=cfg.username or None,
                    password=cfg.password or None,
                    will=will,
                ) as client:
                    self._client = client
                    self._connected = True
                    backoff = 3.0
                    logger.info("Connected to MQTT broker %s:%d", cfg.host, cfg.port)

                    # Publish Home Assistant Auto-Discovery payloads
                    for topic, payload in build_discovery_payloads(settings):
                        await client.publish(topic, json.dumps(payload), retain=True)
                    await client.publish(f"{base}/availability", "online", retain=True)

                    if controller.last_snapshot is not None:
                        self._last_payload_json = ""
                        await self.publish_snapshot(controller.last_snapshot, settings)

                    await client.subscribe(f"{base}/set/#")
                    async for msg in client.messages:
                        topic_str = str(msg.topic)
                        prefix = f"{base}/set/"
                        if topic_str.startswith(prefix):
                            sub = topic_str[len(prefix) :]
                            text = (
                                msg.payload.decode("utf-8", errors="ignore")
                                if isinstance(msg.payload, (bytes, bytearray))
                                else str(msg.payload)
                            )
                            await self._handle_command(sub, text)
            except asyncio.CancelledError:
                if self._client is not None:
                    try:
                        await self._client.publish(f"{base}/availability", "offline", retain=True)
                    except Exception:
                        pass
                self._connected = False
                self._client = None
                raise
            except Exception as exc:
                self._connected = False
                self._client = None
                logger.warning("MQTT disconnected (%s); reconnecting in %.0fs", exc, backoff)
                await asyncio.sleep(backoff)
                backoff = min(60.0, backoff * 2.0)
