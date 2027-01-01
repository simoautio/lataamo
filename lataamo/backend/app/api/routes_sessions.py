from __future__ import annotations

import csv
import io

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel

from app.api.access import restricted
from app.db.repository import session_period_start

router = APIRouter(prefix="/api/sessions", tags=["sessions"])


class SessionPatchRequest(BaseModel):
    vehicle_id: str | None = None
    vehicle_name: str | None = None
    odometer_km: float | None = None
    notes: str | None = None


@router.get("")
async def list_sessions(
    request: Request,
    period: str = "all",
    vehicle_id: str | None = None,
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
) -> dict:
    controller = request.app.state.controller
    repo = controller.repo
    now = controller.clock.now()

    since = session_period_start(period, now, controller.settings.site.timezone)

    veh_filter = vehicle_id if vehicle_id and vehicle_id != "all" else None
    sessions = await repo.list_sessions(
        limit=limit, offset=offset, since_utc=since, vehicle_id=veh_filter
    )
    stats = await repo.get_lifetime_stats(since_utc=since, vehicle_id=veh_filter)
    tz = controller.settings.site.timezone
    savings_periods = await repo.get_savings_periods(now, tz)
    chart_series = await repo.get_session_chart_series(
        period=period,
        vehicle_id=veh_filter,
        now_utc=now,
        tz=tz,
    )
    return {
        "stats": stats,
        "by_vehicle": await repo.vehicle_costs(since, veh_filter),
        "savings_periods": savings_periods,
        "chart_series": chart_series,
        "sessions": [s.model_dump(mode="json") for s in sessions],
    }


@router.patch("/{session_id}")
async def patch_session(
    session_id: int, body: SessionPatchRequest, request: Request
) -> dict:
    controller = request.app.state.controller
    vehicle_name = body.vehicle_name
    if body.vehicle_id and not vehicle_name:
        for v in controller.settings.vehicles:
            if v.id == body.vehicle_id:
                vehicle_name = v.name
                break
    updated = await controller.repo.update_session_metadata(
        session_id=session_id,
        vehicle_id=body.vehicle_id,
        vehicle_name=vehicle_name,
        odometer_km=body.odometer_km,
        notes=body.notes,
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Session not found")
    return updated.model_dump(mode="json")


@router.delete("/{session_id}")
async def delete_session(session_id: int, request: Request) -> dict:
    controller = request.app.state.controller
    deleted = await controller.repo.delete_session(session_id)
    if not deleted:
        raise HTTPException(
            status_code=404,
            detail="Session not found or currently active",
        )
    controller._savings_cached_at = None
    return {"deleted": True, "id": session_id}


@router.get("/export.csv")
async def export_sessions_csv(
    request: Request,
    period: str = "all",
    vehicle_id: str | None = None,
) -> Response:
    controller = request.app.state.controller
    since = session_period_start(period, controller.clock.now(), controller.settings.site.timezone)
    safe_period = period if since else "all"

    veh_filter = vehicle_id if vehicle_id and vehicle_id != "all" else None
    sessions = await controller.repo.list_sessions(
        limit=5000, since_utc=since, vehicle_id=veh_filter
    )

    buf = io.StringIO()
    # UTF-8 BOM for seamless Excel opening in Finland/EU
    buf.write("\ufeff")
    writer = csv.writer(buf)
    writer.writerow(
        [
            "ID",
            "Started (UTC)",
            "Ended (UTC)",
            "Status",
            "Vehicle",
            "Mode",
            "Total kWh",
            "Solar kWh",
            "Grid kWh",
            "Solar %",
            "Total Cost (EUR)",
            "Avg Price (c/kWh)",
            "Baseline Cost (EUR)",
            "Estimated Savings (EUR)",
            "Start SoC %",
            "End SoC %",
            "Odometer km",
            "Notes",
        ]
    )
    for s in sessions:
        writer.writerow(
            [
                s.id,
                s.started_at.isoformat(),
                s.ended_at.isoformat() if s.ended_at else "",
                s.status,
                s.vehicle_name or s.vehicle_id or "",
                s.mode_at_start,
                f"{s.total_kwh:.3f}",
                f"{s.solar_kwh:.3f}",
                f"{s.grid_kwh:.3f}",
                f"{s.solar_share_pct:.1f}",
                f"{s.total_cost:.3f}",
                f"{s.avg_price_c_kwh:.2f}",
                f"{s.baseline_immediate_cost:.3f}",
                f"{s.estimated_savings:.3f}",
                "" if s.start_soc_pct is None else f"{s.start_soc_pct:.0f}",
                "" if s.end_soc_pct is None else f"{s.end_soc_pct:.0f}",
                "" if s.odometer_km is None else f"{s.odometer_km:.0f}",
                s.notes,
            ]
        )

    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="lataamo-sessions-{safe_period}.csv"'},
    )


@router.get("/{session_id}/samples")
async def get_session_samples(session_id: int, request: Request) -> list[dict]:
    repo = request.app.state.controller.repo
    return await repo.get_session_samples(session_id)


@router.get("/{session_id}/history")
async def get_session_history(session_id: int, request: Request) -> dict:
    """Measured power, conditions and events for one session."""
    controller = request.app.state.controller
    session = await controller.repo.get_session(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Session not found")
    events = await controller.repo.control_events_between(
        session.started_at, session.ended_at or controller.clock.now()
    )
    # Settings can name devices and tags can name people. Other household members only see what charging did.
    hidden = {"settings_changed", "started", "charging_access"} if restricted(request) else set()
    return {
        "points": await controller.repo.get_session_points(session_id),
        "events": [e.model_dump(mode="json") for e in events if e.event_type not in hidden],
    }
