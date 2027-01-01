from __future__ import annotations

import asyncio
import re
from datetime import datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.api.access import restricted, visible_snapshot
from app.api.routes_settings import dashboard_settings
from app.core.log_buffer import memory_log_handler
from app.core.models import (
    ChargeMode,
    ChargingWindow,
    LiveSnapshot,
    PlannerTargetType,
    PlanPreview,
    PlanStrategy,
    RepeatingPlan,
    TemporaryAction,
)
from app.core.planner import floor_to_slot
from app.core.replay import replay
from app.core.report import MAX_LOG_LINES, history_lines
from app.integrations.mqtt_bridge import build_discovery_payloads, build_state_payload

router = APIRouter(prefix="/api", tags=["status"])


class AccessPolicyRequest(BaseModel):
    enabled: bool


class AccessRequest(BaseModel):
    action: Literal["allow", "lock"]
    connection_id: str | None = None


class TemporaryRequest(BaseModel):
    action: TemporaryAction


class ScheduleRequest(BaseModel):
    previous: list[ChargingWindow] | None = Field(default=None, max_length=28)
    windows: list[ChargingWindow] = Field(max_length=28)


class ModeUpdateRequest(BaseModel):
    mode: ChargeMode


class VehicleSelectRequest(BaseModel):
    vehicle_id: str


class VehicleLimitsRequest(BaseModel):
    limit_soc_pct: int | None = None
    min_soc_pct: int | None = None
    limit_energy_kwh: float | None = None
    max_current_a: int | None = None
    min_current_a: int | None = None
    phases_configured: Literal[0, 1, 3] | None = None


class BatteryBoostRequest(BaseModel):
    boost_active: bool | None = None
    priority_soc_pct: int | None = None
    buffer_soc_pct: int | None = None
    buffer_start_soc_pct: int | None = None
    boost_min_soc_pct: int | None = None
    grid_charge_lock: bool | None = None


class PlannerUpdateRequest(BaseModel):
    activate_smart: bool = False
    expected_revision: str | None = None
    planner_auto_margin: bool | None = None
    planner_enabled: bool | None = None
    planner_target_type: PlannerTargetType | None = None
    planner_target_value: float | None = None
    planner_departure_time: str | None = None
    planner_strategy: PlanStrategy | None = None
    planner_precondition_min: int | None = None
    planner_departure_margin_min: int | None = Field(default=None, ge=0, le=120)
    repeating_plans: list[RepeatingPlan] | None = None
    solar_forecast_enabled: bool | None = None
    guest_plan_enabled: bool | None = None
    guest_hours: float | None = Field(default=None, ge=0.5, le=24.0)
    guest_departure_time: str | None = None


class VehicleSocRequest(BaseModel):
    soc_pct: float | None = Field(ge=0, le=100)


class PlannerPreviewRequest(BaseModel):
    auto_margin: bool | None = None
    target_type: PlannerTargetType = PlannerTargetType.SOC
    target_value: float = 80.0
    departure_time: str = "07:00"
    strategy: PlanStrategy = PlanStrategy.CHEAPEST
    precondition_min: int | None = None
    departure_margin_min: int | None = Field(default=None, ge=0, le=120)
    solar_forecast_enabled: bool | None = None


class MockSimUpdateRequest(BaseModel):
    plugged: bool | None = None
    soc_pct: float | None = None
    solar_w: float | None = None
    house_base_w: float | None = None
    sauna_spike_w: float | None = None


@router.get("/replay")
async def historical_replay(request: Request, days: int = Query(7, ge=1, le=28)) -> dict:
    controller = request.app.state.controller
    now = controller.clock.now()
    rows = await controller.repo.site_history(now - timedelta(days=days), replay=True)
    rows = [row for row in rows if row[0] < floor_to_slot(now)]
    return {"runs": await asyncio.to_thread(replay, rows, controller.settings.model_copy(deep=True))}


@router.get("/health")
async def health(request: Request) -> JSONResponse:
    # Healthy means the control loop is still ticking, not just that HTTP answers.
    controller = request.app.state.controller
    snap = controller.last_snapshot
    age_s = (controller.clock.now() - snap.timestamp).total_seconds() if snap else None
    limit_s = max(60.0, 5 * controller.settings.control.tick_interval_s)
    if age_s is None or age_s > limit_s:
        return JSONResponse({"status": "stalled", "age_s": age_s}, status_code=503)
    return JSONResponse({"status": "ok"})


@router.get("/dashboard")
async def dashboard(request: Request) -> dict:
    return {**dashboard_settings(request), "settings_revision": request.app.state.controller.settings_revision}


@router.get("/status", response_model=LiveSnapshot)
async def get_status(request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    if controller.last_snapshot is None:
        return visible_snapshot(request, await controller.run_once())
    return visible_snapshot(request, controller.last_snapshot)


@router.get("/home-assistant")
async def home_assistant(request: Request) -> dict:
    """Share the same entity descriptions and values with both HA transports."""
    snapshot = await get_status(request)
    settings = request.app.state.controller.settings
    fields = {"name", "icon", "device_class", "state_class", "unit_of_measurement",
              "options", "min", "max", "step", "mode", "pattern"}
    entities = {}
    for topic, config in build_discovery_payloads(settings):
        _, platform, _, key, _ = topic.rsplit("/", 4)
        entities[key] = {"platform": platform, **{k: config[k] for k in fields if k in config}}
    entities["charging_access"] = {"platform": "lock", "name": "Charging access"}
    state = build_state_payload(snapshot, settings)
    state["charging_access"] = snapshot.access
    # Keep HA recorder attributes small and stable. Never include the slot
    # maps, measurement history or the timestamp of every controller tick.
    plan = snapshot.plan
    age = (request.app.state.controller.clock.now() - snapshot.timestamp).total_seconds()
    stale = age > max(30, 3 * settings.control.tick_interval_s)
    summary = {
        "stale": stale,
        "on_track": snapshot.plan_on_track and not stale,
        "time_zone": settings.site.timezone,
        "simulated": snapshot.charger.protocol_version == "mock",
        "shadow": snapshot.shadow_mode,
        "guest": settings.smart.active_vehicle_id == "guest",
        "has_grid_meter": bool(settings.home_assistant.grid_entities),
        "meter_stale": snapshot.charger.meter_stale,
        "limited": bool(snapshot.load_management),
        "reason": snapshot.reason_code,
        # Set when the level can be entered by hand.
        "battery_source": snapshot.telemetry.vehicle_soc_source if state["battery_level_editable"] else None,
    }
    if plan and plan.departure_at:
        summary.update(plan.model_dump(mode="json", include={
            "departure_at", "estimated_finish_at", "target_type", "target_value",
            "routine_changed", "deadline_warning", "strategy", "configured_power_kw",
        }))
        car_limit = snapshot.telemetry.vehicle_target_soc_pct
        summary.update(
            routine=bool(plan.source_plan_id),
            estimated_cost=round(plan.estimated_cost, 2),
            estimated_savings=round(plan.estimated_savings, 2),
            schedule_risk=bool(snapshot.power_estimate and snapshot.power_estimate.schedule_risk),
            limit_conflict=plan.target_type == PlannerTargetType.SOC and car_limit is not None
            and car_limit < plan.target_value,
            slowed=plan.recent_power_kw is not None,
        )
    return {"version": request.app.version, "language": settings.site.language,
            "entities": entities, "state": state, "plan": summary,
            "connection_id": snapshot.connection_id}


@router.post("/access/settings", response_model=LiveSnapshot)
async def set_access_policy(body: AccessPolicyRequest, request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    await controller.configure_access(body.enabled)
    return await controller.run_once()


@router.post("/access", response_model=LiveSnapshot)
async def set_access(body: AccessRequest, request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    await controller.set_access(body.action, body.connection_id)
    return visible_snapshot(request, await controller.run_once())


@router.put("/schedule", response_model=LiveSnapshot)
async def set_schedule(body: ScheduleRequest, request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    await controller.set_schedule(body.windows, body.previous)
    return visible_snapshot(request, await controller.run_once())


@router.post("/temporary", response_model=LiveSnapshot)
async def set_temporary(body: TemporaryRequest, request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    await controller.set_temporary(body.action)
    return visible_snapshot(request, await controller.run_once())


@router.post("/mode", response_model=LiveSnapshot)
async def set_mode(body: ModeUpdateRequest, request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    await controller.set_mode(body.mode)
    return visible_snapshot(request, await controller.run_once())


@router.post("/vehicle/select", response_model=LiveSnapshot)
async def select_vehicle(body: VehicleSelectRequest, request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    await controller.set_active_vehicle(body.vehicle_id)
    return visible_snapshot(request, await controller.run_once())


@router.patch("/vehicle/limits", response_model=LiveSnapshot)
async def patch_vehicle_limits(body: VehicleLimitsRequest, request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    if restricted(request) and body.model_fields_set - {"limit_soc_pct", "limit_energy_kwh"}:
        raise HTTPException(403, "Administrator access required")
    await controller.update_vehicle_limits(
        limit_soc_pct=body.limit_soc_pct,
        min_soc_pct=body.min_soc_pct,
        limit_energy_kwh=body.limit_energy_kwh,
        max_current_a=body.max_current_a,
        min_current_a=body.min_current_a,
        phases_configured=body.phases_configured,
    )
    return visible_snapshot(request, await controller.run_once())


@router.post("/vehicle/soc", response_model=LiveSnapshot)
async def set_vehicle_soc(body: VehicleSocRequest, request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    await controller.set_vehicle_soc(body.soc_pct)
    return visible_snapshot(request, await controller.run_once())


@router.post("/battery/settings", response_model=LiveSnapshot)
async def update_battery_settings(body: BatteryBoostRequest, request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    updated = controller.settings.model_copy(deep=True)
    if body.boost_active is not None:
        updated.battery.boost_active = body.boost_active
    if body.priority_soc_pct is not None:
        updated.battery.priority_soc_pct = max(0, min(100, body.priority_soc_pct))
    if body.buffer_soc_pct is not None:
        updated.battery.buffer_soc_pct = max(0, min(100, body.buffer_soc_pct))
    if body.buffer_start_soc_pct is not None:
        updated.battery.buffer_start_soc_pct = max(0, min(100, body.buffer_start_soc_pct))
    if body.boost_min_soc_pct is not None:
        updated.battery.boost_min_soc_pct = max(5, min(90, body.boost_min_soc_pct))
    if body.grid_charge_lock is not None:
        updated.battery.grid_charge_lock = body.grid_charge_lock
    await controller.update_settings(updated)
    return visible_snapshot(request, await controller.run_once())


@router.post("/planner", response_model=LiveSnapshot)
async def update_planner(body: PlannerUpdateRequest, request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    await controller.update_planner(
        planner_enabled=body.planner_enabled,
        auto_margin=body.planner_auto_margin,
        activate_smart=body.activate_smart,
        expected_revision=body.expected_revision,
        target_type=body.planner_target_type,
        target_value=body.planner_target_value,
        departure_time=body.planner_departure_time,
        strategy=body.planner_strategy,
        precondition_min=body.planner_precondition_min,
        departure_margin_min=body.planner_departure_margin_min,
        repeating_plans=body.repeating_plans,
        solar_forecast_enabled=body.solar_forecast_enabled,
        guest_plan_enabled=body.guest_plan_enabled,
        guest_hours=body.guest_hours,
        guest_departure_time=body.guest_departure_time,
    )
    return visible_snapshot(request, await controller.run_once())


@router.post("/planner/preview", response_model=PlanPreview)
async def preview_planner(body: PlannerPreviewRequest, request: Request) -> PlanPreview:
    controller = request.app.state.controller
    return controller.preview_plan(
        target_type=body.target_type,
        target_value=body.target_value,
        departure_time=body.departure_time,
        strategy=body.strategy,
        solar_forecast_enabled=body.solar_forecast_enabled,
        precondition_min=body.precondition_min,
        departure_margin_min=body.departure_margin_min,
        auto_margin=body.auto_margin,
    )


@router.post("/simulator", response_model=LiveSnapshot)
async def update_simulator(body: MockSimUpdateRequest, request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    mock = controller.mock_driver
    if body.plugged is not None:
        mock.set_plugged(body.plugged)
    if body.soc_pct is not None:
        mock.set_soc(body.soc_pct)
    mock.set_environment(
        solar_w=body.solar_w,
        house_base_w=body.house_base_w,
        sauna_spike_w=body.sauna_spike_w,
    )
    return visible_snapshot(request, await controller.run_once())


@router.get("/events")
async def list_events(request: Request, limit: int = Query(50, ge=1, le=200)) -> list[dict]:
    repo = request.app.state.controller.repo
    events = await repo.list_control_events(limit=limit)
    return [e.model_dump(mode="json") for e in events]


@router.get("/logs")
async def get_logs(category: str = "all", limit: int = Query(150, ge=1, le=2000)) -> dict:
    return {"entries": memory_log_handler.list_entries(category=category, limit=limit)}


@router.get("/diagnostics/report")
async def diagnostics_report(request: Request) -> dict:
    """One plain-text report with everything needed to debug a charger, for pasting into a bug report."""
    controller = request.app.state.controller
    settings = controller.settings
    snap = controller.last_snapshot
    now = controller.clock.now()
    tz = ZoneInfo(settings.site.timezone)

    def local(stamp: str) -> str:
        return datetime.fromisoformat(stamp).astimezone(tz).strftime("%a %H:%M:%S")

    fixed = f"{settings.tariff.fixed_price_day_c}/{settings.tariff.fixed_price_night_c} c"
    average = snap.current_price.month_average_c_kwh if snap and snap.current_price else None
    price_desc = (
        f"nordpool ({settings.tariff.nordpool_area})"
        if settings.tariff.price_source == "nordpool"
        else f"fixed ({fixed})"
        if settings.tariff.price_source == "fixed"
        else f"consumption effect ({settings.tariff.nordpool_area}, {fixed}, month average {average} c)"
        if settings.tariff.price_source == "consumption_effect"
        else f"ha ({settings.home_assistant.price_entity or 'none'})"
    )
    lines = [
        f"Lataamo {request.app.version} · {now.astimezone(tz).isoformat(timespec='seconds')}"
        f" · all times {settings.site.timezone}",
        f"Driver: {settings.charger.driver.value} · charge point id: {settings.charger.ocpp_charge_point_id}"
        f" · protocol: {settings.charger.ocpp_protocol} · pause: {settings.charger.ocpp_pause_strategy.value}"
        f" · auto start: {settings.charger.ocpp_auto_start} · shadow mode: {settings.smart.shadow_mode}"
        f" · prices: {price_desc}",
    ]
    diag: dict = {}
    if snap:
        diag = dict(snap.ocpp_diagnostics)
        charger = snap.charger
        vehicle = settings.get_active_vehicle()
        min_a, max_a = settings.current_limits_a()
        plugged = charger.vehicle_plugged if charger.status_known else "unknown"
        status = charger.status if charger.status_known else "unknown"
        lines.append(
            f"Mode: {snap.mode.value} · control: {snap.control_state.value} · reason: {snap.reason_code}"
            f" · target {snap.target_current_a} A · plugged: {plugged}"
            f" · charger status: {status}"
        )
        offer = charger.reported_offer_a if settings.charger.driver == "ocpp" else charger.offered_current_a
        lines += [
            "", "== Charging diagnostics ==",
            f"Current range: {min_a}–{max_a} A · charger {settings.charger.min_current_a}–{settings.charger.max_current_a} A"
            f" · vehicle min/max (A): {vehicle.min_current_a}/{vehicle.max_current_a}",
            f"Connected: {charger.connected} · last heartbeat: {charger.last_heartbeat_at}"
            f" · last meter: {charger.last_meter_at}",
            f"Current (A): requested {charger.requested_current_a} · acknowledged {charger.acknowledged_current_a}"
            f" · offered {offer} · measured {charger.measured_current_a}",
            f"Power: {charger.power_w} W · phases: {charger.active_phases}",
            f"Active alerts: {len(snap.alerts)}",
        ]
        if snap.telemetry.grid_currents_a:
            lines.append(f"Grid L1/L2/L3 (A): {snap.telemetry.grid_currents_a}"
                         f" · phase limit (A): {settings.home_assistant.grid_phase_limit_a}")
        if hint := snap.load_management:
            if hint.reason:
                lines.append(f"Reported load management: {hint.reason.value} · source {hint.source}")
            elif hint.source == "offer":
                lines.append("OCPP current offer below request · cause unknown")
            else:
                lines.append(f"Possible load management on L{hint.phase} · margin {hint.headroom_a} A"
                             f" · since {hint.since.isoformat()}")
        if snap.plan:
            plan = snap.plan
            lines.append(
                f"Plan: {plan.strategy.value} · remaining {plan.target_kwh_remaining} kWh"
                f" · planned {plan.amps_by_slot.get(floor_to_slot(snap.timestamp), 0)} A"
                f" · planning power (kW): {round(plan.planning_power_kw, 2) if plan.planning_power_kw else None}"
                f" · recent adjustment (kW): {plan.recent_power_kw}"
            )
        lines.extend(f"{a.severity} {a.code} since {a.since.isoformat()}" for a in snap.alerts)
        lines.extend(
            f"{s.key}: {s.status} · age (s): {s.age_s} · limit (s): {s.limit_s}"
            + (f" · issue: {s.issue}" if s.issue else "")
            for s in snap.telemetry.sensor_health
        )
    lines += await history_lines(controller)
    ocpp_log = diag.pop("logs", [])
    lines += ["", "== OCPP state =="]
    lines += [f"{k}: {v}" for k, v in diag.items() if v is not None]
    lines += ["", "== OCPP messages (oldest first) =="]
    lines += [
        f"{local(e['timestamp'])} [{e['direction'].upper()}] {e['action']} {e['summary']}"
        for e in reversed(ocpp_log)
    ]
    # The session tables above already hold the periodic status lines. Keep the report short enough to paste.
    entries = [e for e in memory_log_handler.list_entries(limit=2000) if not e["message"].startswith("Status: ")]
    lines += ["", f"== Application log, latest {min(len(entries), MAX_LOG_LINES)} of {len(entries)} lines (oldest first) =="]
    lines += [
        f"{local(e['timestamp'])} [{e['category'].upper()}] {e['level']} {e['message']}"
        for e in reversed(entries[:MAX_LOG_LINES])
    ]
    # Stored explanations and driver fields use UTC. Convert them so every time in the report compares directly.
    text = re.sub(
        r"\b\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:\+00:00|Z)(?!\d)",
        lambda m: local(m[0]), "\n".join(lines[1:]),
    )
    return {"text": f"{lines[0]}\n{text}"}
