from __future__ import annotations

from datetime import UTC, datetime

from app.core.models import TariffSettings
from app.integrations.price_parser import parse_ha_price_entity


def test_parse_nordpool_raw_hourly_expands_to_15min_with_day_night_fees() -> None:
    tariff = TariffSettings(
        ha_price_includes_vat=True,
        ha_price_unit="eur_kwh",
        grid_transfer_day_c=5.0,
        grid_transfer_night_c=2.0,
        night_start_hour=22,
        night_end_hour=7,
        electricity_tax_c=2.5,
        supplier_margin_c=0.5,
    )
    ha_state = {
        "state": "0.10",
        "attributes": {
            "unit_of_measurement": "EUR/kWh",
            "raw_today": [
                {
                    "start": "2026-12-12T21:00:00+02:00",
                    "end": "2026-12-12T22:00:00+02:00",
                    "value": 0.12,
                },
                {
                    "start": "2026-12-12T22:00:00+02:00",
                    "end": "2026-12-12T23:00:00+02:00",
                    "value": 0.04,
                },
            ],
        },
    }

    slots = parse_ha_price_entity(ha_state, tariff, "Europe/Helsinki")
    assert len(slots) == 8  # 2 hours * 4 slots

    # 21:00 local = day transfer (5.0 + 2.5 + 0.5 = 8.0) + 12.0 spot = 20.0 c/kWh
    assert slots[0].spot_price_c_kwh == 12.0
    assert slots[0].fees_c_kwh == 8.0
    assert slots[0].total_price_c_kwh == 20.0

    # 22:00 local = night transfer (2.0 + 2.5 + 0.5 = 5.0) + 4.0 spot = 9.0 c/kWh
    assert slots[4].spot_price_c_kwh == 4.0
    assert slots[4].fees_c_kwh == 5.0
    assert slots[4].total_price_c_kwh == 9.0


def test_parse_entsoe_15min_with_vat_addition() -> None:
    tariff = TariffSettings(
        vat_percent=25.0,
        ha_price_includes_vat=False,
        ha_price_unit="c_kwh",
        grid_transfer_day_c=4.0,
        grid_transfer_night_c=2.0,
        electricity_tax_c=0.0,
        supplier_margin_c=0.0,
    )
    ha_state = {
        "state": "8.0",
        "attributes": {
            "unit_of_measurement": "c/kWh",
            "prices_today": [
                {"time": "2026-06-15T12:00:00+03:00", "price": 8.0},
                {"time": "2026-06-15T12:15:00+03:00", "price": 12.0},
            ],
        },
    }
    slots = parse_ha_price_entity(ha_state, tariff, "Europe/Helsinki")
    assert len(slots) == 2
    assert slots[0].spot_price_c_kwh == 10.0  # 8 * 1.25
    assert slots[0].total_price_c_kwh == 14.0
    assert slots[1].spot_price_c_kwh == 15.0  # 12 * 1.25


def test_parse_flat_today_tomorrow_arrays() -> None:
    tariff = TariffSettings(ha_price_unit="c_kwh", ha_price_includes_vat=True)
    now = datetime(2026, 12, 12, 10, 0, tzinfo=UTC)
    ha_state = {
        "state": "5.0",
        "attributes": {
            "today": [5.0] * 24,
            "tomorrow": [3.0] * 24,
            "tomorrow_valid": True,
        },
    }
    slots = parse_ha_price_entity(ha_state, tariff, "UTC", now_utc=now)
    assert len(slots) == 48 * 4


def _hours(*values):
    return [
        {"start": f"2026-12-12T{h:02d}:00:00+02:00", "end": f"2026-12-12T{h + 1:02d}:00:00+02:00", "value": v}
        for h, v in enumerate(values)
    ]


def _spots(unit, *values):
    tariff = TariffSettings(ha_price_includes_vat=True)
    attrs = {"raw_today": _hours(*values)}
    if unit:
        attrs["unit_of_measurement"] = unit
    slots = parse_ha_price_entity({"state": "0", "attributes": attrs}, tariff, "Europe/Helsinki")
    return [s.spot_price_c_kwh for s in slots[::4]]


def test_price_units_per_mwh_and_per_entity_guess() -> None:
    assert _spots("EUR/MWh", 50, -12) == [5.0, -1.2]
    assert _spots("c/kWh", 0.4, 5.2) == [0.4, 5.2]
    # Without a unit the guess is made once per entity, not per value.
    assert _spots("", 0.4, 5.2) == [0.4, 5.2]
    assert _spots("", 0.04, 0.12) == [4.0, 12.0]


def test_explicit_eur_mwh_unit_override() -> None:
    tariff = TariffSettings(ha_price_includes_vat=True, ha_price_unit="eur_mwh")
    attrs = {"raw_today": _hours(50, 120)}  # sensor reports no unit
    slots = parse_ha_price_entity({"state": "0", "attributes": attrs}, tariff, "Europe/Helsinki")
    assert [s.spot_price_c_kwh for s in slots[::4]] == [5.0, 12.0]


def test_parse_spot_hinta_fi_data_attribute_with_capitalised_keys() -> None:
    tariff = TariffSettings(ha_price_includes_vat=True, vat_percent=25.5)
    entity = {
        "state": "0.0788",
        "attributes": {
            "unit_of_measurement": "€/kWh",
            "data": [
                {"DateTime": "2026-12-15T00:00:00+02:00", "PriceNoTax": 0.15183, "PriceWithTax": 0.19055},
                {"DateTime": "2026-12-15T00:15:00+02:00", "PriceNoTax": 0.15, "PriceWithTax": 0.18825},
                {"DateTime": "2026-12-15T00:30:00+02:00", "PriceNoTax": 0.1, "PriceWithTax": 0.12550},
            ],
        },
    }
    slots = parse_ha_price_entity(entity, tariff, "Europe/Helsinki", datetime(2026, 12, 14, 22, 0, tzinfo=UTC))
    assert len(slots) == 3
    assert slots[0].slot_start == datetime(2026, 12, 14, 22, 0, tzinfo=UTC)
    assert [round(s.spot_price_c_kwh, 3) for s in slots] == [19.055, 18.825, 12.55]

    # Without VAT in the sensor price Lataamo adds the VAT itself from the no-tax field.
    tariff.ha_price_includes_vat = False
    slots = parse_ha_price_entity(entity, tariff, "Europe/Helsinki", datetime(2026, 12, 14, 22, 0, tzinfo=UTC))
    assert round(slots[0].spot_price_c_kwh, 3) == round(15.183 * 1.255, 3)
