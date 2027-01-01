"""Record what charging did and why.

The journal only reads completed snapshots. It never takes part in a charging decision.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from app.core.models import (
    AppSettings,
    ChargePlan,
    ControlState,
    LiveSnapshot,
    PlannerTargetType,
)
from app.core.planner import floor_to_slot

SLOT = timedelta(minutes=15)
ACTIVE_POINT = timedelta(seconds=60)
IDLE_POINT = timedelta(minutes=5)
MIN_POINT = timedelta(seconds=10)
PLAN_GAP = timedelta(minutes=15)
OBSERVATION_GAP = timedelta(minutes=10)

# Power counts as reduced below 80 % of what was expected, and as restored above 90 %.
REDUCED = 0.80
RESTORED = 0.90
REDUCED_AFTER = timedelta(minutes=3)
RESTORED_AFTER = timedelta(minutes=2)
TAPER_SOC = 90
REMAINING_KWH = 0.1

HIDDEN = {"token", "password", "url", "host", "username", "ocpp_id_tag"}


@dataclass
class Event:
    kind: str
    text: str
    data: dict[str, Any] = field(default_factory=dict)
    level: int = logging.INFO


@dataclass
class Update:
    events: list[Event] = field(default_factory=list)
    lines: list[tuple[int, str]] = field(default_factory=list)
    points: list[dict[str, Any]] = field(default_factory=list)


def _clock(at: datetime | None, tz: ZoneInfo) -> str:
    return at.astimezone(tz).strftime("%a %H:%M") if at else "—"


def _number(value: float | None, unit: str = "", digits: int = 1) -> str:
    return "—" if value is None else f"{value:.{digits}f}{unit}"


def _duration(seconds: float) -> str:
    minutes = round(seconds / 60)
    return f"{minutes // 60} h {minutes % 60} min" if minutes >= 60 else f"{minutes} min"


def merge(slots) -> list[list[datetime]]:
    runs: list[list[datetime]] = []
    for slot in sorted(slots):
        if runs and runs[-1][1] == slot:
            runs[-1][1] = slot + SLOT
        else:
            runs.append([slot, slot + SLOT])
    return runs


def windows(slots, tz: ZoneInfo) -> str:
    """Show consecutive quarters as readable local time ranges."""
    parts, day = [], None
    for start, end in merge(slots):
        local = start.astimezone(tz)
        prefix = "" if local.date() == day else local.strftime("%a ")
        day = local.date()
        parts.append(f"{prefix}{local:%H:%M}–{end.astimezone(tz):%H:%M}")
    return ", ".join(parts)


def goal_text(plan: ChargePlan) -> str:
    unit = {PlannerTargetType.SOC: "%", PlannerTargetType.KWH: "kWh"}.get(plan.target_type, "h")
    return f"{plan.target_value:g} {unit}"


def plan_text(plan: ChargePlan, tz: ZoneInfo) -> str:
    if not plan.departure_at:
        return plan.message or "No departure goal"
    parts = [f"{goal_text(plan)} by {_clock(plan.departure_at, tz)} ({plan.strategy.value})"]
    if plan.target_kwh_remaining <= REMAINING_KWH:
        parts.append("target reached" if plan.target_kwh_total > 0 else plan.message or "battery level unknown")
        return " · ".join(parts)
    parts.append(f"battery needs {plan.target_kwh_remaining:.1f} kWh")
    if plan.planning_power_kw:
        source = "recent slowdown" if plan.recent_power_kw else plan.power_source
        parts.append(f"planned at {plan.planning_power_kw:.1f} kW ({source})")
    if plan.amps_by_slot:
        parts.append(f"charging {windows(plan.amps_by_slot, tz)}")
        parts.append(f"finish {_clock(plan.estimated_finish_at, tz)}")
        parts.append(f"latest start {_clock(plan.latest_start, tz)}")
        parts.append(f"€{plan.estimated_cost:.2f}")
    if plan.departure_margin_min:
        parts.append(f"buffer {plan.departure_margin_min} min"
                     + (" (reduced)" if plan.margin_reduced else ""))
    if plan.estimated_grid_kwh > 0.05:
        parts.append(f"{plan.estimated_grid_kwh:.1f} kWh at estimated prices")
    if plan.deadline_warning:
        parts.append(f"SHORT by {plan.shortfall_kwh:.1f} kWh" if plan.amps_by_slot else plan.message)
    return " · ".join(parts)


def _flatten(value: Any, path: str = "") -> dict[str, str]:
    if isinstance(value, dict):
        result: dict[str, str] = {}
        for key, item in value.items():
            if key in HIDDEN:
                # Report that a private value changed without revealing it.
                result[f"{path}{key}"] = f"\0{item}"
            else:
                result.update(_flatten(item, f"{path}{key}."))
        return result
    if isinstance(value, list) and value and all(isinstance(v, dict) and "id" in v for v in value):
        result = {}
        for item in value:
            result.update(_flatten({k: v for k, v in item.items() if k != "id"}, f"{path[:-1]}[{item['id']}]."))
        return result
    text = value if isinstance(value, str) else json.dumps(value, default=str)
    return {path[:-1]: " ".join(text.split()) or '""'}


def settings_changes(old: AppSettings, new: AppSettings) -> list[str]:
    before, after = _flatten(old.model_dump(mode="json")), _flatten(new.model_dump(mode="json"))

    def shown(values, key):
        value = values.get(key, "(none)")
        return "(hidden)" if value.startswith("\0") else value[:200]

    return [
        f"{key}: {shown(before, key)} → {shown(after, key)}"
        for key in dict.fromkeys([*before, *after]) if before.get(key) != after.get(key)
    ]


def settings_summary(settings: AppSettings) -> list[str]:
    """Settings that affect charging. Keep credentials, addresses and entity names out."""
    smart, tariff, charger = settings.smart, settings.tariff, settings.charger
    ha, control, car = settings.home_assistant, settings.control, settings.get_active_vehicle()
    days = "Mon Tue Wed Thu Fri Sat Sun".split()
    margin = "automatic" if smart.planner_auto_margin else f"{smart.planner_departure_margin_min} min"
    fixed = (
        f" · fixed day/night {tariff.fixed_price_day_c:g}/{tariff.fixed_price_night_c:g} c"
        if tariff.price_source in ("fixed", "consumption_effect") else ""
    )
    lines = [
        f"Smart: missing prices {smart.missing_price_policy} · efficiency {smart.charging_efficiency:g}"
        f" · solar forecast {'on' if smart.solar_forecast_enabled else 'off'}"
        f" · approval {'required' if smart.require_approval else 'off'}",
        f"One-time plan: {'on' if smart.planner_enabled else 'off'} · {smart.planner_target_value:g}"
        f" {smart.planner_target_type.value} by {smart.planner_departure_time}"
        f" · {smart.planner_strategy.value} · buffer {margin} · preheat {smart.planner_precondition_min} min",
    ]
    for plan in smart.repeating_plans:
        buffer = "automatic" if plan.auto_margin else f"{plan.departure_margin_min} min"
        lines.append(
            f"Weekly plan {plan.id}: {'on' if plan.active else 'off'} · {' '.join(days[d] for d in plan.weekdays)}"
            f" {plan.departure_time} · {plan.target_value:g} {plan.target_type.value} · {plan.strategy.value}"
            f" · buffer {buffer} · preheat {plan.precondition_min} min · vehicle {plan.vehicle_id or 'any'}"
            + "".join(f" · {c.day} changed to {c.departure_time} {c.target_value:g} {c.target_type.value}"
                      for c in plan.changes)
        )
    lines += [
        f"Vehicle {car.id}: {car.capacity_kwh:g} kWh · limits {car.min_soc_pct}–{car.limit_soc_pct} %"
        f" · planning power {car.planning_power_kw:g} kW · learn current {car.learn_max_current}"
        f" · adaptive {car.adaptive_charging} · predict power {car.predict_charging_power}",
        f"Charger: {charger.min_current_a}–{charger.max_current_a} A · phases {charger.phases_configured or 'auto'}"
        f" (default {charger.default_phases}) · meter interval {charger.ocpp_meter_interval_s} s",
        f"Tariff: {tariff.price_source} {tariff.nordpool_area}{fixed} · VAT {tariff.vat_percent:g} %"
        f" · transfer day/night {tariff.grid_transfer_day_c:g}/{tariff.grid_transfer_night_c:g} c"
        f" (night {tariff.night_start_hour}–{tariff.night_end_hour}) · tax {tariff.electricity_tax_c:g} c"
        f" · margin {tariff.supplier_margin_c:g} c · fallback night {tariff.fallback_night_price_c:g} c",
        f"Grid: meter {'yes' if ha.grid_entities else 'no'} · phase sensors {'yes' if ha.phase_entities else 'no'}"
        f" · phase limit {ha.grid_phase_limit_a:g} A · home battery {'on' if settings.battery.enabled else 'off'}",
        f"Control: tick {control.tick_interval_s:g} s · enable/disable delay {control.enable_delay_s}/"
        f"{control.disable_delay_s} s · stale after {control.stale_sensor_timeout_s} s",
    ]
    return lines


def _soc(snap: LiveSnapshot) -> float | None:
    return snap.telemetry.planning_soc_pct


def _battery(snap: LiveSnapshot, digits: int = 1) -> str:
    t = snap.telemetry
    if t.vehicle_soc_source == "assumed":
        return f"unknown, assumed {_number(t.vehicle_soc_assumed_pct, ' %', digits)}"
    text = _number(_soc(snap), " %", digits)
    if t.vehicle_soc_source:
        source = {"entered": "entered", "last": "last reading", "outdated": "old reading"}[t.vehicle_soc_source]
        text += f" ({source} {_number(t.vehicle_soc_base_pct, ' %', 0)})"
    return text


def _assumed(snap: LiveSnapshot) -> bool:
    return bool(snap.plan and snap.plan.target_type == PlannerTargetType.SOC
                and snap.telemetry.vehicle_soc_source == "assumed")


def _requested_kw(snap: LiveSnapshot, settings: AppSettings) -> float:
    return snap.target_current_a * settings.site.nominal_voltage_v * max(1, snap.charger.active_phases) / 1000


def _offer(snap: LiveSnapshot) -> float | None:
    """What the station reports offering. Missing means unknown, not unlimited."""
    return snap.charger.reported_offer_a


def _grid_known(snap: LiveSnapshot, settings: AppSettings) -> bool:
    return (snap.telemetry.ha_connected and bool(settings.home_assistant.grid_entities)
            and snap.telemetry.sensor_age_s <= settings.control.stale_sensor_timeout_s)


def _phase_peak(snap: LiveSnapshot) -> float | None:
    return max((a for a in snap.telemetry.grid_currents_a or () if a is not None), default=None)


class Journal:
    def __init__(self) -> None:
        self._session: int | None = None
        self._point_at: datetime | None = None
        self._point_key: tuple | None = None
        self._watt_s = 0.0
        self._seconds = 0.0
        self._plan_key: tuple | None = None
        self._plan_slots: frozenset[datetime] = frozenset()
        self._plan_at: datetime | None = None
        self._status_slot: datetime | None = None
        self._reset_reduced()
        # Totals since the session began or the last departure passed.
        self._reduced_s = 0.0
        self._lost_kwh = 0.0

    def _reset_reduced(self) -> None:
        self._low_since: datetime | None = None
        self._high_since: datetime | None = None
        self._reduced = False
        self._low_s = self._low_kwh = self._low_lost = 0.0

    def observe(self, snap: LiveSnapshot, previous: LiveSnapshot | None, settings: AppSettings) -> Update:
        out = Update()
        tz = ZoneInfo(settings.site.timezone)
        gap = snap.timestamp - previous.timestamp if previous else timedelta(0)
        # Do not integrate over a restart, a suspended host or a clock correction.
        seconds = gap.total_seconds() if timedelta(0) < gap <= OBSERVATION_GAP else 0.0

        self._sessions(snap, previous, out)
        self._changes(snap, previous, out)
        self._power(snap, previous, settings, seconds, out)
        if seconds:
            self._goal(snap, previous, tz, out)
        self._plan(snap, tz, out)
        self._point(snap, previous, settings, seconds, out)
        self._status(snap, settings, tz, out)
        return out

    def _sessions(self, snap, previous, out) -> None:
        now, before = snap.active_session, previous.active_session if previous else None
        if before and (not now or now.id != before.id):
            text = (f"Session #{before.id} ended: {before.total_kwh:.2f} kWh, €{before.total_cost:.2f}, "
                    f"{_number(before.start_soc_pct, ' %', 0)} → {_number(_soc(previous), ' %', 0)}")
            plan = previous.plan
            data = {"session_id": before.id, "kwh": before.total_kwh, "cost": before.total_cost}
            if plan and plan.departure_at and plan.departure_at > snap.timestamp and plan.target_kwh_remaining > REMAINING_KWH:
                text += f". Goal {goal_text(plan)} was not reached, {plan.target_kwh_remaining:.1f} kWh missing"
                data["short_kwh"] = round(plan.target_kwh_remaining, 2)
            out.events.append(Event("session_ended", text, data))
        if now and (not before or now.id != before.id):
            self._reduced_s = self._lost_kwh = 0.0
            if previous:
                name = now.vehicle_name or now.vehicle_id or "unknown car"
                out.events.append(Event(
                    "session_started",
                    f"Session #{now.id} started: {name}, battery {_battery(snap, 0)}, mode {snap.mode.value}",
                    {"session_id": now.id, "soc": _soc(snap)},
                ))
            else:
                out.lines.append((logging.INFO, f"Session #{now.id} continues after restart"))

    def _changes(self, snap, previous, out) -> None:
        car, info = snap.charger, logging.INFO
        if not previous:
            out.lines.append((info, f"First reading: {snap.control_state.value} / {snap.reason_code}, "
                                    f"charger {car.status.value}, connected {car.connected}, plugged {car.vehicle_plugged}"))
            return
        old = previous.charger
        if snap.control_state != previous.control_state or snap.reason_code != previous.reason_code:
            out.lines.append((info, f"Control {previous.control_state.value} → {snap.control_state.value}: "
                                    f"{snap.reason_code}, target {snap.target_current_a} A"))
        elif snap.target_current_a != previous.target_current_a and snap.charge_source != "pv":
            out.lines.append((info, f"Target {previous.target_current_a} → {snap.target_current_a} A ({snap.reason_code})"))
        for label, a, b in (
            ("Charger status", old.status.value, car.status.value),
            ("Charger connected", old.connected, car.connected),
            ("Cable plugged", old.vehicle_plugged, car.vehicle_plugged),
            ("Station offer (A)", old.reported_offer_a, car.reported_offer_a),
            ("Pause reason", old.pause_reason, car.pause_reason),
        ):
            if a != b:
                out.lines.append((info, f"{label}: {a} → {b}"))
        before, after = {a.code: a for a in previous.alerts}, {a.code: a for a in snap.alerts}
        for code in sorted(after.keys() - before.keys()):
            level = logging.ERROR if after[code].severity == "error" else logging.WARNING
            out.lines.append((level, f"Alert opened: {code}"))
        for code in sorted(before.keys() - after.keys()):
            out.lines.append((info, f"Alert resolved: {code}"))

    def _power(self, snap, previous, settings, seconds, out) -> None:
        """Track charging that stays clearly below the power expected at the requested current."""
        soc = _soc(snap)
        requested = _requested_kw(snap, settings)
        known = [requested]
        if snap.plan and snap.plan.configured_power_kw:
            known.append(snap.plan.configured_power_kw)
        if snap.current_estimate and snap.current_estimate.peak_kw:
            known.append(snap.current_estimate.peak_kw)
        expected, actual = min(known), snap.charger.power_w / 1000
        # Compare a reading only with a request that was already in force.
        settled = (
            previous is not None and seconds > 0 and snap.target_current_a > 0
            and snap.target_current_a == previous.target_current_a
            and snap.control_state == ControlState.CHARGING and snap.charge_source != "precondition"
            and snap.charger.connected and snap.charger.vehicle_plugged and not snap.charger.meter_stale
            and not snap.shadow_mode and (soc is None or soc < TAPER_SOC)
        )
        if not settled:
            self._end_reduced(out)
            return
        if not self._low_since:
            if actual >= expected * REDUCED:
                return
            self._low_since = previous.timestamp
        self._low_s += seconds
        self._low_kwh += actual * seconds / 3600
        self._low_lost += max(0.0, expected - actual) * seconds / 3600
        if actual >= expected * RESTORED or (not self._reduced and actual >= expected * REDUCED):
            self._high_since = self._high_since or snap.timestamp
            if not self._reduced or snap.timestamp - self._high_since >= RESTORED_AFTER:
                self._end_reduced(out)
            return
        self._high_since = None
        if self._reduced or snap.timestamp - self._low_since < REDUCED_AFTER:
            return
        self._reduced = True
        offer, hint, phases = _offer(snap), snap.load_management, snap.telemetry.grid_currents_a
        facts = [f"requested {snap.target_current_a} A", f"station offers {_number(offer, ' A')}",
                 f"measured {_number(snap.charger.measured_current_a, ' A')}", f"status {snap.charger.status.value}"]
        if _grid_known(snap, settings):
            facts.append(f"house {snap.telemetry.house_power_w / 1000:.1f} kW")
        if phases:
            facts.append("grid L1/L2/L3 " + "/".join(_number(a, "", 0) for a in phases) + " A"
                         f" (limit {settings.home_assistant.grid_phase_limit_a:g} A)")
        if hint:
            cause = hint.reason.value if hint.reason else f"phase L{hint.phase} at its limit" if hint.phase else "lower station offer"
            facts.append(f"load management: {cause}")
        out.events.append(Event(
            "power_reduced", f"Charging power reduced: {actual:.1f} of {expected:.1f} kW expected. " + ", ".join(facts),
            {"power_kw": round(actual, 2), "expected_kw": round(expected, 2), "offered_a": offer,
             "requested_a": snap.target_current_a, "measured_a": snap.charger.measured_current_a,
             "house_w": round(snap.telemetry.house_power_w) if _grid_known(snap, settings) else None,
             "since": self._low_since.isoformat()}, logging.WARNING,
        ))

    def _end_reduced(self, out) -> None:
        if self._reduced:
            self._reduced_s += self._low_s
            self._lost_kwh += self._low_lost
            average = self._low_kwh / (self._low_s / 3600)
            out.events.append(Event(
                "power_restored",
                f"Reduced power ended after {_duration(self._low_s)}: average {average:.1f} kW, "
                f"about {self._low_lost:.1f} kWh less than expected",
                {"seconds": round(self._low_s), "average_kw": round(average, 2), "lost_kwh": round(self._low_lost, 2),
                 "since": self._low_since.isoformat() if self._low_since else None},
            ))
        self._reset_reduced()

    def _goal(self, snap, previous, tz, out) -> None:
        plan, now = previous.plan, snap.timestamp
        if not plan or not plan.departure_at or not previous.charger.vehicle_plugged:
            return
        soc = _soc(snap) if snap.active_session else _soc(previous)
        current = snap.plan
        if (
            current and current.departure_at == plan.departure_at and current.target_value == plan.target_value
            and current.target_type == plan.target_type and snap.charger.vehicle_plugged
            and current.target_kwh_total > 0
            and current.target_kwh_remaining <= REMAINING_KWH < plan.target_kwh_remaining
        ):
            early = (plan.departure_at - now).total_seconds()
            out.events.append(Event(
                "target_reached", f"Goal {goal_text(plan)} reached {_duration(early)} before departure",
                {"target": plan.target_value, "target_type": plan.target_type.value, "early_s": round(early)},
            ))
        if not previous.timestamp < plan.departure_at <= now:
            return
        reduced_s, lost = self._reduced_s, self._lost_kwh
        if self._reduced:
            reduced_s, lost = reduced_s + self._low_s, lost + self._low_lost
        data = {"target": plan.target_value, "target_type": plan.target_type.value, "soc": soc,
                "departure_at": plan.departure_at.isoformat(), "reduced_s": round(reduced_s), "lost_kwh": round(lost, 2)}
        # A missing battery reading leaves both totals at zero. That is not a reached goal.
        if plan.target_kwh_total > 0 and plan.target_kwh_remaining <= REMAINING_KWH:
            out.events.append(Event(
                "departure_met", f"Departure {_clock(plan.departure_at, tz)}: goal {goal_text(plan)} was ready", data))
        else:
            short = f"{plan.target_kwh_remaining:.1f} kWh missing" if plan.target_kwh_total > 0 else plan.message
            text = (f"Departure {_clock(plan.departure_at, tz)} MISSED: goal {goal_text(plan)}, "
                    f"battery {_battery(previous, 0)}, {short}, mode {previous.mode.value}")
            if reduced_s:
                text += f". Power was reduced for {_duration(reduced_s)}, about {lost:.1f} kWh lost"
            out.events.append(Event(
                "departure_missed", text, {**data, "short_kwh": round(plan.target_kwh_remaining, 2)}, logging.WARNING))
        self._reduced_s = self._lost_kwh = 0.0
        self._low_s = self._low_kwh = self._low_lost = 0.0

    def _plan(self, snap, tz, out) -> None:
        plan, now = snap.plan, snap.timestamp
        if not snap.charger.vehicle_plugged:
            self._plan_key = self._plan_at = None
            return
        if plan and plan.departure_at:
            reached = plan.target_kwh_total > 0 and plan.target_kwh_remaining <= REMAINING_KWH
            key = dict(departure=plan.departure_at, target=(plan.target_type, plan.target_value),
                       strategy=plan.strategy, reached=reached,
                       shortfall=plan.deadline_warning and not reached,
                       slowdown=plan.recent_power_kw is not None and not reached,
                       prices=plan.awaiting_tomorrow_prices and not reached,
                       battery_assumed=_assumed(snap))
            slots = frozenset() if reached else frozenset(plan.amps_by_slot)
        else:
            key, slots = {"departure": None}, frozenset()
        old = dict(self._plan_key or ())
        changed = [name for name in key if key[name] != old.get(name)] if self._plan_key else ["new"]
        if not changed:
            # Quarters that have already passed are not a change of plan.
            start = floor_to_slot(now)
            if {s for s in self._plan_slots if s >= start} == slots or now - self._plan_at < PLAN_GAP:
                return
            changed = ["schedule"]
        self._plan_key, self._plan_slots, self._plan_at = tuple(key.items()), slots, now
        text = plan_text(plan, tz) if plan else "no departure goal"
        if _assumed(snap):
            text += " · battery level unknown, assumed empty at plug-in"
        data = {"changed": changed, "battery_assumed": _assumed(snap)}
        if plan and plan.departure_at:
            data |= {"departure_at": plan.departure_at.isoformat(), "short_kwh": round(plan.shortfall_kwh, 2) if plan.deadline_warning else 0,
                     "finish_at": plan.estimated_finish_at.isoformat() if plan.estimated_finish_at else None,
                     "target": plan.target_value, "target_type": plan.target_type.value,
                     "remaining_kwh": round(plan.target_kwh_remaining, 2),
                     "reached": key["reached"], "slowdown": key["slowdown"],
                     "windows": [[a.isoformat(), b.isoformat()] for a, b in merge(slots)]}
        out.events.append(Event("plan_changed", f"Plan ({', '.join(changed)}): {text}", data))

    def _point(self, snap, previous, settings, seconds, out) -> None:
        session = snap.active_session.id if snap.active_session else None
        if session != self._session:
            # Keep the last partial minute of the session that just ended.
            if self._session is not None and previous and self._seconds:
                out.points.append(self._row(self._session, previous, settings))
            self._session, self._point_at = session, None
            self._watt_s = self._seconds = 0.0
        if session is None:
            return
        first = self._point_at is None
        if not first:
            self._watt_s += snap.charger.power_w * seconds
            self._seconds += seconds
        key = (snap.control_state, snap.reason_code, snap.target_current_a, snap.charger.status)
        changed = not first and key != self._point_key
        self._point_key = key
        since = snap.timestamp - self._point_at if self._point_at else None
        active = snap.target_current_a > 0 or snap.charger.power_w > 50
        if since is not None and since < (MIN_POINT if changed else ACTIVE_POINT if active else IDLE_POINT):
            return
        # A point describes the interval that ends at its timestamp. When something changes, the
        # request and state that were in force during the interval are those of the previous tick.
        row = self._row(session, previous if changed and previous else snap, settings)
        out.points.append({**row, "timestamp": snap.timestamp})
        self._point_at = snap.timestamp
        self._watt_s = self._seconds = 0.0

    def _row(self, session: int, snap: LiveSnapshot, settings: AppSettings) -> dict[str, Any]:
        grid = _grid_known(snap, settings)
        t, car = snap.telemetry, snap.charger
        return dict(
            session_id=session,
            timestamp=snap.timestamp,
            interval_s=round(self._seconds, 1),
            # Average since the previous point, so short dips are not missed.
            power_w=round(self._watt_s / self._seconds if self._seconds else car.power_w),
            requested_w=round(_requested_kw(snap, settings) * 1000),
            target_a=snap.target_current_a,
            offered_a=_offer(snap),
            measured_a=car.measured_current_a,
            soc_pct=_soc(snap),
            house_w=round(t.house_power_w) if grid else None,
            grid_w=round(t.grid_power_w) if grid else None,
            solar_w=round(t.solar_power_w) if t.solar_valid else None,
            phase_peak_a=_phase_peak(snap),
            price_c_kwh=snap.current_price.total_price_c_kwh if snap.current_price else None,
            status=car.status.value,
            state=snap.control_state.value,
            reason=snap.reason_code,
        )

    def _status(self, snap, settings, tz, out) -> None:
        slot = floor_to_slot(snap.timestamp)
        if not snap.charger.vehicle_plugged or slot == self._status_slot:
            return
        self._status_slot = slot
        t, car, plan = snap.telemetry, snap.charger, snap.plan
        parts = [
            f"Status: {snap.mode.value} / {snap.control_state.value} / {snap.reason_code}",
            f"{car.power_w / 1000:.1f} kW",
            f"A target {snap.target_current_a} ack {_number(car.acknowledged_current_a, '', 0)}"
            f" offer {_number(_offer(snap))} measured {_number(car.measured_current_a)}",
            f"battery {_battery(snap)}",
        ]
        if _grid_known(snap, settings):
            parts.append(f"house {t.house_power_w / 1000:.1f} kW, grid {t.grid_power_w / 1000:.1f} kW")
        if _phase_peak(snap) is not None:
            parts.append(f"busiest phase {_phase_peak(snap):.0f} A")
        if snap.current_price:
            parts.append(f"{snap.current_price.total_price_c_kwh:.1f} c/kWh")
        if plan and plan.departure_at:
            parts.append(f"{plan.target_kwh_remaining:.1f} kWh to go by {_clock(plan.departure_at, tz)}"
                         f", latest start {_clock(plan.latest_start, tz)}")
        out.lines.append((logging.INFO, " · ".join(parts)))
