from __future__ import annotations

from datetime import UTC, datetime

from app.core.models import (
    AppSettings,
    ChargeMode,
    ChargerHardwareStatus,
    ChargerState,
    ControlState,
    LiveSnapshot,
    PriceSlot,
    SiteTelemetry,
)
from app.integrations.mqtt_bridge import build_discovery_payloads, build_state_payload


def test_mqtt_discovery_payloads_cover_controls_and_sensors() -> None:
    settings = AppSettings()
    settings.mqtt.discovery_prefix = "homeassistant"
    settings.mqtt.base_topic = "lataamo"

    payloads = dict(build_discovery_payloads(settings))

    assert "homeassistant/select/lataamo/mode/config" in payloads
    assert "homeassistant/switch/lataamo/planner_enabled/config" in payloads
    assert "homeassistant/number/lataamo/price_threshold_c/config" in payloads
    assert "homeassistant/text/lataamo/planner_departure_time/config" in payloads
    assert "homeassistant/sensor/lataamo/ev_power_w/config" in payloads
    assert "homeassistant/sensor/lataamo/session_savings_eur/config" in payloads

    mode_cfg = payloads["homeassistant/select/lataamo/mode/config"]
    assert mode_cfg["command_topic"] == "lataamo/set/mode"
    assert set(mode_cfg["options"]) == {"off", "pv", "min_pv", "smart", "now"}
    assert mode_cfg["availability_topic"] == "lataamo/availability"


def test_mqtt_state_payload_serialization() -> None:
    now = datetime(2026, 12, 12, 12, 0, tzinfo=UTC)
    settings = AppSettings()
    snap = LiveSnapshot(
        timestamp=now,
        mode=ChargeMode.SMART,
        control_state=ControlState.CHARGING,
        target_current_a=12,
        fuse_limit_a=16,
        pv_surplus_a=4.5,
        reason="Cheap slot",
        charge_source="price",
        enable_timer_s=0.0,
        disable_timer_s=0.0,
        current_price=PriceSlot(
            slot_start=now,
            slot_end=now,
            spot_price_c_kwh=1.5,
            fees_c_kwh=4.0,
            total_price_c_kwh=5.5,
        ),
        telemetry=SiteTelemetry(timestamp=now),
        charger=ChargerState(
            connected=True,
            vehicle_plugged=True,
            status=ChargerHardwareStatus.CHARGING,
            power_w=8280.0,
            offered_current_a=12,
        ),
    )

    state = build_state_payload(snap, settings)
    assert state["mode"] == "smart"
    assert state["control_state"] == "charging"
    assert state["ev_power_w"] == 8280.0
    assert state["active_price_c_kwh"] == 5.5
