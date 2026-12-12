from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.api import routes_prices, routes_sessions, routes_settings, routes_status, ws
from app.config import runtime_config
from app.core.controller import ChargingController
from app.core.log_buffer import memory_log_handler
from app.db.database import Database
from app.db.repository import Repository


def create_app(db_path: Path | str | None = None, enable_ocpp: bool = True) -> FastAPI:
    logging.basicConfig(
        level=getattr(logging, runtime_config.log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )
    root_logger = logging.getLogger()
    if memory_log_handler not in root_logger.handlers:
        root_logger.addHandler(memory_log_handler)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        db = Database(db_path if db_path is not None else runtime_config.db_path)
        await db.init()
        repo = Repository(db)

        ocpp_driver = None
        ha_charger_driver = None
        mqtt_bridge = None

        # Optional modules plugged in as phases are added
        if enable_ocpp:
            try:
                from app.drivers.ocpp.server import OcppChargerDriver

                ocpp_driver = OcppChargerDriver(
                    host=runtime_config.ocpp_host,
                    port=runtime_config.ocpp_port,
                    get_settings=lambda: controller.settings,
                )
            except ImportError:
                pass

        try:
            from app.drivers.ha_charger import HAChargerDriver

            ha_charger_driver = HAChargerDriver(
                get_settings=lambda: controller.settings,
                get_ha_client=lambda: controller.ha_client,
            )
        except ImportError:
            pass

        try:
            from app.integrations.mqtt_bridge import MqttBridge

            mqtt_bridge = MqttBridge(get_controller=lambda: controller)
        except ImportError:
            pass

        controller = ChargingController(
            repo=repo,
            ocpp_driver=ocpp_driver,
            ha_charger_driver=ha_charger_driver,
            mqtt_bridge=mqtt_bridge,
        )
        app.state.db = db
        app.state.controller = controller
        await controller.start()
        try:
            yield
        finally:
            await controller.stop()
            await db.close()

    app = FastAPI(title="Lataamo Smart EV Charger Controller", version="0.1.0", lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Allow embedding cleanly inside Home Assistant iframe / Webpage dashboard cards
    @app.middleware("http")
    async def allow_ha_iframe(request: Request, call_next) -> Response:
        response = await call_next(request)
        if "x-frame-options" in response.headers:
            del response.headers["x-frame-options"]
        response.headers["Content-Security-Policy"] = "frame-ancestors *"
        return response

    app.include_router(routes_status.router)
    app.include_router(routes_prices.router)
    app.include_router(routes_sessions.router)
    app.include_router(routes_settings.router)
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
            candidate = static_dir / full_path
            if full_path and candidate.is_file():
                return FileResponse(candidate)
            return FileResponse(static_dir / "index.html")

    return app


app = create_app()
