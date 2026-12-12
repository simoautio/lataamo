from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any, Literal

from pydantic import BaseModel, Field


class ChargeMode(StrEnum):
    OFF = "off"
    PV = "pv"
    MIN_PV = "min_pv"
    SMART = "smart"
    NOW = "now"


class ControlState(StrEnum):
    DISCONNECTED = "disconnected"
    IDLE = "idle"
    CONNECTED_STANDBY = "connected_standby"
    ENABLE_PENDING = "enable_pending"
    CHARGING = "charging"
    DISABLE_PENDING = "disable_pending"
    VEHICLE_FULL = "vehicle_full"
    FUSE_PAUSED = "fuse_paused"
    FAULT = "fault"


class ChargerHardwareStatus(StrEnum):
    AVAILABLE = "Available"
    PREPARING = "Preparing"
    CHARGING = "Charging"
    SUSPENDED_EV = "SuspendedEV"
    SUSPENDED_EVSE = "SuspendedEVSE"
    FINISHING = "Finishing"
    RESERVED = "Reserved"
    UNAVAILABLE = "Unavailable"
    FAULTED = "Faulted"


class ChargerDriverType(StrEnum):
    MOCK = "mock"
    OCPP = "ocpp"
    HA_ENTITY = "ha_entity"


class OcppPauseStrategy(StrEnum):
    ZERO_AMP = "zero_amp"
    REMOTE_STOP = "remote_stop"


class PlannerTargetType(StrEnum):
    KWH = "kwh"
    SOC = "soc"


# ---------------------------------------------------------------------------
# Persistent Settings Sections
# ---------------------------------------------------------------------------


class HomeAssistantSettings(BaseModel):
    enabled: bool = False
    url: str = "http://homeassistant.local:8123"
    token: str = ""
    grid_power_entity: str = ""
    grid_power_inverted: bool = False  # True if negative = import in user's HA sensor
    grid_power_unit: Literal["W", "kW"] = "W"
    phase_l1_current_entity: str = ""
    phase_l2_current_entity: str = ""
    phase_l3_current_entity: str = ""
    solar_power_entity: str = ""
    solar_power_unit: Literal["W", "kW"] = "W"
    price_entity: str = ""
    price_format: Literal["auto", "nordpool", "entsoe"] = "auto"
    vehicle_soc_entity: str = ""
    solar_forecast_entity: str = ""
    solar_forecast_tomorrow_entity: str = ""
    poll_fallback_s: int = Field(default=30, ge=5, le=300)


class TariffSettings(BaseModel):
    currency: str = "EUR"
    vat_percent: float = Field(default=25.5, ge=0.0, le=50.0)
    ha_price_includes_vat: bool = True
    ha_price_unit: Literal["auto", "eur_kwh", "c_kwh"] = "auto"
    grid_transfer_day_c: float = Field(default=4.5, ge=0.0)
    grid_transfer_night_c: float = Field(default=2.5, ge=0.0)
    night_start_hour: int = Field(default=22, ge=0, le=23)
    night_end_hour: int = Field(default=7, ge=0, le=23)
    electricity_tax_c: float = Field(default=2.79, ge=0.0)
    supplier_margin_c: float = Field(default=0.45, ge=0.0)
    fallback_night_price_c: float = Field(default=6.0, ge=-50.0, le=500.0)


class SiteSettings(BaseModel):
    language: Literal["en", "fi"] = "en"
    timezone: str = "Europe/Helsinki"
    main_fuse_a: float = Field(default=25.0, ge=10.0, le=100.0)
    fuse_safety_margin: float = Field(default=0.95, ge=0.70, le=1.0)
    nominal_voltage_v: float = Field(default=230.0, ge=110.0, le=260.0)
    site_phases: int = Field(default=3, ge=1, le=3)
    failsafe_current_a: int = Field(default=0, ge=0, le=32)


class ChargerSettings(BaseModel):
    driver: ChargerDriverType = ChargerDriverType.MOCK
    min_current_a: int = Field(default=6, ge=6, le=16)
    max_current_a: int = Field(default=16, ge=6, le=32)
    default_phases: int = Field(default=3, ge=1, le=3)
    # OCPP 1.6J (Wallbox Pulsar Plus)
    ocpp_charge_point_id: str = "wallbox-pulsar"
    ocpp_pause_strategy: OcppPauseStrategy = OcppPauseStrategy.ZERO_AMP
    ocpp_meter_interval_s: int = Field(default=10, ge=5, le=120)
    ocpp_id_tag: str = "lataamo"
    # Fallback Home Assistant charger entities
    ha_switch_entity: str = ""
    ha_current_entity: str = ""
    ha_power_entity: str = ""
    ha_status_entity: str = ""
    ha_energy_entity: str = ""


class ControlSettings(BaseModel):
    tick_interval_s: float = Field(default=5.0, ge=1.0, le=60.0)
    enable_delay_s: int = Field(default=60, ge=0, le=600)
    disable_delay_s: int = Field(default=180, ge=0, le=900)
    fuse_recovery_delay_s: int = Field(default=30, ge=5, le=300)
    residual_grid_w: float = Field(default=0.0, ge=-5000.0, le=5000.0)
    stale_sensor_timeout_s: int = Field(default=60, ge=10, le=600)
    min_profile_interval_s: int = Field(default=10, ge=1, le=120)


class SmartSettings(BaseModel):
    active_mode: ChargeMode = ChargeMode.SMART
    price_threshold_enabled: bool = True
    price_threshold_c: float = Field(default=8.0, ge=-50.0, le=500.0)
    planner_enabled: bool = False
    planner_target_type: PlannerTargetType = PlannerTargetType.KWH
    planner_target_value: float = Field(default=25.0, ge=1.0, le=150.0)
    planner_departure_time: str = "07:00"  # HH:MM local time (next occurrence) or ISO datetime
    vehicle_battery_kwh: float = Field(default=64.0, ge=5.0, le=200.0)
    charging_efficiency: float = Field(default=0.90, ge=0.70, le=1.0)
    solar_forecast_enabled: bool = True
    solar_forecast_confidence: float = Field(default=0.80, ge=0.10, le=1.0)
    expected_house_baseload_w: float = Field(default=800.0, ge=0.0, le=15000.0)


class MqttSettings(BaseModel):
    enabled: bool = False
    host: str = "core-mosquitto"
    port: int = Field(default=1883, ge=1, le=65535)
    username: str = ""
    password: str = ""
    discovery_prefix: str = "homeassistant"
    base_topic: str = "lataamo"


class AppSettings(BaseModel):
    home_assistant: HomeAssistantSettings = Field(default_factory=HomeAssistantSettings)
    tariff: TariffSettings = Field(default_factory=TariffSettings)
    site: SiteSettings = Field(default_factory=SiteSettings)
    charger: ChargerSettings = Field(default_factory=ChargerSettings)
    control: ControlSettings = Field(default_factory=ControlSettings)
    smart: SmartSettings = Field(default_factory=SmartSettings)
    mqtt: MqttSettings = Field(default_factory=MqttSettings)


# ---------------------------------------------------------------------------
# Runtime Telemetry, Price Slots, Planner & Decisions
# ---------------------------------------------------------------------------


class PriceSlot(BaseModel):
    slot_start: datetime  # UTC
    slot_end: datetime  # UTC
    spot_price_c_kwh: float
    fees_c_kwh: float
    total_price_c_kwh: float
    source: str = "manual"


class SiteTelemetry(BaseModel):
    timestamp: datetime
    grid_power_w: float = 0.0  # > 0 import, < 0 export
    solar_power_w: float = 0.0  # >= 0
    house_power_w: float = 0.0  # non-EV house load >= 0
    grid_phase_currents_a: tuple[float, float, float] | None = None
    vehicle_soc_pct: float | None = None
    solar_forecast_w_by_slot: dict[datetime, float] = Field(default_factory=dict)
    sensor_age_s: float = 0.0
    ha_connected: bool = False


class ChargerState(BaseModel):
    connected: bool = False
    vehicle_plugged: bool = False
    status: ChargerHardwareStatus = ChargerHardwareStatus.UNAVAILABLE
    power_w: float = 0.0
    phase_currents_a: tuple[float, float, float] | None = None
    active_phases: int = 3
    offered_current_a: int = 0
    energy_session_wh: float = 0.0
    meter_total_wh: float = 0.0
    transaction_id: int | None = None
    charge_point_id: str | None = None
    vendor: str | None = None
    model: str | None = None
    firmware_version: str | None = None
    protocol_version: str | None = None
    last_seen_at: datetime | None = None


class ChargePlan(BaseModel):
    generated_at: datetime
    departure_at: datetime | None = None
    target_kwh_total: float = 0.0
    target_kwh_remaining: float = 0.0
    expected_solar_kwh: float = 0.0
    slots_required: int = 0
    selected_slot_starts: list[datetime] = Field(default_factory=list)
    effective_price_by_slot: dict[datetime, float] = Field(default_factory=dict)
    is_current_slot_planned: bool = False
    next_planned_start: datetime | None = None
    estimated_cost: float = 0.0
    deadline_warning: bool = False
    awaiting_tomorrow_prices: bool = False
    message: str = ""


class ControlDecision(BaseModel):
    timestamp: datetime
    state: ControlState
    previous_state: ControlState
    target_current_a: int
    fuse_limit_a: int
    pv_surplus_a: float
    reason: str
    urgent: bool = False
    charge_source: Literal["none", "pv", "price", "now", "min_pv"] = "none"
    enable_timer_s: float = 0.0
    disable_timer_s: float = 0.0
    fuse_recovery_timer_s: float = 0.0


class SessionSummary(BaseModel):
    id: int
    started_at: datetime
    ended_at: datetime | None = None
    status: str
    driver: str
    ocpp_transaction_id: int | None = None
    mode_at_start: str
    start_soc_pct: float | None = None
    end_soc_pct: float | None = None
    total_kwh: float = 0.0
    solar_kwh: float = 0.0
    grid_kwh: float = 0.0
    solar_share_pct: float = 0.0
    total_cost: float = 0.0
    avg_price_c_kwh: float = 0.0
    baseline_immediate_cost: float = 0.0
    estimated_savings: float = 0.0


class ControlEventRecord(BaseModel):
    id: int
    timestamp: datetime
    event_type: str
    from_state: str
    to_state: str
    reason: str
    metadata: dict[str, Any] = Field(default_factory=dict)


class LiveSnapshot(BaseModel):
    timestamp: datetime
    mode: ChargeMode
    control_state: ControlState
    target_current_a: int
    fuse_limit_a: int
    pv_surplus_a: float
    reason: str
    charge_source: str
    enable_timer_s: float
    disable_timer_s: float
    current_price: PriceSlot | None = None
    telemetry: SiteTelemetry
    charger: ChargerState
    plan: ChargePlan | None = None
    active_session: SessionSummary | None = None
    mqtt_connected: bool = False
    ocpp_diagnostics: dict[str, Any] = Field(default_factory=dict)
