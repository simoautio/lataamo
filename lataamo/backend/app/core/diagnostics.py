"""Derive alerts from a completed controller tick without changing its decisions."""

from app.core.models import (
    ActiveAlert,
    AppSettings,
    ChargeMode,
    ChargerDriverType,
    ControlState,
    LiveSnapshot,
)


def active_alerts(
    snap: LiveSnapshot, settings: AppSettings, previous: LiveSnapshot | None
) -> list[ActiveAlert]:
    previous_times = {a.code: a.since for a in previous.alerts} if previous else {}
    alerts: dict[str, ActiveAlert] = {}

    def add(code: str, *, error: bool = False) -> None:
        alerts.setdefault(code, ActiveAlert(
            code=code, severity="error" if error else "warning",
            since=previous_times.get(code, snap.timestamp),
        ))

    ha_down = settings.home_assistant.enabled and not snap.telemetry.ha_connected
    if snap.control_state == ControlState.FAULT and snap.reason_code != "sensor_stale":
        add(snap.reason_code, error=True)
    if (
        not snap.shadow_mode and snap.target_current_a > 0
        and (snap.charger.waiting_for_power_s or 0) >= 180 and snap.charger.power_w == 0
    ):
        add("charger_waiting")
    if not snap.charger.connected:
        if settings.charger.driver == ChargerDriverType.OCPP:
            add("ocpp_offline", error=True)
        elif not ha_down:
            add("charger_offline", error=True)
    if ha_down:
        # A single connection loss can invalidate every HA sensor at once.
        add("ha_offline", error=True)
    else:
        if snap.reason_code == "sensor_stale":
            add("sensor_stale", error=True)
        for sensor in snap.telemetry.sensor_health:
            if sensor.status == "fresh":
                continue
            # Some inverters stop reporting at zero. Keep the age visible in
            # diagnostics without turning a quiet period into a charging alert.
            if sensor.key == "solar" and sensor.status == "stale" and snap.telemetry.solar_power_w == 0:
                continue
            if sensor.key == "grid_export" and snap.telemetry.grid_import_only:
                add("grid_export_sensor")
            elif sensor.key in ("grid", "grid_import", "grid_export"):
                add("sensor_stale", error=True)
            elif sensor.key != "vehicle_soc" or snap.reason_code != "plan_blocked":
                add(f"{sensor.key}_sensor")
    if snap.current_price is None and not (ha_down and settings.tariff.price_source == "home_assistant"):
        add("price_missing")
    if settings.mqtt.enabled and not snap.mqtt_connected:
        add("mqtt_offline")
    if (
        snap.mode == ChargeMode.SMART and snap.charger.vehicle_plugged
        and snap.plan and snap.plan.deadline_warning and snap.control_state != ControlState.FAULT
    ):
        add("deadline_warning")
    return list(alerts.values())
