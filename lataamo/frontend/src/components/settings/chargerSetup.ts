import type { AppSettings, HaEntityItem } from "../../types/api";

export function validStationId(id: string) {
  return /^[a-zA-Z0-9._~-]{1,128}$/.test(id) && id !== "." && id !== "..";
}

export function isSelector(entity: string) {
  return /^(select|input_select)\./.test(entity);
}

export function chargerIssue(form: AppSettings, entities: HaEntityItem[] = []) {
  const c = form.charger;
  if (c.min_current_a > c.max_current_a) return "currentRange";
  if (c.driver === "ocpp" && !validStationId(c.ocpp_charge_point_id)) return "stationId";
  if (c.driver !== "ha_entity") return null;
  if (!form.home_assistant.enabled) return "haDisabled";
  if (form.smart.shadow_mode) {
    return c.ha_power_entity || c.ha_status_entity || c.ha_energy_entity ? null : "shadowMissing";
  }
  if (!/^(switch|input_boolean|select|input_select)\.[a-z0-9_]+$/.test(c.ha_switch_entity)
    || !/^(number|input_number)\.[a-z0-9_]+$/.test(c.ha_current_entity)) return "haMissing";
  if (!isSelector(c.ha_switch_entity) && c.ha_switch_inverted == null) return "haDirection";
  const current = entities.find(e => e.entity_id === c.ha_current_entity);
  if (current?.unit && current.unit.trim().toLowerCase() !== "a") return "haAmps";
  if (isSelector(c.ha_switch_entity)) {
    const options = entities.find(e => e.entity_id === c.ha_switch_entity)?.options;
    const valid = (value: string) => value?.trim() && !["unknown", "unavailable"].includes(value)
      && (!options || options.includes(value));
    if (!valid(c.ha_enable_option) || !valid(c.ha_pause_option)
      || c.ha_enable_option === c.ha_pause_option || c.ha_switch_inverted) return "haOptions";
  }
  return null;
}
