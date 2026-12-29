from __future__ import annotations

import asyncio
import ipaddress
import logging
import ssl
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from websockets.asyncio.server import Server, ServerConnection, basic_auth, serve
from websockets.exceptions import ConnectionClosed, NegotiationError

from app.core.models import AppSettings, ChargerState
from app.db.database import Database
from app.drivers.base import ChargerDriver
from app.drivers.ocpp.common import OcppLogBuffer, Station, wire_logger
from app.drivers.ocpp.v2 import Ocpp21Handler, Ocpp201Handler
from app.drivers.ocpp.v16 import WallboxOcpp16Handler

logger = logging.getLogger(__name__)

HANDLERS = {
    handler.protocol_version: handler
    for handler in (Ocpp21Handler, Ocpp201Handler, WallboxOcpp16Handler)
}


def is_local_address(host: str) -> bool:
    """LAN, loopback, link-local, ULA, Docker and CGNAT/Tailscale ranges: anything not globally routable."""
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    return not (getattr(ip, "ipv4_mapped", None) or ip).is_global


class OcppChargerDriver(ChargerDriver):
    name = "ocpp"

    def __init__(
        self,
        host: str,
        port: int,
        get_settings: Callable[[], AppSettings],
        db: Database | None = None,
        cert="",
        key="",
        password="",
        allow_public=False,
    ) -> None:
        self.host = host
        self.port = port
        self._get_settings = get_settings
        self._server: Server | None = None
        self._log = OcppLogBuffer()
        self._station: Station | None = None
        self._socket: ServerConnection | None = None
        self._connections = 0
        self._last_disconnect: dict[str, Any] | None = None
        self._lock = asyncio.Lock()
        self._db = db
        self._owns_db = db is None
        self._tls = None
        self._password = password
        self._allow_public = allow_public
        if cert or key or password:
            if not (cert and key and password):
                raise ValueError(
                    "OCPP WSS requires certificate, key and dedicated password together"
                )
            self._tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            self._tls.minimum_version = ssl.TLSVersion.TLSv1_2
            self._tls.load_cert_chain(cert, key)

    def protocols(self):
        charger = self._get_settings().charger
        if charger.ocpp_protocol != "auto":
            return [charger.ocpp_protocol]
        return [v for v in HANDLERS if v != "ocpp2.1" or charger.ocpp_experimental_21]

    def _select(self, connection, offered):
        for version in self.protocols():
            if version in offered:
                return version
        seen = ", ".join(str(v)[:24] for v in list(offered)[:5]) or "none"
        self._log.add("sys", "Reject", f"Unsupported protocol ({seen})")
        raise NegotiationError("No compatible OCPP protocol")

    async def _authenticate(self, connection, request):
        host = (connection.remote_address or ("",))[0]
        # Plain WS has no authentication, so public clients need WSS as well as the opt-in.
        if not (self._allow_public and self._tls) and not is_local_address(host):
            self._log.add("sys", "Reject", f"Public address {host}")
            return connection.respond(403, "Local network only")
        settings = self._get_settings()
        cp_id = settings.charger.ocpp_charge_point_id
        if (
            settings.smart.shadow_mode
            or request.path != f"/{cp_id}"
            or cp_id in ("", ".", "..")
        ):
            shown = (request.path or "/")[:64]
            self._log.add("sys", "Reject", f"Invalid station path ({shown})")
            return connection.respond(403, "Invalid station")
        if self._tls:
            if len(request.headers.get_all("Authorization")) > 1:
                return connection.respond(400, "Invalid authorization")
            authenticate = basic_auth(realm="OCPP", credentials=(cp_id, self._password))
            response = await authenticate(connection, request)
            if response:
                self._log.add("sys", "Reject", "Authentication failed")
            return response

    async def start(self) -> None:
        if self._server is not None or self._get_settings().smart.shadow_mode:
            return
        if self._db is None:
            self._db = Database(":memory:")
            await self._db.init()
        self._server = await serve(
            self._handle_connection,
            self.host,
            self.port,
            ssl=self._tls,
            subprotocols=list(HANDLERS),
            select_subprotocol=self._select,
            process_request=self._authenticate,
            logger=wire_logger,
            # Embedded OCPP clients (e.g. Wallbox) often drop or misparse permessage-deflate
            # frames and reply with empty PONG payloads; keep OCPP-layer liveness in Station.watch().
            compression=None,
            ping_interval=60,
            ping_timeout=None,
            close_timeout=3,
            max_size=131072,
        )
        self.port = self._server.sockets[0].getsockname()[1]
        self._log.add("sys", "ServerStart", f"Port {self.port}")

    async def stop(self) -> None:
        if self._server is not None:
            self._server.close()
            await self._server.wait_closed()
            self._server = None
        if self._owns_db and self._db is not None:
            await self._db.close()
            self._db = None

    async def _handle_connection(self, websocket: ServerConnection) -> None:
        async with self._lock:
            if self._socket:
                previous = self._station
                await self._socket.close(code=1001)
                await previous.finished.wait()
            version = websocket.subprotocol
            settings = self._get_settings()
            station = settings.charger.ocpp_charge_point_id
            if (
                settings.smart.shadow_mode
                or websocket.request.path != f"/{station}"
                or version not in self.protocols()
            ):
                await websocket.close(code=1008)
                return
            handler = HANDLERS[version](
                station, websocket, self._get_settings, self._log, self._db
            )
            self.access.reset()
            handler.access = self.access
            await handler.restore()
            self._socket = websocket
            self._station = handler
            self._connections += 1
            peer = (websocket.remote_address or ("",))[0]
            self._log.add("sys", "Connect", f"{version} · {peer}" if peer else version)
        try:
            await handler.start()
        except ConnectionClosed:
            pass
        except Exception as exc:
            logger.exception("OCPP connection failed")
            self._log.add("sys", "Error", type(exc).__name__)
        finally:
            raw_code = getattr(websocket, "close_code", None)
            code = int(raw_code) if raw_code is not None else None
            reason = getattr(websocket, "close_reason", "") or ""
            detail = f"{version} · code {code}" if code else version
            self._last_disconnect = dict(
                at=datetime.now(UTC).isoformat(), code=code, reason=reason
            )
            self._log.add("sys", "Disconnect", f"{detail} {reason}".strip())
            if self._socket is websocket:
                self.access.reset()
                self._station = self._socket = None

    def reconfigure(self) -> None:
        handler = self._active_handler()
        if handler is not None:
            handler.schedule_configure()

    def _active_handler(self):
        h = self._station
        settings = self._get_settings()
        if (
            h
            and h.charge_point_id == settings.charger.ocpp_charge_point_id
            and h.protocol_version in self.protocols()
            and not settings.smart.shadow_mode
        ):
            return h

    async def get_state(self) -> ChargerState:
        charger = self._get_settings().charger
        handler = self._active_handler()
        if handler is None:
            self.access.reset()
            return ChargerState(
                active_phases=charger.default_phases,
                charge_point_id=charger.ocpp_charge_point_id,
            )
        state = handler.build_charger_state(charger.default_phases)
        self.access.observe(state)
        return state

    async def set_current_limit(self, amps: int, urgent: bool = False, phases=None) -> bool:
        handler = self._active_handler()
        return await handler.apply_current_limit(amps, urgent, phases=phases) if handler else False

    async def run_diagnostic_command(self, action: str) -> dict[str, Any]:
        handler = self._active_handler()
        if handler is None:
            return {"ok": False, "message": "Charger offline or disabled"}
        return await handler.run_diagnostic_command(action)

    def get_diagnostics(self) -> dict[str, Any]:
        handler = self._active_handler()
        charger = self._get_settings().charger
        readings = {}
        if handler:
            state = handler.build_charger_state(charger.default_phases)
            readings = state.model_dump(mode="json", exclude={"reported_offer_a"})
            # The control loop can use an acknowledged limit as a fallback.
            # Diagnostics must distinguish a missing offer from an explicit zero.
            readings["offered_current_a"] = state.reported_offer_a
        return {
            "driver": "ocpp",
            "listening": self._server is not None,
            "port": self.port,
            "secure": self._tls is not None,
            "supported_protocols": self.protocols(),
            "connected": handler is not None,
            "connected_ids": [handler.charge_point_id] if handler else [],
            "charge_point_id": charger.ocpp_charge_point_id,
            "protocol_version": None,
            "reconnect_count": max(0, self._connections - 1),
            "last_disconnect": self._last_disconnect,
            **readings,
            **(handler.diagnostics() if handler else {}),
            "logs": self._log.to_list(),
        }
