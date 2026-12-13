from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from typing import Any

import websockets
from websockets.asyncio.server import Server, ServerConnection
from websockets.typing import Subprotocol

from app.core.models import AppSettings, ChargerHardwareStatus, ChargerState
from app.drivers.base import ChargerDriver
from app.drivers.ocpp.protocol import OcppLogBuffer, OcppProtocolHandler
from app.drivers.ocpp.v16 import WallboxOcpp16Handler

logger = logging.getLogger(__name__)

SUPPORTED_SUBPROTOCOLS: list[Subprotocol] = [Subprotocol("ocpp1.6")]


class OcppChargerDriver(ChargerDriver):
    """
    Built-in OCPP WebSocket CSMS server (default :8887).
    - Negotiates `Sec-WebSocket-Protocol` (`ocpp1.6` now; architected for `ocpp2.0.1` next)
    - Replaces stale half-open sockets seamlessly when Wallbox reconnects over Wi-Fi
    - Exposes live diagnostics & commissioning tools to the Lataamo UI
    """

    name = "ocpp"

    def __init__(
        self,
        host: str,
        port: int,
        get_settings: Callable[[], AppSettings],
    ) -> None:
        self.host = host
        self.port = port
        self._get_settings = get_settings
        self._server: Server | None = None
        self._log = OcppLogBuffer()
        self._sessions: dict[str, tuple[OcppProtocolHandler, ServerConnection]] = {}

    async def start(self) -> None:
        if self._server is not None:
            return
        self._server = await websockets.serve(
            self._handle_connection,
            host=self.host,
            port=self.port,
            subprotocols=SUPPORTED_SUBPROTOCOLS,
            ping_interval=30,
            ping_timeout=15,
        )
        # Capture actual bound port (useful when port=0 in tests)
        if self._server.sockets:
            self.port = self._server.sockets[0].getsockname()[1]
        self._log.add("sys", "ServerStart", f"Listening on ws://{self.host}:{self.port}")
        logger.info("OCPP 1.6J server listening on ws://%s:%d", self.host, self.port)

    async def stop(self) -> None:
        for cp_id, (_, ws) in list(self._sessions.items()):
            try:
                await ws.close()
            except Exception:
                pass
            self._sessions.pop(cp_id, None)

        if self._server is not None:
            self._server.close()
            await self._server.wait_closed()
            self._server = None

    async def _handle_connection(self, websocket: ServerConnection) -> None:
        path = websocket.request.path if websocket.request else "/"
        cp_id = path.strip("/").split("/")[-1] or "wallbox-pulsar"
        subprotocol = websocket.subprotocol or "ocpp1.6"

        settings = self._get_settings()
        if settings.smart.shadow_mode or cp_id != settings.charger.ocpp_charge_point_id:
            await websocket.close(code=1008, reason="Charge point disabled or unconfigured")
            return

        if subprotocol != "ocpp1.6":
            self._log.add("sys", "Reject", f"{cp_id}: unsupported subprotocol {subprotocol}")
            await websocket.close(code=1002, reason=f"Unsupported subprotocol: {subprotocol}")
            return

        # Replace any stale connection for the same ChargePoint ID (Wi-Fi reconnects)
        existing = self._sessions.get(cp_id)
        if existing is not None:
            _, old_ws = existing
            self._log.add("sys", "Reconnect", f"Replacing stale socket for {cp_id}")
            try:
                await old_ws.close()
            except Exception:
                pass

        handler: OcppProtocolHandler = WallboxOcpp16Handler(
            cp_id=cp_id,
            connection=websocket,
            get_settings=self._get_settings,
            log_buffer=self._log,
        )
        self._sessions[cp_id] = (handler, websocket)
        self._log.add("sys", "Connect", f"{cp_id} connected ({subprotocol})")
        logger.info("OCPP ChargePoint connected: %s (%s)", cp_id, subprotocol)

        try:
            await handler.start()
        except websockets.ConnectionClosed:
            self._log.add("sys", "Disconnect", f"{cp_id} disconnected")
            logger.info("OCPP ChargePoint disconnected: %s", cp_id)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            self._log.add("sys", "Error", f"{cp_id}: {exc}")
            logger.warning("OCPP session error for %s: %s", cp_id, exc)
        finally:
            cur = self._sessions.get(cp_id)
            if cur is not None and cur[1] is websocket:
                self._sessions.pop(cp_id, None)

    def _active_handler(self) -> OcppProtocolHandler | None:
        if not self._sessions:
            return None
        preferred_id = self._get_settings().charger.ocpp_charge_point_id.strip()
        if preferred_id and preferred_id in self._sessions:
            return self._sessions[preferred_id][0]
        return None

    async def get_state(self) -> ChargerState:
        settings = self._get_settings()
        handler = self._active_handler()
        if handler is None:
            return ChargerState(
                connected=False,
                vehicle_plugged=False,
                status=ChargerHardwareStatus.UNAVAILABLE,
                active_phases=settings.charger.default_phases,
                charge_point_id=settings.charger.ocpp_charge_point_id,
                protocol_version="ocpp1.6",
            )
        return handler.build_charger_state(settings.charger.default_phases)

    async def set_current_limit(self, amps: int, urgent: bool = False) -> bool:
        handler = self._active_handler()
        if handler is None:
            return False
        return await handler.apply_current_limit(amps, urgent=urgent)

    async def run_diagnostic_command(self, action: str) -> dict[str, Any]:
        handler = self._active_handler()
        if handler is None:
            return {"ok": False, "message": "No OCPP charger currently connected"}
        return await handler.run_diagnostic_command(action)

    def get_diagnostics(self) -> dict[str, Any]:
        handler = self._active_handler()
        settings = self._get_settings()
        cp_id = handler.charge_point_id if handler else settings.charger.ocpp_charge_point_id
        state = handler.build_charger_state(settings.charger.default_phases) if handler else None
        return {
            "driver": "ocpp",
            "listening": self._server is not None,
            "port": self.port,
            "supported_protocols": [str(p) for p in SUPPORTED_SUBPROTOCOLS],
            "connected": handler is not None,
            "connected_ids": list(self._sessions.keys()),
            "charge_point_id": cp_id,
            "vendor": state.vendor if state else None,
            "model": state.model if state else None,
            "firmware_version": state.firmware_version if state else None,
            "protocol_version": state.protocol_version if state else "ocpp1.6",
            "transaction_id": state.transaction_id if state else None,
            "last_seen_at": state.last_seen_at.isoformat() if state and state.last_seen_at else None,
            "logs": self._log.to_list(),
        }
