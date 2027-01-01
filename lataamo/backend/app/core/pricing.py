"""Tariff calculations shared by published and provisional electricity prices."""

from collections import defaultdict
from datetime import UTC, datetime, timedelta
from statistics import fmean, median
from typing import NamedTuple
from zoneinfo import ZoneInfo

from app.core.models import AppSettings, PriceSlot, TariffSettings

HISTORY_DAYS = 28
KEEP_DAYS = 42  # A whole month for its average, and some time to settle its costs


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


def fixed_energy_c_kwh(slot_start: datetime, tariff: TariffSettings, tz_name: str) -> float:
    """The contract's fixed energy price with VAT. It already includes the supplier's margin."""
    hour = slot_start.astimezone(ZoneInfo(tz_name)).hour
    night = _is_night_hour(hour, tariff.night_start_hour, tariff.night_end_hour)
    price = tariff.fixed_price_night_c if night else tariff.fixed_price_day_c
    return round(price * (1 if tariff.fixed_price_includes_vat else 1 + tariff.vat_percent / 100), 3)


class MonthAverage(NamedTuple):
    start: datetime
    end: datetime
    value: float
    final: bool


def month_bounds(moment: datetime, tz_name: str) -> tuple[datetime, datetime]:
    zone = ZoneInfo(tz_name)
    first = moment.astimezone(zone).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    following = (first + timedelta(days=32)).replace(day=1)
    return first.astimezone(UTC), following.astimezone(UTC)


def month_average(
    bounds: tuple[datetime, datetime], count: int, mean: float | None, recent: float | None,
) -> MonthAverage | None:
    """Unweighted average spot of a month. Quarters without a price are expected at the recent level."""
    total = (bounds[1] - bounds[0]) // timedelta(minutes=15)
    if mean is None:
        count, mean = 0, recent
    if mean is None:
        return None
    rest = mean if recent is None else recent
    return MonthAverage(*bounds, round((count * mean + (total - count) * rest) / total, 3), count >= total)


def with_effect(slot: PriceSlot, tariff: TariffSettings, tz_name: str, average: float) -> PriceSlot:
    """Price a market slot with a fixed price and a consumption effect (kulutusvaikutus).

    The bill is the fixed price plus the customer's average spot minus the month's average spot. Each
    kilowatt-hour therefore costs the fixed price + spot in its quarter − the month's average.
    """
    fixed = fixed_energy_c_kwh(slot.slot_start, tariff, tz_name)
    fees = round(
        compute_fees_c_kwh(slot.slot_start, tariff, tz_name, include_margin=False) + fixed - average, 3
    )
    return slot.model_copy(update={
        "fees_c_kwh": fees, "total_price_c_kwh": round(slot.spot_price_c_kwh + fees, 3),
        "fixed_price_c_kwh": fixed, "month_average_c_kwh": average,
    })


def compute_feedin_c_kwh(spot_c_with_vat: float, tariff: TariffSettings) -> float:
    if tariff.feedin_mode == "fixed":
        return round(tariff.feedin_fixed_c, 3)
    # Apply the contract deduction after choosing the export VAT basis.
    vat_factor = 1.0 + (tariff.vat_percent / 100.0)
    base = (
        spot_c_with_vat if tariff.feedin_includes_vat else spot_c_with_vat / vat_factor
    )
    return round(base - tariff.feedin_deduction_c, 3)


def reprice(slot: PriceSlot, old: AppSettings, new: AppSettings) -> PriceSlot | None:
    """Apply changed fees, taxes and time zone to a stored market price.

    None means the price belongs to another market or sensor, or was read in another unit.
    """
    was, tariff, tz_name = old.tariff, new.tariff, new.site.timezone
    if slot.source == "nordpool":
        same = (was.nordpool_area, was.currency) == (tariff.nordpool_area, tariff.currency)
        usable, taxed_here = same and tariff.price_source != "home_assistant", True
    else:
        same = (
            old.home_assistant.price_entity, old.site.timezone, was.ha_price_unit, was.ha_price_includes_vat,
        ) == (new.home_assistant.price_entity, tz_name, tariff.ha_price_unit, tariff.ha_price_includes_vat)
        usable, taxed_here = same and tariff.price_source in ("home_assistant", "fixed"), not tariff.ha_price_includes_vat
    if not usable:
        return None
    vat = (100 + tariff.vat_percent) / (100 + was.vat_percent) if taxed_here else 1
    spot = round(slot.spot_price_c_kwh * vat, 3)
    fees = round(compute_fees_c_kwh(slot.slot_start, tariff, tz_name), 3)
    return slot.model_copy(update={
        "spot_price_c_kwh": spot, "fees_c_kwh": fees, "total_price_c_kwh": round(spot + fees, 3),
        "feedin_price_c_kwh": compute_feedin_c_kwh(spot, tariff),
    })


class PriceForecast:
    """Estimate a missing quarter in local time. Estimates never enter the price cache."""

    def __init__(self, now: datetime, slots: list[PriceSlot], settings: AppSettings):
        self.tariff = settings.tariff
        self.zone = ZoneInfo(settings.site.timezone)
        self.history = defaultdict(list)
        self.averages, spot = {}, []
        cutoff = now - timedelta(days=HISTORY_DAYS)
        upcoming = []
        for slot in slots:
            if slot.source == "estimate":
                continue
            if slot.month_average_c_kwh is not None:
                self.averages[self._month(slot.slot_start)] = slot.month_average_c_kwh
                spot.append(slot.spot_price_c_kwh)
            if slot.slot_end > now:
                upcoming.append(slot.total_price_c_kwh)
            elif slot.slot_start >= cutoff:
                local = slot.slot_start.astimezone(self.zone)
                self.history[local.hour, local.minute].append(
                    (local.date(), slot.spot_price_c_kwh)
                )
        self.recent = fmean(spot) if spot else None
        # Cold start: retain the configured night total as the anchor.
        self.night = self.tariff.fallback_night_price_c
        if upcoming:
            self.night = (self.night + sorted(upcoming)[len(upcoming) // 4]) / 2

    def _month(self, start: datetime) -> tuple[int, int]:
        local = start.astimezone(self.zone)
        return local.year, local.month

    def estimate(self, start: datetime) -> tuple[PriceSlot, float]:
        """Return the unadjusted price and a separate ranking reserve in cents/kWh."""
        local = start.astimezone(self.zone)
        fees = compute_fees_c_kwh(start, self.tariff, self.zone.key)
        rows = self.history[local.hour, local.minute]
        weekday = local.weekday()
        effect = self.tariff.price_source == "consumption_effect"
        if effect:
            average = self.averages.get(self._month(start), self.recent)
            if average is None:  # Without any prices, assume no effect
                average = fixed_energy_c_kwh(start, self.tariff, self.zone.key)
        samples = [v for day, v in rows if day.weekday() == weekday]
        if len(samples) < 3:
            samples = [v for day, v in rows if (day.weekday() < 5) == (weekday < 5)]
        if len(samples) < 3:
            samples = [v for _, v in rows]
        if len(samples) >= 3:
            typical = median(samples)
            recent = median(v for _, v in sorted(rows)[-3:])
            spot = 0.75 * typical + 0.25 * recent
            reserve = max(1.0, median(abs(v - spot) for v in samples))
        else:
            night_fees = self.tariff.grid_transfer_night_c + self.tariff.electricity_tax_c
            if effect:
                night_fees += fixed_energy_c_kwh(start, self.tariff, self.zone.key) - average
            else:
                night_fees += self.tariff.supplier_margin_c
            spot = self.night - night_fees
            reserve = 3.0
        slot = PriceSlot(
            slot_start=start,
            slot_end=start + timedelta(minutes=15),
            source="estimate",
            spot_price_c_kwh=round(spot, 3),
            fees_c_kwh=round(fees, 3),
            total_price_c_kwh=round(spot + fees, 3),
            feedin_price_c_kwh=compute_feedin_c_kwh(spot, self.tariff),
        )
        return with_effect(slot, self.tariff, self.zone.key, average) if effect else slot, reserve
