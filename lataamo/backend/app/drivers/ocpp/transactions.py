from __future__ import annotations

from sqlalchemy import func, select

from app.db.database import Database
from app.db.models import ChargingSessionRow as Session
from app.db.models import OcppTransactionRow as Transaction


class Transactions:
    """One writer per station. Commit before acknowledging each lifecycle event."""

    def __init__(self, db: Database, station: str, protocol: str):
        self.db = db
        self.station = station
        self.protocol = protocol
        self.latest: Transaction | None = None

    @property
    def active(self) -> Transaction | None:
        return self.latest if self.latest and not self.latest.ended else None

    def query(self):
        return (
            select(Transaction)
            .where(
                Transaction.station == self.station,
                Transaction.protocol == self.protocol,
            )
            .order_by(Transaction.id.desc())
        )

    async def restore(self):
        async with self.db.session_factory() as session:
            self.latest = await session.scalar(self.query().limit(1))

    async def save(self):
        if self.latest is not None:
            async with self.db.session_factory() as session:
                session.add(self.latest)
                await session.commit()

    async def begin(
        self, stamp: float, tx: str | int | None = None, start_wh: float | None = None
    ) -> Transaction | None:
        async with self.db.session_factory() as session:
            if tx is None:
                # A retransmitted 1.6 start must return the original ID, even after stop.
                previous = await session.scalar(
                    self.query().where(
                        Transaction.started == stamp, Transaction.start_wh == start_wh
                    )
                )
                if previous:
                    return previous
                legacy = await session.scalar(
                    select(func.max(Session.ocpp_transaction_id))
                )
                issued = await session.scalar(select(func.max(Transaction.numeric_id)))
                tx = max(legacy or 0, issued or 0) + 1
            elif await session.scalar(self.query().where(Transaction.tx == str(tx))):
                return None
            elif isinstance(tx, int):
                legacy_session = await session.scalar(
                    select(Session)
                    .where(
                        Session.driver == "ocpp",
                        Session.ocpp_transaction_id == tx,
                    )
                    .order_by(Session.id.desc())
                )
                if legacy_session:
                    if legacy_session.status != "active":
                        return None
                    start_wh = legacy_session.meter_start_wh

            if self.latest and stamp < max(
                self.latest.updated, self.latest.meter_at or 0
            ) - 5:
                return None
            if self.active:
                self.latest.ended = True
                session.add(self.latest)
            row = Transaction(
                station=self.station,
                protocol=self.protocol,
                tx=str(tx),
                numeric_id=tx if isinstance(tx, int) else None,
                started=stamp,
                updated=stamp,
                start_wh=start_wh,
                total_wh=start_wh,
            )
            session.add(row)
            await session.commit()
            self.latest = row
            return row
