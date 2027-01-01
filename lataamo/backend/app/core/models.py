from __future__ import annotations

import re
from datetime import date, datetime
from enum import StrEnum
from typing import Any, Literal, NamedTuple
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, Field, field_validator, model_validator


class ChargeMode(StrEnum):
    OFF = "off"
    PV = "pv"
    SCHEDULE = "schedule"
    SMART = "smart"
    NOW = "now"


class TemporaryAction(StrEnum):
    CANCEL = "cancel"
    CHARGE_30 = "charge_30"
    CHARGE_60 = "charge_60"
    PAUSE_30 = "pause_30"


class TemporaryCharging(BaseModel):
    action: TemporaryAction
    until: datetime
    return_mode: ChargeMode


class ControlState(StrEnum):
    DISCONNECTED = "disconnected"
    IDLE = "idle"
    CONNECTED_STANDBY = "connected_standby"
    ENABLE_PENDING = "enable_pending"
    CHARGING = "charging"
    DISABLE_PENDING = "disable_pending"
    VEHICLE_FULL = "vehicle_full"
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


class PauseReason(StrEnum):
    POWER_BOOST = "power_boost"
    POWER_SHARING = "power_sharing"
    OTHER = "other"

    @classmethod
    def parse(cls, raw: str | None) -> PauseReason | None:
        # Never treat a generic wait or a vendor-specific number as Power Boost.
        key = re.sub(r"[ _-]", "", (raw or "").lower())
        if key in ("waitinginqueuebypowerboost", "waitingforpowerboost", "powerboost"):
            return cls.POWER_BOOST
        if key in ("waitinginqueuebypowersharing", "waitingforpowersharing", "powersharing"):
            return cls.POWER_SHARING
        if key in ("locked", "locked,carconnected", "paused", "scheduled", "error", "updating",
                   "waitingforcardemand", "waitinginqueuebyecosmart", "waitingmidfailed",
                   "waitingmidsafetymarginexceeded"):
            return cls.OTHER
        return None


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
    HOURS = "hours"


class PlanStrategy(StrEnum):
    CHEAPEST = "cheapest"
    SOLAR = "solar"
    IMMEDIATE = "immediate"
    CONTINUOUS = "continuous"
    LATE = "late"


# ---------------------------------------------------------------------------
# Vehicles, Repeating Plans & Home Battery Models
# ---------------------------------------------------------------------------


class VehicleProfile(BaseModel):
    id: str
    name: str
    icon: str = "car"  # car | suv | van | bike
    capacity_kwh: float = Field(default=64.0, ge=5.0, le=250.0)
    planning_power_kw: float = Field(default=0, ge=0, le=25)
    learn_max_current: bool = False
    adaptive_charging: bool = False
    predict_charging_power: bool = False
    soc_entity: str = ""
    target_soc_entity: str = ""
    range_entity: str = ""
    odometer_entity: str = ""
    min_soc_pct: int = Field(default=0, ge=0, le=80)
    limit_soc_pct: int = Field(default=80, ge=20, le=100)
    default_mode: ChargeMode | None = None

    @field_validator("default_mode", mode="before")
    @classmethod
    def migrate_old_default(cls, value):
        return "off" if value == "min_pv" else value

    min_current_a: int | None = Field(default=None, ge=6, le=16)
    max_current_a: int | None = Field(default=None, ge=6, le=32)


class ChargingWindow(BaseModel):
    weekdays: list[int] = Field(min_length=1, max_length=7)
    start: str = Field(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
    end: str = Field(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")

    @model_validator(mode="after")
    def validate_window(self):
        if self.start == self.end or len(set(self.weekdays)) != len(self.weekdays):
            raise ValueError("Choose distinct times and weekdays")
        if any(day not in range(7) for day in self.weekdays):
            raise ValueError("Invalid weekday")
        return self

    def includes(self, local: datetime) -> bool:
        clock = local.strftime("%H:%M")
        day = local.weekday()
        if self.start < self.end:
            return day in self.weekdays and self.start <= clock < self.end
        return ((day in self.weekdays and clock >= self.start)
                or ((day - 1) % 7 in self.weekdays and clock < self.end))


class RoutineChange(BaseModel):
    vehicle_id: str = Field(min_length=1)
    day: date
    departure_time: str = Field(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
    target_type: PlannerTargetType
    target_value: float = Field(ge=1, le=150)

    @model_validator(mode="after")
    def validate_change(self):
        if self.target_type == PlannerTargetType.HOURS:
            raise ValueError("Hours are only available for guests")
        if self.target_type == PlannerTargetType.SOC and self.target_value > 100:
            raise ValueError("Invalid charge percentage")
        return self


class RepeatingPlan(BaseModel):
    changes: list[RoutineChange] = Field(default_factory=list)
    vehicle_id: str | None = None
    auto_margin: bool = False
    id: str
    active: bool = True
    weekdays: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4])  # 0=Mon..6=Sun
    departure_time: str = Field(
        default="07:00", pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$"
    )  # HH:MM local
    target_type: PlannerTargetType = PlannerTargetType.SOC
    target_value: float = Field(default=80.0, ge=1.0, le=150.0)
    strategy: PlanStrategy = PlanStrategy.CHEAPEST
    precondition_min: int = Field(default=0, ge=0, le=120)
    departure_margin_min: int = Field(default=0, ge=0, le=120)

    @field_validator("weekdays")
    @classmethod
    def validate_days(cls, value):
        if any(day not in range(7) for day in value):
            raise ValueError("Invalid weekday")
        return value

    @field_validator("target_value")
    @classmethod
    def validate_target(cls, value, info):
        if info.data.get("target_type") == PlannerTargetType.SOC and value > 100:
            raise ValueError("Invalid charge percentage")
        return value


class HomeBatterySettings(BaseModel):
    enabled: bool = False
    power_entity: str = ""  # >0 discharging to house, <0 charging battery
    power_inverted: bool = False
    soc_entity: str = ""
    capacity_kwh: float = Field(default=10.0, ge=1.0, le=200.0)
    priority_soc_pct: int = Field(default=50, ge=0, le=100)  # Fill house battery to X% first
    buffer_soc_pct: int = Field(default=80, ge=0, le=100)  # Above this, discharge freely to help EV
    buffer_start_soc_pct: int = Field(default=90, ge=0, le=100)
    boost_min_soc_pct: int = Field(default=20, ge=5, le=90)
    boost_active: bool = False
    discharge_lock_owned: bool = False
    discharge_lock_entity: str = Field(default="", pattern=r"^(switch[.][a-z0-9_]+)?$")
    grid_charge_lock: bool = True  # Prevent battery discharge during cheap grid charging


# ---------------------------------------------------------------------------
# Persistent Settings Sections
# ---------------------------------------------------------------------------


class HomeAssistantSettings(BaseModel):
    enabled: bool = False
    url: str = "http://homeassistant.local:8123"
    token: str = ""
    grid_meter_mode: Literal["net", "split"] = "net"
    grid_power_entity: str = ""
    grid_import_entity: str = ""
    grid_export_entity: str = ""
    phase_l1_current_entity: str = ""
    phase_l2_current_entity: str = ""
    phase_l3_current_entity: str = ""
    grid_phase_limit_a: float = Field(default=0, ge=0, le=1000)
    grid_power_inverted: bool = False
    grid_power_unit: Literal["W", "kW"] = "W"
    solar_power_entity: str = ""
    solar_power_unit: Literal["W", "kW"] = "W"
    price_entity: str = ""
    vehicle_soc_entity: str = ""
    solar_forecast_entity: str = ""
    solar_forecast_tomorrow_entity: str = ""
    co2_entity: str = ""
    notify_deadline: bool = False
    # Companion app or notify group. Empty sends nothing to a phone.
    notify_service: str = Field(default="", pattern=r"^(notify\.[a-z0-9_]+)?$")
    poll_fallback_s: int = Field(default=30, ge=5, le=300)

    @property
    def phase_entities(self) -> tuple[str, ...]:
        if not self.grid_phase_limit_a:
            return ()
        return (self.phase_l1_current_entity.strip(), self.phase_l2_current_entity.strip(),
                self.phase_l3_current_entity.strip())

    @property
    def grid_entities(self) -> tuple[str, ...]:
        if self.grid_meter_mode == "split":
            return (self.grid_import_entity.strip(), self.grid_export_entity.strip())
        entity = self.grid_power_entity.strip()
        return (entity,) if entity else ()

    @model_validator(mode="after")
    def validate_grid_pair(self):
        phases = self.phase_entities
        if phases and (not all(phases) or len(set(phases)) != 3):
            raise ValueError("Select three distinct grid current sensors or set the phase limit to zero")
        if self.grid_meter_mode == "split":
            source, sink = self.grid_entities
            if not source or not sink or source == sink:
                raise ValueError("Select distinct grid import and export power sensors")
        return self


class TariffSettings(BaseModel):
    # consumption_effect: fixed price + spot in the quarter − the month's average spot (kulutusvaikutus)
    price_source: Literal["nordpool", "home_assistant", "fixed", "consumption_effect"] = "nordpool"
    nordpool_area: str = Field(default="FI", pattern=r"^[A-Z0-9-]{2,8}$")
    fixed_price_day_c: float = Field(default=8.0, ge=-50.0, le=500.0)
    fixed_price_night_c: float = Field(default=8.0, ge=-50.0, le=500.0)
    fixed_price_includes_vat: bool = True
    currency: str = "EUR"
    vat_percent: float = Field(default=25.5, ge=0.0, le=50.0)
    ha_price_includes_vat: bool = True
    ha_price_unit: Literal["auto", "eur_kwh", "eur_mwh", "c_kwh"] = "auto"
    grid_transfer_day_c: float = Field(default=4.5, ge=0.0)
    grid_transfer_night_c: float = Field(default=2.5, ge=0.0)
    night_start_hour: int = Field(default=22, ge=0, le=23)
    night_end_hour: int = Field(default=7, ge=0, le=23)
    electricity_tax_c: float = Field(default=2.79, ge=0.0)
    supplier_margin_c: float = Field(default=0.45, ge=0.0)
    fallback_night_price_c: float = Field(default=6.0, ge=-50.0, le=500.0)
    # Feed-in / Export tariff (for true solar economics & negative-price dumping)
    feedin_mode: Literal["fixed", "spot"] = "spot"
    feedin_fixed_c: float = Field(default=0.0, ge=-50.0, le=100.0)
    feedin_includes_vat: bool = False
    feedin_deduction_c: float = Field(
        default=0.30, ge=0.0, le=20.0
    )  # Seller commission + export transfer
    smart_feedin_negative_price: bool = True  # Charge EV from solar/grid if spot sell price < 0

    @property
    def needs_nordpool(self) -> bool:
        return self.price_source in ("nordpool", "consumption_effect") or (
            self.price_source == "fixed" and self.feedin_mode == "spot"
        )


class SiteSettings(BaseModel):
    title: str = "Lataamo"
    loadpoint_name: str = "EV charger"
    language: Literal["en", "fi"] = "en"
    theme: Literal["system", "dark", "light"] = "system"
    timezone: str = "Europe/Helsinki"
    nominal_voltage_v: float = Field(default=230.0, ge=110.0, le=260.0)
    failsafe_current_a: int = Field(default=0, ge=0, le=32)
    setup_complete: bool = False

    @field_validator("timezone")
    @classmethod
    def validate_zone(cls, value):
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as e:
            raise ValueError("Invalid timezone") from e
        return value


class ChargerSettings(BaseModel):
    driver: ChargerDriverType = ChargerDriverType.MOCK
    min_current_a: int = Field(default=6, ge=6, le=16)
    max_current_a: int = Field(default=16, ge=6, le=32)
    default_phases: int = Field(default=3, ge=1, le=3)
    phases_configured: Literal[0, 1, 3] = 0  # 0 = auto, 1 = 1P, 3 = 3P
    ocpp_charge_point_id: str = Field(default="ev-charger", pattern=r"^[a-zA-Z0-9._~-]{1,128}$")
    ocpp_protocol: Literal["auto", "ocpp1.6", "ocpp2.0.1", "ocpp2.1"] = "auto"
    ocpp_experimental_21: bool = False
    ocpp_pause_strategy: OcppPauseStrategy = OcppPauseStrategy.ZERO_AMP
    ocpp_meter_interval_s: int = Field(default=10, ge=5, le=120)
    ocpp_id_tag: str = Field(default="lataamo", min_length=1, max_length=20)
    # Send a remote start as soon as charging is wanted and the cable is in, even when the
    # charger waits for authorization and rejects the current limit until then.
    ocpp_auto_start: bool = True
    solar_phase_switch: bool = False
    # Keep the original field name for existing Home Assistant installations.
    ha_switch_entity: str = ""
    ha_switch_inverted: bool = False
    ha_enable_option: str = Field(default="", max_length=255)
    ha_pause_option: str = Field(default="", max_length=255)
    ha_current_entity: str = ""
    ha_power_entity: str = ""
    ha_status_entity: str = ""
    ha_energy_entity: str = ""

    @property
    def ha_selector(self) -> bool:
        return self.ha_switch_entity.startswith(("select.", "input_select."))

    def ha_control_states(self) -> tuple[str, str]:
        if self.ha_selector:
            return self.ha_enable_option, self.ha_pause_option
        return ("off", "on") if self.ha_switch_inverted else ("on", "off")

    def valid_ha_control(self) -> bool:
        if not re.fullmatch(r"(switch|input_boolean|select|input_select)\.[a-z0-9_]+", self.ha_switch_entity):
            return False
        if self.ha_selector:
            enable, pause = self.ha_control_states()
            return (
                not self.ha_switch_inverted and enable != pause
                and all(v.strip() and v not in ("unknown", "unavailable") for v in (enable, pause))
            )
        return True


class ControlSettings(BaseModel):
    tick_interval_s: float = Field(default=5.0, ge=1.0, le=60.0)
    enable_delay_s: int = Field(default=60, ge=0, le=600)
    disable_delay_s: int = Field(default=180, ge=0, le=900)
    min_solar_share_pct: int = Field(default=100, ge=25, le=100)
    residual_grid_w: float = Field(default=0.0, ge=-5000.0, le=5000.0)
    stale_sensor_timeout_s: int = Field(default=60, ge=10, le=600)
    min_profile_interval_s: int = Field(default=10, ge=1, le=120)


class SmartSettings(BaseModel):
    require_approval: bool = False
    shadow_mode: bool = False
    active_mode: ChargeMode = ChargeMode.SMART
    schedule: list[ChargingWindow] = Field(default_factory=list, max_length=28)

    @field_validator("active_mode", mode="before")
    @classmethod
    def migrate_old_mode(cls, value):
        return "off" if value == "min_pv" else value

    planner_enabled: bool = False
    planner_target_type: PlannerTargetType = PlannerTargetType.SOC
    planner_target_value: float = Field(default=80.0, ge=1.0, le=150.0)
    planner_departure_time: str = "07:00"
    planner_strategy: PlanStrategy = PlanStrategy.CHEAPEST
    missing_price_policy: Literal["known_first", "balanced", "forecast"] = "balanced"
    planner_precondition_min: int = Field(default=0, ge=0, le=120)
    planner_auto_margin: bool = False
    planner_departure_margin_min: int = Field(default=0, ge=0, le=120)
    repeating_plans: list[RepeatingPlan] = Field(default_factory=list)
    # Guest plan: charge for N hours in the cheapest slots before the departure.
    # It belongs to one connection and is cleared when the cable is unplugged.
    guest_plan_enabled: bool = False
    guest_hours: float = Field(default=4.0, ge=0.5, le=24.0)
    guest_departure_time: str = "07:00"
    active_vehicle_id: str = "default-ev"
    limit_energy_kwh: float = Field(
        default=0.0, ge=0.0, le=200.0
    )  # For guest / no-SoC vehicles (0 = unlimited)
    vehicle_battery_kwh: float = Field(default=64.0, ge=5.0, le=200.0)
    charging_efficiency: float = Field(default=0.90, ge=0.70, le=1.0)
    solar_forecast_enabled: bool = True
    solar_forecast_confidence: float = Field(default=0.80, ge=0.10, le=1.0)
    expected_house_baseload_w: float = Field(default=800.0, ge=0.0, le=15000.0)

    @field_validator("planner_departure_time", "guest_departure_time")
    @classmethod
    def validate_time(cls, value):
        if "T" in value:
            datetime.fromisoformat(value)
        else:
            datetime.strptime(value, "%H:%M")
        return value


class MqttSettings(BaseModel):
    enabled: bool = False
    host: str = "core-mosquitto"
    port: int = Field(default=1883, ge=1, le=65535)
    username: str = ""
    password: str = ""
    discovery_prefix: str = "homeassistant"
    base_topic: str = "lataamo"


def default_vehicles() -> list[VehicleProfile]:
    return [
        VehicleProfile(
            id="default-ev",
            name="My EV",
            icon="car",
            capacity_kwh=64.0,
            min_soc_pct=0,
            limit_soc_pct=80,
        ),
        VehicleProfile(
            id="guest",
            name="Guest",
            icon="car",
            capacity_kwh=60.0,
            min_soc_pct=0,
            limit_soc_pct=100,
        ),
    ]


class AppSettings(BaseModel):
    home_assistant: HomeAssistantSettings = Field(default_factory=HomeAssistantSettings)
    tariff: TariffSettings = Field(default_factory=TariffSettings)
    site: SiteSettings = Field(default_factory=SiteSettings)
    charger: ChargerSettings = Field(default_factory=ChargerSettings)
    control: ControlSettings = Field(default_factory=ControlSettings)
    smart: SmartSettings = Field(default_factory=SmartSettings)
    battery: HomeBatterySettings = Field(default_factory=HomeBatterySettings)
    vehicles: list[VehicleProfile] = Field(default_factory=default_vehicles)
    mqtt: MqttSettings = Field(default_factory=MqttSettings)

    def current_limits_a(self) -> tuple[int, int]:
        vehicle = self.get_active_vehicle()
        return (
            max(self.charger.min_current_a, vehicle.min_current_a or 0),
            min(self.charger.max_current_a, vehicle.max_current_a or self.charger.max_current_a),
        )

    def power_range_kw(self, phases: int) -> tuple[float, float]:
        low, high = self.current_limits_a()
        voltage = self.site.nominal_voltage_v * max(1, min(3, phases))
        return low * voltage / 1000, high * voltage / 1000

    def planning_peak_kw(self, phases: int, learned_kw: float | None = None) -> float:
        """Manual power takes precedence over learning, within the configured limits."""
        _, rated = self.power_range_kw(phases)
        return min(rated, self.get_active_vehicle().planning_power_kw or learned_kw or rated)

    def get_active_vehicle(self) -> VehicleProfile:
        for v in self.vehicles:
            if v.id == self.smart.active_vehicle_id:
                return v
        if self.smart.active_vehicle_id == "guest":
            return VehicleProfile(id="guest", name="Guest", limit_soc_pct=100)
        if self.vehicles:
            return self.vehicles[0]
        return VehicleProfile(
            id="default-ev",
            name="My EV",
            capacity_kwh=self.smart.vehicle_battery_kwh,
        )


# ---------------------------------------------------------------------------
# Runtime Telemetry, Price Slots, Planner & Decisions
# ---------------------------------------------------------------------------


class PriceSlot(BaseModel):
    slot_start: datetime  # UTC
    slot_end: datetime  # UTC
    spot_price_c_kwh: float
    fees_c_kwh: float
    total_price_c_kwh: float
    feedin_price_c_kwh: float = 0.0
    # Only for a contract with a consumption effect. The fees then include fixed price − month average.
    fixed_price_c_kwh: float | None = None
    month_average_c_kwh: float | None = None
    source: str = "manual"


class SensorHealth(BaseModel):
    issue: Literal["unit", "negative"] | None = None
    key: str
    status: Literal["fresh", "stale", "unavailable", "unknown", "offline"]
    age_s: float | None = None
    limit_s: int


class ActiveAlert(BaseModel):
    code: str
    severity: Literal["error", "warning"]
    since: datetime


class SiteTelemetry(BaseModel):
    sensor_health: list[SensorHealth] = Field(default_factory=list)
    timestamp: datetime
    grid_power_w: float = 0.0  # > 0 import, < 0 export
    grid_currents_a: tuple[float | None, float | None, float | None] | None = None
    grid_import_only: bool = False  # Fresh import, no reliable net power for solar control
    grid_import_w: float | None = None
    grid_export_w: float | None = None
    solar_power_w: float = 0.0  # >= 0
    house_power_w: float = 0.0  # non-EV house load >= 0
    battery_power_w: float = 0.0  # > 0 discharging, < 0 charging
    battery_soc_pct: float | None = None
    vehicle_soc_pct: float | None = None
    vehicle_soc_updated_at: datetime | None = None
    vehicle_soc_estimated_pct: float | None = Field(default=None, ge=0, le=100)
    # Set only when the car has no recent reading: entered by the user, continued from the last
    # reading, assumed empty at plug-in, or the car's own reading that has not changed for a while.
    # An assumption is for departure goals only.
    vehicle_soc_source: Literal["entered", "last", "assumed", "outdated"] | None = None
    vehicle_soc_base_pct: float | None = None
    vehicle_soc_overridden_pct: float | None = None  # The old car reading an entered level replaces
    vehicle_soc_assumed_pct: float | None = Field(default=None, ge=0, le=100)
    vehicle_target_soc_pct: float | None = None
    vehicle_range_km: float | None = None
    vehicle_odometer_km: float | None = None
    co2_g_kwh: float | None = None
    solar_forecast_w_by_slot: dict[datetime, float] = Field(default_factory=dict)
    solar_valid: bool = False
    sensor_age_s: float = 0.0
    ha_connected: bool = False

    @property
    def planning_soc_pct(self) -> float | None:
        if self.vehicle_soc_estimated_pct is not None:
            return self.vehicle_soc_estimated_pct
        return self.vehicle_soc_pct

    @property
    def goal_soc_pct(self) -> float | None:
        known = self.planning_soc_pct
        return self.vehicle_soc_assumed_pct if known is None else known


class ChargerState(BaseModel):
    connected: bool = False
    vehicle_plugged: bool = False
    status: ChargerHardwareStatus = ChargerHardwareStatus.UNAVAILABLE
    power_w: float = 0.0
    phase_currents_a: tuple[float, float, float] | None = None
    active_phases: int = 3
    offered_current_a: int = 0
    energy_session_wh: float = 0.0
    meter_available: bool = True
    meter_total_wh: float = 0.0
    transaction_id: int | str | None = None
    reported_offer_a: float | None = None
    pause_reason: PauseReason | None = None
    waiting_for_power_s: int | None = None
    profile_retried: bool = False
    phase_switch_supported: bool | None = None
    requested_phases: Literal[1, 3] | None = None
    requested_current_a: int | None = None
    acknowledged_current_a: int | None = None
    measured_current_a: float | None = None
    meter_stale: bool = False
    current_mismatch: bool = False
    status_known: bool = True
    meter_start_wh: float | None = None
    serial_number: str | None = None
    last_heartbeat_at: datetime | None = None
    last_meter_at: datetime | None = None
    charge_point_id: str | None = None
    vendor: str | None = None
    model: str | None = None
    firmware_version: str | None = None
    protocol_version: str | None = None
    last_seen_at: datetime | None = None

    def solar_switch_enabled(self, settings: AppSettings) -> bool:
        config = settings.charger
        return (
            settings.smart.active_mode == ChargeMode.PV and config.driver == ChargerDriverType.OCPP
            and config.solar_phase_switch and not config.phases_configured and config.default_phases == 3
            and self.phase_switch_supported is True and self.protocol_version == "ocpp1.6"
        )

    def at_rest(self) -> bool:
        return (
            self.power_w == 0 and not self.offered_current_a
            and (self.measured_current_a == 0 or (self.measured_current_a is None
                 and self.transaction_id is None and self.status != ChargerHardwareStatus.CHARGING))
        )


class CurrentProfile(NamedTuple):
    vehicle_id: str
    station: str
    phases: int
    limit_a: int


class CurrentSample(BaseModel):
    timestamp: datetime
    current_a: float
    power_kw: float


class CurrentEstimate(BaseModel):
    limit_a: int
    phases: int
    peak_a: float | None = None
    peak_kw: float | None = None
    history: list[CurrentSample]


class EfficiencyEstimate(BaseModel):
    value: float = Field(ge=0.7, le=1)
    sample_count: int
    learned: bool


class PowerBand(BaseModel):
    start_pct: int
    end_pct: int
    samples: int
    power_kw: float | None = None


class PowerEstimate(BaseModel):
    bands: list[PowerBand]
    target_soc_pct: float
    charge_minutes: int | None = None
    uses_rated_power: bool = False
    schedule_risk: bool = False


class StrategyEstimate(BaseModel):
    strategy: PlanStrategy = PlanStrategy.CHEAPEST
    estimated_cost: float = 0.0
    estimated_finish_at: datetime | None = None
    expected_solar_kwh: float = 0.0
    grid_kwh: float = 0
    shortfall_kwh: float = 0
    deadline_warning: bool = False


class ChargePlan(StrategyEstimate):
    generated_at: datetime
    power_range_kw: tuple[float, float] | None = None
    configured_power_kw: float | None = None
    recent_power_kw: float | None = None
    power_source: Literal["rated", "manual", "learned"] = "rated"
    next_three_hours_c_kwh: float | None = None
    estimated_grid_cost: float = 0.0
    efficiency: EfficiencyEstimate | None = None
    departure_at: datetime | None = None
    charge_by: datetime | None = None
    departure_margin_min: int = 0
    auto_margin: bool = False
    margin_extra_cost: float = 0
    margin_reduced: bool = False
    learned_power_used: bool = False
    learned_current_a: float | None = None
    routine_changed: bool = False
    source_plan_id: str | None = None  # None = one-time, else RepeatingPlan.id
    precondition_min: int = Field(default=0, ge=0, le=120)
    target_type: PlannerTargetType = PlannerTargetType.SOC
    target_value: float = 0.0
    target_kwh_total: float = 0.0
    target_kwh_remaining: float = 0.0
    slots_required: int = 0
    amps_by_slot: dict[datetime, int] = Field(default_factory=dict)
    energy_by_slot: dict[datetime, float] = Field(default_factory=dict)
    solar_energy_by_slot: dict[datetime, float] = Field(default_factory=dict)
    latest_start: datetime | None = None
    estimated_savings: float = 0
    selected_slot_starts: list[datetime] = Field(default_factory=list)
    effective_price_by_slot: dict[datetime, float] = Field(default_factory=dict)
    is_current_slot_planned: bool = False
    next_planned_start: datetime | None = None
    awaiting_tomorrow_prices: bool = False
    known_grid_kwh: float = 0.0
    estimated_grid_kwh: float = 0.0
    preconditioning_active: bool = False
    message: str = ""

    @property
    def planning_power_kw(self) -> float | None:
        return self.recent_power_kw or self.configured_power_kw


class PlanPreview(ChargePlan):
    comparisons: list[StrategyEstimate] = Field(default_factory=list)
    power_estimate: PowerEstimate | None = None


class ControlDecision(BaseModel):
    solar_phases: Literal[1, 3] | None = None
    timestamp: datetime
    state: ControlState
    previous_state: ControlState
    target_current_a: int
    pv_surplus_a: float
    pv_surplus_w: float = 0
    reason: str
    reason_code: str = "standby"
    reason_params: dict[str, Any] = Field(default_factory=dict)
    urgent: bool = False
    charge_source: Literal[
        "none", "pv", "price", "co2", "now", "schedule", "min_soc", "battery_boost", "precondition"
    ] = "none"
    enable_timer_s: float = 0.0
    disable_timer_s: float = 0.0
    countdown_s: int = 0


class SessionSummary(BaseModel):
    id: int
    started_at: datetime
    ended_at: datetime | None = None
    status: str
    driver: str
    ocpp_transaction_id: int | None = None
    ocpp_transaction_id_text: str | None = None
    ocpp_protocol_version: str | None = None
    ocpp_charge_point_id: str | None = None
    mode_at_start: str
    vehicle_id: str | None = None
    vehicle_name: str | None = None
    start_soc_pct: float | None = None
    end_soc_pct: float | None = None
    odometer_km: float | None = None
    notes: str = ""
    total_kwh: float = 0.0
    solar_kwh: float = 0.0
    grid_kwh: float = 0.0
    solar_share_pct: float = 0.0
    total_cost: float = 0.0
    planned_grid_cost: float | None = None
    planned_kwh: float | None = None
    forecast: list[tuple[datetime, float]] = Field(default_factory=list)
    avg_price_c_kwh: float = 0.0
    baseline_immediate_cost: float = 0.0
    estimated_savings: float = 0.0


class RfidTag(BaseModel):
    id: int
    name: str
    tag_id: str
    reader_id: str
    added_at: datetime
    last_used_at: datetime | None = None


class ControlEventRecord(BaseModel):
    id: int
    timestamp: datetime
    event_type: str
    from_state: str
    to_state: str
    reason: str
    metadata: dict[str, Any] = Field(default_factory=dict)


class LoadManagementHint(BaseModel):
    source: Literal["phases", "ocpp", "offer"]
    reason: PauseReason | None = None
    phase: int | None = None
    limit_a: float | None = None
    headroom_a: float | None = None
    waiting: bool
    since: datetime
    remaining_s: int | None = None


class LiveSnapshot(BaseModel):
    plan_on_track: bool = False
    current_estimate: CurrentEstimate | None = None
    load_management: LoadManagementHint | None = None
    access: Literal["open", "locked", "pending", "approved"] = "open"
    connection_id: str | None = None
    settings_revision: str = ""
    temporary: TemporaryCharging | None = None
    schedule: list[ChargingWindow] = Field(default_factory=list)
    schedule_active: bool = False
    schedule_transition_at: datetime | None = None
    alerts: list[ActiveAlert] = Field(default_factory=list)
    power_estimate: PowerEstimate | None = None
    shadow_mode: bool = False
    schedule_change: str = ""
    timestamp: datetime
    mode: ChargeMode
    control_state: ControlState
    target_current_a: int
    pv_surplus_a: float
    pv_surplus_w: float = 0
    reason: str
    reason_code: str = "standby"
    reason_params: dict[str, Any] = Field(default_factory=dict)
    countdown_s: int = 0
    charge_source: str
    enable_timer_s: float
    disable_timer_s: float
    estimated_remaining_s: int | None = None
    session_duration_s: int = 0
    active_vehicle: VehicleProfile | None = None
    current_price: PriceSlot | None = None
    telemetry: SiteTelemetry
    charger: ChargerState
    plan: ChargePlan | None = None
    active_session: SessionSummary | None = None
    savings_summary: dict[str, Any] = Field(default_factory=dict)
    learned_baseload_w: int | None = None
    baseload_samples: int = 0
    baseload_days: int = 0
    mqtt_connected: bool = False
    ocpp_diagnostics: dict[str, Any] = Field(default_factory=dict)
