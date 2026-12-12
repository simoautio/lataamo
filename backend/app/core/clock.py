from __future__ import annotations

from datetime import UTC, datetime
from typing import Protocol


class Clock(Protocol):
    """Injectable clock for deterministic control-loop and planner testing."""

    def now(self) -> datetime: ...


class SystemClock:
    def now(self) -> datetime:
        return datetime.now(UTC)


class ManualClock:
    """Controllable UTC clock for unit tests."""

    def __init__(self, current: datetime) -> None:
        if current.tzinfo is None:
            current = current.replace(tzinfo=UTC)
        self._current = current.astimezone(UTC)

    def now(self) -> datetime:
        return self._current

    def set(self, dt: datetime) -> None:
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        self._current = dt.astimezone(UTC)

    def advance(self, seconds: float) -> datetime:
        from datetime import timedelta

        self._current = self._current + timedelta(seconds=seconds)
        return self._current
