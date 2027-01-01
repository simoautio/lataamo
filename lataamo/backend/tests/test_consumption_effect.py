"""A fixed price with a consumption effect: fixed price + spot in the quarter − the month's average spot."""

from datetime import UTC, date, datetime, timedelta
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi.testclient import TestClient

from app.config import runtime_config
from app.core.clock import ManualClock
from app.core.controller import ChargingController
from app.core.journal import settings_summary
from app.core.models import (
    AppSettings,
    ChargerDriverType,
    ChargerState,
    PriceSlot,
    TariffSettings,
)
from app.core.pricing import (
    MonthAverage,
    PriceForecast,
    month_average,
    month_bounds,
    with_effect,
)
from app.db.database import Database
from app.db.repository import Repository
from app.integrations.nordpool_client import NordPoolClient
from app.integrations.price_parser import _expand_to_15min_slots
from app.main import create_app

TZ = "Europe/Helsinki"
NOW = datetime(2026, 12, 12, 6, 30, tzinfo=UTC)
DECEMBER = datetime(2026, 11, 30, 22, tzinfo=UTC)
JANUARY = datetime(2026, 12, 31, 22, tzinfo=UTC)
CONTRACT = dict(
    price_source="consumption_effect", fixed_price_day_c=8.0, fixed_price_night_c=8.0,
    grid_transfer_day_c=4.0, grid_transfer_night_c=2.0, electricity_tax_c=3.0, supplier_margin_c=0.5,
)


def market(start, end, price, settings, source="nordpool"):
    """Hourly market prices. The price is a number or a function of the hour's start."""
    slots, hour = [], start
    while hour < end:
        spot = price(hour) if callable(price) else price
        slots += _expand_to_15min_slots(hour, hour + timedelta(hours=1), spot, settings.tariff, TZ, source)
        hour += timedelta(hours=1)
    return slots


def at(controller, moment):
    return next(s for s in controller.price_slots if s.slot_start == moment)


@pytest.fixture
async def c():
    db = Database(":memory:")
    await db.init()
    controller = ChargingController(Repository(db), ManualClock(NOW), ocpp_driver=AsyncMock())
    controller.settings.charger.driver = ChargerDriverType.OCPP
    controller.settings.tariff = TariffSettings(**CONTRACT)
    controller.ha_client.restart = AsyncMock()
    controller.nordpool_client.trigger_refresh = Mock()
    try:
        yield controller
    finally:
        await db.close()


# --- The price of one kilowatt-hour -------------------------------------------------

def test_price_is_fixed_price_plus_spot_minus_the_month_average():
    slot = PriceSlot(slot_start=NOW, slot_end=NOW + timedelta(minutes=15), spot_price_c_kwh=2.0,
                     fees_c_kwh=7.5, total_price_c_kwh=9.5, feedin_price_c_kwh=1.3, source="nordpool")
    priced = with_effect(slot, TariffSettings(**CONTRACT), TZ, 6.0)
    # 8 + 2 − 6 energy, 4 transfer, 3 tax. The spot margin is not part of this contract.
    assert priced.total_price_c_kwh == pytest.approx(11.0)
    assert priced.spot_price_c_kwh == 2.0
    assert priced.feedin_price_c_kwh == 1.3
    assert (priced.fixed_price_c_kwh, priced.month_average_c_kwh) == (8.0, 6.0)


def test_fixed_price_can_differ_at_night_and_exclude_vat():
    tariff = TariffSettings(**{**CONTRACT, "fixed_price_night_c": 6.0, "fixed_price_includes_vat": False,
                               "vat_percent": 25.0})
    day, night = (
        with_effect(PriceSlot(slot_start=start, slot_end=start + timedelta(minutes=15), spot_price_c_kwh=5,
                              fees_c_kwh=0, total_price_c_kwh=5), tariff, TZ, 5.0).total_price_c_kwh
        for start in (datetime(2026, 12, 12, 10, tzinfo=UTC), datetime(2026, 12, 12, 0, tzinfo=UTC))
    )
    assert day == pytest.approx(8 * 1.25 + 4 + 3)
    assert night == pytest.approx(6 * 1.25 + 2 + 3)


# --- The month's average ------------------------------------------------------------

def test_month_follows_local_time_and_summer_time():
    assert month_bounds(NOW, TZ) == (DECEMBER, JANUARY)
    start, end = month_bounds(datetime(2026, 3, 31, 21, 30, tzinfo=UTC), TZ)
    assert (start, end) == (datetime(2026, 3, 31, 21, tzinfo=UTC), datetime(2026, 4, 30, 21, tzinfo=UTC))
    start, end = month_bounds(datetime(2026, 3, 5, tzinfo=UTC), TZ)
    assert end - start == timedelta(days=31, hours=-1)


def test_unknown_days_use_the_recent_price_level():
    whole = 31 * 96
    average = month_average((DECEMBER, JANUARY), count=whole // 4, mean=2.0, recent=6.0)
    assert average == MonthAverage(DECEMBER, JANUARY, 5.0, False)
    assert month_average((DECEMBER, JANUARY), whole, 4.5, recent=6.0) == MonthAverage(DECEMBER, JANUARY, 4.5, True)
    assert month_average((DECEMBER, JANUARY), 0, None, recent=6.0).value == 6.0
    assert month_average((DECEMBER, JANUARY), 0, None, recent=None) is None


async def test_plan_prices_use_the_average_of_stored_market_prices(c):
    await c.repo.upsert_price_slots(market(DECEMBER, JANUARY, lambda h: 10.0 if h.hour < 12 else 2.0, c.settings))
    await c._reload_price_cache()
    slot = at(c, NOW)
    assert slot.month_average_c_kwh == pytest.approx(6.0)
    assert slot.total_price_c_kwh == pytest.approx(8 + 10 - 6 + 4 + 3)


async def test_each_month_has_its_own_average(c):
    c.clock.set(JANUARY - timedelta(hours=6))
    await c.repo.upsert_price_slots(market(DECEMBER, JANUARY, 4.0, c.settings))
    await c.repo.upsert_price_slots(market(JANUARY, JANUARY + timedelta(days=1), 9.0, c.settings))
    await c._reload_price_cache()
    december, january = at(c, JANUARY - timedelta(minutes=15)), at(c, JANUARY)
    assert december.month_average_c_kwh == pytest.approx(4.0)
    # One known day must not set the average for a whole month: the rest follows recent weeks.
    assert 4.0 < january.month_average_c_kwh < 4.7


async def test_other_market_prices_do_not_count(c):
    await c.repo.upsert_price_slots(market(DECEMBER, NOW, 50.0, c.settings, "ha_nordpool"))
    await c.repo.upsert_price_slots(market(NOW.replace(minute=0), NOW + timedelta(hours=20), 5.0, c.settings))
    await c._reload_price_cache()
    assert {s.source for s in c.price_slots} == {"nordpool"}
    assert at(c, NOW).month_average_c_kwh == pytest.approx(5.0)


async def test_changing_to_and_from_the_contract_keeps_market_prices(c):
    c.settings.tariff = TariffSettings(**{**CONTRACT, "price_source": "nordpool"})
    await c.repo.upsert_price_slots(market(DECEMBER, NOW + timedelta(hours=12), 5.0, c.settings))
    await c._reload_price_cache()
    before = c.price_slots

    async def choose(source):
        new = c.settings.model_copy(deep=True)
        new.tariff.price_source = source
        await c.update_settings(new)

    await choose("consumption_effect")
    c.nordpool_client.trigger_refresh.assert_called()
    assert at(c, NOW).total_price_c_kwh == pytest.approx(8 + 4 + 3)
    await choose("nordpool")
    assert c.price_slots == before


async def test_demo_shows_the_contract_price(c):
    c.settings.charger.driver = ChargerDriverType.MOCK
    await c._reload_price_cache()
    slot = c.price_slots[40]
    assert slot.total_price_c_kwh == pytest.approx(
        8 + slot.spot_price_c_kwh - slot.month_average_c_kwh + 4 + 3, abs=0.01)


# --- Prices that are not published yet ----------------------------------------------

def test_estimate_uses_the_contract_price():
    settings = AppSettings(tariff=TariffSettings(**CONTRACT))
    slots = [with_effect(s, settings.tariff, TZ, 6.0)
             for s in market(NOW - timedelta(days=9), NOW, 5.0, settings)]
    slot, _ = PriceForecast(NOW, slots, settings).estimate(NOW + timedelta(hours=1))
    assert slot.total_price_c_kwh == pytest.approx(8 + 5 - 6 + 4 + 3)
    assert (slot.fixed_price_c_kwh, slot.month_average_c_kwh) == (8.0, 6.0)
    # No prices are known for January. Its average follows recent prices.
    slot, _ = PriceForecast(NOW, slots, settings).estimate(JANUARY + timedelta(hours=10))
    assert slot.total_price_c_kwh == pytest.approx(8 + 4 + 3)


def test_estimate_without_any_prices_keeps_the_fallback_night_price():
    settings = AppSettings(tariff=TariffSettings(**CONTRACT, fallback_night_price_c=9.0))
    slot, _ = PriceForecast(NOW, [], settings).estimate(datetime(2026, 12, 13, 0, tzinfo=UTC))
    assert slot.total_price_c_kwh == pytest.approx(9.0)


# --- Fetching the month's earlier days ----------------------------------------------

async def test_missing_days_reach_the_start_of_the_month_and_the_forecast_history(c):
    await c.repo.upsert_price_slots(
        market(datetime(2026, 12, 4, 23, tzinfo=UTC), datetime(2026, 12, 6, 23, tzinfo=UTC), 5.0, c.settings))
    days = await c._missing_price_days()
    # Delivery days run from midnight to midnight in Central Europe. Yesterday onwards is always fetched.
    assert days == [d for d in (date(2026, 11, 14) + timedelta(days=i) for i in range(27))
                    if d not in (date(2026, 12, 5), date(2026, 12, 6))]
    c.clock.set(JANUARY - timedelta(hours=3))
    assert (await c._missing_price_days())[0] == date(2026, 11, 30)
    c.settings.tariff.price_source = "nordpool"
    assert await c._missing_price_days() == []


def client(gaps, fetch):
    settings = AppSettings(tariff=TariffSettings(**CONTRACT))
    updated = AsyncMock()
    np = NordPoolClient(lambda: settings, lambda: False, updated, lambda: NOW, history_gaps=gaps)
    np.fetch_day = AsyncMock(side_effect=fetch)
    return np, settings, updated


def one_slot(day, *_):
    start = datetime(day.year, day.month, day.day, 12, tzinfo=UTC)
    return [PriceSlot(slot_start=start, slot_end=start + timedelta(minutes=15), spot_price_c_kwh=1,
                      fees_c_kwh=0, total_price_c_kwh=1, source="nordpool")]


async def test_history_is_fetched_after_todays_prices_and_only_once_a_day():
    old = [date(2026, 12, 1), date(2026, 12, 2)]
    gaps = AsyncMock(return_value=old)
    np, _, updated = client(gaps, one_slot)
    await np.fetch_now()
    assert [call.args[0].day for call in np.fetch_day.await_args_list] == [11, 12, 13, 1, 2]
    assert [[s.slot_start.day for s in call.args[0]] for call in updated.await_args_list] == [[11, 12, 13], [1, 2]]
    await np.fetch_now()
    assert gaps.await_count == 1
    np.trigger_refresh()
    await np.fetch_now()
    assert gaps.await_count == 2


async def test_failed_history_keeps_what_was_fetched_and_tries_again():
    def fetch(day, *_):
        if day == date(2026, 12, 2):
            raise OSError("offline")
        return one_slot(day)

    gaps = AsyncMock(return_value=[date(2026, 12, 1), date(2026, 12, 2), date(2026, 12, 3)])
    np, _, updated = client(gaps, fetch)
    await np.fetch_now()
    assert [s.slot_start.day for s in updated.await_args_list[1].args[0]] == [1]
    assert np.last_error is None  # Current prices arrived, so charging is not affected.
    await np.fetch_now()
    assert gaps.await_count == 2


async def test_history_of_the_old_market_is_not_stored_after_a_settings_change():
    np, settings, updated = client(AsyncMock(return_value=[date(2026, 12, 1)]), None)

    def fetch(day, *_):
        if day == date(2026, 12, 1):
            settings.tariff = settings.tariff.model_copy(update={"nordpool_area": "SE3"})
        return one_slot(day)

    np.fetch_day.side_effect = fetch
    await np.fetch_now()
    assert updated.await_count == 1


async def test_settings_changed_while_history_is_stored_start_a_new_fetch():
    gaps = AsyncMock(return_value=[date(2026, 12, 1)])
    np, _, updated = client(gaps, one_slot)

    async def store(slots):
        if slots[0].slot_start.day == 1:
            np.trigger_refresh()

    updated.side_effect = store
    await np.fetch_now()
    await np.fetch_now()
    assert gaps.await_count == 2


# --- Costs follow the average until the month ends ----------------------------------

async def charge(c, when, average, *, grid=8.0, solar=2.0, close=True, total=10.0):
    session = await c.repo.create_session(when, "ocpp", "smart")
    result = await c.repo.record_session_sample(
        session_id=session.id, timestamp=when + timedelta(minutes=5), interval_s=300,
        ev_kwh_delta=grid + solar, solar_kwh_delta=solar, grid_kwh_delta=grid,
        spot_price_c_kwh=3.0, total_price_c_kwh=total, cost_delta=grid * total / 100,
        offered_current_a=16, mode="smart", meter_wh=0, baseline_immediate_cost=2.0,
        month_average_c_kwh=average,
    )
    if close:
        await c.repo.close_session(session.id, when + timedelta(hours=1))
    return result.id


async def cost(c, session_id):
    session = await c.repo.get_session(session_id)
    return session.total_cost, session.baseline_immediate_cost


async def test_costs_follow_the_new_average(c):
    old = await charge(c, NOW - timedelta(days=20), 6.0)
    spot = await charge(c, NOW - timedelta(days=4), None)
    session = await charge(c, NOW - timedelta(days=3), 6.0)
    assert await c.repo.reprice_month(MonthAverage(DECEMBER, JANUARY, 5.0, False))
    # The average fell by 1 c, so each kilowatt-hour from the grid costs 1 c more.
    assert await cost(c, session) == (pytest.approx(0.88), pytest.approx(2.1))
    assert await cost(c, old) == await cost(c, spot) == (pytest.approx(0.8), pytest.approx(2.0))
    sample, = await c.repo.get_session_samples(session)
    assert (sample["total_price_c_kwh"], sample["cost_delta"]) == (11.0, 0.88)
    assert not await c.repo.reprice_month(MonthAverage(DECEMBER, JANUARY, 5.0, False))
    assert (await cost(c, session))[0] == pytest.approx(0.88)


async def test_control_loop_settles_costs_when_prices_arrive(c):
    c.ocpp_driver.get_state.return_value = ChargerState(connected=False)
    c.ocpp_driver.get_diagnostics = Mock(return_value={})
    session = await charge(c, NOW - timedelta(days=3), 6.0)
    await c._on_prices_updated(market(DECEMBER, JANUARY, 4.0, c.settings))
    assert await cost(c, session) == (pytest.approx(0.8), pytest.approx(2.0))
    await c.run_once()
    assert (await cost(c, session))[0] == pytest.approx(0.8 + 8 * 0.02)


async def test_last_month_is_settled_only_when_all_its_prices_are_known(c):
    c.clock.set(JANUARY + timedelta(days=2))
    session = await charge(c, NOW, 6.0)
    await c.repo.upsert_price_slots(market(DECEMBER + timedelta(days=1), JANUARY, 4.0, c.settings))
    await c._reload_price_cache()
    await c._settle_months()
    assert (await cost(c, session))[0] == pytest.approx(0.8)
    await c.repo.upsert_price_slots(market(DECEMBER, DECEMBER + timedelta(days=1), 4.0, c.settings))
    await c._reload_price_cache()
    await c._settle_months()
    assert (await cost(c, session))[0] == pytest.approx(0.96)


async def test_active_session_shows_the_settled_cost(c):
    session = await charge(c, NOW - timedelta(hours=2), 6.0, close=False)
    c._active_session = await c.repo.get_active_session()
    await c.repo.upsert_price_slots(market(DECEMBER, JANUARY, 4.0, c.settings))
    await c._reload_price_cache()
    await c._settle_months()
    assert c._active_session.id == session
    assert c._active_session.total_cost == pytest.approx(0.96)


async def test_recorded_energy_remembers_its_average(c):
    await c.repo.upsert_price_slots(market(DECEMBER, NOW + timedelta(hours=12), 5.0, c.settings))
    await c._reload_price_cache()
    c._active_session = await c.repo.create_session(NOW, "ocpp", "smart")
    c._pending_sample_kwh = c._pending_grid_kwh = 1.0
    c._pending_cost = 0.15
    await c._flush_pending_sample(NOW, None, None, at(c, NOW))
    assert await c.repo.reprice_month(MonthAverage(DECEMBER, JANUARY, 4.0, True))
    assert (await c.repo.get_session(c._active_session.id)).total_cost == pytest.approx(0.16)


async def test_a_whole_month_of_prices_is_kept(c):
    first = datetime(2020, 1, 1, tzinfo=UTC)
    await c.repo.upsert_price_slots(market(first, first + timedelta(days=10), 5.0, c.settings))
    await c.repo.upsert_price_slots(market(first + timedelta(days=10), first + timedelta(days=36), 5.0, c.settings))
    assert await c.repo.mean_market_price(first, first + timedelta(days=36)) == (36 * 96, pytest.approx(5.0))
    # Old prices are removed even when the device clock is wrong.
    await c.repo.upsert_price_slots(market(first + timedelta(days=90), first + timedelta(days=91), 5.0, c.settings))
    assert (await c.repo.mean_market_price(first, first + timedelta(days=36)))[0] == 0


async def test_costs_are_settled_on_an_existing_database(tmp_path):
    """The samples of an earlier version have no average column."""
    path = tmp_path / "lataamo.db"
    old = Database(path)
    await old.init()
    async with old.engine.begin() as conn:
        await conn.exec_driver_sql("ALTER TABLE session_samples DROP COLUMN month_average_c_kwh")
    await old.close()
    db = Database(path)
    await db.init()
    try:
        assert not await Repository(db).reprice_month(MonthAverage(DECEMBER, JANUARY, 5.0, True))
    finally:
        await db.close()


# --- What the user sees -------------------------------------------------------------

def test_report_names_the_contract_and_its_prices():
    settings = AppSettings(tariff=TariffSettings(**{**CONTRACT, "fixed_price_night_c": 6.5}))
    tariff, = (line for line in settings_summary(settings) if line.startswith("Tariff:"))
    assert "consumption_effect FI · fixed day/night 8/6.5 c" in tariff
    assert "fixed day/night" not in " ".join(settings_summary(AppSettings()))


def test_api_shows_the_parts_of_the_price(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime_config, "password", "test")
    with TestClient(create_app(db_path=tmp_path / "test.db", enable_ocpp=False)) as client:
        client.auth = ("lataamo", "test")
        settings = client.get("/api/settings").json()
        settings["tariff"].update(CONTRACT)
        assert client.put("/api/settings", json=settings).status_code == 200
        prices = client.get("/api/prices").json()
        report = client.get("/api/diagnostics/report").json()["text"]
    assert prices["price_source"] == "consumption_effect"
    for slot in (prices["slots"][0], prices["slots"][-1]):  # A known price and an estimate
        energy = slot["fixed_price_c_kwh"] + slot["spot_price_c_kwh"] - slot["month_average_c_kwh"]
        assert slot["total_price_c_kwh"] - energy - 3.0 == pytest.approx(4.0, abs=0.02) or \
            slot["total_price_c_kwh"] - energy - 3.0 == pytest.approx(2.0, abs=0.02)
    assert not prices["slots"][-1]["known"]
    assert "consumption effect (FI, 8.0/8.0 c, month average " in report
