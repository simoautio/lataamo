from __future__ import annotations

import math
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from app.core.models import PriceSlot, TariffSettings
from app.core.planner import SLOT_MINUTES, floor_to_slot


def _is_night_hour(local_hour: int, night_start: int, night_end: int) -> bool:
    if night_start > night_end:
        return local_hour >= night_start or local_hour < night_end
    if night_start < night_end:
        return night_start <= local_hour < night_end
    return False


def compute_fees_c_kwh(
    slot_start_utc: datetime,
    tariff: TariffSettings,
    tz_name: str,
    *,
    include_margin: bool = True,
) -> float:
    local_dt = slot_start_utc.astimezone(ZoneInfo(tz_name))
    transfer = (
        tariff.grid_transfer_night_c
        if _is_night_hour(local_dt.hour, tariff.night_start_hour, tariff.night_end_hour)
        else tariff.grid_transfer_day_c
    )
    margin = tariff.supplier_margin_c if include_margin else 0.0
    return round(transfer + tariff.electricity_tax_c + margin, 4)


def _unit_scale(unit_hint: str, tariff: TariffSettings, attrs: dict[str, Any]) -> float:
    """Multiplier from the entity's price unit to c/kWh, decided once per entity."""
    if tariff.ha_price_unit == "eur_kwh":
        return 100.0
    if tariff.ha_price_unit == "c_kwh":
        return 1.0
    if tariff.ha_price_unit == "eur_mwh":
        return 0.1
    u = unit_hint.lower()
    if any(tok in u for tok in ("c/", "snt", "cent", "¢", "öre", "ore")):
        base = 1.0
    elif any(tok in u for tok in ("eur", "€", "sek", "nok", "dkk")):
        base = 100.0
    else:
        # No unit: EUR/kWh prices stay below 2.5, c/kWh days rarely do. Judge the whole series.
        values = []
        for key in (
            "raw_today",
            "raw_tomorrow",
            "prices_today",
            "prices_tomorrow",
            "today_prices",
            "tomorrow_prices",
            "prices",
            "data",
            "raw",
            "today",
            "tomorrow",
        ):
            for item in attrs.get(key) or []:
                if isinstance(item, dict):
                    low = {str(k).lower(): v for k, v in item.items()}
                    raw = (
                        low.get("value")
                        if low.get("value") is not None
                        else low.get("price")
                        if low.get("price") is not None
                        else low.get("pricewithtax")
                        if low.get("pricewithtax") is not None
                        else low.get("pricenotax")
                        if low.get("pricenotax") is not None
                        else low.get("total")
                    )
                else:
                    raw = item
                try:
                    values.append(abs(float(raw)))
                except (TypeError, ValueError):
                    pass
        return 100.0 if max(values, default=0.0) < 2.5 else 1.0
    return base / 1000.0 if "mwh" in u else base


def _to_cents(raw_val: float, scale: float, tariff: TariffSettings) -> float:
    cents = raw_val * scale
    if not tariff.ha_price_includes_vat:
        cents = cents * (1.0 + tariff.vat_percent / 100.0)
    return round(cents, 4)


def parse_iso(val: Any, tz: ZoneInfo) -> datetime | None:
    if isinstance(val, datetime):
        dt = val
    elif isinstance(val, int | float) and not isinstance(val, bool) and val > 1_000_000_000:
        try:
            return datetime.fromtimestamp(float(val), UTC)
        except (ValueError, OverflowError, OSError):
            return None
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


def compute_feedin_c_kwh(spot_c_with_vat: float, tariff: TariffSettings) -> float:
    if tariff.feedin_mode == "fixed":
        return round(tariff.feedin_fixed_c, 3)
    # Strip VAT from spot price to approximate wholesale export rate, minus export fee/commission
    vat_factor = 1.0 + (tariff.vat_percent / 100.0)
    spot_ex_vat = spot_c_with_vat / vat_factor if vat_factor > 0 else spot_c_with_vat
    return round(spot_ex_vat - tariff.feedin_deduction_c, 3)


def _expand_to_15min_slots(
    start_utc: datetime,
    end_utc: datetime,
    spot_c: float,
    tariff: TariffSettings,
    tz_name: str,
    source: str,
) -> list[PriceSlot]:
    slots: list[PriceSlot] = []
    cursor = start_utc
    step = timedelta(minutes=SLOT_MINUTES)
    max_steps = 8
    count = 0
    feedin_c = compute_feedin_c_kwh(spot_c, tariff)
    while cursor < end_utc and count < max_steps:
        nxt = min(cursor + step, end_utc)
        fees = compute_fees_c_kwh(cursor, tariff, tz_name)
        slots.append(
            PriceSlot(
                slot_start=cursor,
                slot_end=nxt,
                spot_price_c_kwh=round(spot_c, 3),
                fees_c_kwh=round(fees, 3),
                total_price_c_kwh=round(spot_c + fees, 3),
                feedin_price_c_kwh=feedin_c,
                source=source,
            )
        )
        cursor = nxt
        count += 1
    return slots


def _parse_dict_entries(
    entries: list[dict[str, Any]],
    scale: float,
    tariff: TariffSettings,
    tz_name: str,
    source: str,
) -> list[PriceSlot]:
    tz = ZoneInfo(tz_name)
    parsed_points: list[tuple[datetime, datetime | None, float]] = []
    for original in entries:
        if not isinstance(original, dict):
            continue
        # Keys differ in case between integrations (spot-hinta.fi uses DateTime, PriceWithTax;
        # porssisahko.net uses startDate/endDate; Tibber uses startsAt/total; energidataservice uses hour).
        item = {str(k).lower(): v for k, v in original.items()}
        start_raw = (
            item.get("start")
            or item.get("time")
            or item.get("from")
            or item.get("datetime")
            or item.get("startdate")
            or item.get("startsat")
            or item.get("hour")
            or item.get("timestamp")
        )
        end_raw = item.get("end") or item.get("to") or item.get("enddate")
        val_raw = item.get("value")
        if val_raw is None:
            val_raw = item.get("price")
        if val_raw is None and ("pricewithtax" in item or "pricenotax" in item):
            # spot-hinta.fi: pick the field that matches the VAT setting, falling back if only one exists.
            preferred = "pricewithtax" if tariff.ha_price_includes_vat else "pricenotax"
            fallback = "pricenotax" if preferred == "pricewithtax" else "pricewithtax"
            val_raw = item.get(preferred)
            if val_raw is None:
                val_raw = item.get(fallback)
        if val_raw is None:
            val_raw = item.get("total") if item.get("total") is not None else item.get("totalprice")
        if start_raw is None or val_raw is None:
            continue
        try:
            val_f = float(val_raw)
        except (TypeError, ValueError):
            continue
        start_dt = parse_iso(start_raw, tz)
        if start_dt is None:
            continue
        start_aligned = floor_to_slot(start_dt)
        end_dt = parse_iso(end_raw, tz) if end_raw is not None else None
        if end_dt is not None and end_dt > start_dt:
            end_dt = start_aligned + (end_dt - start_dt)
        parsed_points.append((start_aligned, end_dt, val_f))

    if not parsed_points:
        return []

    parsed_points.sort(key=lambda x: x[0])

    # Infer default duration if 'end' is omitted (common in ENTSO-E)
    inferred_delta = timedelta(hours=1)
    if len(parsed_points) >= 2:
        diff = parsed_points[1][0] - parsed_points[0][0]
        if timedelta(minutes=10) <= diff <= timedelta(hours=1):
            inferred_delta = diff

    result: list[PriceSlot] = []
    for idx, (start_dt, end_dt, val_f) in enumerate(parsed_points):
        if end_dt is None:
            if idx + 1 < len(parsed_points):
                gap = parsed_points[idx + 1][0] - start_dt
                end_dt = start_dt + (gap if timedelta(minutes=10) <= gap <= timedelta(hours=1) else inferred_delta)
            else:
                end_dt = start_dt + inferred_delta
        spot_c = _to_cents(val_f, scale, tariff)
        result.extend(_expand_to_15min_slots(start_dt, end_dt, spot_c, tariff, tz_name, source))
    return result


def _parse_flat_day_array(
    values: list[Any],
    target_day: date,
    scale: float,
    tariff: TariffSettings,
    tz_name: str,
    source: str,
) -> list[PriceSlot]:
    tz = ZoneInfo(tz_name)
    numeric: list[float] = []
    for v in values:
        try:
            numeric.append(float(v))
        except (TypeError, ValueError):
            continue
    if not numeric:
        return []

    # Detect 15-min (92..100 values) vs 60-min (23..25 values)
    step = timedelta(minutes=15) if len(numeric) >= 80 else timedelta(hours=1)
    # Walk from local midnight in UTC steps so DST 23h/25h days align naturally
    start_local = datetime.combine(target_day, time(0, 0), tzinfo=tz)
    cursor_utc = start_local.astimezone(UTC)
    result: list[PriceSlot] = []
    for val in numeric:
        spot_c = _to_cents(val, scale, tariff)
        result.extend(
            _expand_to_15min_slots(cursor_utc, cursor_utc + step, spot_c, tariff, tz_name, source)
        )
        cursor_utc += step
    return result


def parse_ha_price_entity(
    state_obj: dict[str, Any],
    tariff: TariffSettings,
    tz_name: str,
    now_utc: datetime | None = None,
) -> list[PriceSlot]:
    """
    Parse Home Assistant spot price sensor attributes (Nord Pool, ENTSO-E, etc.)
    into deduplicated canonical 15-minute UTC PriceSlots.
    """
    now = now_utc or datetime.now(UTC)
    attrs = state_obj.get("attributes") or {}
    unit_hint = str(attrs.get("unit_of_measurement") or attrs.get("unit") or "")
    scale = _unit_scale(unit_hint, tariff, attrs)

    slots: list[PriceSlot] = []

    # 1. Structured timestamped arrays (Nord Pool raw_today/raw_tomorrow, ENTSO-E, spot-hinta.fi, Tibber)
    for key, src in (
        ("raw_today", "ha_nordpool"),
        ("raw_tomorrow", "ha_nordpool"),
        ("prices_today", "ha_entsoe"),
        ("prices_tomorrow", "ha_entsoe"),
        ("today_prices", "ha_generic"),
        ("tomorrow_prices", "ha_generic"),
        ("prices", "ha_entsoe"),
        ("data", "ha_generic"),
        ("raw", "ha_generic"),
        ("today", "ha_generic"),
        ("tomorrow", "ha_generic"),
    ):
        arr = attrs.get(key)
        if isinstance(arr, list) and arr and isinstance(arr[0], dict):
            slots.extend(_parse_dict_entries(arr, scale, tariff, tz_name, src))

    # 2. Fallback to simple float arrays (Nord Pool 'today' / 'tomorrow')
    if not slots:
        tz = ZoneInfo(tz_name)
        local_today = now.astimezone(tz).date()
        today_arr = attrs.get("today")
        if isinstance(today_arr, list) and today_arr:
            slots.extend(
                _parse_flat_day_array(today_arr, local_today, scale, tariff, tz_name, "ha_nordpool")
            )
        tomorrow_arr = attrs.get("tomorrow")
        if isinstance(tomorrow_arr, list) and tomorrow_arr and attrs.get("tomorrow_valid", True):
            slots.extend(
                _parse_flat_day_array(
                    tomorrow_arr,
                    local_today + timedelta(days=1),
                    scale,
                    tariff,
                    tz_name,
                    "ha_nordpool",
                )
            )

    # Deduplicate by slot_start and sort chronologically
    by_start: dict[datetime, PriceSlot] = {}
    for s in slots:
        by_start[s.slot_start] = s
    return [by_start[k] for k in sorted(by_start)]


def generate_fixed_price_slots(
    now_utc: datetime,
    tariff: TariffSettings,
    tz_name: str,
    spot_feedin_by_slot: dict[datetime, float] | None = None,
) -> list[PriceSlot]:
    """Generate 15-minute PriceSlots for a fixed-price electricity contract (day/night supported)."""
    tz = ZoneInfo(tz_name)
    local_today = now_utc.astimezone(tz).date()
    start_local = datetime.combine(local_today - timedelta(days=1), time(0, 0), tzinfo=tz)
    end_local = datetime.combine(local_today + timedelta(days=3), time(0, 0), tzinfo=tz)
    cursor = start_local.astimezone(UTC)
    end_utc = end_local.astimezone(UTC)
    step = timedelta(minutes=SLOT_MINUTES)
    vat_factor = 1.0 if tariff.fixed_price_includes_vat else 1.0 + (tariff.vat_percent / 100.0)
    slots: list[PriceSlot] = []
    while cursor < end_utc:
        local_dt = cursor.astimezone(tz)
        night = _is_night_hour(local_dt.hour, tariff.night_start_hour, tariff.night_end_hour)
        raw_energy = tariff.fixed_price_night_c if night else tariff.fixed_price_day_c
        energy_c = round(raw_energy * vat_factor, 3)
        # Fixed contracts bundle supplier margin into the fixed energy rate.
        fees = compute_fees_c_kwh(cursor, tariff, tz_name, include_margin=False)
        if tariff.feedin_mode == "fixed":
            feedin_c = round(tariff.feedin_fixed_c, 3)
        elif spot_feedin_by_slot and cursor in spot_feedin_by_slot:
            feedin_c = spot_feedin_by_slot[cursor]
        else:
            feedin_c = compute_feedin_c_kwh(energy_c, tariff)
        slots.append(
            PriceSlot(
                slot_start=cursor,
                slot_end=cursor + step,
                spot_price_c_kwh=energy_c,
                fees_c_kwh=round(fees, 3),
                total_price_c_kwh=round(energy_c + fees, 3),
                feedin_price_c_kwh=feedin_c,
                source="fixed",
            )
        )
        cursor += step
    return slots


def generate_demo_price_slots(
    now_utc: datetime, tariff: TariffSettings, tz_name: str
) -> list[PriceSlot]:
    """
    Generate a realistic 48-hour Nord Pool style spot price curve (cheap night, expensive morning/evening)
    for out-of-the-box simulator testing before Home Assistant is configured.
    """
    tz = ZoneInfo(tz_name)
    local_today = now_utc.astimezone(tz).date()
    start_utc = datetime.combine(local_today, time(0, 0), tzinfo=tz).astimezone(UTC)

    # Realistic Finnish/Nordic hourly spot profile (c/kWh)
    hourly_curve = [
        1.4, 0.9, 0.5, 0.4, 0.6, 1.8,   # 00-05: cheap night
        5.2, 11.4, 14.8, 12.6, 9.2, 6.8, # 06-11: morning peak
        4.5, 3.8, 4.1, 6.5, 10.9, 15.6,  # 12-17: midday dip -> ramp
        18.2, 16.4, 12.1, 7.9, 4.2, 2.3, # 18-23: evening peak -> wind down
    ]

    slots: list[PriceSlot] = []
    cursor = start_utc
    for day_offset in range(2):
        # Slightly shift tomorrow's curve so today vs tomorrow looks natural
        day_factor = 1.0 if day_offset == 0 else 0.88
        for h in range(24):
            base = hourly_curve[h] * day_factor
            for q in range(4):
                wobble = 0.25 * math.sin((h * 4 + q) * 0.7)
                spot_c = round(max(-0.5, base + wobble), 2)
                fees = compute_fees_c_kwh(cursor, tariff, tz_name)
                slots.append(
                    PriceSlot(
                        slot_start=cursor,
                        slot_end=cursor + timedelta(minutes=SLOT_MINUTES),
                        spot_price_c_kwh=spot_c,
                        fees_c_kwh=round(fees, 3),
                        total_price_c_kwh=round(spot_c + fees, 3),
                        feedin_price_c_kwh=compute_feedin_c_kwh(spot_c, tariff),
                        source="demo_nordpool",
                    )
                )
                cursor += timedelta(minutes=SLOT_MINUTES)
    return slots
