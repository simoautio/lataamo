import type { AppSettings } from "../../types/api";

export function validStationId(id: string) {
  return /^[a-zA-Z0-9._~-]{1,128}$/.test(id) && id !== "." && id !== "..";
}

export function chargerIssue(form: AppSettings) {
  const c = form.charger;
  if (c.min_current_a > c.max_current_a) return "currentRange";
  if (c.driver === "ocpp" && !validStationId(c.ocpp_charge_point_id)) return "stationId";
  if (c.driver !== "ha_entity") return null;
  if (!form.home_assistant.enabled) return "haDisabled";
  if (form.smart.shadow_mode) {
    return c.ha_power_entity || c.ha_status_entity || c.ha_energy_entity ? null : "shadowMissing";
  }
  if (!/^(switch|input_boolean)\.[a-z0-9_]+$/.test(c.ha_switch_entity)
    || !/^(number|input_number)\.[a-z0-9_]+$/.test(c.ha_current_entity)) return "haMissing";
  return null;
}
