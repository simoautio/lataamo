from __future__ import annotations

from typing import Literal

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.api.access import restricted
from app.core.models import AppSettings, ChargeMode, ChargerDriverType
from app.integrations.supervisor import (
    SUPERVISOR_CORE_URL,
    is_running_in_supervisor,
    load_addon_options,
)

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


class PublicSettings(AppSettings):
    can_admin: bool = True
    ha_supervisor_managed: bool


def public_settings(settings: AppSettings) -> PublicSettings:
    managed = (
        settings.home_assistant.url.rstrip("/") == SUPERVISOR_CORE_URL
        and is_running_in_supervisor()
        and load_addon_options().get("auto_configure_ha", True)
    )
    result = PublicSettings(**settings.model_dump(), ha_supervisor_managed=managed)
    result.home_assistant.token = ""
    result.mqtt.password = ""
    return result


def dashboard_settings(request: Request) -> dict:
    settings = request.app.state.controller.settings
    if not restricted(request):
        return public_settings(settings).model_dump()
    # Share only the fields used for charging, scheduling and price display.
    return {
        "can_admin": False,
        "has_grid_meter": bool(settings.home_assistant.grid_entities),
        "home_assistant": {"grid_meter_mode": "net", "grid_power_entity": ""},
        "site": settings.site.model_dump(exclude={"failsafe_current_a"}),
        "smart": settings.smart.model_dump(),
        "control": settings.control.model_dump(),
        "tariff": settings.tariff.model_dump(),
        "charger": settings.charger.model_dump(include={
            "driver", "default_phases", "phases_configured", "min_current_a", "max_current_a", "solar_phase_switch",
        }),
        "battery": {"enabled": settings.battery.enabled},
        "vehicles": [vehicle.model_dump(include={
            "id", "name", "icon", "capacity_kwh", "min_current_a", "max_current_a", "limit_soc_pct",
        }) for vehicle in settings.vehicles],
    }


@router.get("/hints")
async def get_hints(request: Request) -> dict[str, str | None]:
    return await request.app.state.controller.ha_client.setup_hints()


@router.get("/export.json")
async def export_settings_json(request: Request) -> Response:
    sanitized = public_settings(request.app.state.controller.settings)
    return Response(
        content=sanitized.model_dump_json(indent=2, exclude={"ha_supervisor_managed"}),
        media_type="application/json; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="lataamo-settings.json"'},
    )


@router.get("", response_model=PublicSettings)
async def get_settings(request: Request) -> PublicSettings:
    return public_settings(request.app.state.controller.settings)


SETTINGS_PAGE_SMART = ("shadow_mode", "missing_price_policy", "solar_forecast_confidence", "expected_house_baseload_w", "charging_efficiency")
SETTINGS_PAGE_BATTERY = ("enabled", "power_entity", "soc_entity", "capacity_kwh", "discharge_lock_entity", "power_inverted")


@router.put("", response_model=PublicSettings)
async def put_settings(body: AppSettings, request: Request) -> PublicSettings:
    controller = request.app.state.controller
    old = controller.settings
    # The Settings page loads once and sends everything back. Take only the fields it edits;
    # mode, plans, vehicle choice and battery behaviour change through their own endpoints.
    body.smart = old.smart.model_copy(update={
        k: getattr(body.smart, k) for k in SETTINGS_PAGE_SMART if k in body.smart.model_fields_set
    })
    # A mode tried in the simulator or shadow mode must not start a real charge.
    was_simulated = old.charger.driver == ChargerDriverType.MOCK or old.smart.shadow_mode
    if was_simulated and body.charger.driver != ChargerDriverType.MOCK and not body.smart.shadow_mode:
        body.smart.active_mode = ChargeMode.OFF
    body.battery = old.battery.model_copy(
        update={k: getattr(body.battery, k) for k in SETTINGS_PAGE_BATTERY}
    )
    # Older clients omit the direction. Never silently reverse a configured pause switch.
    if (body.charger.ha_switch_entity == old.charger.ha_switch_entity
            and "ha_switch_inverted" not in body.charger.model_fields_set):
        body.charger.ha_switch_inverted = old.charger.ha_switch_inverted
    body.charger.phases_configured = old.charger.phases_configured
    if "setup_complete" not in body.site.model_fields_set:
        body.site.setup_complete = old.site.setup_complete
    if body.home_assistant.url == old.home_assistant.url and not body.home_assistant.token:
        body.home_assistant.token = old.home_assistant.token
    if (body.mqtt.host, body.mqtt.port, body.mqtt.username) == (
        old.mqtt.host,
        old.mqtt.port,
        old.mqtt.username,
    ) and not body.mqtt.password:
        body.mqtt.password = old.mqtt.password
    return public_settings(await controller.update_settings(body))


class Appearance(BaseModel):
    language: Literal["fi", "en"] | None = None
    theme: Literal["light", "dark", "system"] | None = None


@router.patch("/appearance")
async def appearance(body: Appearance, request: Request) -> PublicSettings:
    controller = request.app.state.controller
    updated = controller.settings.model_copy(deep=True)
    if body.language:
        updated.site.language = body.language
    if body.theme:
        updated.site.theme = body.theme
    return public_settings(await controller.update_settings(updated))


@router.post("/validate-ha")
async def validate_ha(body: ValidateHARequest, request: Request) -> dict:
    ha_client = request.app.state.controller.ha_client
    return await ha_client.validate_connection_and_entities(
        url=body.url,
        token=body.token
        or (
            request.app.state.controller.settings.home_assistant.token
            if body.url == request.app.state.controller.settings.home_assistant.url
            else ""
        ),
        entities=body.entities,
    )


@router.post("/ha/entities")
async def list_ha_entities(body: HaCredentialsRequest, request: Request) -> dict:
    ha_client = request.app.state.controller.ha_client
    entities, error = await ha_client.list_entities_with_error(url=body.url, token=body.token)
    return {"entities": entities, "error": error}


@router.post("/ha/autodetect")
async def autodetect_ha_entities(body: HaCredentialsRequest, request: Request) -> dict:
    ha_client = request.app.state.controller.ha_client
    suggestions = await ha_client.autodetect_entities(url=body.url, token=body.token)
    return {"suggestions": suggestions}


@router.get("/ha/phones")
async def list_phones(request: Request) -> dict:
    try:
        return {"phones": await request.app.state.controller.ha_client.list_phones()}
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(502, "Cannot read notify actions from Home Assistant") from exc


class PhoneRequest(BaseModel):
    service: str = Field(pattern=r"^notify\.[a-z0-9_]+$")


@router.post("/ha/test-phone")
async def test_phone(body: PhoneRequest, request: Request) -> dict:
    controller = request.app.state.controller
    text = ("Ilmoitukset toimivat. Napauta avataksesi Lataamon." if controller.settings.site.language == "fi"
            else "Notifications work. Tap to open Lataamo.")
    return {"ok": await controller.ha_client.notify_phone(body.service, "Lataamo", text, "lataamo_test")}


@router.post("/ocpp/command")
async def ocpp_commissioning_command(body: OcppCommandRequest, request: Request) -> dict:
    controller = request.app.state.controller
    if controller.settings.smart.shadow_mode:
        raise HTTPException(409, "Shadow mode is read-only")
    if controller.settings.charger.driver != ChargerDriverType.OCPP:
        raise HTTPException(409, "Select the OCPP driver before commissioning")
    if body.action == "test_6a":
        snapshot = controller.last_snapshot
        if (
            not snapshot
            or snapshot.target_current_a < 6
            or snapshot.control_state == "fault"
            or snapshot.charger.charge_point_id != controller.settings.charger.ocpp_charge_point_id
        ):
            raise HTTPException(409, "Blocked by charging limits")
    ocpp_drv = controller.ocpp_driver
    if ocpp_drv is None:
        return {"ok": False, "message": "OCPP driver not initialized"}
    return await ocpp_drv.run_diagnostic_command(body.action)
