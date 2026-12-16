from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.core.clock import ManualClock
from app.core.models import (
    AppSettings,
    ChargeMode,
    ChargePlan,
    ChargerHardwareStatus,
    ChargerState,
    ControlState,
    PriceSlot,
    SiteTelemetry,
)
from app.core.state_machine import ControlStateMachine


def _base_settings(mode: ChargeMode = ChargeMode.PV) -> AppSettings:
    s = AppSettings()
    s.smart.active_mode = mode
    s.site.nominal_voltage_v = 230.0
    s.charger.min_current_a = 6
    s.charger.max_current_a = 16
    s.charger.default_phases = 3
    s.control.enable_delay_s = 60
    s.control.disable_delay_s = 180
    return s


def _charger(
    plugged: bool = True,
    status: ChargerHardwareStatus = ChargerHardwareStatus.SUSPENDED_EVSE,
    power_w: float = 0.0,
    offered_a: int = 0,
    phases: int = 3,
    phase_currents: tuple[float, float, float] | None = None,
) -> ChargerState:
    return ChargerState(
        connected=True,
        vehicle_plugged=plugged,
        status=status,
        power_w=power_w,
        active_phases=phases,
        offered_current_a=offered_a,
        phase_currents_a=phase_currents,
    )


def test_pv_enable_and_disable_hysteresis() -> None:
    clock = ManualClock(datetime(2026, 6, 15, 10, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = _base_settings(ChargeMode.PV)

    # Surplus = 5000W export (~7.2A on 3P 230V) -> enters ENABLE_PENDING, still 0A
    tel_surplus = SiteTelemetry(timestamp=clock.now(), grid_power_w=-5000.0, solar_power_w=6000.0, house_power_w=1000.0)
    d1 = sm.evaluate(clock.now(), settings, tel_surplus, _charger())
    assert d1.state == ControlState.ENABLE_PENDING
    assert d1.target_current_a == 0

    # After 30s still pending
    clock.advance(30)
    d2 = sm.evaluate(clock.now(), settings, tel_surplus, _charger())
    assert d2.state == ControlState.ENABLE_PENDING
    assert d2.target_current_a == 0

    # After 60s total -> starts CHARGING at 7A
    clock.advance(30)
    d3 = sm.evaluate(clock.now(), settings, tel_surplus, _charger())
    assert d3.state == ControlState.CHARGING
    assert d3.target_current_a == 7

    # Passing cloud: EV drawing 7A (4830W), grid importing 3000W (only 1830W solar left -> 2.6A < 6A)
    ch_charging = _charger(status=ChargerHardwareStatus.CHARGING, power_w=4830.0, offered_a=7)
    tel_cloud = SiteTelemetry(timestamp=clock.now(), grid_power_w=3000.0, solar_power_w=2830.0, house_power_w=1000.0)

    clock.advance(5)
    d4 = sm.evaluate(clock.now(), settings, tel_cloud, ch_charging)
    assert d4.state == ControlState.DISABLE_PENDING
    assert d4.target_current_a == 6  # holds IEC 61851 6A floor

    # Still holding at 120s
    clock.advance(120)
    d5 = sm.evaluate(clock.now(), settings, tel_cloud, ch_charging)
    assert d5.state == ControlState.DISABLE_PENDING
    assert d5.target_current_a == 6

    # Cloud clears before 180s -> back to CHARGING without stopping!
    clock.advance(20)
    tel_sun_back = SiteTelemetry(timestamp=clock.now(), grid_power_w=-1500.0, solar_power_w=7330.0, house_power_w=1000.0)
    d6 = sm.evaluate(clock.now(), settings, tel_sun_back, ch_charging)
    assert d6.state == ControlState.CHARGING
    assert d6.target_current_a == 9

    # Sustained deficit > 180s -> pauses cleanly
    clock.advance(5)
    sm.evaluate(clock.now(), settings, tel_cloud, ch_charging)
    clock.advance(185)
    d7 = sm.evaluate(clock.now(), settings, tel_cloud, ch_charging)
    assert d7.state == ControlState.CONNECTED_STANDBY
    assert d7.target_current_a == 0


def test_house_load_never_throttles_charging() -> None:
    """Site fuse protection is left to an external load-management meter."""
    clock = ManualClock(datetime(2026, 12, 12, 18, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = _base_settings(ChargeMode.NOW)
    tel = SiteTelemetry(timestamp=clock.now(), grid_power_w=30000.0)
    d = sm.evaluate(clock.now(), settings, tel, _charger(phase_currents=(0.0, 0.0, 0.0)))
    assert d.state == ControlState.CHARGING
    assert d.target_current_a == settings.charger.max_current_a


def test_smart_mode_without_plan_does_not_charge_from_grid_on_cheap_price() -> None:
    clock = ManualClock(datetime(2026, 12, 12, 2, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = _base_settings(ChargeMode.SMART)

    cheap_slot = PriceSlot(
        slot_start=clock.now(),
        slot_end=clock.now() + timedelta(minutes=15),
        spot_price_c_kwh=1.0,
        fees_c_kwh=3.5,
        total_price_c_kwh=4.5,
    )
    tel_night = SiteTelemetry(timestamp=clock.now(), grid_power_w=800.0, solar_power_w=0.0, house_power_w=800.0)

    # Without a departure plan, a low price alone must not start grid charging.
    d = sm.evaluate(clock.now(), settings, tel_night, _charger(), current_price=cheap_slot)
    assert d.state == ControlState.CONNECTED_STANDBY
    assert d.target_current_a == 0
    assert d.reason_code == "standby_smart_waiting"


def test_smart_mode_departure_plan_override() -> None:
    clock = ManualClock(datetime(2026, 12, 12, 3, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = _base_settings(ChargeMode.SMART)
    settings.smart.planner_enabled = True

    plan = ChargePlan(
        generated_at=clock.now(),
        is_current_slot_planned=True,
        selected_slot_starts=[clock.now()],
    )
    tel = SiteTelemetry(timestamp=clock.now(), grid_power_w=500.0, solar_power_w=0.0)
    d = sm.evaluate(clock.now(), settings, tel, _charger(), plan=plan)
    assert d.state == ControlState.CHARGING
    assert d.target_current_a == 16


def test_stale_grid_sensor_failsafe() -> None:
    clock = ManualClock(datetime(2026, 12, 12, 12, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = _base_settings(ChargeMode.NOW)
    settings.home_assistant.enabled = True
    settings.home_assistant.grid_power_entity = "sensor.grid_power"
    settings.control.stale_sensor_timeout_s = 60
    settings.site.failsafe_current_a = 0

    stale_tel = SiteTelemetry(timestamp=clock.now(), grid_power_w=1000.0, sensor_age_s=95.0)
    d = sm.evaluate(clock.now(), settings, stale_tel, _charger())
    assert d.state == ControlState.FAULT
    assert d.target_current_a == 0
    assert d.urgent is True


def test_single_phase_vehicle_pv_surplus_calculation() -> None:
    clock = ManualClock(datetime(2026, 6, 15, 11, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = _base_settings(ChargeMode.PV)
    settings.control.enable_delay_s = 0

    # 2000W export -> too low for 3P (2.9A) but plenty for 1P (2000 / 230 = 8.7A -> 8A)
    tel = SiteTelemetry(timestamp=clock.now(), grid_power_w=-2000.0, solar_power_w=2500.0)
    d_3p = sm.evaluate(clock.now(), settings, tel, _charger(phases=3))
    assert d_3p.state == ControlState.CONNECTED_STANDBY

    d_1p = sm.evaluate(clock.now(), settings, tel, _charger(phases=1))
    assert d_1p.state == ControlState.CHARGING
    assert d_1p.target_current_a == 8


def test_smart_plan_uses_unplanned_solar_with_hysteresis() -> None:
    clock = ManualClock(datetime(2026, 6, 15, 10, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = _base_settings(ChargeMode.SMART)
    plan = ChargePlan(
        generated_at=clock.now(),
        departure_at=clock.now() + timedelta(hours=20),
        is_current_slot_planned=False,
        next_planned_start=clock.now() + timedelta(hours=14),
        target_kwh_remaining=10.0,
    )
    sunny = SiteTelemetry(timestamp=clock.now(), grid_power_w=-5000.0, solar_power_w=6000.0)
    cloudy = SiteTelemetry(timestamp=clock.now(), grid_power_w=500.0, solar_power_w=300.0)

    # No surplus: wait for the planned slot as before.
    assert sm.evaluate(clock.now(), settings, cloudy, _charger(), plan=plan).reason_code == "standby_smart_plan"
    # Surplus must last enable_delay_s before charging starts.
    assert sm.evaluate(clock.now(), settings, sunny, _charger(), plan=plan).state == ControlState.ENABLE_PENDING
    clock.advance(61)
    d = sm.evaluate(clock.now(), settings, sunny, _charger(), plan=plan)
    assert d.state == ControlState.CHARGING and d.charge_source == "pv"
    # A passing cloud holds the minimum current instead of stopping at once.
    ev = _charger(status=ChargerHardwareStatus.CHARGING, power_w=7 * 230 * 3, offered_a=7)
    cloudy = SiteTelemetry(timestamp=clock.now(), grid_power_w=4000.0, solar_power_w=1000.0)  # EV mostly from grid
    clock.advance(5)
    d = sm.evaluate(clock.now(), settings, cloudy, ev, plan=plan)
    assert d.state == ControlState.DISABLE_PENDING and d.target_current_a == 6
    clock.advance(181)
    d = sm.evaluate(clock.now(), settings, cloudy, ev, plan=plan)
    assert d.state == ControlState.CONNECTED_STANDBY and d.target_current_a == 0


def test_partial_solar_charging_with_min_solar_share() -> None:
    """3-phase 6A (4.14 kW) starts at 6A when 4 kW array leaves 3.2 kW surplus and share=60%."""
    clock = ManualClock(datetime(2026, 6, 15, 12, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = _base_settings(ChargeMode.PV)
    settings.control.min_solar_share_pct = 60  # 6A * 60% = 3.6A (~2.48 kW)

    # 3200 W export (~4.64 A): below 6A pure solar, but above 3.6A (60%)
    tel_partial = SiteTelemetry(
        timestamp=clock.now(), grid_power_w=-3200.0, solar_power_w=4000.0, house_power_w=800.0
    )
    d1 = sm.evaluate(clock.now(), settings, tel_partial, _charger())
    assert d1.state == ControlState.ENABLE_PENDING
    assert d1.target_current_a == 0

    clock.advance(60)
    d2 = sm.evaluate(clock.now(), settings, tel_partial, _charger())
    assert d2.state == ControlState.CHARGING
    assert d2.target_current_a == 6
    assert d2.charge_source == "pv"

    # Steady while charging at 6A (4140W): importing 940W from grid, net surplus still 3200W (4.64A)
    ch_6a = _charger(status=ChargerHardwareStatus.CHARGING, power_w=4140.0, offered_a=6)
    tel_steady = SiteTelemetry(
        timestamp=clock.now(), grid_power_w=940.0, solar_power_w=4000.0, house_power_w=800.0
    )
    clock.advance(10)
    d3 = sm.evaluate(clock.now(), settings, tel_steady, ch_6a)
    assert d3.state == ControlState.CHARGING
    assert d3.target_current_a == 6

    # Above 4.14 kW (e.g. 5600 W surplus = 8.1A): ramps purely on solar (8A), no extra grid draw
    tel_strong = SiteTelemetry(
        timestamp=clock.now(), grid_power_w=-1460.0, solar_power_w=6400.0, house_power_w=800.0
    )
    clock.advance(10)
    d4 = sm.evaluate(clock.now(), settings, tel_strong, ch_6a)
    assert d4.state == ControlState.CHARGING
    assert d4.target_current_a == 8

    # Cloud drops surplus to 1700W (2.46A < 3.6A): enters DISABLE_PENDING then pauses
    tel_cloud = SiteTelemetry(
        timestamp=clock.now(), grid_power_w=2440.0, solar_power_w=2500.0, house_power_w=800.0
    )
    clock.advance(10)
    d5 = sm.evaluate(clock.now(), settings, tel_cloud, ch_6a)
    assert d5.state == ControlState.DISABLE_PENDING
    assert d5.target_current_a == 6

    clock.advance(185)
    d6 = sm.evaluate(clock.now(), settings, tel_cloud, ch_6a)
    assert d6.state == ControlState.CONNECTED_STANDBY
    assert d6.target_current_a == 0
    assert d6.reason_code == "pv_paused_deficit"

    # Next tick in standby reports the effective 3.6A threshold; nighttime (0W solar) never starts
    tel_night = SiteTelemetry(
        timestamp=clock.now(), grid_power_w=800.0, solar_power_w=0.0, house_power_w=800.0
    )
    clock.advance(60)
    d7 = sm.evaluate(clock.now(), settings, tel_night, _charger())
    assert d7.state == ControlState.CONNECTED_STANDBY
    assert d7.target_current_a == 0
    assert d7.reason_code == "standby_pv"
    assert d7.reason_params["min_a"] == 3.6


def test_negative_feedin_uses_min_solar_share() -> None:
    clock = ManualClock(datetime(2026, 6, 15, 13, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = _base_settings(ChargeMode.SMART)
    settings.control.min_solar_share_pct = 60
    settings.tariff.smart_feedin_negative_price = True

    neg_slot = PriceSlot(
        slot_start=clock.now(),
        slot_end=clock.now() + timedelta(minutes=15),
        spot_price_c_kwh=-2.0,
        fees_c_kwh=6.0,
        total_price_c_kwh=4.0,
        feedin_price_c_kwh=-2.2,
    )
    tel_partial = SiteTelemetry(
        timestamp=clock.now(), grid_power_w=-3200.0, solar_power_w=4000.0, house_power_w=800.0
    )
    d = sm.evaluate(clock.now(), settings, tel_partial, _charger(), current_price=neg_slot)
    assert d.state == ControlState.CHARGING
    assert d.target_current_a == 6
    assert d.reason_code == "charging_negative_feedin"
