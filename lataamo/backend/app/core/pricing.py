"""Tariff calculations shared by published and provisional electricity prices."""

from collections import defaultdict
from datetime import datetime, timedelta
from statistics import median
from zoneinfo import ZoneInfo

from app.core.models import AppSettings, PriceSlot, TariffSettings

HISTORY_DAYS = 28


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
        usable, taxed_here = same and tariff.price_source != "nordpool", not tariff.ha_price_includes_vat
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
        cutoff = now - timedelta(days=HISTORY_DAYS)
        upcoming = []
        for slot in slots:
            if slot.source == "estimate":
                continue
            if slot.slot_end > now:
                upcoming.append(slot.total_price_c_kwh)
            elif slot.slot_start >= cutoff:
                local = slot.slot_start.astimezone(self.zone)
                self.history[local.hour, local.minute].append(
                    (local.date(), slot.spot_price_c_kwh)
                )
        # Cold start: retain the configured night total as the anchor.
        self.night = self.tariff.fallback_night_price_c
        if upcoming:
            self.night = (self.night + sorted(upcoming)[len(upcoming) // 4]) / 2

    def estimate(self, start: datetime) -> tuple[PriceSlot, float]:
        """Return the unadjusted price and a separate ranking reserve in cents/kWh."""
        local = start.astimezone(self.zone)
        fees = compute_fees_c_kwh(start, self.tariff, self.zone.key)
        rows = self.history[local.hour, local.minute]
        weekday = local.weekday()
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
            night_fees = (
                self.tariff.grid_transfer_night_c
                + self.tariff.electricity_tax_c
                + self.tariff.supplier_margin_c
            )
            spot = self.night - night_fees
            reserve = 3.0
        return PriceSlot(
            slot_start=start,
            slot_end=start + timedelta(minutes=15),
            source="estimate",
            spot_price_c_kwh=round(spot, 3),
            fees_c_kwh=round(fees, 3),
            total_price_c_kwh=round(spot + fees, 3),
            feedin_price_c_kwh=compute_feedin_c_kwh(spot, self.tariff),
        ), reserve
