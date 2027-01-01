from __future__ import annotations

import json
import logging
from collections import defaultdict
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from pydantic import ValidationError
from sqlalchemy import case, delete, desc, func, select, update
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.core.models import (
    AppSettings,
    ControlEventRecord,
    CurrentProfile,
    CurrentSample,
    PriceSlot,
    RfidTag,
    SessionSummary,
)
from app.core.pricing import KEEP_DAYS, MonthAverage
from app.db.database import Database
from app.db.models import (
    ChargingSessionRow,
    ControlEventRow,
    CurrentSampleRow,
    PriceSlotRow,
    RfidTagRow,
    SessionPointRow,
    SessionSampleRow,
    SettingsRow,
    SiteSampleRow,
)

logger = logging.getLogger(__name__)


def _salvage_settings(data: dict) -> AppSettings:
    """Reset only the fields a newer release rejects, so an upgrade never blocks startup."""
    for _ in range(50):
        try:
            return AppSettings.model_validate(data)
        except ValidationError as exc:
            for err in exc.errors():
                *path, last = err["loc"]
                node = data
                try:
                    for key in path:
                        node = node[key]
                    del node[last]
                except (KeyError, IndexError, TypeError):
                    continue
                logger.warning("Stored setting %s was invalid and was reset", ".".join(map(str, err["loc"])))
    logger.error("Stored settings could not be repaired; using defaults")
    return AppSettings()


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _price_slot(row: PriceSlotRow) -> PriceSlot:
    return PriceSlot(
        slot_start=_ensure_utc(row.slot_start),
        slot_end=_ensure_utc(row.slot_end),
        spot_price_c_kwh=row.spot_price_c_kwh,
        fees_c_kwh=row.fees_c_kwh,
        total_price_c_kwh=row.total_price_c_kwh,
        feedin_price_c_kwh=row.feedin_price_c_kwh or 0.0,
        source=row.source,
    )


def _row_to_session_summary(row: ChargingSessionRow) -> SessionSummary:
    solar_share = (row.solar_kwh / row.total_kwh * 100.0) if row.total_kwh > 1e-6 else 0.0
    avg_price = (row.total_cost * 100.0 / row.total_kwh) if row.total_kwh > 1e-6 else 0.0
    savings = row.baseline_immediate_cost - row.total_cost
    return SessionSummary(
        id=row.id,
        started_at=_ensure_utc(row.started_at) or datetime.now(UTC),
        ended_at=_ensure_utc(row.ended_at),
        status=row.status,
        driver=row.driver,
        ocpp_transaction_id=row.ocpp_transaction_id,
        ocpp_transaction_id_text=row.ocpp_transaction_id_text,
        ocpp_protocol_version=row.ocpp_protocol_version,
        ocpp_charge_point_id=row.ocpp_charge_point_id,
        mode_at_start=row.mode_at_start,
        vehicle_id=row.vehicle_id,
        vehicle_name=row.vehicle_name,
        start_soc_pct=row.start_soc_pct,
        end_soc_pct=row.end_soc_pct,
        odometer_km=row.odometer_km,
        notes=row.notes or "",
        total_kwh=round(row.total_kwh, 3),
        solar_kwh=round(row.solar_kwh, 3),
        grid_kwh=round(row.grid_kwh, 3),
        solar_share_pct=round(solar_share, 1),
        total_cost=round(row.total_cost, 3),
        planned_grid_cost=row.planned_grid_cost,
        planned_kwh=row.planned_kwh,
        forecast=json.loads(row.forecast_json or "[]"),
        avg_price_c_kwh=round(avg_price, 2),
        baseline_immediate_cost=round(row.baseline_immediate_cost, 3),
        estimated_savings=round(savings, 3),
    )


def session_period_start(period: str, now: datetime, tz: str) -> datetime | None:
    local = now.astimezone(ZoneInfo(tz)).replace(hour=0, minute=0, second=0, microsecond=0)
    return {
        "day": local,
        "week": local - timedelta(days=local.weekday()),
        "month": local.replace(day=1),
        "year": local.replace(month=1, day=1),
        "30d": now - timedelta(days=30),
        "365d": now - timedelta(days=365),
    }.get(period)


def _summarize(
    count: int, total_kwh: float, solar_kwh: float, grid_kwh: float, total_cost: float, baseline_cost: float
) -> dict[str, Any]:
    avg_price = (total_cost * 100.0 / total_kwh) if total_kwh > 1e-6 else 0.0
    return {
        "session_count": count,
        "total_kwh": round(total_kwh, 2),
        "solar_kwh": round(solar_kwh, 2),
        "grid_kwh": round(grid_kwh, 2),
        "solar_share_pct": round((solar_kwh / total_kwh * 100.0) if total_kwh > 0 else 0.0, 1),
        "total_cost": round(total_cost, 2),
        "avg_price_c_kwh": round(avg_price, 2),
        "baseline_immediate_cost": round(baseline_cost, 2),
        "estimated_savings": round(baseline_cost - total_cost, 2),
    }


class Repository:
    def __init__(self, db: Database) -> None:
        self.db = db

    # ------------------------------------------------------------------
    # Settings
    # ------------------------------------------------------------------
    async def load_settings(self) -> AppSettings:
        async with self.db.session_factory() as session:
            row = await session.get(SettingsRow, 1)
            if row is None:
                settings = AppSettings()
                await self.save_settings(settings)
                return settings
            data = json.loads(row.payload_json)
            # Settings stored before the setup wizard existed belong to an installation already in use.
            if isinstance(data.get("site"), dict):
                data["site"].setdefault("setup_complete", True)
            try:
                return AppSettings.model_validate(data)
            except ValidationError:
                return _salvage_settings(data)

    async def save_settings(self, settings: AppSettings) -> AppSettings:
        payload = settings.model_dump_json()
        now = datetime.now(UTC)
        async with self.db.session_factory() as session:
            row = await session.get(SettingsRow, 1)
            if row is None:
                session.add(SettingsRow(id=1, schema_version=2, payload_json=payload, updated_at=now))
            else:
                row.schema_version = 2
                row.payload_json = payload
                row.updated_at = now
            await session.commit()
        return settings

    async def record_current(self, profile: CurrentProfile, sample: CurrentSample, cutoff: datetime):
        async with self.db.session_factory() as session:
            await session.execute(
                sqlite_insert(CurrentSampleRow)
                .values(**profile._asdict(), **sample.model_dump())
                .on_conflict_do_nothing()
            )
            await session.execute(delete(CurrentSampleRow).where(CurrentSampleRow.timestamp < cutoff))
            await session.commit()

    async def current_history(self, profile: CurrentProfile, cutoff: datetime, count: int) -> list[CurrentSample]:
        async with self.db.session_factory() as session:
            rows = await session.scalars(
                select(CurrentSampleRow).filter_by(**profile._asdict())
                .where(CurrentSampleRow.timestamp >= cutoff)
                .order_by(CurrentSampleRow.timestamp.desc()).limit(count)
            )
            return [
                CurrentSample(timestamp=_ensure_utc(r.timestamp), current_a=r.current_a, power_kw=r.power_kw)
                for r in rows
            ]

    async def record_site(self, now, telemetry, payload):
        async with self.db.session_factory() as session:
            await session.execute(
                sqlite_insert(SiteSampleRow).values(
                    timestamp=now,
                    house_w=telemetry.house_power_w,
                    solar_w=telemetry.solar_power_w if telemetry.solar_valid else None,
                    forecast_w=payload.get("forecast"),
                    payload=json.dumps(payload),
                ).on_conflict_do_nothing(index_elements=[SiteSampleRow.timestamp])
            )
            await session.execute(
                delete(SiteSampleRow).where(SiteSampleRow.timestamp < now - timedelta(days=28))
            )
            await session.commit()

    async def site_history(self, start, replay=False, *, predictions=False):
        async with self.db.session_factory() as session:
            columns = [
                SiteSampleRow.timestamp,
                SiteSampleRow.house_w,
                SiteSampleRow.solar_w,
                SiteSampleRow.forecast_w,
            ]
            if replay:
                columns.append(SiteSampleRow.payload)
            elif predictions:
                # Leave the large replay arrays in SQLite during hourly profile refreshes.
                payload = SiteSampleRow.payload
                columns.append(case((func.json_valid(payload), func.json_extract(payload, "$.prediction"))))
            rows = await session.execute(
                select(*columns)
                .where(SiteSampleRow.timestamp >= start)
                .order_by(SiteSampleRow.timestamp)
            )
            if predictions and not replay:
                return [
                    (_ensure_utc(t), house, solar, forecast, json.loads(data) if data else {})
                    for t, house, solar, forecast, data in rows
                ]
            return [
                (_ensure_utc(t), house, solar, forecast, *payload)
                for t, house, solar, forecast, *payload in rows
            ]

    async def upsert_price_slots(self, slots: list[PriceSlot]) -> None:
        if not slots:
            return
        now = datetime.now(UTC)
        values = [
            {
                "slot_start": _ensure_utc(s.slot_start),
                "slot_end": _ensure_utc(s.slot_end),
                "spot_price_c_kwh": s.spot_price_c_kwh,
                "fees_c_kwh": s.fees_c_kwh,
                "total_price_c_kwh": s.total_price_c_kwh,
                "feedin_price_c_kwh": s.feedin_price_c_kwh,
                "source": s.source,
                "fetched_at": now,
            }
            for s in slots
        ]
        stmt = sqlite_insert(PriceSlotRow).values(values)
        stmt = stmt.on_conflict_do_update(
            index_elements=[PriceSlotRow.slot_start],
            set_={
                "slot_end": stmt.excluded.slot_end,
                "spot_price_c_kwh": stmt.excluded.spot_price_c_kwh,
                "fees_c_kwh": stmt.excluded.fees_c_kwh,
                "total_price_c_kwh": stmt.excluded.total_price_c_kwh,
                "feedin_price_c_kwh": stmt.excluded.feedin_price_c_kwh,
                "source": stmt.excluded.source,
                "fetched_at": stmt.excluded.fetched_at,
            },
        )
        async with self.db.session_factory() as session:
            await session.execute(stmt)
            cutoff = _ensure_utc(max(s.slot_end for s in slots)) - timedelta(days=KEEP_DAYS)
            await session.execute(delete(PriceSlotRow).where(PriceSlotRow.slot_start < cutoff))
            await session.commit()

    async def update_price_slots(self, change: Callable[[PriceSlot], PriceSlot | None]) -> None:
        """Rewrite every stored price. The change returns None for a price to delete."""
        async with self.db.session_factory() as session:
            for row in (await session.scalars(select(PriceSlotRow))).all():
                slot = change(_price_slot(row))
                if slot is None:
                    await session.delete(row)
                    continue
                for key in ("spot_price_c_kwh", "fees_c_kwh", "total_price_c_kwh", "feedin_price_c_kwh"):
                    setattr(row, key, getattr(slot, key))
            await session.commit()

    async def mean_market_price(self, start: datetime, end: datetime) -> tuple[int, float | None]:
        """Number of stored Nord Pool quarters and their mean spot price."""
        async with self.db.session_factory() as session:
            row = (await session.execute(
                select(func.count(), func.avg(PriceSlotRow.spot_price_c_kwh)).where(
                    PriceSlotRow.slot_start >= start, PriceSlotRow.slot_start < end,
                    PriceSlotRow.source == "nordpool",
                )
            )).one()
            return row[0], row[1]

    async def market_price_times(self, start: datetime, end: datetime) -> list[datetime]:
        async with self.db.session_factory() as session:
            rows = await session.scalars(select(PriceSlotRow.slot_start).where(
                PriceSlotRow.slot_start >= start, PriceSlotRow.slot_start < end,
                PriceSlotRow.source == "nordpool",
            ))
            return [_ensure_utc(stamp) for stamp in rows]

    async def reprice_month(self, average: MonthAverage) -> bool:
        """Correct the month's charging costs when its average spot price changes."""
        rise = SessionSampleRow.month_average_c_kwh - average.value
        changed = (
            SessionSampleRow.timestamp >= average.start, SessionSampleRow.timestamp < average.end,
            func.abs(rise) > 0.0005,  # Skips energy bought with another contract: its average is null
        )
        async with self.db.session_factory() as session:
            totals = (await session.execute(
                select(
                    SessionSampleRow.session_id,
                    func.sum(SessionSampleRow.grid_kwh_delta * rise) / 100,
                    func.sum(SessionSampleRow.ev_kwh_delta * rise) / 100,
                ).where(*changed).group_by(SessionSampleRow.session_id)
            )).all()
            if not totals:
                return False
            for session_id, cost, baseline in totals:
                await session.execute(update(ChargingSessionRow).where(ChargingSessionRow.id == session_id).values(
                    total_cost=ChargingSessionRow.total_cost + cost,
                    baseline_immediate_cost=ChargingSessionRow.baseline_immediate_cost + baseline,
                ))
            await session.execute(update(SessionSampleRow).where(*changed).values(
                total_price_c_kwh=SessionSampleRow.total_price_c_kwh + rise,
                cost_delta=SessionSampleRow.cost_delta + SessionSampleRow.grid_kwh_delta * rise / 100,
                month_average_c_kwh=average.value,
            ).execution_options(synchronize_session=False))
            await session.commit()
            return True

    async def get_price_slots(self, start_utc: datetime, end_utc: datetime) -> list[PriceSlot]:
        async with self.db.session_factory() as session:
            result = await session.execute(
                select(PriceSlotRow)
                .where(
                    PriceSlotRow.slot_start >= _ensure_utc(start_utc),
                    PriceSlotRow.slot_start < _ensure_utc(end_utc),
                )
                .order_by(PriceSlotRow.slot_start)
            )
            return [_price_slot(row) for row in result.scalars()]

    # ------------------------------------------------------------------
    # Charging Sessions
    # ------------------------------------------------------------------
    async def get_soc_tracker(self, session_id: int) -> str | None:
        async with self.db.session_factory() as session:
            return await session.scalar(select(ChargingSessionRow.soc_tracker_json).where(
                ChargingSessionRow.id == session_id, ChargingSessionRow.status == "active",
            ))

    async def save_soc_tracker(self, session_id: int, payload: str | None) -> None:
        async with self.db.session_factory() as session:
            row = await session.get(ChargingSessionRow, session_id)
            if row and row.status == "active":
                row.soc_tracker_json = payload
                await session.commit()

    async def get_session_meter(self, session_id: int) -> float | None:
        async with self.db.session_factory() as session:
            return await session.scalar(
                select(ChargingSessionRow.meter_end_wh).where(ChargingSessionRow.id == session_id)
            )

    async def get_active_session(self) -> SessionSummary | None:
        async with self.db.session_factory() as session:
            result = await session.execute(
                select(ChargingSessionRow)
                .where(ChargingSessionRow.status == "active")
                .order_by(desc(ChargingSessionRow.started_at))
                .limit(1)
            )
            row = result.scalar_one_or_none()
            return _row_to_session_summary(row) if row else None

    async def bind_transaction(self, session_id: int, tx: int | str, protocol: str, station: str) -> SessionSummary:
        async with self.db.session_factory() as session:
            row = await session.get(ChargingSessionRow, session_id)
            row.ocpp_transaction_id = tx if isinstance(tx, int) else None
            row.ocpp_transaction_id_text = str(tx)
            row.ocpp_protocol_version = protocol
            row.ocpp_charge_point_id = station
            await session.commit()
            return _row_to_session_summary(row)

    async def create_session(
        self,
        started_at: datetime,
        driver: str,
        mode_at_start: str,
        meter_start_wh: float = 0.0,
        start_soc_pct: float | None = None,
        ocpp_transaction_id: int | None = None,
        vehicle_id: str | None = None,
        vehicle_name: str | None = None,
        odometer_km: float | None = None,
    ) -> SessionSummary:
        row = ChargingSessionRow(
            started_at=_ensure_utc(started_at),
            status="active",
            driver=driver,
            mode_at_start=mode_at_start,
            vehicle_id=vehicle_id,
            vehicle_name=vehicle_name,
            odometer_km=odometer_km,
            meter_start_wh=meter_start_wh,
            meter_end_wh=meter_start_wh,
            start_soc_pct=start_soc_pct,
            end_soc_pct=start_soc_pct,
            ocpp_transaction_id=ocpp_transaction_id,
        )
        async with self.db.session_factory() as session:
            session.add(row)
            await session.commit()
            await session.refresh(row)
            return _row_to_session_summary(row)

    async def delete_session(self, session_id: int) -> bool:
        async with self.db.session_factory() as session:
            row = await session.get(ChargingSessionRow, session_id)
            if row is None or row.status == "active":
                return False
            await session.delete(row)
            await session.commit()
            return True

    async def update_session_metadata(
        self,
        session_id: int,
        vehicle_id: str | None = None,
        vehicle_name: str | None = None,
        odometer_km: float | None = None,
        notes: str | None = None,
    ) -> SessionSummary | None:
        async with self.db.session_factory() as session:
            row = await session.get(ChargingSessionRow, session_id)
            if row is None:
                return None
            if vehicle_id is not None:
                if row.status == "active" and row.vehicle_id != vehicle_id:
                    # The initial reading came from a different vehicle's sensor.
                    row.start_soc_pct = None
                    row.end_soc_pct = None
                    if row.total_kwh == 0:
                        row.planned_grid_cost = None
                        row.planned_kwh = None
                        row.forecast_json = None
                row.vehicle_id = vehicle_id
            if vehicle_name is not None:
                row.vehicle_name = vehicle_name
            if odometer_km is not None:
                row.odometer_km = odometer_km
            if notes is not None:
                row.notes = notes
            await session.commit()
            await session.refresh(row)
            return _row_to_session_summary(row)

    async def record_session_forecast(
        self, session_id: int, grid_cost: float, kwh: float, forecast: list | None = None
    ) -> SessionSummary:
        async with self.db.session_factory() as session:
            row = await session.get_one(ChargingSessionRow, session_id)
            if row.planned_grid_cost is None and row.total_kwh == 0 and row.status == "active":
                row.planned_grid_cost = grid_cost
                row.planned_kwh = kwh
                row.forecast_json = json.dumps(forecast or [])
                await session.commit()
            return _row_to_session_summary(row)

    async def record_session_sample(
        self,
        session_id: int,
        timestamp: datetime,
        interval_s: float,
        ev_kwh_delta: float,
        solar_kwh_delta: float,
        grid_kwh_delta: float,
        spot_price_c_kwh: float,
        total_price_c_kwh: float,
        cost_delta: float,
        offered_current_a: int,
        mode: str,
        meter_wh: float,
        baseline_immediate_cost: float,
        end_soc_pct: float | None = None,
        soc_tracker_json: str | None = None,
        month_average_c_kwh: float | None = None,
    ) -> SessionSummary | None:
        async with self.db.session_factory() as session:
            row = await session.get(ChargingSessionRow, session_id)
            if row is None:
                return None

            row.soc_tracker_json = soc_tracker_json
            row.total_kwh += ev_kwh_delta
            row.solar_kwh += solar_kwh_delta
            row.grid_kwh += grid_kwh_delta
            row.total_cost += cost_delta
            if meter_wh > 0:
                row.meter_end_wh = meter_wh
            row.baseline_immediate_cost = baseline_immediate_cost
            if end_soc_pct is not None:
                row.end_soc_pct = end_soc_pct

            if ev_kwh_delta > 0:
                session.add(
                    SessionSampleRow(
                        session_id=session_id,
                        timestamp=_ensure_utc(timestamp),
                        interval_s=interval_s,
                        ev_kwh_delta=ev_kwh_delta,
                        solar_kwh_delta=solar_kwh_delta,
                        grid_kwh_delta=grid_kwh_delta,
                        spot_price_c_kwh=spot_price_c_kwh,
                        total_price_c_kwh=total_price_c_kwh,
                        month_average_c_kwh=month_average_c_kwh,
                        cost_delta=cost_delta,
                        offered_current_a=offered_current_a,
                        mode=mode,
                    )
                )

            await session.commit()
            await session.refresh(row)
            return _row_to_session_summary(row)

    async def close_session(
        self,
        session_id: int,
        ended_at: datetime,
        status: str = "completed",
        baseline_immediate_cost: float | None = None,
        end_soc_pct: float | None = None,
    ) -> SessionSummary | None:
        async with self.db.session_factory() as session:
            row = await session.get(ChargingSessionRow, session_id)
            if row is None:
                return None
            row.soc_tracker_json = None
            row.ended_at = _ensure_utc(ended_at)
            row.status = status
            if baseline_immediate_cost is not None:
                row.baseline_immediate_cost = baseline_immediate_cost
            if end_soc_pct is not None:
                row.end_soc_pct = end_soc_pct
            await session.commit()
            await session.refresh(row)
            return _row_to_session_summary(row)

    async def list_sessions(
        self,
        limit: int = 100,
        offset: int = 0,
        since_utc: datetime | None = None,
        vehicle_id: str | None = None,
    ) -> list[SessionSummary]:
        async with self.db.session_factory() as session:
            stmt = select(ChargingSessionRow)
            if since_utc is not None:
                stmt = stmt.where(ChargingSessionRow.started_at >= _ensure_utc(since_utc))
            if vehicle_id:
                stmt = stmt.where(ChargingSessionRow.vehicle_id == vehicle_id)
            stmt = stmt.order_by(desc(ChargingSessionRow.started_at)).limit(limit).offset(offset)
            result = await session.execute(stmt)
            return [_row_to_session_summary(r) for r in result.scalars().all()]

    async def get_session_samples(self, session_id: int) -> list[dict[str, Any]]:
        async with self.db.session_factory() as session:
            result = await session.execute(
                select(SessionSampleRow)
                .where(SessionSampleRow.session_id == session_id)
                .order_by(SessionSampleRow.timestamp)
            )
            return [
                {
                    "id": r.id,
                    "timestamp": (_ensure_utc(r.timestamp) or datetime.now(UTC)).isoformat(),
                    "interval_s": r.interval_s,
                    "ev_kwh_delta": round(r.ev_kwh_delta, 4),
                    "solar_kwh_delta": round(r.solar_kwh_delta, 4),
                    "grid_kwh_delta": round(r.grid_kwh_delta, 4),
                    "spot_price_c_kwh": round(r.spot_price_c_kwh, 2),
                    "total_price_c_kwh": round(r.total_price_c_kwh, 2),
                    "cost_delta": round(r.cost_delta, 4),
                    "offered_current_a": r.offered_current_a,
                    "mode": r.mode,
                }
                for r in result.scalars().all()
            ]

    async def add_session_points(self, points: list[dict[str, Any]]) -> None:
        async with self.db.session_factory() as session:
            session.add_all(SessionPointRow(**point) for point in points)
            await session.commit()

    async def get_session_points(self, session_id: int, since: datetime | None = None) -> list[dict[str, Any]]:
        columns = [c for c in SessionPointRow.__table__.columns if c.name not in ("id", "session_id")]
        query = select(*columns).where(SessionPointRow.session_id == session_id).order_by(SessionPointRow.id)
        if since:
            query = query.where(SessionPointRow.timestamp >= _ensure_utc(since))
        async with self.db.session_factory() as session:
            rows = (await session.execute(query)).mappings()
            return [{**row, "timestamp": _ensure_utc(row["timestamp"]).isoformat()} for row in rows]

    async def get_session(self, session_id: int) -> SessionSummary | None:
        async with self.db.session_factory() as session:
            row = await session.get(ChargingSessionRow, session_id)
            return _row_to_session_summary(row) if row else None

    async def get_lifetime_stats(
        self, since_utc: datetime | None = None, vehicle_id: str | None = None
    ) -> dict[str, Any]:
        c = ChargingSessionRow
        stmt = select(
            func.count(),
            *(func.coalesce(func.sum(col), 0.0) for col in (
                c.total_kwh, c.solar_kwh, c.grid_kwh, c.total_cost, c.baseline_immediate_cost
            )),
        )
        if since_utc is not None:
            stmt = stmt.where(c.started_at >= _ensure_utc(since_utc))
        if vehicle_id:
            stmt = stmt.where(c.vehicle_id == vehicle_id)
        async with self.db.session_factory() as session:
            row = (await session.execute(stmt)).one()
        return _summarize(*row)

    async def get_savings_periods(
        self, now_utc: datetime | None = None, tz: str = "UTC"
    ) -> dict[str, Any]:
        now = now_utc or datetime.now(UTC)
        today_start = now.astimezone(ZoneInfo(tz)).replace(hour=0, minute=0, second=0, microsecond=0)
        return {
            "today": await self.get_lifetime_stats(today_start),
            "30d": await self.get_lifetime_stats(now - timedelta(days=30)),
            "365d": await self.get_lifetime_stats(now - timedelta(days=365)),
            "total": await self.get_lifetime_stats(),
        }

    async def vehicle_costs(self, since: datetime | None, vehicle_id: str | None) -> list[dict]:
        c = ChargingSessionRow
        query = select(c.vehicle_id, c.vehicle_name, c.odometer_km, c.total_cost, c.total_kwh,
                       c.solar_kwh, c.grid_kwh, c.baseline_immediate_cost).order_by(c.started_at, c.id)
        if since:
            query = query.where(c.started_at >= _ensure_utc(since))
        if vehicle_id:
            query = query.where(c.vehicle_id == vehicle_id)
        async with self.db.session_factory() as session:
            rows = (await session.execute(query)).all()
        groups = defaultdict(list)
        for row in rows:
            groups[row.vehicle_id].append(row)
        result = []
        for key, items in groups.items():
            first = last = None
            for i, item in enumerate(items):
                if not key or key == "guest" or item.odometer_km is None or item.odometer_km < 0:
                    continue
                if last is None or item.odometer_km < items[last].odometer_km:
                    first = i
                last = i
            km = cost = None
            if first is not None and last is not None:
                km = items[last].odometer_km - items[first].odometer_km
                if km > 0:
                    cost = round(sum(s.total_cost for s in items[first:last]) * 100 / km, 2)
            totals = _summarize(len(items), *(sum(getattr(s, col) for s in items) for col in (
                "total_kwh", "solar_kwh", "grid_kwh", "total_cost", "baseline_immediate_cost"
            )))
            result.append(dict(vehicle_id=key, vehicle_name=items[-1].vehicle_name, distance_km=km,
                               cost_per_100km=cost, **totals))
        return result

    async def get_session_chart_series(
        self,
        period: str = "30d",
        vehicle_id: str | None = None,
        now_utc: datetime | None = None,
        tz: str = "UTC",
    ) -> list[dict[str, Any]]:
        now = now_utc or datetime.now(UTC)
        zone = ZoneInfo(tz)
        since = session_period_start(period, now, tz)
        bucket_fmt = "%Y-%m"
        if period == "day":
            bucket_fmt = "%H:00"
        elif period in ("week", "month", "30d"):
            bucket_fmt = "%Y-%m-%d"
        c = ChargingSessionRow
        query = select(c.started_at, c.solar_kwh, c.grid_kwh, c.total_cost,
                       (c.baseline_immediate_cost - c.total_cost).label("estimated_savings"))
        if since:
            query = query.where(c.started_at >= _ensure_utc(since))
        if vehicle_id:
            query = query.where(c.vehicle_id == vehicle_id)
        async with self.db.session_factory() as session:
            sessions = (await session.execute(query)).all()
        buckets: dict[str, dict[str, float]] = defaultdict(
            lambda: {"solar_kwh": 0.0, "grid_kwh": 0.0, "total_cost": 0.0, "savings": 0.0}
        )
        for s in sessions:
            key = _ensure_utc(s.started_at).astimezone(zone).strftime(bucket_fmt)
            buckets[key]["solar_kwh"] += s.solar_kwh
            buckets[key]["grid_kwh"] += s.grid_kwh
            buckets[key]["total_cost"] += s.total_cost
            buckets[key]["savings"] += s.estimated_savings

        return [
            {
                "label": k,
                "solar_kwh": round(v["solar_kwh"], 2),
                "grid_kwh": round(v["grid_kwh"], 2),
                "total_kwh": round(v["solar_kwh"] + v["grid_kwh"], 2),
                "total_cost": round(v["total_cost"], 2),
                "savings": round(v["savings"], 2),
            }
            for k, v in sorted(buckets.items())
        ]

    # ------------------------------------------------------------------
    # RFID tags
    # ------------------------------------------------------------------
    async def list_tags(self) -> list[RfidTag]:
        async with self.db.session_factory() as session:
            rows = await session.scalars(select(RfidTagRow))
            return sorted((RfidTag(
                id=r.id, name=r.name, tag_id=r.tag_id, reader_id=r.reader_id,
                added_at=_ensure_utc(r.added_at), last_used_at=_ensure_utc(r.last_used_at),
            ) for r in rows), key=lambda tag: tag.name.casefold())

    async def add_tag(self, name: str, tag_id: str, reader_id: str, now: datetime) -> None:
        async with self.db.session_factory() as session:
            session.add(RfidTagRow(name=name, tag_id=tag_id, reader_id=reader_id, added_at=now))
            await session.commit()

    async def tag_used(self, tag: int, now: datetime) -> None:
        async with self.db.session_factory() as session:
            await session.execute(update(RfidTagRow).where(RfidTagRow.id == tag).values(last_used_at=now))
            await session.commit()

    async def delete_tag(self, tag: int) -> bool:
        async with self.db.session_factory() as session:
            result = await session.execute(delete(RfidTagRow).where(RfidTagRow.id == tag))
            await session.commit()
            return bool(result.rowcount)

    # ------------------------------------------------------------------
    # Control Audit Events
    # ------------------------------------------------------------------
    async def add_control_event(
        self,
        timestamp: datetime,
        event_type: str,
        from_state: str,
        to_state: str,
        reason: str,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        async with self.db.session_factory() as session:
            session.add(
                ControlEventRow(
                    timestamp=_ensure_utc(timestamp),
                    event_type=event_type,
                    from_state=from_state,
                    to_state=to_state,
                    reason=reason,
                    metadata_json=json.dumps(metadata or {}),
                )
            )
            await session.execute(
                delete(ControlEventRow).where(
                    ControlEventRow.timestamp < _ensure_utc(timestamp) - timedelta(days=365)
                )
            )
            await session.commit()

    async def control_events_between(
        self, start: datetime, end: datetime, limit: int = 500
    ) -> list[ControlEventRecord]:
        """The latest events of a period, oldest first."""
        found = await self.list_control_events(limit, start, end)
        return found[::-1]

    async def list_control_events(
        self, limit: int = 100, start: datetime | None = None, end: datetime | None = None
    ) -> list[ControlEventRecord]:
        query = select(ControlEventRow).order_by(desc(ControlEventRow.timestamp), desc(ControlEventRow.id))
        if start:
            query = query.where(ControlEventRow.timestamp >= _ensure_utc(start))
        if end:
            query = query.where(ControlEventRow.timestamp <= _ensure_utc(end))
        async with self.db.session_factory() as session:
            result = await session.execute(query.limit(limit))
            rows = result.scalars().all()
            return [
                ControlEventRecord(
                    id=r.id,
                    timestamp=_ensure_utc(r.timestamp) or datetime.now(UTC),
                    event_type=r.event_type,
                    from_state=r.from_state,
                    to_state=r.to_state,
                    reason=r.reason,
                    metadata=json.loads(r.metadata_json or "{}"),
                )
                for r in rows
            ]
