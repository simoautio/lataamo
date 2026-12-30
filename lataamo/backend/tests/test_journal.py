import logging
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from app.core.journal import Journal, plan_text, settings_changes
from app.core.models import (
    AppSettings,
    ChargePlan,
    ChargerHardwareStatus,
    ChargerState,
    ControlState,
    LiveSnapshot,
    PlannerTargetType,
    RepeatingPlan,
    SessionSummary,
    SiteTelemetry,
)
from app.core.report import session_table
from app.db.database import Database
from app.db.repository import Repository

NOW = datetime(2026, 12, 30, 3, 0, tzinfo=UTC)
SLOT = timedelta(minutes=15)
HELSINKI = ZoneInfo("Europe/Helsinki")


def snapshot(at=NOW, kw=8.8, amps=13, offer=13.0, soc=60, plan=None, session=True, **values):
    charging = amps > 0
    base = dict(
        timestamp=at, mode="smart", target_current_a=amps, plan=plan,
        control_state=ControlState.CHARGING if charging else ControlState.CONNECTED_STANDBY,
        reason_code="charging_plan_slot" if charging else "standby_smart_plan", reason="",
        pv_surplus_a=0, charge_source="price" if charging else "none", enable_timer_s=0, disable_timer_s=0,
        charger=ChargerState(
            connected=True, vehicle_plugged=session, active_phases=3, power_w=kw * 1000,
            measured_current_a=kw * 1000 / 690, reported_offer_a=offer,
            status=ChargerHardwareStatus.CHARGING if kw else ChargerHardwareStatus.SUSPENDED_EVSE,
        ),
        telemetry=SiteTelemetry(timestamp=at, vehicle_soc_pct=soc),
        active_session=SessionSummary(
            id=1, started_at=NOW, status="active", driver="ocpp", mode_at_start="smart",
        ) if session else None,
    )
    return LiveSnapshot.model_validate({**base, **values})


def goal(remaining, departure=NOW + timedelta(hours=4), total=30.0, slots=2, **values):
    return ChargePlan(
        strategy="cheapest", generated_at=NOW, departure_at=departure, target_type=PlannerTargetType.SOC,
        target_value=80, target_kwh_total=total, target_kwh_remaining=remaining, configured_power_kw=9,
        amps_by_slot={NOW + i * SLOT: 13 for i in range(slots)}, **values,
    )


class Run:
    def __init__(self, settings=None):
        self.journal, self.settings, self.previous = Journal(), settings or AppSettings(), None
        self.events, self.points, self.lines = [], [], []

    def __call__(self, *snaps):
        for snap in snaps:
            update = self.journal.observe(snap, self.previous, self.settings)
            self.previous = snap
            self.events += update.events
            self.points += update.points
            self.lines += update.lines
        return self

    def kinds(self):
        return [e.kind for e in self.events]


def every(seconds, count, start=NOW, **values):
    return [snapshot(at=start + timedelta(seconds=seconds * i), **values) for i in range(count)]


def test_sustained_low_power_is_explained_once_and_summarised():
    run = Run()(*every(20, 10))
    run(*every(20, 31, NOW + timedelta(seconds=200), kw=4.1, offer=6.0))
    reduced = [e for e in run.events if e.kind == "power_reduced"]
    assert len(reduced) == 1 and reduced[0].level == logging.WARNING
    assert "4.1 of 9.0 kW expected" in reduced[0].text
    assert "requested 13 A, station offers 6.0 A" in reduced[0].text
    assert reduced[0].data["offered_a"] == 6 and reduced[0].data["house_w"] is None
    run(*every(20, 10, NOW + timedelta(seconds=820)))
    restored = [e for e in run.events if e.kind == "power_restored"]
    assert len(restored) == 1
    assert restored[0].data["since"] == reduced[0].data["since"]
    assert 600 <= restored[0].data["seconds"] <= 760
    assert restored[0].data["lost_kwh"] == pytest.approx(0.85, abs=0.1)


@pytest.mark.parametrize("values", [
    {"kw": 8.8}, {"kw": 0, "amps": 0}, {"kw": 4.1, "soc": 95}, {"kw": 4.1, "shadow_mode": True},
])
def test_normal_pauses_taper_and_shadow_are_not_reported_as_reduced(values):
    assert "power_reduced" not in Run()(*every(20, 40, **values)).kinds()


def test_brief_dip_is_not_reported():
    run = Run()(*every(20, 5), *every(20, 5, NOW + timedelta(seconds=100), kw=4), *every(20, 30, NOW + timedelta(seconds=200)))
    assert "power_reduced" not in run.kinds()


def test_missed_departure_names_the_shortfall_and_the_lost_power():
    departure = NOW + timedelta(minutes=30)
    run = Run()(*every(20, 91, kw=4.1, offer=6.0, soc=74, plan=goal(5.2, departure)))
    missed = [e for e in run.events if e.kind == "departure_missed"]
    assert len(missed) == 1 and missed[0].level == logging.WARNING
    assert missed[0].data["short_kwh"] == 5.2 and missed[0].data["soc"] == 74
    assert missed[0].data["reduced_s"] == 1800
    assert "MISSED: goal 80 %, battery 74 %, 5.2 kWh missing" in missed[0].text
    assert "Power was reduced for 30 min, about 2.4 kWh lost" in missed[0].text


def test_reached_goal_is_met_but_unknown_battery_is_not():
    departure = NOW + timedelta(minutes=1)
    met = Run()(*every(20, 5, plan=goal(0.0, departure)))
    assert "departure_met" in met.kinds() and "departure_missed" not in met.kinds()
    unknown = Run()(*every(20, 5, soc=None, plan=goal(0.0, departure, total=0, message="Vehicle battery level unavailable.")))
    assert "departure_met" not in unknown.kinds()
    missed = next(e for e in unknown.events if e.kind == "departure_missed")
    assert "battery —" in missed.text and "unavailable" in missed.text


def test_target_reached_requires_the_same_goal():
    run = Run()(snapshot(plan=goal(1.0)), snapshot(NOW + timedelta(seconds=20), plan=goal(0.0)))
    assert "target_reached" in run.kinds()
    other = goal(0.0).model_copy(update={"target_value": 60})
    run = Run()(snapshot(plan=goal(1.0)), snapshot(NOW + timedelta(seconds=20), plan=other))
    assert "target_reached" not in run.kinds()


def test_plan_is_logged_when_it_changes_not_every_tick():
    run = Run()(*every(20, 30, plan=goal(5.0)))
    assert run.kinds().count("plan_changed") == 1
    short = goal(5.0, deadline_warning=True, shortfall_kwh=2.0)
    run(snapshot(NOW + timedelta(seconds=620), plan=short))
    last = run.events[-1]
    assert last.data["changed"] == ["shortfall"] and "SHORT by 2.0 kWh" in last.text
    assert last.data["windows"] == [["2026-12-30T03:00:00+00:00", "2026-12-30T03:30:00+00:00"]]
    assert plan_text(goal(0.0, slots=0), HELSINKI).endswith("target reached")


def test_points_average_the_interval_and_keep_the_state_that_was_in_force():
    run = Run()(*every(20, 4, kw=8), snapshot(NOW + timedelta(seconds=80), kw=4),
                snapshot(NOW + timedelta(seconds=100), kw=8, amps=0))
    assert [p["interval_s"] for p in run.points] == [0, 60, 40]
    assert [p["power_w"] for p in run.points] == [8000, 8000, 6000]
    # The pause was decided at the end of the last interval, so the interval still belongs to 13 A.
    assert run.points[-1]["target_a"] == 13 and run.points[-1]["state"] == "charging"
    assert run.points[-1]["timestamp"] == NOW + timedelta(seconds=100)
    assert run.points[-1]["house_w"] is None  # No grid meter: unknown, not zero.


def test_idle_is_recorded_sparsely_and_gaps_are_not_integrated():
    run = Run()(*every(20, 91, kw=0, amps=0))
    assert len(run.points) == 7  # 30 minutes: the first reading and one per five minutes.
    run = Run()(snapshot(), snapshot(NOW + timedelta(hours=2)))
    assert [p["interval_s"] for p in run.points] == [0, 0]


def test_unplugging_stores_the_last_partial_interval():
    run = Run()(*every(20, 3), snapshot(NOW + timedelta(seconds=60), kw=0, amps=0, session=False))
    assert run.kinds()[-1] == "session_ended"
    assert run.points[-1]["session_id"] == 1 and run.points[-1]["interval_s"] == 40


def test_settings_changes_hide_private_values():
    old = AppSettings()
    new = old.model_copy(deep=True)
    new.home_assistant.token = "very-private"
    new.mqtt.host = "10.1.2.3"
    new.mqtt.password = "hunter2"
    new.smart.missing_price_policy = "forecast"
    new.smart.repeating_plans = [RepeatingPlan(
        id="arki", weekdays=[0], departure_time="07:00", target_type="soc", target_value=80)]
    text = "\n".join(settings_changes(old, new))
    assert "missing_price_policy" in text and "→ forecast" in text and "[arki].departure_time" in text
    assert "home_assistant.token: (hidden) → (hidden)" in text
    assert not any(secret in text for secret in ("very-private", "10.1.2.3", "hunter2"))
    assert settings_changes(old, old.model_copy(deep=True)) == []


async def test_points_and_events_survive_in_the_database_and_follow_the_session():
    db = Database(":memory:")
    await db.init()
    repo = Repository(db)
    try:
        session = await repo.create_session(
            started_at=NOW, driver="ocpp", mode_at_start="smart", meter_start_wh=0,
        )
        run = Run()(*every(20, 10))
        await repo.add_session_points([{**p, "session_id": session.id} for p in run.points])
        rows = await repo.get_session_points(session.id)
        assert len(rows) == len(run.points) and rows[1]["power_w"] == 8800
        assert rows[0]["timestamp"] == NOW.isoformat()
        assert len(await repo.get_session_points(session.id, NOW + timedelta(seconds=100))) == 2
        for minute in range(4):
            await repo.add_control_event(NOW + timedelta(minutes=minute), "plan_changed", "", "", str(minute))
        found = await repo.control_events_between(NOW, NOW + timedelta(minutes=2), limit=2)
        assert [e.reason for e in found] == ["1", "2"]
        await repo.close_session(session.id, NOW + timedelta(hours=1))
        assert await repo.delete_session(session.id)
        assert await repo.get_session_points(session.id) == []
    finally:
        await db.close()


def test_report_table_merges_idle_quarters():
    run = Run()(*every(20, 45), *every(20, 180, NOW + timedelta(minutes=15), kw=0, amps=0))
    rows = [{**p, "timestamp": p["timestamp"].isoformat()} for p in run.points]
    table = session_table(rows, HELSINKI)
    assert len(table) == 3
    assert table[1].startswith("Wed 05:00 | 8.6 (5.9–8.8) | 9.0 | 13/13.0/12.8 | 60.0")
    assert table[2] == "Wed 05:15–06:15 | idle | battery 60.0 % | standby_smart_plan"
