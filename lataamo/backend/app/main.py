from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from importlib.metadata import version
from pathlib import Path

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api import (
    routes_prices,
    routes_sessions,
    routes_settings,
    routes_status,
    routes_tags,
    ws,
)
from app.api.access import authorized, restricted, user_route
from app.config import runtime_config
from app.core.controller import ChargingController
from app.core.log_buffer import memory_log_handler
from app.db.database import Database
from app.db.repository import Repository
from app.drivers.ha_charger import HAChargerDriver
from app.integrations.mqtt_bridge import MqttBridge
from app.integrations.supervisor import load_addon_options, register_integration


def create_app(db_path: Path | str | None = None, enable_ocpp: bool = True) -> FastAPI:
    logging.basicConfig(
        level=getattr(logging, runtime_config.log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )
    # One line per Home Assistant request would bury the charging history in the add-on log.
    for name in ("httpx", "httpcore"):
        logging.getLogger(name).setLevel(logging.WARNING)
    root_logger = logging.getLogger()
    if memory_log_handler not in root_logger.handlers:
        root_logger.addHandler(memory_log_handler)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        path = Path(db_path if db_path is not None else runtime_config.db_path)
        db = Database(path)
        await db.init()
        repo = Repository(db)

        ocpp_driver = None
        if enable_ocpp:
            from app.drivers.ocpp.server import OcppChargerDriver

            options = load_addon_options()
            ocpp_driver = OcppChargerDriver(
                host=runtime_config.ocpp_host,
                port=runtime_config.ocpp_port,
                get_settings=lambda: controller.settings,
                db=db,
                cert=options.get("ocpp_cert") or runtime_config.ocpp_cert,
                key=options.get("ocpp_key") or runtime_config.ocpp_key,
                password=options.get("ocpp_password") or runtime_config.ocpp_password,
                allow_public=options.get("ocpp_allow_public") or runtime_config.ocpp_allow_public,
            )

        ha_charger_driver = HAChargerDriver(
            get_settings=lambda: controller.settings,
            get_ha_client=lambda: controller.ha_client,
        )
        mqtt_bridge = MqttBridge(get_controller=lambda: controller)

        controller = ChargingController(
            repo=repo,
            ocpp_driver=ocpp_driver,
            ha_charger_driver=ha_charger_driver,
            mqtt_bridge=mqtt_bridge,
        )
        app.state.db = db
        app.state.controller = controller
        await controller.start()
        await controller.record_start(app.version)
        try:
            app.state.integration_key = await register_integration(path.with_name("integration.key"))
            yield
        finally:
            await controller.stop()
            await db.close()

    app = FastAPI(title="Lataamo Smart EV Charger Controller", version=version("lataamo"), lifespan=lifespan)

    @app.exception_handler(RequestValidationError)
    async def invalid_input(request, exc):
        return JSONResponse(status_code=422, content={"detail": [
            {"loc": e["loc"], "msg": e["msg"]} for e in exc.errors()
        ]})

    @app.middleware("http")
    async def access(request: Request, call_next) -> Response:
        if not authorized(request):
            return Response("Sign in as lataamo. Standalone requires LATAAMO_PASSWORD.",
                            status_code=401, headers={"WWW-Authenticate": 'Basic realm="Lataamo"'})
        if restricted(request) and not user_route(request):
            return JSONResponse({"detail": "Administrator access required"}, status_code=403)
        response = await call_next(request)
        response.headers["Content-Security-Policy"] = "frame-ancestors 'self'"
        response.headers["Cache-Control"] = "no-store"
        return response

    app.include_router(routes_status.router)
    app.include_router(routes_prices.router)
    app.include_router(routes_sessions.router)
    app.include_router(routes_settings.router)
    app.include_router(routes_tags.router)
    app.include_router(ws.router)

    # Serve built React frontend in production / Docker
    static_dir = runtime_config.static_dir or (
        Path(__file__).resolve().parents[2] / "frontend" / "dist"
    ).resolve()
    if static_dir.is_dir():
        assets_dir = static_dir / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

        @app.get("/{full_path:path}")
        async def serve_spa(full_path: str) -> Response:
            if full_path.startswith("api/"):
                return Response(status_code=404)
            candidate = (static_dir / full_path).resolve()
            if full_path and candidate.is_relative_to(static_dir.resolve()) and candidate.is_file():
                return FileResponse(candidate)
            return FileResponse(static_dir / "index.html")

    return app


app = create_app()
