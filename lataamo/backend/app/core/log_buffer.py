from __future__ import annotations

import logging
from collections import deque
from datetime import UTC, datetime
from typing import Any


def _categorize_logger(name: str) -> str:
    n = name.lower()
    if "ocpp" in n:
        return "ocpp"
    if "mqtt" in n:
        return "mqtt"
    if "ha_client" in n or "ha_charger" in n or "supervisor" in n:
        return "ha"
    if "controller" in n or "state_machine" in n or "planner" in n:
        return "control"
    return "system"


class MemoryLogHandler(logging.Handler):
    """Thread-safe bounded ring buffer capturing live logs for the UI Logs viewer."""

    def __init__(self, maxlen: int = 300) -> None:
        super().__init__()
        self._entries: deque[dict[str, Any]] = deque(maxlen=maxlen)

    def emit(self, record: logging.LogRecord) -> None:
        # Every Home Assistant request logs a line at INFO; they push real events out.
        if record.levelno < logging.WARNING and record.name.split(".")[0] in ("httpx", "httpcore"):
            return
        try:
            self._entries.appendleft(
                {
                    "timestamp": datetime.fromtimestamp(record.created, tz=UTC).isoformat(),
                    "level": record.levelname,
                    "category": _categorize_logger(record.name),
                    "logger": record.name,
                    "message": self.format(record),
                }
            )
        except Exception:
            pass

    def list_entries(self, category: str | None = None, limit: int = 150) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for entry in self._entries:
            if category and category != "all" and entry["category"] != category:
                continue
            out.append(entry)
            if len(out) >= limit:
                break
        return out


memory_log_handler = MemoryLogHandler(maxlen=2000)
memory_log_handler.setFormatter(logging.Formatter("%(message)s"))
