"""Find changes in the union of local weekly windows, including DST transitions."""

from datetime import UTC, datetime, timedelta
from functools import lru_cache
from zoneinfo import ZoneInfo

from app.core.models import ChargingWindow

WEEK = 7 * 1440


def _minutes(clock: str) -> int:
    hour, minute = clock.split(":")
    return int(hour) * 60 + int(minute)


def schedule_state(
    now: datetime, windows: list[ChargingWindow], timezone: str,
) -> tuple[bool, datetime | None]:
    if not windows:
        return False, None
    periods = tuple(
        (day * 1440 + _minutes(w.start), (_minutes(w.end) - _minutes(w.start)) % 1440)
        for w in windows for day in w.weekdays
    )
    return _transition(now.astimezone(UTC).replace(second=0, microsecond=0), periods, timezone)


@lru_cache(maxsize=32)
def _transition(
    start: datetime, periods: tuple[tuple[int, int], ...], timezone: str,
) -> tuple[bool, datetime | None]:
    zone = ZoneInfo(timezone)
    mask = bytearray(WEEK * 2)
    for offset, length in periods:
        mask[offset:offset + length] = b"\x01" * length

    def includes(at: datetime) -> bool:
        local = at.astimezone(zone)
        index = local.weekday() * 1440 + local.hour * 60 + local.minute
        return bool(mask[index] or mask[index + WEEK])

    active = includes(start)
    # A whole window can disappear in the spring gap, so include the following week.
    minute = timedelta(minutes=1)
    cursor = start
    for _ in range(15 * 1440):
        cursor += minute
        if includes(cursor) != active:
            return active, cursor
    return active, None
