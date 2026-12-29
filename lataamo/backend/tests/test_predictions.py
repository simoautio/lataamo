from datetime import UTC, datetime, timedelta

from app.core.models import (
    AppSettings,
    ChargerDriverType,
    ChargerHardwareStatus,
    ChargerState,
    SiteTelemetry,
)
from app.core.prediction import Profiles, power_observation
from app.db.database import Database
from app.db.repository import Repository

NOW = datetime(2026, 12, 12, 6, 30, tzinfo=UTC)


async def test_old_nonstandard_replay_json_does_not_block_profile_refresh():
    db = Database(":memory:")
    await db.init()
    repo = Repository(db)
    try:
        tel = SiteTelemetry(timestamp=NOW, house_power_w=1234, solar_power_w=850, solar_valid=True)
        await repo.record_site(NOW, tel, {"forecast": 900})
        async with db.engine.begin() as conn:
            await conn.exec_driver_sql("UPDATE site_samples SET payload = '{truncated'")
        profiles = Profiles(await repo.site_history(NOW, predictions=True))
        assert profiles.sample_count == 1
        assert profiles.solar_accuracy["current"]["mae_w"] == 50
    finally:
        await db.close()


def test_forecast_error_uses_matching_utc_slots_local_hours_and_preserves_zero():
    rows = [
        (NOW, 500, None, 100, {"ahead_w": 2000}),
        (NOW + timedelta(minutes=16), 500, None, None, {"ahead_w": 0}),
        (NOW + timedelta(minutes=30), 500, 30, 50, {}),
        (NOW + timedelta(hours=1, seconds=5), 500, 1500, 1300, {}),
        (NOW + timedelta(minutes=75), 500, 500, 700, {}),
        (NOW + timedelta(minutes=90), 500, 0, 600, {}),
        (NOW + timedelta(minutes=105), 500, 2000, None, {}),
    ]
    report = Profiles(rows, "Europe/Helsinki").solar_accuracy
    current = report["current"]
    assert current["samples"] == 3
    assert current["mae_w"] == 333 and current["bias_w"] == 200
    assert [row["hour"] for row in current["hours"]] == [9, 10]
    assert current["hours"][0]["bias_w"] == 0
    ahead = report["ahead"]
    assert ahead["samples"] == 2 and ahead["mae_w"] == 500 and ahead["bias_w"] == 0
    assert ahead["days"] == 1
    assert Profiles().solar_accuracy["ahead"]["mae_w"] is None


def setup_car():
    cfg = AppSettings()
    cfg.charger.driver = ChargerDriverType.OCPP
    cfg.get_active_vehicle().predict_charging_power = True
    cfg.get_active_vehicle().capacity_kwh = 60
    car = ChargerState(
        connected=True,
        vehicle_plugged=True,
        power_w=9000,
        offered_current_a=16,
        status=ChargerHardwareStatus.CHARGING,
        active_phases=3,
    )
    return cfg, car


def test_reject_unrepresentative_power_readings():
    cfg, car = setup_car()
    tel = SiteTelemetry(timestamp=NOW, vehicle_soc_pct=60, vehicle_soc_updated_at=NOW)
    assert power_observation(cfg, tel, car, 16)
    for update in [
        {"offered_current_a": 10},
        {"connected": False},
        {"meter_stale": True},
        {"vehicle_plugged": False},
        {"power_w": 0},
        {"current_mismatch": True},
    ]:
        assert power_observation(cfg, tel, car.model_copy(update=update), 16) is None
    assert power_observation(cfg, tel, car, 8) is None
    stale = tel.model_copy(update={"vehicle_soc_updated_at": NOW - timedelta(hours=3)})
    assert power_observation(cfg, stale, car, 16) is None
    cfg.smart.shadow_mode = True
    assert power_observation(cfg, tel, car, 16) is None
    cfg.smart.shadow_mode = False
    cfg.charger.driver = ChargerDriverType.MOCK
    assert power_observation(cfg, tel, car, 16) is None


async def test_history_keeps_power_groups_separate_and_predicts_across_bands():
    db = Database(":memory:")
    await db.init()
    repo = Repository(db)
    cfg, car = setup_car()
    try:
        # Only the last two bands have enough full-current observations.
        for i, watts in enumerate([9000, 8000, 8000, 7500, 8000, 4000, 4000, 3000, 8000]):
            stamp = NOW - timedelta(minutes=15 * (i + 1))
            soc = 69 if i == 0 else 70 if i < 5 else 90
            tel = SiteTelemetry(timestamp=stamp, vehicle_soc_pct=soc, vehicle_soc_updated_at=stamp)
            car.power_w = watts
            observation = power_observation(cfg, tel, car, 16)
            await repo.record_site(
                stamp, tel, {"prediction": {"power": observation, "grid_valid": False}}
            )
        profiles = Profiles(await repo.site_history(NOW - timedelta(days=1), predictions=True))
        assert profiles.sample_count == 0
        estimate = profiles.power_estimate(cfg, 3, 80, 100, 1)
        assert [b.samples for b in estimate.bands] == [1, 4, 4]
        assert [b.power_kw for b in estimate.bands] == [None, 8, 4]
        # 6 kWh at 8 kW then another 6 at 4 kW.
        assert estimate.charge_minutes == 135
        assert profiles.power_estimate(cfg, 3, 80, 100, 0.9).charge_minutes == 150
        assert profiles.power_estimate(cfg, 3, 60, 80, 1).charge_minutes == 78
        cfg.get_active_vehicle().planning_power_kw = 6
        # Missing band uses 6 kW, measured band retains its 8 kW median.
        assert profiles.power_estimate(cfg, 3, 60, 80, 1).charge_minutes == 105
        cfg.get_active_vehicle().planning_power_kw = 0
        assert profiles.power_estimate(cfg, 3, 60, 70, 1).charge_minutes is None
        assert profiles.power_estimate(cfg, 1, 80, 100, 1).charge_minutes is None
        cfg.charger.max_current_a = 10
        assert profiles.power_estimate(cfg, 3, 80, 100, 1).charge_minutes is None
        cfg.charger.max_current_a = 16
        cfg.charger.driver = ChargerDriverType.HA_ENTITY
        assert profiles.power_estimate(cfg, 3, 80, 100, 1).charge_minutes is None
        cfg.charger.driver = ChargerDriverType.OCPP
        cfg.vehicles[0].id = cfg.smart.active_vehicle_id = "other"
        assert profiles.power_estimate(cfg, 3, 80, 100, 1).charge_minutes is None
        cfg.get_active_vehicle().predict_charging_power = False
        assert profiles.power_estimate(cfg, 3, 80, 100, 1) is None
    finally:
        await db.close()
