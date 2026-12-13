from __future__ import annotations

import asyncio
from collections import deque
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Protocol

from app.core.models import ChargerState


@dataclass
class OcppLogEntry:
    timestamp: str
    direction: str  # "in" | "out" | "sys"
    action: str
    summary: str


class OcppProtocolHandler(Protocol):
    finished: asyncio.Event

    async def restore(self) -> None: ...

    def diagnostics(self) -> dict[str, Any]: ...

    protocol_version: str
    charge_point_id: str

    async def start(self) -> None: ...

    def build_charger_state(self, default_phases: int) -> ChargerState: ...

    async def apply_current_limit(self, amps: int, urgent: bool = False) -> bool: ...

    async def run_diagnostic_command(self, action: str) -> dict[str, Any]: ...


@dataclass
class OcppLogBuffer:
    entries: deque[OcppLogEntry] = field(default_factory=lambda: deque(maxlen=50))

    def add(self, direction: str, action: str, summary: str) -> None:
        self.entries.appendleft(
            OcppLogEntry(
                timestamp=datetime.now(UTC).isoformat(),
                direction=direction,
                action=action,
                summary=summary,
            )
        )

    def to_list(self) -> list[dict[str, str]]:
        return [
            {
                "timestamp": e.timestamp,
                "direction": e.direction,
                "action": e.action,
                "summary": e.summary,
            }
            for e in self.entries
        ]
