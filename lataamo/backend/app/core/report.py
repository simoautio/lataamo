"""Plain-text history for the diagnostics report. Everything here is read from the database."""

from __future__ import annotations

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app.core.journal import plan_text, settings_summary
from app.core.models import PriceSlot
from app.core.planner import floor_to_slot

HISTORY = timedelta(hours=72)
MAX_SESSIONS = 4
MAX_EVENTS = 250
MAX_LOG_LINES = 500


def _mean(rows: list[dict], key: str) -> float | None:
    """Time-weighted mean. Rows without a duration count as one second."""
    known = [(row[key], row["interval_s"] or 1) for row in rows if row[key] is not None]
    return sum(v * s for v, s in known) / sum(s for _, s in known) if known else None


def _last(rows: list[dict], key: str):
    return next((row[key] for row in reversed(rows) if row[key] is not None), None)


def _cell(value: float | None, digits: int = 1) -> str:
    return "—" if value is None else f"{value:.{digits}f}"


def _kw(value: float | None) -> str:
    return _cell(None if value is None else value / 1000)


def session_table(points: list[dict], tz: ZoneInfo) -> list[str]:
    """One row per quarter hour. Merge quiet quarters that share the same reason."""
    quarters: dict[datetime, list[dict]] = {}
    for point in points:
        at = datetime.fromisoformat(point["timestamp"])
        # A point describes the interval that ends at its timestamp.
        middle = at - timedelta(seconds=(point["interval_s"] or 0) / 2)
        quarters.setdefault(floor_to_slot(middle), []).append(point)
    rows, idle = [], None
    for slot, group in sorted(quarters.items()):
        power, end = _mean(group, "power_w") or 0, slot + timedelta(minutes=15)
        reason, soc = group[-1]["reason"], _cell(_last(group, "soc_pct"))
        if power < 50 and not any(p["target_a"] for p in group):
            if idle and idle["reason"] == reason and idle["end"] == slot:
                idle.update(end=end, soc=soc)
            else:
                idle = {"start": slot, "end": end, "reason": reason, "soc": soc}
                rows.append(idle)
            continue
        idle = None
        rows.append(
            f"{slot.astimezone(tz):%a %H:%M} | {_kw(power)} ({_kw(min(p['power_w'] for p in group))}"
            f"–{_kw(max(p['power_w'] for p in group))}) | {_kw(_last(group, 'requested_w'))}"
            f" | {_last(group, 'target_a')}/{_cell(_last(group, 'offered_a'))}/{_cell(_mean(group, 'measured_a'))}"
            f" | {soc} | {_kw(_mean(group, 'house_w'))} | {_kw(_mean(group, 'grid_w'))}"
            f" | {_cell(max((p['phase_peak_a'] for p in group if p['phase_peak_a'] is not None), default=None), 0)}"
            f" | {_cell(_last(group, 'price_c_kwh'))} | {group[-1]['status']} {reason}"
        )
    header = ("time | kW avg (min–max) | kW requested | A target/offer/measured | battery % | house kW"
              " | grid kW | busiest phase A | c/kWh | status reason")
    return [header] + [
        row if isinstance(row, str)
        else f"{row['start'].astimezone(tz):%a %H:%M}–{row['end'].astimezone(tz):%H:%M} | idle | battery {row['soc']} %"
             f" | {row['reason']}"
        for row in rows
    ]


def price_table(slots: list[PriceSlot], now: datetime, tz: ZoneInfo) -> list[str]:
    hours: dict[datetime, list[str]] = {}
    for slot in slots:
        if now - timedelta(hours=24) <= slot.slot_start:
            local = slot.slot_start.astimezone(tz)
            hours.setdefault(local.replace(minute=0), []).append(f"{slot.total_price_c_kwh:.1f}")
    lines: dict[str, list[str]] = {}
    for hour, values in sorted(hours.items()):
        lines.setdefault(f"{hour:%a %d.%m.}", []).append(f"{hour:%H}: " + " ".join(values))
    return [f"{day} " + " | ".join(values) for day, values in lines.items()] or ["No known prices"]


async def history_lines(controller) -> list[str]:
    settings, now = controller.settings, controller.clock.now()
    tz, repo, snap = ZoneInfo(settings.site.timezone), controller.repo, controller.last_snapshot
    lines = ["", "== Settings ==", *settings_summary(settings)]
    lines += ["", "== Plan now ==", plan_text(snap.plan, tz) if snap and snap.plan else "No departure goal"]

    since = now - HISTORY
    recent = [s for s in await repo.list_sessions(limit=20) if s.ended_at is None or s.ended_at >= since]
    for session in recent[:MAX_SESSIONS]:
        ended = f"{session.ended_at.astimezone(tz):%a %d.%m. %H:%M}" if session.ended_at else "now"
        lines += [
            "", f"== Session #{session.id} · {session.started_at.astimezone(tz):%a %d.%m. %H:%M} – {ended} ==",
            f"{session.total_kwh:.2f} kWh (solar {session.solar_kwh:.2f}) · €{session.total_cost:.2f}"
            f" · battery {_cell(session.start_soc_pct, 0)} → {_cell(session.end_soc_pct, 0)} %"
            f" · initial plan {_cell(session.planned_kwh)} kWh €{_cell(session.planned_grid_cost, 2)}",
        ]
        points = await repo.get_session_points(session.id, since)
        lines += session_table(points, tz) if points else ["No power history recorded"]

    events = await repo.control_events_between(since, now, MAX_EVENTS)
    lines += ["", "== Events, last 72 h (oldest first) =="]
    for event in events:
        change = f"{event.from_state} → {event.to_state}: " if event.event_type == "state_change" else ""
        lines.append(f"{event.timestamp.astimezone(tz):%a %H:%M:%S} {event.event_type} {change}{event.reason}")
    lines += ["", "== Prices c/kWh incl. fees, per quarter ==", *price_table(controller.price_slots, now, tz)]
    return lines
