export type ChargeMode = "off" | "pv" | "min_pv" | "smart" | "now";

export type ControlState =
  | "disconnected"
  | "idle"
  | "connected_standby"
  | "enable_pending"
  | "charging"
  | "disable_pending"
  | "vehicle_full"
  | "fuse_paused"
  | "fault";

export type ChargerDriverType = "mock" | "ocpp" | "ha_entity";
export type OcppPauseStrategy = "zero_amp" | "remote_stop";
export type PlannerTargetType = "kwh" | "soc";

export interface PriceSlot {
  slot_start: string;
  slot_end: string;
  spot_price_c_kwh: number;
  fees_c_kwh: number;
  total_price_c_kwh: number;
  effective_price_c_kwh?: number;
  predicted_solar_w?: number;
  source?: string;
  is_planned?: boolean;
  below_threshold?: boolean;
  is_current?: boolean;
}

export interface SiteTelemetry {
  timestamp: string;
  grid_power_w: number;
  solar_power_w: number;
  house_power_w: number;
  grid_phase_currents_a: [number, number, number] | null;
  vehicle_soc_pct: number | null;
  sensor_age_s: number;
  ha_connected: boolean;
}

export interface ChargerState {
  connected: boolean;
  vehicle_plugged: boolean;
  status: string;
  power_w: number;
  phase_currents_a: [number, number, number] | null;
  active_phases: number;
  offered_current_a: number;
  energy_session_wh: number;
  meter_total_wh: number;
  transaction_id: number | null;
  charge_point_id: string | null;
  vendor: string | null;
  model: string | null;
  firmware_version: string | null;
  protocol_version: string | null;
  last_seen_at: string | null;
}

export interface ChargePlan {
  generated_at: string;
  departure_at: string | null;
  target_kwh_total: number;
  target_kwh_remaining: number;
  expected_solar_kwh: number;
  slots_required: number;
  selected_slot_starts: string[];
  is_current_slot_planned: boolean;
  next_planned_start: string | null;
  estimated_cost: number;
  deadline_warning: boolean;
  awaiting_tomorrow_prices: boolean;
  message: string;
}

export interface SessionSummary {
  id: number;
  started_at: string;
  ended_at: string | null;
  status: string;
  driver: string;
  ocpp_transaction_id: number | null;
  mode_at_start: string;
  start_soc_pct: number | null;
  end_soc_pct: number | null;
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

export interface OcppDiagnostics {
  driver: string;
  listening?: boolean;
  port?: number;
  supported_protocols?: string[];
  connected?: boolean;
  connected_ids?: string[];
  charge_point_id?: string;
  vendor?: string | null;
  model?: string | null;
  firmware_version?: string | null;
  protocol_version?: string | null;
  transaction_id?: number | null;
  last_seen_at?: string | null;
  logs?: OcppLogEntry[];
  // mock fields
  plugged?: boolean;
  soc_pct?: number;
  sim_solar_w?: number;
  sim_house_base_w?: number;
  sim_sauna_spike_w?: number;
}

export interface LiveSnapshot {
  timestamp: string;
  mode: ChargeMode;
  control_state: ControlState;
  target_current_a: number;
  fuse_limit_a: number;
  pv_surplus_a: number;
  reason: string;
  charge_source: string;
  enable_timer_s: number;
  disable_timer_s: number;
  current_price: PriceSlot | null;
  telemetry: SiteTelemetry;
  charger: ChargerState;
  plan: ChargePlan | null;
  active_session: SessionSummary | null;
  mqtt_connected: boolean;
  ocpp_diagnostics: OcppDiagnostics;
}

export interface PricesResponse {
  currency: string;
  timezone: string;
  price_threshold_enabled: boolean;
  price_threshold_c: number;
  solar_forecast_enabled?: boolean;
  slots: PriceSlot[];
}

export interface SessionsResponse {
  stats: {
    session_count: number;
    total_kwh: number;
    solar_kwh: number;
    grid_kwh: number;
    solar_share_pct: number;
    total_cost: number;
    baseline_immediate_cost: number;
    estimated_savings: number;
  };
  sessions: SessionSummary[];
}

export interface AppSettings {
  home_assistant: {
    enabled: boolean;
    url: string;
    token: string;
    grid_power_entity: string;
    grid_power_inverted: boolean;
    grid_power_unit: "W" | "kW";
    phase_l1_current_entity: string;
    phase_l2_current_entity: string;
    phase_l3_current_entity: string;
    solar_power_entity: string;
    solar_power_unit: "W" | "kW";
    price_entity: string;
    price_format: "auto" | "nordpool" | "entsoe";
    vehicle_soc_entity: string;
    solar_forecast_entity: string;
    solar_forecast_tomorrow_entity: string;
    poll_fallback_s: number;
  };
  tariff: {
    currency: string;
    vat_percent: number;
    ha_price_includes_vat: boolean;
    ha_price_unit: "auto" | "eur_kwh" | "c_kwh";
    grid_transfer_day_c: number;
    grid_transfer_night_c: number;
    night_start_hour: number;
    night_end_hour: number;
    electricity_tax_c: number;
    supplier_margin_c: number;
    fallback_night_price_c: number;
  };
  site: {
    language?: "en" | "fi";
    timezone: string;
    main_fuse_a: number;
    fuse_safety_margin: number;
    nominal_voltage_v: number;
    site_phases: number;
    failsafe_current_a: number;
  };
  charger: {
    driver: ChargerDriverType;
    min_current_a: number;
    max_current_a: number;
    default_phases: number;
    ocpp_charge_point_id: string;
    ocpp_pause_strategy: OcppPauseStrategy;
    ocpp_meter_interval_s: number;
    ocpp_id_tag: string;
    ha_switch_entity: string;
    ha_current_entity: string;
    ha_power_entity: string;
    ha_status_entity: string;
    ha_energy_entity: string;
  };
  control: {
    tick_interval_s: number;
    enable_delay_s: number;
    disable_delay_s: number;
    fuse_recovery_delay_s: number;
    residual_grid_w: number;
    stale_sensor_timeout_s: number;
    min_profile_interval_s: number;
  };
  smart: {
    active_mode: ChargeMode;
    price_threshold_enabled: boolean;
    price_threshold_c: number;
    planner_enabled: boolean;
    planner_target_type: PlannerTargetType;
    planner_target_value: number;
    planner_departure_time: string;
    vehicle_battery_kwh: number;
    charging_efficiency: number;
    solar_forecast_enabled: boolean;
    solar_forecast_confidence: number;
    expected_house_baseload_w: number;
  };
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
