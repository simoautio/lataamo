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
    assert "homeassistant/number/lataamo/planner_target_value/config" in payloads
    assert "homeassistant/text/lataamo/planner_departure_time/config" in payloads
    assert "homeassistant/sensor/lataamo/ev_power_w/config" in payloads
    assert "homeassistant/sensor/lataamo/session_savings_eur/config" in payloads
    assert "homeassistant/select/lataamo/active_vehicle/config" in payloads
    assert "homeassistant/select/lataamo/phases/config" in payloads
    assert "homeassistant/number/lataamo/limit_soc_pct/config" in payloads
    assert "homeassistant/switch/lataamo/battery_boost/config" in payloads
    assert "homeassistant/binary_sensor/lataamo/vehicle_connected/config" in payloads
    assert "homeassistant/binary_sensor/lataamo/charging/config" in payloads

    mode_cfg = payloads["homeassistant/select/lataamo/mode/config"]
    assert mode_cfg["command_topic"] == "lataamo/set/mode"
    assert set(mode_cfg["options"]) == {"off", "pv", "schedule", "smart", "now"}
    assert mode_cfg["availability_topic"] == "lataamo/availability"


def test_mqtt_state_payload_serialization() -> None:
    now = datetime(2026, 12, 12, 12, 0, tzinfo=UTC)
    settings = AppSettings()
    snap = LiveSnapshot(
        timestamp=now,
        mode=ChargeMode.SMART,
        control_state=ControlState.CHARGING,
        target_current_a=12,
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
    assert state["battery_level_pct"] is None and state["battery_level_editable"] is False
    entity = next(config for topic, config in build_discovery_payloads(settings) if "/battery_level_pct/" in topic)
    # Home Assistant rejects a mix of the single and the list form.
    assert "availability_topic" not in entity and len(entity["availability"]) == 2


async def test_mqtt_commands_match_controller_signatures() -> None:
    from unittest.mock import create_autospec

    from app.core.controller import ChargingController
    from app.integrations.mqtt_bridge import MqttBridge

    controller = create_autospec(ChargingController, instance=True)
    controller.settings = AppSettings()
    bridge = MqttBridge(get_controller=lambda: controller)
    for topic, payload in [
        ("mode", "now"),
        ("planner_enabled", "ON"),
        ("planner_target_value", "70"),
        ("planner_departure_time", "07:30"),
        ("max_current_a", "10"),
        ("min_current_a", "8"),
        ("limit_soc_pct", "85"),
        ("min_soc_pct", "20"),
        ("limit_energy_kwh", "25"),
        ("active_vehicle", "guest"),
        ("phases", "1"),
        ("battery_boost", "ON"),
        ("battery_level_pct", "45.5"),
        ("battery_level_pct", "101"),
        ("battery_level_pct", "nan"),
    ]:
        await bridge._handle_command(topic, payload)
    controller.set_vehicle_soc.assert_awaited_once_with(45.5)
    controller.set_mode.assert_awaited_once_with(ChargeMode.NOW)
    controller.set_active_vehicle.assert_awaited_once_with("guest")
    controller.update_planner.assert_any_await(target_value=70.0)
    controller.update_planner.assert_any_await(departure_time="07:30")
    assert controller.update_planner.await_count == 3
    controller.update_vehicle_limits.assert_any_await(min_current_a=8)
    controller.update_vehicle_limits.assert_any_await(limit_soc_pct=85)
    controller.update_vehicle_limits.assert_any_await(min_soc_pct=20)
    controller.update_vehicle_limits.assert_any_await(limit_energy_kwh=25.0)
    controller.update_vehicle_limits.assert_any_await(phases_configured=1)
    assert controller.update_settings.await_args_list[0].args[0].charger.max_current_a == 10
    assert controller.update_settings.await_args_list[1].args[0].battery.boost_active is True


def test_reported_version_matches_pyproject() -> None:
    import tomllib
    from pathlib import Path

    from app.main import create_app

    expected = tomllib.loads((Path(__file__).parents[1] / "pyproject.toml").read_text())["project"]["version"]
    device = build_discovery_payloads(AppSettings())[0][1]["device"]
    assert device["sw_version"] == expected
    assert create_app(enable_ocpp=False).version == expected
