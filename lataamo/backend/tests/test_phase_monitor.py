from datetime import timedelta

import pytest
from pydantic import ValidationError

from app.core.models import ChargeMode, ChargerHardwareStatus, HomeAssistantSettings
from tests.test_soc_estimate import car as car

PHASES = ("sensor.main_l1", "sensor.main_l2", "sensor.main_l3")
CONFIG = dict(phase_l1_current_entity=PHASES[0], phase_l2_current_entity=PHASES[1],
              phase_l3_current_entity=PHASES[2], grid_phase_limit_a=25)


def test_duplicate_or_partial_phase_inputs_cannot_enable_monitor():
    for entity in ("", PHASES[1]):
        with pytest.raises(ValidationError):
            HomeAssistantSettings(**{**CONFIG, "phase_l1_current_entity": entity})


def readings(c, meter, peak=23):
    meter.last_meter_at = c.clock.now()
    for entity, amps in zip(PHASES, (8, peak, 9), strict=True):
        c.ha_client._states[entity] = {
            "state": str(amps), "last_updated": c.clock.now().isoformat(),
            "attributes": {"unit_of_measurement": "A"},
        }


@pytest.fixture
def monitored(car):
    c, meter = car
    c.settings.home_assistant = HomeAssistantSettings(enabled=True, **CONFIG)
    c.settings.charger.max_current_a = 13
    meter.requested_current_a = meter.acknowledged_current_a = meter.offered_current_a = 13
    meter.status = ChargerHardwareStatus.SUSPENDED_EVSE
    meter.measured_current_a = meter.power_w = 0
    meter.waiting_for_power_s = 369
    readings(c, meter)
    return c, meter


async def test_paused_with_low_phase_capacity_keeps_request_and_waits(monitored):
    c, meter = monitored
    snap = await c.run_once()
    assert snap.target_current_a == 13
    assert snap.reason_code == "charging_min_soc"
    assert snap.telemetry.grid_currents_a == (8, 23, 9)
    assert snap.load_management.phase == 2
    assert snap.load_management.waiting
    assert snap.load_management.headroom_a == 2
    assert "charger_waiting" not in {a.code for a in snap.alerts}
    assert not c.settings.home_assistant.grid_entities
    assert set(PHASES) <= c.ha_client._watched_entities(c.settings)
    readings(c, meter, peak=19)
    recovered = await c.run_once()
    assert recovered.load_management is None
    assert "charger_waiting" in {a.code for a in recovered.alerts}


@pytest.mark.parametrize("case", ["stale", "unit", "unknown", "negative", "offline", "car", "off",
                                  "single", "mismatch", "old_meter", "no_ack"])
async def test_no_inference_without_fresh_phase_and_charger_evidence(monitored, case):
    c, meter = monitored
    state = c.ha_client._states[PHASES[0]]
    if case == "stale":
        state["last_updated"] = (c.clock.now() - timedelta(minutes=3)).isoformat()
    elif case == "unit":
        state["attributes"]["unit_of_measurement"] = "W"
    elif case in ("negative", "unknown"):
        state["state"] = "-10" if case == "negative" else "unavailable"
    elif case == "offline":
        c.ha_client._connected = False
    elif case == "car":
        meter.status = ChargerHardwareStatus.SUSPENDED_EV
    elif case == "off":
        c.settings.smart.active_mode = ChargeMode.OFF
    elif case == "single":
        meter.active_phases = 1
    elif case == "mismatch":
        meter.current_mismatch = True
    elif case == "old_meter":
        meter.last_meter_at -= timedelta(minutes=3)
    elif case == "no_ack":
        meter.acknowledged_current_a = 0
    snap = await c.run_once()
    assert snap.load_management is None
    if case in ("stale", "unit", "unknown", "negative"):
        assert snap.target_current_a == 13


async def test_reduced_power_eta_and_only_sustained_departure_risk(monitored):
    c, meter = monitored
    c.settings.smart.planner_departure_time = "08:00"
    meter.status = ChargerHardwareStatus.CHARGING
    meter.waiting_for_power_s = None
    meter.measured_current_a = 8
    meter.power_w = 5550
    readings(c, meter, peak=24.8)
    snap = await c.run_once()
    assert not snap.load_management.waiting
    assert snap.estimated_remaining_s == pytest.approx(7214, abs=2)
    assert "departure_load" not in {a.code for a in snap.alerts}
    for _ in range(7):
        c.clock.advance(30)
        readings(c, meter, peak=24.8)
        snap = await c.run_once()
    assert "departure_load" in {a.code for a in snap.alerts}
    readings(c, meter, peak=14)
    recovered = await c.run_once()
    assert recovered.load_management is None
    assert "departure_load" not in {a.code for a in recovered.alerts}


async def test_direct_ocpp_report_works_without_ha_and_overrides_phase_guess(monitored):
    from app.core.models import PauseReason

    c, meter = monitored
    meter.pause_reason = PauseReason.OTHER
    assert (await c.run_once()).load_management is None
    meter.pause_reason = PauseReason.POWER_SHARING
    assert (await c.run_once()).load_management.reason == "power_sharing"
    c.ha_client._connected = False
    meter.pause_reason = PauseReason.POWER_BOOST
    snap = await c.run_once()
    assert snap.load_management.source == "ocpp"
    assert snap.load_management.reason == "power_boost"
    assert snap.target_current_a == 13


async def test_reduced_station_offer_is_visible_without_grid_sensors_but_cause_unknown(monitored):
    c, meter = monitored
    c.settings.home_assistant = HomeAssistantSettings(enabled=True)
    meter.status = ChargerHardwareStatus.CHARGING
    meter.power_w = 5550
    meter.measured_current_a = 8
    meter.waiting_for_power_s = None
    assert (await c.run_once()).load_management is None
    meter.reported_offer_a = 8
    snap = await c.run_once()
    assert snap.load_management.source == "offer"
    assert snap.load_management.reason is None
    assert snap.target_current_a == 13
    meter.reported_offer_a = 13
    assert (await c.run_once()).load_management is None


async def test_reported_zero_alone_is_not_power_boost(monitored):
    c, meter = monitored
    c.settings.home_assistant = HomeAssistantSettings(enabled=True)
    meter.reported_offer_a = 0
    snap = await c.run_once()
    assert snap.load_management is None
    assert "charger_waiting" in {a.code for a in snap.alerts}


async def test_milliamps_and_pause_warning_near_latest_start(monitored):
    c, meter = monitored
    c.settings.smart.planner_departure_time = "08:00"
    c.ha_client._states[PHASES[1]].update(state="23000", attributes={"unit_of_measurement": "mA"})
    snap = await c.run_once()
    assert snap.telemetry.grid_currents_a[1] == 23
    assert "departure_load" in {a.code for a in snap.alerts}
    meter.waiting_for_power_s = 15
    assert "departure_load" not in {a.code for a in (await c.run_once()).alerts}
