from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

from app.core.models import ChargerState


class ChargerDriver(ABC):
    """Unified pluggable interface for Wallbox Pulsar Plus (OCPP 1.6J), HA entities, or Mock simulator."""

    name: str = "base"

    @abstractmethod
    async def start(self) -> None:
        """Start background listener or polling tasks."""

    @abstractmethod
    async def stop(self) -> None:
        """Cleanly shut down connections/tasks."""

    @abstractmethod
    async def get_state(self) -> ChargerState:
        """Return latest charger state snapshot."""

    @abstractmethod
    async def set_current_limit(self, amps: int, urgent: bool = False) -> bool:
        """
        Command the charger to offer `amps` (0 = pause, 6..max = charge).
        When `urgent=True` (e.g., main fuse protection), bypass any rate limiting.
        """

    def get_diagnostics(self) -> dict[str, Any]:
        return {"driver": self.name}
