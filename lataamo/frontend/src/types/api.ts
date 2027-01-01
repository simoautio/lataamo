export type ChargeMode = "off" | "pv" | "schedule" | "smart" | "now";

export type ControlState =
  | "disconnected"
  | "idle"
  | "connected_standby"
  | "enable_pending"
  | "charging"
  | "disable_pending"
  | "vehicle_full"
  | "fault";

export type ChargerDriverType = "mock" | "ocpp" | "ha_entity";
export type OcppPauseStrategy = "zero_amp" | "remote_stop";
export type PlannerTargetType = "kwh" | "soc" | "hours";
export type PlanStrategy = "cheapest" | "solar" | "immediate" | "continuous" | "late";
export type ThemeMode = "system" | "dark" | "light";

export interface VehicleProfile {
  id: string;
  name: string;
  icon: string;
  capacity_kwh: number;
  planning_power_kw: number;
  learn_max_current: boolean;
  adaptive_charging: boolean;
  predict_charging_power: boolean;
  soc_entity: string;
  target_soc_entity: string;
  range_entity: string;
  odometer_entity: string;
  min_soc_pct: number;
  limit_soc_pct: number;
  default_mode: ChargeMode | null;
  min_current_a: number | null;
  max_current_a: number | null;
}

export interface RoutineChange {
  vehicle_id: string;
  day: string;
  departure_time: string;
  target_type: PlannerTargetType;
  target_value: number;
}

export interface RepeatingPlan {
  changes?: RoutineChange[];
  auto_margin?: boolean;
  vehicle_id?: string | null;
  id: string;
  active: boolean;
  weekdays: number[]; // 0=Mon..6=Sun
  departure_time: string;
  target_type: PlannerTargetType;
  target_value: number;
  strategy: PlanStrategy;
  precondition_min?: number;
  departure_margin_min?: number;
}

export interface HomeBatterySettings {
  enabled: boolean;
  power_entity: string;
  power_inverted: boolean;
  soc_entity: string;
  capacity_kwh: number;
  priority_soc_pct: number;
  buffer_soc_pct: number;
  buffer_start_soc_pct: number;
  boost_min_soc_pct: number;
  boost_active: boolean;
  discharge_lock_entity: string;
  grid_charge_lock: boolean;
}

export interface ChargingWindow { weekdays: number[]; start: string; end: string }

export interface PriceSlot {
  slot_start: string;
  slot_end: string;
  spot_price_c_kwh: number;
  fees_c_kwh: number;
  total_price_c_kwh: number;
  feedin_price_c_kwh?: number;
  /** Only with a consumption effect: the fees then include fixed price − month average. */
  fixed_price_c_kwh?: number | null;
  month_average_c_kwh?: number | null;
  effective_price_c_kwh?: number;
  known?: boolean;
  planned_w?: number;
  planned_solar_w?: number;
  house_w?: number | null;
  battery_soc?: number | null;
  vehicle_soc?: number | null;
  predicted_solar_w?: number;
  source?: string;
  is_planned?: boolean;
  is_current?: boolean;
}

export interface SensorHealth {
  issue?: "unit" | "negative" | null;
  key: "grid" | "grid_import" | "grid_export" | "solar" | "vehicle_soc" | "battery_power" | "battery_soc" | "charger_power";
  status: "fresh" | "stale" | "unavailable" | "unknown" | "offline";
  age_s: number | null;
  limit_s: number;
}

export interface ActiveAlert {
  code: string;
  severity: "error" | "warning";
  since: string;
}

export interface SiteTelemetry {
  sensor_health: SensorHealth[];
  timestamp: string;
  grid_currents_a?: (number | null)[] | null;
  grid_power_w: number;
  grid_import_w: number | null;
  grid_export_w: number | null;
  solar_power_w: number;
  house_power_w: number;
  battery_power_w: number;
  battery_soc_pct: number | null;
  vehicle_soc_pct: number | null;
  vehicle_soc_estimated_pct?: number | null;
  /** How the level is known without a recent car reading. "outdated" is the car's own reading, unchanged for a while. */
  vehicle_soc_source?: "entered" | "last" | "assumed" | "outdated" | null;
  vehicle_soc_base_pct?: number | null;
  /** The old car reading an entered level replaces. */
  vehicle_soc_overridden_pct?: number | null;
  vehicle_soc_assumed_pct?: number | null;
  vehicle_soc_updated_at: string | null;
  vehicle_target_soc_pct: number | null;
  vehicle_range_km: number | null;
  vehicle_odometer_km: number | null;
  co2_g_kwh: number | null;
  sensor_age_s: number;
  ha_connected: boolean;
}

export interface ChargerState {
  connected: boolean;
  vehicle_plugged: boolean;
  status: string;
  status_known?: boolean;
  power_w: number;
  phase_currents_a: [number, number, number] | null;
  active_phases: number;
  phase_switch_supported?: boolean | null;
  requested_phases?: 1 | 3 | null;
  offered_current_a: number;
  energy_session_wh: number;
  meter_total_wh: number;
  transaction_id: string | number | null;
  waiting_for_power_s?: number | null;
  profile_retried?: boolean;
  requested_current_a: number | null;
  acknowledged_current_a: number | null;
  measured_current_a: number | null;
  reported_offer_a?: number | null;
  meter_stale: boolean;
  current_mismatch: boolean;
  serial_number: string | null;
  last_heartbeat_at: string | null;
  last_meter_at: string | null;
  charge_point_id: string | null;
  vendor: string | null;
  model: string | null;
  firmware_version: string | null;
  protocol_version: string | null;
  last_seen_at: string | null;
}

export interface CurrentEstimate {
  peak_a: number | null;
  peak_kw: number | null;
  limit_a: number;
  phases: number;
  history: { timestamp: string; current_a: number; power_kw: number }[];
}

export interface PowerEstimate {
  target_soc_pct: number;
  charge_minutes: number | null;
  uses_rated_power: boolean;
  schedule_risk: boolean;
  bands: { start_pct: number; end_pct: number; samples: number; power_kw: number | null }[];
}

export interface PlanPreview extends ChargePlan {
  power_estimate: PowerEstimate | null;
  comparisons: Pick<ChargePlan,
    "strategy" | "estimated_cost" | "estimated_finish_at" | "expected_solar_kwh" |
    "grid_kwh" | "deadline_warning" | "shortfall_kwh"
  >[];
}

export interface ChargePlan {
  configured_power_kw?: number | null;
  recent_power_kw?: number | null;
  power_source?: "rated" | "manual" | "learned";
  learned_current_a?: number | null;
  power_range_kw?: [number, number] | null;
  next_three_hours_c_kwh?: number | null;
  charge_by: string | null;
  departure_margin_min: number;
  auto_margin?: boolean;
  margin_extra_cost?: number;
  margin_reduced: boolean;
  estimated_grid_cost: number;
  efficiency: { value: number; sample_count: number; learned: boolean } | null;
  generated_at: string;
  departure_at: string | null;
  source_plan_id: string | null;
  routine_changed?: boolean;
  strategy: PlanStrategy;
  target_type: PlannerTargetType;
  target_value: number;
  target_kwh_total: number;
  target_kwh_remaining: number;
  expected_solar_kwh: number;
  energy_by_slot: Record<string, number>;
  solar_energy_by_slot: Record<string, number>;
  amps_by_slot: Record<string, number>;
  grid_kwh: number;
  latest_start: string | null;
  shortfall_kwh: number;
  estimated_savings: number;
  slots_required: number;
  selected_slot_starts: string[];
  is_current_slot_planned: boolean;
  next_planned_start: string | null;
  estimated_finish_at: string | null;
  estimated_cost: number;
  deadline_warning: boolean;
  awaiting_tomorrow_prices: boolean;
  known_grid_kwh?: number;
  estimated_grid_kwh?: number;
  precondition_min?: number;
  preconditioning_active?: boolean;
  message: string;
}

export interface SessionSample {
  id: number;
  timestamp: string;
  interval_s: number;
  ev_kwh_delta: number;
  solar_kwh_delta: number;
  grid_kwh_delta: number;
  spot_price_c_kwh: number;
  total_price_c_kwh: number;
  cost_delta: number;
  offered_current_a: number;
  mode: string;
}

/** Tags that may approve charging. Only the end of each ID is shown. */
export interface RfidTags {
  tags: { id: number; name: string; hint: string; added_at: string; last_used_at: string | null }[];
  learning: { until: string; hint: string | null; known: string | null } | null;
  reader: "ready" | "disconnected" | "denied";
}

export interface ControlEventRecord {
  id: number;
  timestamp: string;
  event_type: string;
  from_state: string;
  to_state: string;
  reason: string;
  metadata: Record<string, unknown>;
}

/** Average power since the previous point, with the conditions during that interval. */
export interface SessionPoint {
  timestamp: string;
  interval_s: number;
  power_w: number;
  requested_w: number | null;
  target_a: number;
  offered_a: number | null;
  measured_a: number | null;
  soc_pct: number | null;
  house_w: number | null;
  grid_w: number | null;
  solar_w: number | null;
  phase_peak_a: number | null;
  price_c_kwh: number | null;
  status: string;
  state: string;
  reason: string;
}

export interface SessionHistoryData {
  points: SessionPoint[];
  events: ControlEventRecord[];
}

export interface SessionSummary {
  id: number;
  started_at: string;
  ended_at: string | null;
  status: string;
  driver: string;
  ocpp_transaction_id: number | null;
  ocpp_transaction_id_text: string | null;
  ocpp_protocol_version: string | null;
  ocpp_charge_point_id: string | null;
  mode_at_start: string;
  vehicle_id: string | null;
  vehicle_name: string | null;
  start_soc_pct: number | null;
  end_soc_pct: number | null;
  odometer_km: number | null;
  notes: string;
  total_kwh: number;
  solar_kwh: number;
  grid_kwh: number;
  solar_share_pct: number;
  total_cost: number;
  planned_grid_cost: number | null;
  planned_kwh: number | null;
  forecast?: [string, number][];
  avg_price_c_kwh: number;
  baseline_immediate_cost: number;
  estimated_savings: number;
}

export interface PeriodStats {
  session_count: number;
  total_kwh: number;
  solar_kwh: number;
  grid_kwh: number;
  solar_share_pct: number;
  total_cost: number;
  avg_price_c_kwh: number;
  baseline_immediate_cost: number;
  estimated_savings: number;
}

export interface OcppLogEntry {
  timestamp: string;
  direction: "in" | "out" | "sys";
  action: string;
  summary: string;
}

export interface OcppResult {
  action: string;
  status: string;
  ok: boolean;
  latency_ms: number;
}

export interface OcppDiagnostics extends Partial<ChargerState> {
  secure?: boolean;
  uptime_s?: number;
  reconnect_count?: number;
  command_failures?: number;
  pending_commands?: number;
  last_command?: OcppResult | null;
  profile_status?: string | null;
  advice?: "locked" | "no_reply" | "replug" | "status_missing" | null;
  status_requests?: number;
  last_status_request?: string | null;
  last_status?: { status: string; at: string } | null;
  incoming?: Record<string, number>;
  command_results?: Record<string, { status: string; latency_ms: number; at: string }>;
  last_disconnect?: { at: string; code: number | null; reason: string } | null;
  capabilities?: Record<
    "profile" | "configure" | "start" | "stop" | "trigger_meter" | "availability",
    boolean | null
  >;
  driver: string;
  listening?: boolean;
  port?: number;
  supported_protocols?: string[];
  connected_ids?: string[];
  logs?: OcppLogEntry[];
  plugged?: boolean;
  soc_pct?: number;
  sim_solar_w?: number;
  sim_house_base_w?: number;
  sim_sauna_spike_w?: number;
}

export type TemporaryAction = "charge_30" | "charge_60" | "pause_30" | "cancel";

export interface LiveSnapshot {
  plan_on_track?: boolean;
  current_estimate?: CurrentEstimate | null;
  load_management?: {
    source: "ocpp" | "offer" | "phases";
    reason: "power_boost" | "power_sharing" | null;
    waiting: boolean;
    since: string;
    phase: number | null;
    limit_a: number | null;
    headroom_a: number | null;
    remaining_s: number | null;
  } | null;
  access: "open" | "locked" | "pending" | "approved";
  connection_id: string | null;
  settings_revision?: string;
  schedule?: ChargingWindow[];
  schedule_transition_at?: string | null;
  schedule_active?: boolean;
  temporary?: { action: TemporaryAction; until: string; return_mode: ChargeMode } | null;
  alerts: ActiveAlert[];
  power_estimate: PowerEstimate | null;
  shadow_mode: boolean;
  schedule_change: string;
  timestamp: string;
  mode: ChargeMode;
  control_state: ControlState;
  target_current_a: number;
  pv_surplus_a: number;
  pv_surplus_w: number;
  reason: string;
  reason_code: string;
  reason_params: Record<string, string | number | boolean | null>;
  countdown_s: number;
  charge_source: string;
  enable_timer_s: number;
  disable_timer_s: number;
  estimated_remaining_s: number | null;
  session_duration_s: number;
  active_vehicle: VehicleProfile | null;
  current_price: PriceSlot | null;
  telemetry: SiteTelemetry;
  charger: ChargerState;
  plan: ChargePlan | null;
  active_session: SessionSummary | null;
  savings_summary: Record<"today" | "30d" | "365d" | "total", PeriodStats>;
  learned_baseload_w?: number | null;
  baseload_samples?: number;
  baseload_days?: number;
  mqtt_connected: boolean;
  ocpp_diagnostics: OcppDiagnostics;
}

interface SolarError {
  samples: number;
  mae_w: number | null;
  bias_w: number | null;
}

export interface SolarReport extends SolarError {
  days: number;
  hours: (SolarError & { hour: number })[];
}

export interface PricesResponse {
  tariff?: Pick<AppSettings["tariff"], "vat_percent" | "supplier_margin_c" | "electricity_tax_c" |
    "feedin_mode" | "feedin_deduction_c" | "feedin_includes_vat">;
  solar_accuracy?: { current: SolarReport; ahead: SolarReport };
  currency: string;
  timezone: string;
  price_source?: "nordpool" | "home_assistant" | "fixed" | "consumption_effect";
  solar_forecast_enabled?: boolean;
  today_solar_kwh: number;
  tomorrow_solar_kwh: number;
  slots: PriceSlot[];
}

export interface SessionChartPoint {
  label: string;
  solar_kwh: number;
  grid_kwh: number;
  total_kwh: number;
  total_cost: number;
  savings: number;
}

export interface SessionsResponse {
  stats: PeriodStats;
  savings_periods: Record<"today" | "30d" | "365d" | "total", PeriodStats>;
  chart_series: SessionChartPoint[];
  by_vehicle?: (PeriodStats & {
    vehicle_id: string | null;
    vehicle_name: string | null;
    distance_km: number | null;
    cost_per_100km: number | null;
  })[];
  sessions: SessionSummary[];
}

export interface HaEntityItem {
  entity_id: string;
  domain: string;
  friendly_name: string;
  state: string;
  unit: string;
  device_class: string;
  categories: string[];
  options?: string[];
}

export interface LogEntry {
  timestamp: string;
  level: string;
  category: string;
  logger: string;
  message: string;
}

export interface AppSettings {
  settings_revision?: string;
  can_admin?: boolean;
  has_grid_meter?: boolean;
  readonly ha_supervisor_managed: boolean;
  home_assistant: {
    enabled: boolean;
    url: string;
    token: string;
    grid_power_entity: string;
    phase_l1_current_entity: string;
    phase_l2_current_entity: string;
    phase_l3_current_entity: string;
    grid_phase_limit_a: number;
    grid_meter_mode: "net" | "split";
    grid_import_entity: string;
    grid_export_entity: string;
    grid_power_inverted: boolean;
    grid_power_unit: "W" | "kW";
    solar_power_entity: string;
    solar_power_unit: "W" | "kW";
    price_entity: string;
    vehicle_soc_entity: string;
    solar_forecast_entity: string;
    solar_forecast_tomorrow_entity: string;
    co2_entity: string;
    notify_deadline: boolean;
    /** Home Assistant notify action for a phone, such as notify.mobile_app_my_phone. Empty means none. */
    notify_service: string;
    poll_fallback_s: number;
  };
  tariff: {
    price_source: "nordpool" | "home_assistant" | "fixed" | "consumption_effect";
    nordpool_area: string;
    fixed_price_day_c: number;
    fixed_price_night_c: number;
    fixed_price_includes_vat: boolean;
    currency: string;
    vat_percent: number;
    ha_price_includes_vat: boolean;
    ha_price_unit: "auto" | "eur_kwh" | "eur_mwh" | "c_kwh";
    grid_transfer_day_c: number;
    grid_transfer_night_c: number;
    night_start_hour: number;
    night_end_hour: number;
    electricity_tax_c: number;
    supplier_margin_c: number;
    fallback_night_price_c: number;
    feedin_mode: "fixed" | "spot";
    feedin_fixed_c: number;
    feedin_includes_vat: boolean;
    feedin_deduction_c: number;
    smart_feedin_negative_price: boolean;
  };
  site: {
    title: string;
    loadpoint_name: string;
    language: "en" | "fi";
    theme: ThemeMode;
    timezone: string;
    nominal_voltage_v: number;
    failsafe_current_a: number;
    setup_complete: boolean;
  };
  charger: {
    driver: ChargerDriverType;
    min_current_a: number;
    max_current_a: number;
    default_phases: number;
    solar_phase_switch: boolean;
    phases_configured?: 0 | 1 | 3;
    ocpp_charge_point_id: string;
    ocpp_protocol: "auto" | "ocpp1.6" | "ocpp2.0.1" | "ocpp2.1";
    ocpp_experimental_21: boolean;
    ocpp_pause_strategy: OcppPauseStrategy;
    ocpp_meter_interval_s: number;
    ocpp_id_tag: string;
    ocpp_auto_start: boolean;
    ha_switch_entity: string;
    ha_switch_inverted?: boolean;
    ha_enable_option: string;
    ha_pause_option: string;
    ha_current_entity: string;
    ha_power_entity: string;
    ha_status_entity: string;
    ha_energy_entity: string;
  };
  control: {
    tick_interval_s: number;
    enable_delay_s: number;
    disable_delay_s: number;
    min_solar_share_pct: number;
    residual_grid_w: number;
    stale_sensor_timeout_s: number;
    min_profile_interval_s: number;
  };
  smart: {
    shadow_mode: boolean;
    require_approval: boolean;
    active_mode: ChargeMode;
    schedule: ChargingWindow[];
    guest_plan_enabled: boolean;
    guest_hours: number;
    guest_departure_time: string;
    planner_enabled: boolean;
    planner_target_type: PlannerTargetType;
    planner_target_value: number;
    planner_departure_time: string;
    planner_strategy: PlanStrategy;
    missing_price_policy: "known_first" | "balanced" | "forecast";
    planner_precondition_min?: number;
    planner_auto_margin?: boolean;
    planner_departure_margin_min?: number;
    repeating_plans: RepeatingPlan[];
    active_vehicle_id: string;
    limit_energy_kwh: number;
    vehicle_battery_kwh: number;
    charging_efficiency: number;
    solar_forecast_enabled: boolean;
    solar_forecast_confidence: number;
    expected_house_baseload_w: number;
  };
  battery: HomeBatterySettings;
  vehicles: VehicleProfile[];
  mqtt: {
    enabled: boolean;
    host: string;
    port: number;
    username: string;
    password: string;
    discovery_prefix: string;
    base_topic: string;
  };
}

export type SetupHints = { time_zone: string | null; lan_host: string | null };

export interface HaValidationResult {
  ok: boolean;
  ha_message: string;
  entities: Record<
    string,
    {
      entity_id: string;
      valid: boolean;
      state?: string;
      unit?: string;
      friendly_name?: string;
      error?: string;
    }
  >;
}
