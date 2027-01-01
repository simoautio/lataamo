from __future__ import annotations

from pathlib import Path
from typing import Any

from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.db.models import Base

_ADDITIVE_MIGRATIONS: list[tuple[str, str, str]] = [
    ("charging_sessions", "ocpp_transaction_id_text", "VARCHAR(128)"),
    ("charging_sessions", "ocpp_protocol_version", "VARCHAR(16)"),
    ("charging_sessions", "ocpp_charge_point_id", "VARCHAR(128)"),
    ("charging_sessions", "vehicle_id", "VARCHAR(64)"),
    ("charging_sessions", "vehicle_name", "VARCHAR(120)"),
    ("charging_sessions", "odometer_km", "FLOAT"),
    ("charging_sessions", "notes", "TEXT DEFAULT ''"),
    ("charging_sessions", "planned_grid_cost", "FLOAT"),
    ("charging_sessions", "planned_kwh", "FLOAT"),
    ("charging_sessions", "forecast_json", "TEXT"),
    ("charging_sessions", "soc_tracker_json", "TEXT"),
    ("session_samples", "month_average_c_kwh", "FLOAT"),
    ("price_slots", "feedin_price_c_kwh", "FLOAT DEFAULT 0.0"),
]


class Database:
    def __init__(self, db_path: Path | str) -> None:
        self.db_path = Path(db_path) if str(db_path) != ":memory:" else None
        if self.db_path is not None:
            self.db_path.parent.mkdir(parents=True, exist_ok=True)
            url = f"sqlite+aiosqlite:///{self.db_path}"
        else:
            url = "sqlite+aiosqlite:///:memory:"

        self.engine: AsyncEngine = create_async_engine(
            url,
            echo=False,
            connect_args={"timeout": 30},
        )
        self.session_factory = async_sessionmaker(
            self.engine, class_=AsyncSession, expire_on_commit=False
        )

        @event.listens_for(self.engine.sync_engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection: Any, _connection_record: Any) -> None:
            cursor = dbapi_connection.cursor()
            if self.db_path is not None:
                cursor.execute("PRAGMA journal_mode=WAL;")
                cursor.execute("PRAGMA synchronous=NORMAL;")
            cursor.execute("PRAGMA foreign_keys=ON;")
            cursor.close()

    async def init(self) -> None:
        async with self.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            # Safe additive column migrations for existing Home Assistant SQLite DBs
            for table, col, col_type in _ADDITIVE_MIGRATIONS:
                res = await conn.execute(text(f"PRAGMA table_info({table})"))
                existing = {row[1] for row in res.fetchall()}
                if col not in existing:
                    await conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col} {col_type}"))

            await conn.execute(text(
                "UPDATE charging_sessions SET ocpp_transaction_id_text=CAST(ocpp_transaction_id AS TEXT), "
                "ocpp_protocol_version='ocpp1.6' WHERE driver='ocpp' AND ocpp_transaction_id IS NOT NULL "
                "AND ocpp_transaction_id_text IS NULL"
            ))

    async def close(self) -> None:
        await self.engine.dispose()
