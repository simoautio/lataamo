"""Changing contract details must not erase the price history used for forecasts."""

from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, Mock

import pytest

from app.core.clock import ManualClock
from app.core.controller import ChargingController
from app.core.models import ChargerDriverType
from app.db.database import Database
from app.db.repository import Repository
from app.integrations.price_parser import _expand_to_15min_slots

NOW = datetime(2026, 12, 12, 6, 30, tzinfo=UTC)
START = NOW - timedelta(days=5)


def prices(settings, source):
    return [
        slot
        for hour in range(24 * 6)
        for slot in _expand_to_15min_slots(
            START + timedelta(hours=hour), START + timedelta(hours=hour + 1), 5 + hour % 7,
            settings.tariff, settings.site.timezone, source,
        )
    ]


@pytest.fixture
async def priced():
    db = Database(":memory:")
    await db.init()
    c = ChargingController(Repository(db), ManualClock(NOW), ocpp_driver=AsyncMock())
    c.settings.charger.driver = ChargerDriverType.OCPP
    c.ha_client.restart = AsyncMock()
    c.nordpool_client.trigger_refresh = Mock()
    await c.repo.upsert_price_slots(prices(c.settings, "nordpool"))
    await c._reload_price_cache()
    try:
        yield c
    finally:
        await db.close()


async def change(c, **tariff):
    new = c.settings.model_copy(deep=True)
    for key, value in tariff.items():
        setattr(new.site if key == "timezone" else new.home_assistant if key == "price_entity" else new.tariff, key, value)
    await c.update_settings(new)


def same(actual, expected):
    assert len(actual) == len(expected)
    for a, b in zip(actual, expected, strict=True):
        assert (a.slot_start, a.slot_end, a.source) == (b.slot_start, b.slot_end, b.source)
        for key in ("spot_price_c_kwh", "fees_c_kwh", "total_price_c_kwh", "feedin_price_c_kwh"):
            assert getattr(a, key) == pytest.approx(getattr(b, key), abs=0.002), key


@pytest.mark.parametrize("tariff", [
    {"grid_transfer_day_c": 6.1, "electricity_tax_c": 3.0, "supplier_margin_c": 0.2},
    {"night_start_hour": 23, "night_end_hour": 6},
    {"timezone": "Europe/Stockholm"},
    {"feedin_mode": "fixed", "feedin_fixed_c": 4.0},
])
async def test_changed_fees_are_applied_to_the_kept_history(priced, tariff):
    c = priced
    await change(c, **tariff)
    same(c.price_slots, prices(c.settings, "nordpool"))


async def test_changed_vat_scales_the_history(priced):
    c = priced
    before = c.price_slots
    await change(c, vat_percent=10.0)
    assert len(c.price_slots) == len(before)
    assert c.price_slots[0].spot_price_c_kwh == pytest.approx(before[0].spot_price_c_kwh * 1.10 / 1.255, abs=0.002)


async def test_history_survives_a_visit_to_a_fixed_price(priced):
    c = priced
    await change(c, price_source="fixed")
    await change(c, supplier_margin_c=1.0)
    await change(c, price_source="nordpool")
    same(c.price_slots, prices(c.settings, "nordpool"))


@pytest.mark.parametrize("tariff", [
    {"nordpool_area": "SE3"}, {"currency": "SEK"}, {"price_source": "home_assistant"},
])
async def test_prices_from_another_market_are_dropped(priced, tariff):
    c = priced
    await change(c, **tariff)
    assert c.price_slots == []


@pytest.mark.parametrize(("setting", "kept"), [
    ({"supplier_margin_c": 1.0}, True), ({"price_entity": "sensor.other"}, False),
    ({"ha_price_unit": "eur_mwh"}, False), ({"price_source": "nordpool"}, False),
])
async def test_home_assistant_prices(priced, setting, kept):
    c = priced
    await change(c, price_source="home_assistant", price_entity="sensor.price")
    c.settings.home_assistant.enabled = True
    await c.repo.upsert_price_slots(prices(c.settings, "ha_nordpool"))
    await change(c, **setting)
    assert bool(c.price_slots) is kept
    if kept:
        same(c.price_slots, prices(c.settings, "ha_nordpool"))
