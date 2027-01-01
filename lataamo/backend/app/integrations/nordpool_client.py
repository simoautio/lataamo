from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import httpx

from app.core.models import AppSettings, PriceSlot, TariffSettings
from app.core.planner import floor_to_slot
from app.integrations.price_parser import _expand_to_15min_slots, parse_iso

logger = logging.getLogger(__name__)

NORDPOOL_URL = "https://dataportal-api.nordpoolgroup.com/api/DayAheadPrices"
NORDPOOL_CURRENCIES = {"EUR", "SEK", "NOK", "DKK"}
CET = ZoneInfo("Europe/Oslo")


def parse_nordpool_day_ahead(
    payload: dict[str, Any],
    area: str,
    tariff: TariffSettings,
    tz_name: str,
) -> list[PriceSlot]:
    """Parse Nord Pool Data Portal DayAheadPrices JSON into canonical 15-min UTC PriceSlots.

    Nord Pool prices are delivered in <currency>/MWh excluding VAT (1 unit/MWh = 0.1 c/kWh).
    """
    entries = payload.get("multiAreaEntries")
    if not isinstance(entries, list):
        return []
    tz = ZoneInfo(tz_name)
    vat_factor = 1.0 + (tariff.vat_percent / 100.0)
    slots: list[PriceSlot] = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        per_area = entry.get("entryPerArea")
        if not isinstance(per_area, dict) or area not in per_area:
            continue
        try:
            price_per_mwh = float(per_area[area])
        except (TypeError, ValueError):
            continue
        start_dt = parse_iso(entry.get("deliveryStart"), tz)
        end_dt = parse_iso(entry.get("deliveryEnd"), tz)
        if start_dt is None or end_dt is None or end_dt <= start_dt:
            continue
        start_aligned = floor_to_slot(start_dt)
        end_aligned = start_aligned + (end_dt - start_dt)
        spot_c = round((price_per_mwh / 10.0) * vat_factor, 4)
        slots.extend(
            _expand_to_15min_slots(
                start_aligned, end_aligned, spot_c, tariff, tz_name, "nordpool"
            )
        )
    by_start: dict[datetime, PriceSlot] = {s.slot_start: s for s in slots}
    return [by_start[k] for k in sorted(by_start)]


class NordPoolClient:
    """Polite async fetcher for Nord Pool 15-minute day-ahead prices."""

    def __init__(
        self,
        get_settings: Callable[[], AppSettings],
        is_demo: Callable[[], bool],
        on_prices_updated: Callable[[list[PriceSlot]], Awaitable[None]],
        now_fn: Callable[[], datetime] | None = None,
        history_gaps: Callable[[], Awaitable[list[date]]] | None = None,
    ) -> None:
        self._get_settings = get_settings
        self._is_demo = is_demo
        self._on_prices_updated = on_prices_updated
        self._now = now_fn or (lambda: datetime.now(UTC))
        self._history_gaps = history_gaps
        self._history_checked: date | None = None
        self._http = httpx.AsyncClient(
            timeout=10.0,
            headers={"User-Agent": "Lataamo", "Accept": "application/json"},
        )
        self._task: asyncio.Task[None] | None = None
        self._wake = asyncio.Event()
        self._stop = asyncio.Event()
        self.last_error: str | None = None
        self.last_fetch_at: datetime | None = None
        self._last_slot_end: datetime | None = None

    def start(self) -> None:
        self._stop.clear()
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._run_loop(), name="nordpool-client")

    async def stop(self) -> None:
        self._stop.set()
        self._wake.set()
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
        await self._http.aclose()

    def trigger_refresh(self) -> None:
        self._last_slot_end = None
        self._history_checked = None
        self._wake.set()

    async def fetch_day(
        self, day: date, area: str, currency: str, tariff: TariffSettings, tz_name: str
    ) -> list[PriceSlot]:
        api_currency = currency.upper() if currency.upper() in NORDPOOL_CURRENCIES else "EUR"
        resp = await self._http.get(
            NORDPOOL_URL,
            params={
                "date": day.isoformat(),
                "market": "DayAhead",
                "deliveryArea": area,
                "currency": api_currency,
            },
        )
        if resp.status_code == 204 or not resp.content:
            return []
        resp.raise_for_status()
        return parse_nordpool_day_ahead(resp.json(), area, tariff, tz_name)

    async def fetch_now(self) -> list[PriceSlot]:
        settings = self._get_settings()
        if not settings.tariff.needs_nordpool or self._is_demo():
            return []
        now = self._now()
        tz = ZoneInfo(settings.site.timezone)
        local_today = now.astimezone(tz).date()
        area = settings.tariff.nordpool_area
        currency = settings.tariff.currency
        # Include yesterday's CET delivery day to cover midnight for EET/EEST zones (FI/EE/LV/LT).
        days = [
            local_today - timedelta(days=1),
            local_today,
            local_today + timedelta(days=1),
        ]
        all_slots: dict[datetime, PriceSlot] = {}
        had_error: str | None = None
        for day in days:
            try:
                day_slots = await self.fetch_day(
                    day, area, currency, settings.tariff, settings.site.timezone
                )
                for s in day_slots:
                    all_slots[s.slot_start] = s
            except Exception as exc:
                had_error = f"{day}: {exc}"
                logger.warning("Nord Pool fetch failed for %s (%s): %s", area, day, exc)

        ordered = [all_slots[k] for k in sorted(all_slots)]
        if ordered:
            self.last_error = None
            self.last_fetch_at = now
            self._last_slot_end = ordered[-1].slot_end
            await self._on_prices_updated(ordered)
            logger.info(
                "Loaded %d Nord Pool 15-min price slots for %s (through %s)",
                len(ordered),
                area,
                ordered[-1].slot_end.isoformat(),
            )
        elif had_error:
            self.last_error = had_error
        if ordered and self._history_gaps and self._history_checked != local_today:
            await self._fetch_history(settings, local_today)
        return ordered

    async def _fetch_history(self, settings: AppSettings, today: date) -> None:
        """Fetch earlier days that a monthly average needs. Current prices are already in use."""
        tariff, zone = settings.tariff, settings.site.timezone
        found: list[PriceSlot] = []
        checked: date | None = today
        for day in await self._history_gaps():
            try:
                slots = await self.fetch_day(day, tariff.nordpool_area, tariff.currency, tariff, zone)
            except Exception as exc:
                logger.warning("Nord Pool history fetch failed for %s: %s", day, exc)
                checked = None  # Continue from here after the next price update
                break
            latest = self._get_settings()
            if latest.tariff != tariff or latest.site.timezone != zone:
                return
            found += slots
        self._history_checked = checked  # Before storing: a settings change meanwhile must reset it
        if found:
            await self._on_prices_updated(found)
            logger.info("Loaded %d earlier Nord Pool price slots for the monthly average", len(found))

    def _next_delay_s(self) -> float:
        now = self._now()
        if self.last_error:
            return 300.0
        settings = self._get_settings()
        tz = ZoneInfo(settings.site.timezone)
        local_tomorrow_end = datetime.combine(
            now.astimezone(tz).date() + timedelta(days=1),
            datetime.min.time(),
            tzinfo=tz,
        ) + timedelta(hours=22)
        if self._last_slot_end and self._last_slot_end >= local_tomorrow_end.astimezone(UTC):
            # Already have today + tomorrow; re-check every 3 hours.
            return 3 * 3600.0
        cet_now = now.astimezone(CET)
        if cet_now.hour >= 13 or (cet_now.hour == 12 and cet_now.minute >= 45):
            # Day-ahead auction publishes ~12:45-13:15 CET; poll every 15 min until tomorrow arrives.
            return 900.0
        return 3600.0

    async def _run_loop(self) -> None:
        while not self._stop.is_set():
            self._wake.clear()
            settings = self._get_settings()
            if settings.tariff.needs_nordpool and not self._is_demo():
                try:
                    await self.fetch_now()
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    self.last_error = str(exc)
                    logger.warning("Nord Pool refresh error: %s", exc)
                delay = self._next_delay_s()
            else:
                delay = 30.0
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=delay)
            except TimeoutError:
                pass
