"""Derive alerts from a completed controller tick without changing its decisions."""

from datetime import timedelta

from app.core.models import (
    ActiveAlert,
    AppSettings,
    ChargeMode,
    ChargerDriverType,
    ChargerHardwareStatus,
    ControlState,
    LiveSnapshot,
    LoadManagementHint,
    PauseReason,
    PlannerTargetType,
)


def load_management_hint(
    snap: LiveSnapshot, settings: AppSettings, previous: LiveSnapshot | None, efficiency: float,
) -> LoadManagementHint | None:
    """Explain local OCPP limits and optional grid measurements. Never set charger limits here."""
    t, car = snap.telemetry, snap.charger
    target, actual = snap.target_current_a, car.measured_current_a
    if (
        settings.charger.driver != ChargerDriverType.OCPP or snap.shadow_mode
        or snap.control_state != ControlState.CHARGING or not car.connected
        or not car.vehicle_plugged or not car.status_known or car.meter_stale or car.current_mismatch
        or target <= 0 or target != car.acknowledged_current_a or target != car.requested_current_a
    ):
        return None

    waiting = car.status == ChargerHardwareStatus.SUSPENDED_EVSE and car.power_w == 0
    if waiting and car.pause_reason:
        if car.pause_reason == PauseReason.OTHER:
            return None
        return LoadManagementHint(
            source="ocpp", reason=car.pause_reason, waiting=True,
            since=snap.timestamp - timedelta(seconds=car.waiting_for_power_s or 0),
        )

    if car.last_meter_at is None or actual is None or actual < 0:
        return None
    age = (snap.timestamp - car.last_meter_at).total_seconds()
    if not -5 <= age <= max(30, 3 * settings.charger.ocpp_meter_interval_s):
        return None
    if waiting:
        if actual != 0:
            return None
    elif (car.status != ChargerHardwareStatus.CHARGING or car.power_w <= 0
          or actual <= 0 or target - actual < 1):
        return None

    # Whole-house measurements include the EV already. Compare the busiest
    # phase to the configured reference limit without adding the EV twice.
    limit = settings.home_assistant.grid_phase_limit_a
    fresh = {s.key for s in t.sensor_health if s.status == "fresh"}
    currents = [value for value in (t.grid_currents_a or ()) if value is not None]
    phase = headroom = None
    if (limit and t.ha_connected and t.grid_power_w >= 0 and len(currents) == 3
            and car.active_phases == 3 and settings.charger.phases_configured != 1
            and {"grid_l1", "grid_l2", "grid_l3"} <= fresh):
        peak = max(currents)
        margin = max(0, limit - peak)
        if (margin < settings.charger.min_current_a if waiting else margin <= 1):
            phase, headroom = currents.index(peak) + 1, round(margin, 2)

    # A reduced offer is evidence of a lower station limit, not of its cause.
    offer = car.reported_offer_a
    if phase is None and (waiting or offer is None or not 0 < offer <= target - 1 or actual > offer + 1):
        return None
    prior = previous.load_management if previous else None
    since = snap.timestamp
    if (prior and prior.waiting == waiting and prior.limit_a == (limit if phase else None)
            and previous.charger.transaction_id == car.transaction_id
            and previous.target_current_a == target
            and timedelta(0) <= snap.timestamp - previous.timestamp <= timedelta(seconds=60)):
        since = prior.since
    remaining = None
    if (not waiting and snap.mode == ChargeMode.SMART and snap.plan
            and snap.plan.target_kwh_remaining > 0 and not snap.plan.preconditioning_active):
        remaining = round(snap.plan.target_kwh_remaining * 3_600_000 / (car.power_w * efficiency))
    return LoadManagementHint(
        source="phases" if phase else "offer", phase=phase, limit_a=limit if phase else None, headroom_a=headroom,
        waiting=waiting, since=since, remaining_s=remaining,
    )


def plan_on_track(snap: LiveSnapshot, settings: AppSettings) -> bool:
    """Only show a readiness estimate for a confirmed live Smart schedule."""
    plan, car = snap.plan, snap.charger
    if (
        not plan or not plan.departure_at or not plan.estimated_finish_at
        or not snap.timestamp < plan.estimated_finish_at <= plan.departure_at
        or plan.deadline_warning or snap.mode != ChargeMode.SMART or snap.temporary
        or snap.shadow_mode or settings.charger.driver == ChargerDriverType.MOCK
        or snap.access not in ("open", "approved") or snap.load_management
        or not car.connected or not car.vehicle_plugged or not car.status_known or car.meter_stale
        or (snap.power_estimate and snap.power_estimate.schedule_risk)
        or any(a.severity == "error" or a.code.startswith("departure_") for a in snap.alerts)
    ):
        return False
    car_limit = snap.telemetry.vehicle_target_soc_pct
    if plan.target_type == PlannerTargetType.SOC and car_limit is not None and car_limit < plan.target_value:
        return False
    if snap.telemetry.vehicle_soc_pct is None and settings.smart.limit_energy_kwh > 0:
        delivered = snap.active_session.total_kwh if snap.active_session else 0
        if delivered + plan.grid_kwh + plan.expected_solar_kwh > settings.smart.limit_energy_kwh + 0.01:
            return False
    if snap.control_state == ControlState.CHARGING:
        return car.power_w > 0
    return snap.control_state == ControlState.CONNECTED_STANDBY and snap.reason_code == "standby_smart_plan"


def departure_risk(snap: LiveSnapshot) -> str | None:
    plan = snap.plan
    if (
        not plan or not plan.departure_at or snap.temporary or snap.shadow_mode
        or snap.mode not in (ChargeMode.SMART, ChargeMode.OFF)
        or (plan.target_kwh_remaining <= 0 and not plan.deadline_warning)
    ):
        return None
    latest = plan.latest_start or plan.departure_at - timedelta(minutes=30)
    near = latest <= snap.timestamp + timedelta(minutes=30)
    car = snap.charger
    if snap.mode == ChargeMode.OFF:
        return "departure_off" if near else None
    if not car.connected or not car.status_known or snap.control_state == ControlState.FAULT:
        return None
    if not car.vehicle_plugged:
        return "departure_unplugged" if near and car.status == ChargerHardwareStatus.AVAILABLE else None
    if (plan.target_type == PlannerTargetType.SOC
            and snap.telemetry.vehicle_target_soc_pct is not None
            and snap.telemetry.vehicle_target_soc_pct < plan.target_value):
        return "departure_limit"
    hint = snap.load_management
    if hint:
        if hint.waiting and near and (car.waiting_for_power_s or 0) >= 180:
            return "departure_load"
        if (hint.remaining_s and snap.timestamp - hint.since >= timedelta(minutes=3)
                and snap.timestamp + timedelta(seconds=hint.remaining_s) > (plan.charge_by or plan.departure_at)):
            return "departure_load"
    elif snap.target_current_a > 0 and (car.waiting_for_power_s or 0) >= 180 and car.power_w == 0:
        return "charger_waiting"
    if plan.deadline_warning:
        # The shortfall may only come from assuming an empty battery.
        assumed = plan.target_type == PlannerTargetType.SOC and snap.telemetry.vehicle_soc_source == "assumed"
        return "departure_soc" if assumed else "deadline_warning"
    if near and snap.power_estimate and snap.power_estimate.schedule_risk:
        return "departure_power"
    return None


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

    if snap.access in ("locked", "pending") and snap.charger.power_w > 100:
        add("locked_power", error=True)
    ha_down = settings.home_assistant.enabled and not snap.telemetry.ha_connected
    if snap.control_state == ControlState.FAULT and snap.reason_code != "sensor_stale":
        add(snap.reason_code, error=True)
    if (
        not snap.shadow_mode and not snap.load_management and snap.target_current_a > 0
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
    risk = departure_risk(snap)
    if risk and snap.control_state != ControlState.FAULT:
        add(risk)
    return list(alerts.values())
