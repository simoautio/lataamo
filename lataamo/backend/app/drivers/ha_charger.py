from __future__ import annotations

import logging
import math
import re
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from app.core.models import AppSettings, ChargerHardwareStatus, ChargerState
from app.drivers.base import ChargerDriver
from app.integrations.ha_client import HomeAssistantClient

logger = logging.getLogger(__name__)


def _parse_float(raw: Any) -> float | None:
    if raw is None:
        return None
    s = str(raw).strip().lower()
    if s in ("", "unknown", "unavailable", "none"):
        return None
    try:
        value = float(s)
        return value if math.isfinite(value) else None
    except ValueError:
        return None


def _map_ha_status(
    raw_state: str, power_w: float, switch_on: bool
) -> tuple[ChargerHardwareStatus, bool]:
    # Match whole-word prefixes: "unavailable" is not "available", "not_charging" is not charging.
    s = re.sub(r"[^a-z]+", " ", raw_state.lower())

    def has(*keys: str) -> bool:
        return any(re.search(rf"\b{k}", s) for k in keys)

    if has("fault", "error"):
        return ChargerHardwareStatus.FAULTED, True
    if has("disconnected", "ready", "available", "unplugged", "idle"):
        if power_w > 100.0:
            return ChargerHardwareStatus.CHARGING, True
        return ChargerHardwareStatus.AVAILABLE, False
    if has("charging") and not has("not charging"):
        return ChargerHardwareStatus.CHARGING, True
    if has("paused", "waiting", "scheduled", "locked", "suspended"):
        return (
            ChargerHardwareStatus.SUSPENDED_EVSE
            if not switch_on
            else ChargerHardwareStatus.SUSPENDED_EV,
            True,
        )
    return (
        ChargerHardwareStatus.CHARGING if power_w > 100.0 else ChargerHardwareStatus.PREPARING,
        True,
    )


class HAChargerDriver(ChargerDriver):
    """Control a Home Assistant charger with an amp limit and a switch or selector."""

    name = "ha_entity"

    def __init__(
        self,
        get_settings: Callable[[], AppSettings],
        get_ha_client: Callable[[], HomeAssistantClient],
    ) -> None:
        self._get_settings = get_settings
        self._get_ha = get_ha_client
        self._last_sent_amps: int | None = None

    async def start(self) -> None:
        pass

    async def stop(self) -> None:
        pass

    async def get_state(self) -> ChargerState:
        settings = self._get_settings()
        ch = settings.charger
        ha = self._get_ha()

        status_entity = ha.get_entity_state(ch.ha_status_entity) if ch.ha_status_entity else None
        status_entity = status_entity or {}
        status_raw = str(status_entity.get("state") or "").strip().lower()
        cable_sensor = ch.ha_status_entity.startswith("binary_sensor.")
        if (
            not settings.home_assistant.enabled
            or not ha.connected
            or (ch.ha_status_entity and status_raw in ("", "unavailable", "unknown"))
            or (cable_sensor and status_raw not in ("on", "off"))
        ):
            self.access.reset()
            return ChargerState(
                connected=False,
                status_known=False,
                vehicle_plugged=False,
                status=ChargerHardwareStatus.UNAVAILABLE,
                active_phases=ch.default_phases,
                protocol_version="ha_entity",
            )

        power_w = 0.0
        if ch.ha_power_entity:
            st = ha.get_entity_state(ch.ha_power_entity)
            if st:
                val = _parse_float(st.get("state"))
                if val is not None:
                    unit = str((st.get("attributes") or {}).get("unit_of_measurement") or "W").lower()
                    power_w = val * 1000.0 if unit == "kw" else val

        offered_a = self._last_sent_amps or 0
        if ch.ha_current_entity:
            st = ha.get_entity_state(ch.ha_current_entity)
            if st:
                val = _parse_float(st.get("state"))
                if val is not None:
                    offered_a = int(round(val))

        switch_on = True
        if ch.ha_switch_entity:
            st = ha.get_entity_state(ch.ha_switch_entity)
            if st:
                switch_on = st.get("state") == ch.ha_control_states()[0]

        if cable_sensor:
            # A cable can stay connected while a timer or the car pauses charging.
            plugged = status_raw == "on"
            hw_status = ChargerHardwareStatus.AVAILABLE
            if plugged:
                hw_status = ChargerHardwareStatus.CHARGING if power_w > 100 else ChargerHardwareStatus.PREPARING
        else:
            hw_status, plugged = _map_ha_status(status_raw, power_w, switch_on)
        if not switch_on:
            offered_a = 0

        energy_wh = 0.0
        if ch.ha_energy_entity:
            st = ha.get_entity_state(ch.ha_energy_entity)
            if st:
                val = _parse_float(st.get("state"))
                if val is not None:
                    unit = str((st.get("attributes") or {}).get("unit_of_measurement") or "kWh").lower()
                    energy_wh = val * 1000.0 if unit == "kwh" else val

        state = ChargerState(
            connected=True,
            vehicle_plugged=plugged,
            status=hw_status,
            power_w=round(max(0.0, power_w), 1),
            active_phases=ch.default_phases,
            offered_current_a=offered_a,
            energy_session_wh=round(energy_wh, 2),
            meter_available=bool(ch.ha_energy_entity),
            meter_total_wh=round(energy_wh, 2),
            charge_point_id=ch.ha_status_entity or ch.ha_switch_entity or "ha-charger",
            vendor="Home Assistant",
            model="Entity Driver",
            protocol_version="ha_entity",
            last_seen_at=datetime.now(UTC),
        )

        # last_changed detects an off/on pair between two controller ticks.
        if cable_sensor and status_entity.get("last_changed"):
            self.access.observe(state, f"{getattr(ha, 'disconnects', 0)}/{status_entity['last_changed']}")
        else:
            self.access.reset()
        return state

    async def set_current_limit(self, amps: int, urgent: bool = False) -> bool:
        settings = self._get_settings()
        ch = settings.charger
        ha = self._get_ha()
        target_a = 0 if amps < ch.min_current_a else min(amps, ch.max_current_a)

        if not ch.valid_ha_control() or settings.smart.shadow_mode:
            return False
        enable, pause = ch.ha_control_states()
        domain = ch.ha_switch_entity.split(".")[0]

        async def set_control(desired: str) -> bool:
            data = {"entity_id": ch.ha_switch_entity}
            if ch.ha_selector:
                return await ha.call_service(domain, "select_option", {**data, "option": desired})
            return await ha.call_service(domain, f"turn_{desired}", data)

        control = ha.get_entity_state(ch.ha_switch_entity) or {}
        if not target_a:
            # Even with missing metadata, try to pause and require HA readback.
            if urgent or control.get("state") != pause:
                if not await set_control(pause):
                    return False
            self._last_sent_amps = 0
            return True

        if settings.smart.require_approval:
            await self.get_state()
            if not self.access.approved:
                return False
        if ch.ha_selector:
            options = (control.get("attributes") or {}).get("options")
            if not isinstance(options, list) or pause not in options or enable not in options:
                if isinstance(options, list) and pause in options:
                    await set_control(pause)
                return False

        limit = ha.get_entity_state(ch.ha_current_entity) or {}
        attrs = limit.get("attributes") or {}
        unit = str(attrs.get("unit_of_measurement") or "").strip().lower()
        minimum = _parse_float(attrs.get("min"))
        maximum = _parse_float(attrs.get("max"))
        if (
            not re.fullmatch(r"(number|input_number)\.[a-z0-9_]+", ch.ha_current_entity)
            or unit not in ("", "a")
            or (minimum is not None and target_a < minimum)
            or (maximum is not None and target_a > maximum)
        ):
            await set_control(pause)
            return False

        if urgent or _parse_float(limit.get("state")) != target_a:
            if not await ha.call_service(
                ch.ha_current_entity.split(".")[0], "set_value",
                {"entity_id": ch.ha_current_entity, "value": target_a},
            ):
                await set_control(pause)
                return False
            self._last_sent_amps = target_a

        if settings.smart.require_approval:
            await self.get_state()
            if not self.access.approved:
                await set_control(pause)
                return False
        if urgent or (ha.get_entity_state(ch.ha_switch_entity) or {}).get("state") != enable:
            if not await set_control(enable):
                await set_control(pause)
                return False
        return True

    def get_diagnostics(self) -> dict[str, Any]:
        ch = self._get_settings().charger
        return {
            "driver": "ha_entity",
            "switch_entity": ch.ha_switch_entity,
            "current_entity": ch.ha_current_entity,
            "power_entity": ch.ha_power_entity,
            "status_entity": ch.ha_status_entity,
        }
