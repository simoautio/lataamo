import type { TranslationDict } from "../../i18n/translations";
import type { AppSettings, HaEntityItem, LiveSnapshot } from "../../types/api";
import { gridPairHint, hasGridMeter, validGridPair } from "../../gridMeter";
import { chargerIssue } from "./chargerSetup";
import { kwhUpTo, perKwh, upTo, shownName } from "../../i18n/format";

export const STEPS = ["welcome", "charger", "grid", "price", "solar", "vehicle", "done"] as const;
export type Step = typeof STEPS[number];
export function setupSteps(includeEnergy: boolean): Step[] {
  return STEPS.filter(key => includeEnergy || (key !== "grid" && key !== "solar"));
}

const keywords = {
  charger: "lataus laturi charger max min ampere ocpp wallbox v2c trydan go-e home assistant vaiheet virta virtaraja teho current phases cable kaapeli demo varjotila shadow rfid nfc tagi tagit tag reader lukija kortti avain latauslukitus lukitus lock access",
  grid: "sensori sensorit teho kuormanhallinta anturi sulake verkko vaihevirrat virtaraja import export sensor power boost wallbox phase currents load management L1 L2 L3 ocpp",
  price: "sähkön puuttuvien hintojen käsittely suosi tunnettuja hintoja hintaennustetta tasapainoinen missing forecast prices balanced tariff contract sähkö hinta sähkövero pörssisähkö nord pool nordpool spot pörssi siirto vero marginaali kiinteä alv vat tax fixed transfer margin kulutusvaikutus consumption effect",
  vehicles: "soc varaustaso akku kapasiteetti ajomatka km battery capacity range suunnitteluteho latausteho maksimiteho opi enimmäislatausvirta maksimivirta learn maximum current planning power kW",
  solar: "pv paneelit ylijäämä kotiakku ennuste solar surplus forecast storage battery",
  general: "suomi english aika ulkoasu nimi tumma vaalea teema automaattinen light dark mode automatic theme export json kieli time zone",
  connections: "sensori sensorit pääsytunnus home assistant mqtt token tunnus palvelin anturit tunnista autodetect notifications ilmoitukset",
  logs: "lokit lokitiedot logs vianetsintä virhe diagnostiikka tapahtumat raportti error diagnostics report events",
};
export type Tab = keyof typeof keywords;
export function matchesSection(tab: Tab, query: string, t: TranslationDict) {
  const section = t.settings.sections[tab];
  const text = [section.title, section.purpose, keywords[tab]].join(" ").toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every(word => text.includes(word));
}

export function validZone(value: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return !!value;
  } catch {
    return false;
  }
}

export function missingPrice(form: AppSettings) {
  return form.tariff.price_source === "home_assistant"
    && (!form.home_assistant.enabled || !form.home_assistant.price_entity.trim());
}

// A previously incomplete mapping should not block unrelated edits.
export function settingsIssue(form: AppSettings, saved: AppSettings, entities: HaEntityItem[], t: TranslationDict)
  : { tab: Tab; message: string } | null {
  const ha = form.home_assistant;
  if (!validZone(form.site.timezone)) return { tab: "general", message: t.setup.invalidZone };
  if (form.vehicles?.some(v => v.planning_power_kw < 0 || v.planning_power_kw > 25)) {
    return { tab: "vehicles", message: form.site.language === "fi"
      ? "Valitse suunnitteluteho väliltä 0–25 kW."
      : "Set planning power between 0 and 25 kW." };
  }
  if (ha.grid_phase_limit_a) {
    const phases = [ha.phase_l1_current_entity, ha.phase_l2_current_entity, ha.phase_l3_current_entity]
      .map(e => e?.trim());
    if (ha.grid_phase_limit_a < 0 || ha.grid_phase_limit_a > 1000 || !phases.every(Boolean) || new Set(phases).size !== 3) {
      return { tab: "grid", message: form.site.language === "fi"
        ? "Valitse kolme eri vaihevirta-anturia ja tarkista virtaraja. Arvo 0 poistaa seurannan käytöstä."
        : "Select three distinct phase current sensors and check the limit. Set it to 0 to disable monitoring." };
    }
  }
  if (ha.grid_meter_mode === "split" && !validGridPair(ha)) {
    return { tab: "grid", message: gridPairHint(form.site.language === "fi") };
  }
  if (ha.enabled !== saved.home_assistant.enabled || form.smart.shadow_mode !== saved.smart.shadow_mode
    || JSON.stringify(form.charger) !== JSON.stringify(saved.charger)) {
    const issue = chargerIssue(form, entities);
    if (issue) return { tab: issue === "haDisabled" ? "connections" : "charger", message: t.setup.reasons[issue] };
  }
  if (missingPrice(form) && !missingPrice(saved)) return { tab: "price", message: t.setup.reasons.priceMissing };
  return null;
}

type Row = { key: Exclude<Step, "done">; status: "ok" | "warn" | "unused"; reason: string };

export function setupRows(form: AppSettings, snapshot: LiveSnapshot | null, entities: HaEntityItem[], t: TranslationDict): Row[] {
  const s = t.setup;
  const fi = t.energy.priceUnit === perKwh(true);
  const r = s.reasons;
  const c = form.charger;
  const h = form.home_assistant;
  const tf = form.tariff;
  const vehicle = form.vehicles.find(v => v.id !== "guest");
  const diag = snapshot?.ocpp_diagnostics;
  const issue = chargerIssue(form, entities);
  const charger = (): Row => {
    const key = "charger";
    if (issue) return { key, status: "warn", reason: r[issue] };
    if (c.driver === "mock") return { key, status: "ok", reason: r.mock };
    if (c.driver === "ocpp") {
      return diag?.connected && diag.charge_point_id === c.ocpp_charge_point_id
        ? { key, status: "ok", reason: [r.ocppConnected, diag.vendor, diag.model].filter(Boolean).join(" · ") }
        : { key, status: "warn", reason: r.ocppWaiting };
    }
    if (!snapshot?.telemetry?.ha_connected || snapshot.charger.protocol_version !== "ha_entity" || !snapshot.charger.connected) {
      return { key, status: "warn", reason: r.haOffline };
    }
    if (!form.smart.shadow_mode && entities.length && [c.ha_current_entity, c.ha_switch_entity].some(id => {
      const state = entities.find(e => e.entity_id === id)?.state;
      return !state || state === "unknown" || state === "unavailable";
    })) return { key, status: "warn", reason: r.haControlsUnavailable };
    if (!c.ha_status_entity) return { key, status: "warn", reason: s.noStatus };
    return { key, status: "ok", reason: form.smart.shadow_mode ? r.shadow : r.haOk };
  };
  const solar = !!(h.solar_power_entity || h.solar_forecast_entity || h.solar_forecast_tomorrow_entity);
  const haStatus = !h.enabled ? r.haDisabled : !snapshot?.telemetry?.ha_connected ? s.haWaiting : null;
  const needsGrid = solar || form.smart.active_mode === "pv";
  const priceProblem = missingPrice(form) ? r.priceMissing : tf.price_source === "home_assistant" ? haStatus : null;
  const price = tf.price_source === "fixed"
    ? [t.settings.price.sourceFixed, upTo(tf.fixed_price_day_c, fi), t.energy.priceUnit].join(" ")
    : tf.price_source === "consumption_effect"
    ? [t.settings.price.sourceEffect, upTo(tf.fixed_price_day_c, fi), t.energy.priceUnit, "·", tf.nordpool_area || "FI"].join(" ")
    : tf.price_source === "home_assistant" ? r.priceOk : "Nord Pool · " + (tf.nordpool_area || "FI");
  return [
    { key: "welcome", status: "ok", reason: form.site.timezone },
    charger(),
    hasGridMeter(h)
      ? { key: "grid", status: haStatus ? "warn" : "ok", reason: haStatus || r.gridOk }
      : { key: "grid", status: needsGrid ? "warn" : "unused", reason: r.noMeter },
    { key: "price", status: priceProblem ? "warn" : "ok", reason: priceProblem || price },
    solar || form.battery.enabled
      ? { key: "solar", status: haStatus ? "warn" : "ok", reason: haStatus || (solar ? r.solarOk : t.settings.sections.battery.title) }
      : { key: "solar", status: "unused", reason: r.solarNone },
    { key: "vehicle", status: vehicle ? "ok" : "warn", reason: vehicle ? shownName(vehicle.name, fi) + " · " + kwhUpTo(vehicle.capacity_kwh, fi) : r.vehicleNone },
  ];
}

export function fieldResults(form: AppSettings, query: string, t: TranslationDict) {
  if (!query.trim()) return [];
  const words = query.toLowerCase().trim().split(/\s+/);
  const fields: Partial<Record<Tab, (keyof TranslationDict["fields"])[]>> = {
    charger: ["minCurrent", "maxCurrent", "phases", "efficiency"],
    vehicles: form.vehicles.some(v => v.id !== "guest")
      ? ["vehicleName", "vehicleCapacity", "vehicleLimit", "vehicleSoc", "vehicleTargetSoc",
        "vehicleMinSoc", "vehiclePlanningPower", "vehicleOdometer", "vehicleRange",
        "vehicleDefaultMode", "vehicleMinCurrent", "vehicleMaxCurrent",
        "automaticOptimization", "learnMaximumCurrent", "learnEfficiency", "predictPower"] : [],
    general: ["language", "theme", "timezone", "loadpointName"],
    grid: ["failsafeCurrent", "nominalVoltage", "staleTimeout", "gridPowerUnit"],
    solar: ["solarPower", "forecastToday", "forecastTomorrow", "minSolarShare", "residualGrid", "solarPowerUnit",
      "forecastConfidence", "baseload", "enableDelay", "disableDelay", "batteryEnabled"],
    connections: ["haEnabled", "mqttEnabled", "mqttHost", "mqttPort", "mqttUser", "mqttPassword",
      "mqttPrefix", "mqttBaseTopic"],
    price: ["electricityTax", "vat"],
  };
  if (form.charger.driver === "ocpp") fields.grid?.push("gridL1", "gridL2", "gridL3", "gridPhaseLimit");
  if (form.battery.enabled) fields.solar?.push("batteryPower", "batterySoc", "batteryCapacity", "batteryInverted");
  const source = form.tariff.price_source;
  if (source !== "fixed") fields.price?.push("fallbackNightPrice");
  if (source === "nordpool" || source === "home_assistant") fields.price?.push("supplierMargin");
  if (source === "nordpool" || source === "consumption_effect") fields.price?.push("nordpoolArea");
  return (Object.keys(fields) as Tab[]).flatMap(tab =>
    (fields[tab] ?? []).flatMap(key => {
      const field = t.fields[key];
      if (typeof field === "string") return [];
      const label = field.label;
      const aliases = key === "maxCurrent" || key === "vehicleMaxCurrent"
        ? "maksimivirta enimmäisvirta max current maximum current virtaraja" : "";
      const text = (label + " " + aliases).toLowerCase();
      return words.every(w => text.includes(w)) ? [{ tab, label }] : [];
    }));
}
