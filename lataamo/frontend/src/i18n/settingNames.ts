import { amps, clock, kw, kwhUpTo, percentUpTo, perKwh, shownName, upTo } from "./format";
import { formatDayTime } from "./formatReason";
import { translations, type TranslationDict } from "./translations";

type Fields = TranslationDict["fields"];
type Field = { [K in keyof Fields]: Fields[K] extends { label: string } ? K : never }[keyof Fields];
type Values = Record<string, [fi: string, en: string]>;
type Show = Values | ((value: string, fi: boolean, timeZone?: string) => string);
/** The label comes from the settings page when it has one. Without a way to show the value, only the change is told. */
type Setting = [label: Field | [fi: string, en: string], show?: Show];

const number = (write: (value: number, fi: boolean) => string) => (value: string, fi: boolean) => write(Number(value), fi);
const unit = (name: string) => number((value, fi) => `${upTo(value, fi)}\u00a0${name}`);
const plain = number((value, fi) => upTo(value, fi));
const percent = number(percentUpTo);
const current = number(amps);
const energy = number(kwhUpTo);
const price = number((value, fi) => `${upTo(value, fi)}\u00a0${perKwh(fi)}`);
/** A one-time departure is a clock time or an exact moment. */
const departure = (value: string, fi: boolean, timeZone?: string) =>
  value.includes("T") ? formatDayTime(value, fi ? "fi-FI" : "en-GB", timeZone) : clock(value, fi);
const hour = (value: string, fi: boolean) => clock(value.padStart(2, "0") + ":00", fi);
const asWritten = (value: string) => value;
const onOff: Values = { true: ["päällä", "on"], false: ["pois", "off"] };
const mode = (value: string, fi: boolean) =>
  value === "null" ? (fi ? "ei vaihdeta" : "not changed") : translations[fi ? "fi" : "en"].modes[value as "off"] ?? "—";
const noLimit = (value: string, fi: boolean) => (Number(value) > 0 ? energy(value, fi) : fi ? "ei rajaa" : "no limit");
const source = (key: "sourceNordpool" | "sourceFixed" | "sourceEffect" | "sourceHa"): [string, string] =>
  [translations.fi.settings.price[key], translations.en.settings.price[key]];

const settings: Record<string, Setting> = {
  "smart.active_mode": [["Lataustila", "Charging mode"], mode],
  "smart.require_approval": [["Latauslupa", "Charging approval"], onOff],
  "smart.shadow_mode": [["Vain seuranta", "Monitoring only"], onOff],
  "smart.schedule": [["Viikkoajastus", "Weekly schedule"]],
  "smart.planner_enabled": [["Kertalähtö", "One-time departure"], onOff],
  "smart.planner_target_type": [["Kertalähdön tavoitteen yksikkö", "One-time target unit"], { soc: ["%", "%"], kwh: ["kWh", "kWh"], hours: ["tuntia", "hours"] }],
  "smart.planner_target_value": [["Kertalähdön tavoite", "One-time target"], plain],
  "smart.planner_departure_time": [["Kertalähdön aika", "One-time departure time"], departure],
  "smart.planner_strategy": [["Strategia", "Strategy"], {
    cheapest: ["Halvin", "Cheapest"], solar: ["Aurinko ensin", "Solar first"], immediate: ["Heti", "Immediate"],
    continuous: ["Yhtenäinen", "Continuous"], late: ["Juuri ennen", "Just-in-time"],
  }],
  "smart.missing_price_policy": [["Puuttuvien hintojen käsittely", "Missing prices"], {
    known_first: ["Suosi tunnettuja hintoja", "Prefer known prices"], balanced: ["Tasapainoinen", "Balanced"],
    forecast: ["Suosi hintaennustetta", "Prefer the forecast"],
  }],
  "smart.planner_precondition_min": [["Esilämmitys", "Preheat"], unit("min")],
  "smart.planner_auto_margin": [["Automaattinen pelivara", "Automatic buffer"], onOff],
  "smart.planner_departure_margin_min": [["Pelivara ennen lähtöä", "Departure buffer"], unit("min")],
  "smart.repeating_plans": [["Latausrutiinit", "Charging routines"]],
  "smart.guest_plan_enabled": [["Vieraan lataussuunnitelma", "Guest charging plan"], onOff],
  "smart.guest_hours": [["Vieraan latausaika", "Guest charging time"], unit("h")],
  "smart.guest_departure_time": [["Vieraan lähtöaika", "Guest departure time"], departure],
  "smart.active_vehicle_id": [["Valittu auto", "Selected car"]],
  "smart.limit_energy_kwh": [["Latauskerran energiaraja", "Session energy limit"], noLimit],
  "smart.charging_efficiency": ["efficiency", plain],
  "smart.solar_forecast_enabled": [["Aurinkoennuste", "Solar forecast"], onOff],
  "smart.solar_forecast_confidence": ["forecastConfidence", plain],
  "smart.expected_house_baseload_w": ["baseload", unit("W")],
  "control.enable_delay_s": ["enableDelay", unit("s")],
  "control.disable_delay_s": ["disableDelay", unit("s")],
  "control.min_solar_share_pct": ["minSolarShare", percent],
  "control.residual_grid_w": ["residualGrid", unit("W")],
  "control.stale_sensor_timeout_s": ["staleTimeout", unit("s")],
  "site.title": [["Sovelluksen nimi", "App name"], asWritten],
  "site.loadpoint_name": ["loadpointName", shownName],
  "site.language": ["language", { fi: ["Suomi", "Finnish"], en: ["englanti", "English"] }],
  "site.theme": ["theme", { system: ["Automaattinen", "Automatic"], light: ["Vaalea", "Light"], dark: ["Tumma", "Dark"] }],
  "site.timezone": ["timezone"],
  "site.nominal_voltage_v": ["nominalVoltage", unit("V")],
  "site.failsafe_current_a": ["failsafeCurrent", current],
  "charger.driver": [["Laturin yhteystapa", "Charger connection"], { mock: ["Demo", "Demo"], ocpp: ["OCPP", "OCPP"], ha_entity: ["Home Assistant", "Home Assistant"] }],
  "charger.min_current_a": ["minCurrent", current],
  "charger.max_current_a": ["maxCurrent", current],
  "charger.default_phases": [["Laturin vaiheet", "Charger phases"], plain],
  "charger.phases_configured": ["phases", (value, fi) => (value === "0" ? (fi ? "automaattinen" : "automatic") : value)],
  "charger.ocpp_charge_point_id": ["chargePointId"],
  "charger.ocpp_protocol": ["ocppProtocol"],
  "charger.ocpp_experimental_21": [["OCPP 2.1", "OCPP 2.1"], onOff],
  "charger.ocpp_pause_strategy": ["pauseStrategy"],
  "charger.ocpp_meter_interval_s": ["meterInterval", unit("s")],
  "charger.ocpp_id_tag": ["ocppIdTag"],
  "charger.ocpp_auto_start": ["ocppAutoStart", onOff],
  "charger.solar_phase_switch": [["Automaattinen vaiheenvaihto", "Automatic phase switching"], onOff],
  "charger.ha_switch_entity": ["haSwitch"],
  "charger.ha_switch_inverted": ["haDirection"],
  "charger.ha_enable_option": [["Latauksen sallimisen valinta", "Option that allows charging"]],
  "charger.ha_pause_option": [["Latauksen keskeytyksen valinta", "Option that pauses charging"]],
  "charger.ha_current_entity": ["haCurrent"],
  "charger.ha_power_entity": ["haPower"],
  "charger.ha_status_entity": ["haStatus"],
  "charger.ha_energy_entity": ["haEnergy"],
  "battery.enabled": [["Kotiakku", "Home battery"], onOff],
  "battery.power_entity": [["Kotiakun tehoanturi", "Home battery power sensor"]],
  "battery.power_inverted": [["Kotiakun tehon etumerkki", "Home battery power sign"]],
  "battery.soc_entity": [["Kotiakun varausanturi", "Home battery level sensor"]],
  "battery.capacity_kwh": [["Kotiakun kapasiteetti", "Home battery capacity"], energy],
  "battery.priority_soc_pct": [["Kotiakun prioriteetti", "Home battery priority"], percent],
  "battery.buffer_soc_pct": [["Kotiakun puskuriraja", "Home battery buffer level"], percent],
  "battery.buffer_start_soc_pct": [["Kotiakun puskurin aloitusraja", "Home battery buffer start level"], percent],
  "battery.boost_min_soc_pct": [["Kotiakun alaraja autoa ladattaessa", "Battery Boost minimum level"], percent],
  "battery.boost_active": [["Lataus kotiakusta", "Battery Boost"], onOff],
  "battery.discharge_lock_entity": ["batteryLock"],
  "battery.grid_charge_lock": [["Kotiakun purun esto verkosta ladattaessa", "Home battery lock while charging from the grid"], onOff],
  "home_assistant.enabled": [["Home Assistant", "Home Assistant"], onOff],
  "home_assistant.url": ["haUrl"],
  "home_assistant.token": [["Käyttöoikeustunnus", "Access token"]],
  "home_assistant.grid_meter_mode": [["Verkkomittarin tyyppi", "Grid meter type"], { net: ["yksi anturi", "one sensor"], split: ["kaksi anturia", "two sensors"] }],
  "home_assistant.grid_power_entity": ["gridPower"],
  "home_assistant.grid_import_entity": [["Verkosta oton anturi", "Power from grid sensor"]],
  "home_assistant.grid_export_entity": [["Verkkoon syötön anturi", "Power to grid sensor"]],
  "home_assistant.phase_l1_current_entity": [["Vaiheen L1 anturi", "Phase L1 sensor"]],
  "home_assistant.phase_l2_current_entity": [["Vaiheen L2 anturi", "Phase L2 sensor"]],
  "home_assistant.phase_l3_current_entity": [["Vaiheen L3 anturi", "Phase L3 sensor"]],
  "home_assistant.grid_phase_limit_a": ["gridPhaseLimit", current],
  "home_assistant.grid_power_inverted": [["Verkkotehon etumerkki", "Grid power sign"]],
  "home_assistant.grid_power_unit": ["gridPowerUnit", asWritten],
  "home_assistant.solar_power_entity": ["solarPower"],
  "home_assistant.solar_power_unit": ["solarPowerUnit", asWritten],
  "home_assistant.price_entity": ["priceSensor"],
  "home_assistant.vehicle_soc_entity": ["vehicleSoc"],
  "home_assistant.solar_forecast_entity": ["forecastToday"],
  "home_assistant.solar_forecast_tomorrow_entity": ["forecastTomorrow"],
  "home_assistant.co2_entity": ["co2Sensor"],
  "home_assistant.notify_deadline": [["Ilmoitus vaarassa olevasta tavoitteesta", "Missed departure notification"], onOff],
  "home_assistant.notify_service": [["Ilmoitusten puhelin", "Phone for notifications"]],
  "tariff.price_source": ["priceSource", {
    nordpool: source("sourceNordpool"), fixed: source("sourceFixed"), consumption_effect: source("sourceEffect"), home_assistant: source("sourceHa"),
  }],
  "tariff.nordpool_area": ["nordpoolArea", asWritten],
  "tariff.fixed_price_day_c": ["fixedPrice", price],
  "tariff.fixed_price_night_c": ["fixedNightPrice", price],
  "tariff.fixed_price_includes_vat": ["fixedIncludesVat", onOff],
  "tariff.currency": ["currency", asWritten],
  "tariff.vat_percent": [["ALV", "VAT"], percent],
  "tariff.ha_price_includes_vat": ["includesVat", onOff],
  "tariff.ha_price_unit": ["priceUnit"],
  "tariff.grid_transfer_day_c": ["dayTransfer", price],
  "tariff.grid_transfer_night_c": ["nightTransfer", price],
  "tariff.night_start_hour": ["nightStart", hour],
  "tariff.night_end_hour": ["nightEnd", hour],
  "tariff.electricity_tax_c": ["electricityTax", price],
  "tariff.supplier_margin_c": ["supplierMargin", price],
  "tariff.fallback_night_price_c": ["fallbackNightPrice", price],
  "tariff.feedin_mode": ["feedinMode", { fixed: ["kiinteä", "fixed"], spot: ["pörssihinta", "spot price"] }],
  "tariff.feedin_fixed_c": ["feedinFixed", price],
  "tariff.feedin_includes_vat": [["Myyntihinta sisältää ALV:n", "Export price includes VAT"], onOff],
  "tariff.feedin_deduction_c": ["feedinDeduction", price],
  "tariff.smart_feedin_negative_price": [["Lataus negatiivisella myyntihinnalla", "Charging when the export price is negative"], onOff],
  "vehicles.name": ["vehicleName", shownName],
  "vehicles.icon": [["Auton kuvake", "Car icon"]],
  "vehicles.capacity_kwh": [["Auton akun kapasiteetti", "Car battery capacity"], energy],
  "vehicles.planning_power_kw": ["vehiclePlanningPower", (value, fi) => (Number(value) > 0 ? kw(Number(value), fi) : fi ? "automaattinen" : "automatic")],
  "vehicles.learn_max_current": ["learnMaximumCurrent", onOff],
  "vehicles.adaptive_charging": ["learnEfficiency", onOff],
  "vehicles.predict_charging_power": ["predictPower", onOff],
  "vehicles.soc_entity": ["vehicleSoc"],
  "vehicles.target_soc_entity": ["vehicleTargetSoc"],
  "vehicles.range_entity": ["vehicleRange"],
  "vehicles.odometer_entity": ["vehicleOdometer"],
  "vehicles.min_soc_pct": [["Vähimmäisvaraus", "Minimum charge"], percent],
  "vehicles.limit_soc_pct": [["Latausraja", "Charge limit"], percent],
  "vehicles.default_mode": ["vehicleDefaultMode", mode],
  "vehicles.min_current_a": [["Auton minimivirta", "Car minimum current"], (value, fi) => (value === "null" ? "—" : current(value, fi))],
  "vehicles.max_current_a": [["Auton maksimivirta", "Car maximum current"], (value, fi) => (value === "null" ? "—" : current(value, fi))],
  "mqtt.enabled": [["MQTT", "MQTT"], onOff],
  "mqtt.host": ["mqttHost"],
  "mqtt.port": [["MQTT-portti", "MQTT port"], asWritten],
  "mqtt.username": ["mqttUser"],
  "mqtt.password": ["mqttPassword"],
  "mqtt.discovery_prefix": ["mqttPrefix"],
  "mqtt.base_topic": ["mqttBaseTopic"],
};

const MAX_LENGTH = 2000; // The controller cuts a longer list, often in the middle of a value.
const NONE = "(none)";

function labelOf([label]: Setting, fi: boolean): string {
  if (Array.isArray(label)) return label[fi ? 0 : 1];
  // The unit is written next to the value.
  return translations[fi ? "fi" : "en"].fields[label].label.replace(/ \([^)]*\)$/, "");
}

function shown(show: Show, value: string, fi: boolean, timeZone?: string): string | null {
  if (typeof show === "function") return show(value, fi, timeZone);
  return Object.hasOwn(show, value) ? show[value][fi ? 0 : 1] : null;
}

/** "smart.active_mode: off → smart; …" as sentences a person can read. */
export function settingChanges(text: string, fi: boolean, timeZone?: string): string[] {
  const rows = text.split(/; (?=\w+(?:\.\w+)*(?:\[[^\]]*\])?(?:\.\w+)*: )/);
  const cut = text.length >= MAX_LENGTH ? rows.pop() : undefined;
  const lines = new Set<string>();
  let other = cut !== undefined;
  for (const row of rows) {
    const [, path = "", values = ""] = row.match(/^(\S+?(?:\[[^\]]*\])?[\w.]*): (.*)$/) ?? [];
    const name = path.replace(/\[[^\]]*\]/, "");
    const key = name.startsWith("smart.repeating_plans") ? "smart.repeating_plans" : name;
    const setting = Object.hasOwn(settings, key) ? settings[key] : undefined;
    if (!setting) {
      other = true;
      continue;
    }
    const [before, after, ...more] = values.split(" → ");
    if (key.startsWith("vehicles.") && (before === NONE || after === NONE)) {
      // A new or removed car lists all its settings. Its name is enough.
      if (key === "vehicles.name") {
        lines.add(before === NONE ? `${fi ? "Auto lisättiin" : "Car added"}: ${shownName(after, fi)}` : `${fi ? "Auto poistettiin" : "Car removed"}: ${shownName(before, fi)}`);
      }
      continue;
    }
    const label = labelOf(setting, fi);
    const from = setting[1] && shown(setting[1], before, fi, timeZone);
    const to = setting[1] && after !== undefined && !more.length ? shown(setting[1], after, fi, timeZone) : null;
    lines.add(from && to ? `${label}: ${from} → ${to}` : `${label} ${fi ? "muutettiin" : "changed"}`);
  }
  if (other || !lines.size) lines.add(fi ? "Muita asetuksia muutettiin" : "Other settings were changed");
  return [...lines];
}
