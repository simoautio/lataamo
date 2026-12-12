from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel

from app.core.models import ChargeMode, LiveSnapshot, PlannerTargetType

router = APIRouter(prefix="/api", tags=["status"])


class ModeUpdateRequest(BaseModel):
    mode: ChargeMode


class PlannerUpdateRequest(BaseModel):
    planner_enabled: bool | None = None
    planner_target_type: PlannerTargetType | None = None
    planner_target_value: float | None = None
    planner_departure_time: str | None = None
    price_threshold_enabled: bool | None = None
    price_threshold_c: float | None = None
    solar_forecast_enabled: bool | None = None


class MockSimUpdateRequest(BaseModel):
    plugged: bool | None = None
    soc_pct: float | None = None
    solar_w: float | None = None
    house_base_w: float | None = None
    sauna_spike_w: float | None = None


@router.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/status", response_model=LiveSnapshot)
async def get_status(request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    if controller.last_snapshot is None:
        return await controller.run_once()
    return controller.last_snapshot


@router.post("/mode", response_model=LiveSnapshot)
async def set_mode(body: ModeUpdateRequest, request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    await controller.set_mode(body.mode)
    return await controller.run_once()


@router.post("/planner", response_model=LiveSnapshot)
async def update_planner(body: PlannerUpdateRequest, request: Request) -> LiveSnapshot:
    controller = request.app.state.controller
    await controller.update_planner(
        planner_enabled=body.planner_enabled,
        target_type=body.planner_target_type,
        target_value=body.planner_target_value,
        departure_time=body.planner_departure_time,
        price_threshold_enabled=body.price_threshold_enabled,
        price_threshold_c=body.price_threshold_c,
        solar_forecast_enabled=body.solar_forecast_enabled,
    )
    return await controller.run_once()


@router.post("/simulator", response_model=LiveSnapshot)
async def update_simulator(body: MockSimUpdateRequest, request: Request) -> LiveSnapshot:
    """Adjust built-in mock charger / house environment (handy for testing before Wallbox setup)."""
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
    return await controller.run_once()


@router.get("/events")
async def list_events(request: Request, limit: int = 50) -> list[dict]:
    repo = request.app.state.controller.repo
    events = await repo.list_control_events(limit=min(limit, 200))
    return [e.model_dump(mode="json") for e in events]
