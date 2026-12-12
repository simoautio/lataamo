from __future__ import annotations

import math
from datetime import UTC, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from app.core.planner import SLOT_MINUTES, floor_to_slot


def _parse_iso(val: Any, tz: ZoneInfo) -> datetime | None:
    if isinstance(val, datetime):
        dt = val
    elif isinstance(val, str):
        text = val.strip().replace("Z", "+00:00")
        try:
            dt = datetime.fromisoformat(text)
        except ValueError:
            return None
    else:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=tz)
    return dt.astimezone(UTC)


def _expand_watts_to_15min(
    start_utc: datetime, end_utc: datetime, watts: float
) -> dict[datetime, float]:
    out: dict[datetime, float] = {}
    cursor = floor_to_slot(start_utc)
    step = timedelta(minutes=SLOT_MINUTES)
    watts_clean = max(0.0, round(watts, 1))
    count = 0
    while cursor < end_utc and count < 8:
        out[cursor] = watts_clean
        cursor += step
        count += 1
    return out


def _parse_list_forecast(
    entries: list[dict[str, Any]], tz: ZoneInfo, unit_hint: str
) -> dict[datetime, float]:
    points: list[tuple[datetime, datetime | None, float]] = []
    for item in entries:
        if not isinstance(item, dict):
            continue
        start_raw = (
            item.get("period_start")
            or item.get("start")
            or item.get("time")
            or item.get("datetime")
            or item.get("timestamp")
        )
        end_raw = item.get("period_end") or item.get("end")

        # Solcast uses pv_estimate (kW), generic sensors use watts/power/value
        val_raw = None
        is_kw = False
        for key, kw_flag in (
            ("pv_estimate", True),
            ("watts", False),
            ("power_w", False),
            ("power", False),
            ("kw", True),
            ("value", "kw" in unit_hint.lower()),
        ):
            if item.get(key) is not None:
                val_raw = item.get(key)
                is_kw = kw_flag
                break

        if start_raw is None or val_raw is None:
            continue
        try:
            val_f = float(val_raw)
        except (TypeError, ValueError):
            continue

        start_dt = _parse_iso(start_raw, tz)
        if start_dt is None:
            continue
        end_dt = _parse_iso(end_raw, tz) if end_raw is not None else None
        watts = val_f * 1000.0 if is_kw else val_f
        points.append((start_dt, end_dt, max(0.0, watts)))

    if not points:
        return {}

    points.sort(key=lambda p: p[0])
    inferred_delta = timedelta(minutes=30)
    if len(points) >= 2:
        diff = points[1][0] - points[0][0]
        if timedelta(minutes=15) <= diff <= timedelta(hours=1):
            inferred_delta = diff

    result: dict[datetime, float] = {}
    for idx, (start_dt, end_dt, watts) in enumerate(points):
        if end_dt is None:
            if idx + 1 < len(points):
                gap = points[idx + 1][0] - start_dt
                end_dt = start_dt + (
                    gap if timedelta(minutes=15) <= gap <= timedelta(hours=1) else inferred_delta
                )
            else:
                end_dt = start_dt + inferred_delta
        result.update(_expand_watts_to_15min(start_dt, end_dt, watts))
    return result


def _parse_mapping_forecast(
    mapping: dict[str, Any], tz: ZoneInfo, is_wh_hourly: bool
) -> dict[datetime, float]:
    """Parse Forecast.Solar / Open-Meteo dict attributes like `watts` or `wh_period`."""
    points: list[tuple[datetime, float]] = []
    for ts_str, val_raw in mapping.items():
        dt = _parse_iso(ts_str, tz)
        if dt is None:
            continue
        try:
            val_f = float(val_raw)
        except (TypeError, ValueError):
            continue
        points.append((dt, max(0.0, val_f)))

    if not points:
        return {}

    points.sort(key=lambda p: p[0])
    inferred_delta = timedelta(hours=1)
    if len(points) >= 2:
        diff = points[1][0] - points[0][0]
        if timedelta(minutes=15) <= diff <= timedelta(hours=1):
            inferred_delta = diff

    result: dict[datetime, float] = {}
    for idx, (start_dt, val_f) in enumerate(points):
        if idx + 1 < len(points):
            gap = points[idx + 1][0] - start_dt
            duration = gap if timedelta(minutes=15) <= gap <= timedelta(hours=1) else inferred_delta
        else:
            duration = inferred_delta

        # Convert Wh over `duration` to average Watts if attribute is wh_period
        if is_wh_hourly:
            hours = max(0.25, duration.total_seconds() / 3600.0)
            watts = val_f / hours
        else:
            watts = val_f

        result.update(_expand_watts_to_15min(start_dt, start_dt + duration, watts))
    return result


def parse_ha_solar_forecast_entity(
    state_obj: dict[str, Any] | None, tz_name: str
) -> dict[datetime, float]:
    """
    Parse Home Assistant solar forecast sensor attributes into a canonical
    {slot_start_utc: predicted_watts} map (15-minute resolution).

    Supports:
    - Solcast (`detailedForecast`, `detailedHourly` with `period_start` + `pv_estimate` kW)
    - Forecast.Solar & Open-Meteo (`watts`, `wh_period` dict mapping ISO -> W/Wh)
    - Generic timestamped forecast lists (`forecast`, `data`, `periods`)
    """
    if not state_obj:
        return {}
    attrs = state_obj.get("attributes") or {}
    tz = ZoneInfo(tz_name)
    unit_hint = str(attrs.get("unit_of_measurement") or "")

    # 1. Solcast / structured lists (prefer 30-min detailedForecast over hourly)
    for key in ("detailedForecast", "detailedHourly", "forecast", "periods", "data"):
        arr = attrs.get(key)
        if isinstance(arr, list) and arr and isinstance(arr[0], dict):
            parsed = _parse_list_forecast(arr, tz, unit_hint)
            if parsed:
                return parsed

    # 2. Forecast.Solar / Open-Meteo timestamp->value dicts
    for key, is_wh in (("watts", False), ("wh_period", True), ("wh_hours", True)):
        mapping = attrs.get(key)
        if isinstance(mapping, dict) and mapping:
            parsed = _parse_mapping_forecast(mapping, tz, is_wh_hourly=is_wh)
            if parsed:
                return parsed

    return {}


def generate_demo_solar_forecast(
    now_utc: datetime, tz_name: str, peak_w: float = 6800.0
) -> dict[datetime, float]:
    """
    Generate a realistic 48-hour clear-sky solar PV bell curve (06:00-20:00 local)
    for the built-in simulator so solar-aware scheduling can be tested immediately.
    """
    tz = ZoneInfo(tz_name)
    local_today = now_utc.astimezone(tz).date()
    start_utc = datetime.combine(local_today, time(0, 0), tzinfo=tz).astimezone(UTC)

    out: dict[datetime, float] = {}
    cursor = start_utc
    for _ in range(48 * 4):
        local_dt = cursor.astimezone(tz)
        hour_f = local_dt.hour + local_dt.minute / 60.0
        # Daylight window 06:00..20:00 peaking at 13:00
        if 6.0 <= hour_f <= 20.0:
            angle = ((hour_f - 6.0) / 14.0) * math.pi
            # Tomorrow slightly cloudier (0.78x) to show interesting day-to-day variation
            day_scale = 1.0 if local_dt.date() == local_today else 0.78
            watts = round(peak_w * day_scale * (math.sin(angle) ** 1.6), 1)
        else:
            watts = 0.0
        out[cursor] = watts
        cursor += timedelta(minutes=SLOT_MINUTES)
    return out
