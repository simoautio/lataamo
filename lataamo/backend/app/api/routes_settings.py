from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel

from app.core.models import AppSettings

router = APIRouter(prefix="/api/settings", tags=["settings"])


class ValidateHARequest(BaseModel):
    url: str
    token: str
    entities: dict[str, str]


class HaCredentialsRequest(BaseModel):
    url: str | None = None
    token: str | None = None


class OcppCommandRequest(BaseModel):
    action: str


@router.get("", response_model=AppSettings)
async def get_settings(request: Request) -> AppSettings:
    return request.app.state.controller.settings


@router.put("", response_model=AppSettings)
async def put_settings(body: AppSettings, request: Request) -> AppSettings:
    controller = request.app.state.controller
    return await controller.update_settings(body)


@router.post("/validate-ha")
async def validate_ha(body: ValidateHARequest, request: Request) -> dict:
    ha_client = request.app.state.controller.ha_client
    return await ha_client.validate_connection_and_entities(
        url=body.url, token=body.token, entities=body.entities
    )


@router.post("/ha/entities")
async def list_ha_entities(body: HaCredentialsRequest, request: Request) -> dict:
    ha_client = request.app.state.controller.ha_client
    entities = await ha_client.list_all_entities(url=body.url, token=body.token)
    return {"entities": entities}


@router.post("/ha/autodetect")
async def autodetect_ha_entities(body: HaCredentialsRequest, request: Request) -> dict:
    ha_client = request.app.state.controller.ha_client
    suggestions = await ha_client.autodetect_entities(url=body.url, token=body.token)
    return {"suggestions": suggestions}


@router.post("/ocpp/command")
async def ocpp_commissioning_command(body: OcppCommandRequest, request: Request) -> dict:
    controller = request.app.state.controller
    ocpp_drv = controller.ocpp_driver
    if ocpp_drv is None:
        return {"ok": False, "message": "OCPP driver not initialized"}
    return await ocpp_drv.run_diagnostic_command(body.action)
