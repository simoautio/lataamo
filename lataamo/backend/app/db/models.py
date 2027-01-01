from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import (
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def utcnow() -> datetime:
    return datetime.now(UTC)


class Base(DeclarativeBase):
    pass


class SettingsRow(Base):
    __tablename__ = "app_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    schema_version: Mapped[int] = mapped_column(Integer, default=2)
    payload_json: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ChargingSessionRow(Base):
    __tablename__ = "charging_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    status: Mapped[str] = mapped_column(String(24), default="active", index=True)
    driver: Mapped[str] = mapped_column(String(24), default="mock")
    ocpp_transaction_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    ocpp_transaction_id_text: Mapped[str | None] = mapped_column(String(128))
    ocpp_protocol_version: Mapped[str | None] = mapped_column(String(16))
    ocpp_charge_point_id: Mapped[str | None] = mapped_column(String(128))
    mode_at_start: Mapped[str] = mapped_column(String(24), default="smart")
    vehicle_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    vehicle_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    start_soc_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    end_soc_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    odometer_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    meter_start_wh: Mapped[float] = mapped_column(Float, default=0.0)
    meter_end_wh: Mapped[float] = mapped_column(Float, default=0.0)
    total_kwh: Mapped[float] = mapped_column(Float, default=0.0)
    solar_kwh: Mapped[float] = mapped_column(Float, default=0.0)
    grid_kwh: Mapped[float] = mapped_column(Float, default=0.0)
    total_cost: Mapped[float] = mapped_column(Float, default=0.0)
    planned_grid_cost: Mapped[float | None] = mapped_column(Float)
    forecast_json: Mapped[str | None] = mapped_column(Text)
    soc_tracker_json: Mapped[str | None] = mapped_column(Text)
    planned_kwh: Mapped[float | None] = mapped_column(Float)
    baseline_immediate_cost: Mapped[float] = mapped_column(Float, default=0.0)


class OcppTransactionRow(Base):
    __tablename__ = "ocpp_transactions"

    id: Mapped[int] = mapped_column(primary_key=True)
    station: Mapped[str] = mapped_column(index=True)
    protocol: Mapped[str]
    tx: Mapped[str]
    numeric_id: Mapped[int | None] = mapped_column(index=True)
    started: Mapped[float]
    updated: Mapped[float]
    sequence: Mapped[int] = mapped_column(default=-1)
    meter_at: Mapped[float | None]
    start_wh: Mapped[float | None]
    total_wh: Mapped[float | None]
    ended: Mapped[bool] = mapped_column(default=False)
    stale: Mapped[bool] = mapped_column(default=False)


class SessionSampleRow(Base):
    __tablename__ = "session_samples"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("charging_sessions.id", ondelete="CASCADE"), index=True
    )
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    interval_s: Mapped[float] = mapped_column(Float, default=60.0)
    ev_kwh_delta: Mapped[float] = mapped_column(Float, default=0.0)
    solar_kwh_delta: Mapped[float] = mapped_column(Float, default=0.0)
    grid_kwh_delta: Mapped[float] = mapped_column(Float, default=0.0)
    spot_price_c_kwh: Mapped[float] = mapped_column(Float, default=0.0)
    total_price_c_kwh: Mapped[float] = mapped_column(Float, default=0.0)
    month_average_c_kwh: Mapped[float | None] = mapped_column(Float)  # Only with a consumption effect
    cost_delta: Mapped[float] = mapped_column(Float, default=0.0)
    offered_current_a: Mapped[int] = mapped_column(Integer, default=0)
    mode: Mapped[str] = mapped_column(String(24), default="smart")


class SessionPointRow(Base):
    """Power and conditions during a session. Energy accounting stays in session_samples."""

    __tablename__ = "session_points"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("charging_sessions.id", ondelete="CASCADE"), index=True
    )
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    interval_s: Mapped[float] = mapped_column(Float, default=0.0)
    power_w: Mapped[float] = mapped_column(Float)
    requested_w: Mapped[float] = mapped_column(Float)
    target_a: Mapped[int] = mapped_column(Integer)
    offered_a: Mapped[float | None] = mapped_column(Float)
    measured_a: Mapped[float | None] = mapped_column(Float)
    soc_pct: Mapped[float | None] = mapped_column(Float)
    house_w: Mapped[float | None] = mapped_column(Float)
    grid_w: Mapped[float | None] = mapped_column(Float)
    solar_w: Mapped[float | None] = mapped_column(Float)
    phase_peak_a: Mapped[float | None] = mapped_column(Float)
    price_c_kwh: Mapped[float | None] = mapped_column(Float)
    status: Mapped[str] = mapped_column(String(32))
    state: Mapped[str] = mapped_column(String(32))
    reason: Mapped[str] = mapped_column(String(64))


class PriceSlotRow(Base):
    __tablename__ = "price_slots"

    slot_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    slot_end: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    spot_price_c_kwh: Mapped[float] = mapped_column(Float, nullable=False)
    fees_c_kwh: Mapped[float] = mapped_column(Float, nullable=False)
    total_price_c_kwh: Mapped[float] = mapped_column(Float, nullable=False)
    feedin_price_c_kwh: Mapped[float] = mapped_column(Float, default=0.0)
    source: Mapped[str] = mapped_column(String(48), default="ha")
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ControlEventRow(Base):
    __tablename__ = "control_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    event_type: Mapped[str] = mapped_column(String(48), default="state_change")
    from_state: Mapped[str] = mapped_column(String(32), default="")
    to_state: Mapped[str] = mapped_column(String(32), default="")
    reason: Mapped[str] = mapped_column(Text, default="")
    metadata_json: Mapped[str] = mapped_column(Text, default="{}")


class RfidTagRow(Base):
    __tablename__ = "rfid_tags"
    __table_args__ = (UniqueConstraint("tag_id", "reader_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(40))
    tag_id: Mapped[str] = mapped_column(String(255))
    reader_id: Mapped[str] = mapped_column(String(255))  # Home Assistant device ID
    added_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class CurrentSampleRow(Base):
    __tablename__ = "current_samples"
    vehicle_id: Mapped[str] = mapped_column(primary_key=True)
    station: Mapped[str] = mapped_column(primary_key=True)
    phases: Mapped[int] = mapped_column(primary_key=True)
    limit_a: Mapped[int] = mapped_column(primary_key=True)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True, index=True)
    current_a: Mapped[float]
    power_kw: Mapped[float]


class SiteSampleRow(Base):
    __tablename__ = "site_samples"
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    house_w: Mapped[float] = mapped_column(Float)
    solar_w: Mapped[float | None] = mapped_column(Float)
    forecast_w: Mapped[float | None] = mapped_column(Float)
    payload: Mapped[str] = mapped_column(Text)
