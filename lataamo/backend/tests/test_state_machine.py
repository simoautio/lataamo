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
    s.site.main_fuse_a = 25.0
    s.site.fuse_safety_margin = 0.96  # 24.0A effective fuse
    s.site.nominal_voltage_v = 230.0
    s.charger.min_current_a = 6
    s.charger.max_current_a = 16
    s.charger.default_phases = 3
    s.control.enable_delay_s = 60
    s.control.disable_delay_s = 180
    s.control.fuse_recovery_delay_s = 30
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


def test_per_phase_house_fuse_protection_and_recovery() -> None:
    clock = ManualClock(datetime(2026, 12, 12, 18, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = _base_settings(ChargeMode.NOW)

    # Normal load: L1=10A, L2=8A, L3=7A (EV currently 0A) -> effective fuse 24A -> L1 headroom = 14A
    tel_ok = SiteTelemetry(
        timestamp=clock.now(),
        grid_power_w=5750.0,
        grid_phase_currents_a=(10.0, 8.0, 7.0),
    )
    d1 = sm.evaluate(clock.now(), settings, tel_ok, _charger(phase_currents=(0.0, 0.0, 0.0)))
    assert d1.state == ControlState.CHARGING
    assert d1.target_current_a == 14

    # Sauna kicks on! L1 jumps to 26A while EV draws 14A -> headroom on L1 = 14 + (24 - 26) = 12A -> immediate throttle!
    ch_14 = _charger(
        status=ChargerHardwareStatus.CHARGING,
        power_w=14 * 230 * 3,
        offered_a=14,
        phase_currents=(14.0, 14.0, 14.0),
    )
    tel_sauna = SiteTelemetry(
        timestamp=clock.now(),
        grid_power_w=16000.0,
        grid_phase_currents_a=(26.0, 20.0, 19.0),
    )
    clock.advance(5)
    d2 = sm.evaluate(clock.now(), settings, tel_sauna, ch_14)
    assert d2.state == ControlState.CHARGING
    assert d2.target_current_a == 12
    assert d2.urgent is True

    # Oven + Sauna on L1: L1 hits 33A while EV draws 12A -> headroom = 12 + (24 - 33) = 3A < 6A -> IMMEDIATE PAUSE!
    ch_12 = _charger(
        status=ChargerHardwareStatus.CHARGING,
        power_w=12 * 230 * 3,
        offered_a=12,
        phase_currents=(12.0, 12.0, 12.0),
    )
    tel_overload = SiteTelemetry(
        timestamp=clock.now(),
        grid_power_w=19000.0,
        grid_phase_currents_a=(33.0, 20.0, 19.0),
    )
    clock.advance(5)
    d3 = sm.evaluate(clock.now(), settings, tel_overload, ch_12)
    assert d3.state == ControlState.FUSE_PAUSED
    assert d3.target_current_a == 0
    assert d3.urgent is True

    # Load drops back to L1=10A -> must wait fuse_recovery_delay_s (30s) before resuming
    clock.advance(5)
    d4 = sm.evaluate(clock.now(), settings, tel_ok, _charger(phase_currents=(0.0, 0.0, 0.0)))
    assert d4.state == ControlState.FUSE_PAUSED
    assert d4.target_current_a == 0

    clock.advance(30)
    d5 = sm.evaluate(clock.now(), settings, tel_ok, _charger(phase_currents=(0.0, 0.0, 0.0)))
    assert d5.state == ControlState.CHARGING
    assert d5.target_current_a == 14


def test_smart_mode_price_slot_and_immediate_stop_on_slot_end() -> None:
    clock = ManualClock(datetime(2026, 12, 12, 2, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = _base_settings(ChargeMode.SMART)
    settings.smart.price_threshold_enabled = True
    settings.smart.price_threshold_c = 6.0

    cheap_slot = PriceSlot(
        slot_start=clock.now(),
        slot_end=clock.now() + timedelta(minutes=15),
        spot_price_c_kwh=1.0,
        fees_c_kwh=3.5,
        total_price_c_kwh=4.5,
    )
    expensive_slot = PriceSlot(
        slot_start=clock.now() + timedelta(minutes=15),
        slot_end=clock.now() + timedelta(minutes=30),
        spot_price_c_kwh=15.0,
        fees_c_kwh=3.5,
        total_price_c_kwh=18.5,
    )
    tel_night = SiteTelemetry(timestamp=clock.now(), grid_power_w=800.0, solar_power_w=0.0, house_power_w=800.0)

    # Cheap slot triggers immediate full charging without PV delay
    d1 = sm.evaluate(clock.now(), settings, tel_night, _charger(), current_price=cheap_slot)
    assert d1.state == ControlState.CHARGING
    assert d1.target_current_a == 16
    assert d1.charge_source == "price"

    # When cheap slot ends at night (no solar -> grid_power = house 800W + EV 11040W = 11840W),
    # stop immediately instead of 180s PV delay
    clock.advance(900)
    ch_active = _charger(status=ChargerHardwareStatus.CHARGING, power_w=11040.0, offered_a=16)
    tel_night_charging = SiteTelemetry(
        timestamp=clock.now(), grid_power_w=11840.0, solar_power_w=0.0, house_power_w=800.0
    )
    d2 = sm.evaluate(clock.now(), settings, tel_night_charging, ch_active, current_price=expensive_slot)
    assert d2.state == ControlState.CONNECTED_STANDBY
    assert d2.target_current_a == 0


def test_smart_mode_departure_plan_override() -> None:
    clock = ManualClock(datetime(2026, 12, 12, 3, 0, tzinfo=UTC))
    sm = ControlStateMachine()
    settings = _base_settings(ChargeMode.SMART)
    settings.smart.price_threshold_enabled = False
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


def test_single_phase_ev_on_unknown_phase_checks_every_phase() -> None:
    sm = ControlStateMachine()
    settings = _base_settings(ChargeMode.NOW)
    now = datetime(2026, 12, 12, 18, 0, tzinfo=UTC)
    # 1-phase EV wired to L2 at 16 A; only total EV power is known.
    tel = SiteTelemetry(timestamp=now, grid_power_w=9200.0, grid_phase_currents_a=(5.0, 30.0, 5.0))
    ev = _charger(status=ChargerHardwareStatus.CHARGING, power_w=16 * 230, offered_a=16, phases=1)
    assert sm.compute_fuse_limit_a(settings, tel, ev) == 10  # 16 + (24 - 30)
    # Not drawing yet: every phase counts until the EV's phase is known.
    house = SiteTelemetry(timestamp=now, grid_power_w=6900.0, grid_phase_currents_a=(5.0, 20.0, 5.0))
    assert sm.compute_fuse_limit_a(settings, house, _charger(phases=1, phase_currents=(0.0, 0.0, 0.0))) == 4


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
