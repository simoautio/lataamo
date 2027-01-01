/**
 * Lataamo Lovelace Dashboard Card
 * Bundled with custom_components/lataamo — auto-registered, zero dependencies.
 */

const CARD_TAG = "lataamo-card";
const EDITOR_TAG = "lataamo-card-editor";
const CARD_VERSION = "0.38.0";

const PRIMARY_MODES = ["off", "smart", "pv", "now"];

const SUFFIX_HINTS = {
  mode: { domain: "select", suffixes: ["_charging_mode", "_mode"] },
  active_vehicle: { domain: "select", suffixes: ["_active_vehicle"] },
  phases: { domain: "select", suffixes: ["_charging_phases", "_phases"] },
  planner_enabled: { domain: "switch", suffixes: ["_departure_planner", "_planner_enabled"] },
  battery_boost: { domain: "switch", suffixes: ["_home_battery_boost", "_battery_boost"] },
  planner_target_value: { domain: "number", suffixes: ["_departure_target", "_planner_target_value"] },
  limit_soc_pct: { domain: "number", suffixes: ["_vehicle_charge_limit", "_limit_soc_pct"] },
  max_current_a: { domain: "number", suffixes: ["_max_charging_current", "_max_current_a"] },
  planner_departure_time: { domain: "text", suffixes: ["_target_departure_time", "_planner_departure_time"] },
  vehicle_connected: { domain: "binary_sensor", suffixes: ["_vehicle_connected"] },
  charging: { domain: "binary_sensor", suffixes: ["_charging_active", "_charging"] },
  control_state: { domain: "sensor", suffixes: ["_controller_state", "_control_state"] },
  charger_status: { domain: "sensor", suffixes: ["_charger_status"] },
  ev_power_w: { domain: "sensor", suffixes: ["_ev_charging_power", "_ev_power_w"] },
  offered_current_a: { domain: "sensor", suffixes: ["_offered_charging_current", "_offered_current_a"] },
  active_price_c_kwh: { domain: "sensor", suffixes: ["_active_electricity_price", "_active_price_c_kwh"] },
  plan_avg_price_c_kwh: { domain: "sensor", suffixes: ["_plan_average_price", "_plan_avg_price_c_kwh"] },
  session_energy_kwh: { domain: "sensor", suffixes: ["_session_energy", "_session_energy_kwh"] },
  session_solar_share_pct: { domain: "sensor", suffixes: ["_session_solar_share", "_session_solar_share_pct"] },
  session_cost_eur: { domain: "sensor", suffixes: ["_session_cost", "_session_cost_eur"] },
  session_savings_eur: { domain: "sensor", suffixes: ["_session_estimated_savings", "_session_savings_eur"] },
  charging_access: { domain: "lock", suffixes: [] },
  temporary: { domain: "select", suffixes: ["_temporary_charging", "_temporary"] },
  next_planned_start: { domain: "sensor", suffixes: ["_next_planned_charge", "_next_planned_start"] },
  vehicle_soc_pct: { domain: "sensor", suffixes: ["_vehicle_soc", "_vehicle_soc_pct"] },
  solar_power_w: { domain: "sensor", suffixes: ["_solar_power", "_solar_power_w"] },
  battery_level_pct: { domain: "number", suffixes: ["_battery_level_now", "_battery_level_pct"] },
};

const TEXT = {
  fi: {
    chargingMode: "Lataustila",
    modes: { off: "Pois", pv: "Aurinko", schedule: "Ajastus", smart: "Älykäs", now: "Heti" },
    states: {
      charging: "Ladataan",
      enable_pending: "Käynnistyy",
      disable_pending: "Pysähtyy",
      connected_standby: "Valmiustila",
      vehicle_full: "Täynnä",
      idle: "Irrotettu",
      fault: "Vika",
      disconnected: "Ei yhteyttä",
    },
    battery: "Akku",
    level: "Akun varaus nyt",
    levelUse: "Käytä",
    levelFix: "Korjaa",
    levelError: "Anna luku väliltä 0–100.",
    levelHelp: {
      assumed: "Autolta ei saada varaustietoa. Jos et syötä sitä, akku oletetaan tyhjäksi.",
      entered: "Arvio syötetyn varauksen ja ladatun energian perusteella.",
      last: "Yhteys auton varaustietoon katkesi. Arvio viimeisestä lukemasta.",
      outdated: "Auton lukema ei ole muuttunut puoleen tuntiin.",
    },
    limit: "raja",
    session: "Latauskerta",
    nextCharge: "Seuraava",
    priceNow: "Sähkön hinta",
    planAverage: "Suunnitelman ka.",
    solar: "Aurinko",
    solarShare: "osuus",
    plan: "Suunnitelma",
    planOff: "Ei ajastusta",
    on: "Päällä",
    off: "Pois",
    controls: "Säädöt",
    socLimit: "Latausraja",
    maxCurrent: "Maksimivirta",
    departure: "Lähtöaika",
    target: "Tavoite",
    vehicle: "Auto",
    phases: "Vaiheet",
    phaseAuto: "Auto",
    openApp: "Avaa Lataamo",
    notFound: "Lataamo-entiteettejä ei löytynyt. Lisää Lataamo-integraatio ensin.",
    unitPrice: "snt/kWh",
    at: "klo",
    unpluggedSub: "Kytke auto aloittaaksesi",
    waitingNext: (t) => `Seuraava lataus klo ${t}`,
    waitingSchedule: "Odottaa ajastettua latausaikaa",
    waitingSolar: "Odottaa aurinkoa tai halpaa jaksoa",
    modeOffSub: "Lataus estetty (Pois-tila)",
    vehicleFullSub: "Tavoitevaraus saavutettu",
    faultSub: "Tarkista laturin tila Lataamosta",
    offlineSub: "Laturiin ei ole yhteyttä",
    editorTitle: "Otsikko",
    editorLanguage: "Kortin kieli",
    editorDefault: "Lataamon kieli (oletus)",
    editorHA: "Home Assistantin kieli",
    editorCompact: "Tiivis näkymä (vain tila ja lataustilan valinta)",
    editorShowPlan: "Näytä suunnitelmarivi ja pikasäädöt",
    editorOpenUrl: "Lataamon osoite (valinnainen linkki, esim. /lataamo)",
    editorPrefix: "Entiteetin etuliite (valinnainen, esim. lataamo)",
  },
  en: {
    chargingMode: "Charging mode",
    modes: { off: "Off", pv: "Solar", schedule: "Timer", smart: "Smart", now: "Now" },
    states: {
      charging: "Charging",
      enable_pending: "Starting",
      disable_pending: "Pausing",
      connected_standby: "Standby",
      vehicle_full: "Full",
      idle: "Unplugged",
      fault: "Fault",
      disconnected: "Offline",
    },
    battery: "Battery",
    level: "Battery level now",
    levelUse: "Use",
    levelFix: "Correct",
    levelError: "Enter a number from 0 to 100.",
    levelHelp: {
      assumed: "The car does not report its level. Unless you enter it, an empty battery is assumed.",
      entered: "Estimated from the entered level and the energy delivered since.",
      last: "The car stopped reporting its level. Estimated from the last reading.",
      outdated: "The car's reading has not changed for half an hour.",
    },
    limit: "limit",
    session: "Session",
    nextCharge: "Next charge",
    priceNow: "Electricity price",
    planAverage: "Plan avg.",
    solar: "Solar",
    solarShare: "share",
    plan: "Plan",
    planOff: "Planner off",
    on: "On",
    off: "Off",
    controls: "Controls",
    socLimit: "Charge limit",
    maxCurrent: "Max current",
    departure: "Departure",
    target: "Target",
    vehicle: "Vehicle",
    phases: "Phases",
    phaseAuto: "Auto",
    openApp: "Open Lataamo",
    notFound: "No Lataamo entities found. Add the Lataamo integration first.",
    unitPrice: "c/kWh",
    at: "at",
    unpluggedSub: "Plug in vehicle to start",
    waitingNext: (t) => `Next planned charge at ${t}`,
    waitingSchedule: "Waiting for a scheduled charging window",
    waitingSolar: "Waiting for solar or cheap slot",
    modeOffSub: "Charging paused (Off mode)",
    vehicleFullSub: "Charge target reached",
    faultSub: "Check charger status in Lataamo",
    offlineSub: "Charger is offline",
    editorTitle: "Title",
    editorLanguage: "Card language",
    editorDefault: "Lataamo language (default)",
    editorHA: "Home Assistant language",
    editorCompact: "Compact mode (status and mode buttons only)",
    editorShowPlan: "Show plan bar and quick controls",
    editorOpenUrl: "Lataamo URL (optional link, e.g. /lataamo)",
    editorPrefix: "Entity prefix (optional, e.g. lataamo)",
  },
};

function cardLanguage(hass, config, ids) {
  const choice = config.language;
  if (choice === "fi" || choice === "en") return choice;
  if (choice !== "ha") {
    // Reuse the resolved mode entity so prefixes and explicit mappings also select the language.
    const id = (ids ?? resolveLataamoEntities(hass, config)).mode;
    const saved = hass?.states?.[id]?.attributes?.lataamo_language;
    if (saved === "fi" || saved === "en") return saved;
  }
  const raw = hass?.locale?.language || hass?.language || "en";
  return String(raw).toLowerCase().startsWith("fi") ? "fi" : "en";
}

function isNumericState(stateObj) {
  if (!stateObj) return false;
  const s = stateObj.state;
  if (s === null || s === undefined || s === "" || s === "unknown" || s === "unavailable" || s === "none") {
    return false;
  }
  return Number.isFinite(Number(s));
}

function numVal(stateObj, fallback = null) {
  return isNumericState(stateObj) ? Number(stateObj.state) : fallback;
}

function strVal(stateObj, fallback = "") {
  if (!stateObj) return fallback;
  const s = stateObj.state;
  if (s === null || s === undefined || s === "unknown" || s === "unavailable" || s === "none") {
    return fallback;
  }
  return String(s);
}

function formatClock(iso, locale, timeZone, withDay = false) {
  if (!iso || iso === "none" || iso === "unknown" || iso === "unavailable") return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  try {
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone, weekday: withDay ? "short" : undefined }).format(ms);
  } catch {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
}

/** The same notation as in the Lataamo app: "1,56 €" in Finnish, "€1.56" in English. */
const NB = "\u00a0"; // Keeps a number and its unit on the same line.
function num(value, fi, max = 1, min = max) {
  const text = Math.abs(value).toLocaleString(fi ? "fi-FI" : "en-GB", { minimumFractionDigits: min, maximumFractionDigits: max });
  return value < 0 && /[1-9]/.test(text) ? "−" + text : text;
}
const withUnit = (value, fi, unit, max = 1, min = max) => num(value, fi, max, min) + NB + unit;
const percent = (value, fi) => num(value, fi, 0) + (fi ? NB : "") + "%";
function money(value, fi, unit = "EUR") {
  const text = num(value, fi, 2);
  if (unit !== "EUR" && unit !== "€") return text + NB + unit;
  return fi ? text + NB + "€" : text.startsWith("−") ? "−€" + text.slice(1) : "€" + text;
}
/** The ready-made car name in the card's language. Home Assistant keeps the original option. */
const carName = (name, fi) => (fi && name === "My EV" ? "Oma auto" : name);

function planOverview(plan, locale, active) {
  const fi = locale === "fi-FI";
  const departure = formatClock(plan.departure_at, locale, plan.time_zone, true);
  if (!departure || !Number.isFinite(plan.target_value)) return "";
  const target = plan.target_type === "soc" ? percent(plan.target_value, fi)
    : withUnit(plan.target_value, fi, plan.target_type === "hours" ? "h" : "kWh", 2, 0);
  const source = plan.routine_changed ? (fi ? "Muutettu lähtö" : "Changed departure")
    : plan.routine ? (fi ? "Viikkorutiini" : "Weekly routine") : (fi ? "Tavoite" : "Target");
  const lines = [`${source} · ${target} · ${fi ? "Lähtö" : "Departure"} ${departure}`];
  const risk = plan.deadline_warning || plan.schedule_risk || plan.limit_conflict;
  const finish = formatClock(plan.estimated_finish_at, locale, plan.time_zone, true);
  if (active && !risk && finish) lines.push((fi ? "Valmis arviolta " : "Estimated finish ") + finish);
  if (plan.configured_power_kw > 0) lines.push((fi ? "Suunnitteluteho " : "Planning power ") + withUnit(plan.configured_power_kw, fi, "kW", 2, 0));
  if (Number.isFinite(plan.estimated_cost) && !plan.deadline_warning) {
    let cost = (fi ? "Hinta-arvio " : "Estimated cost ") + money(plan.estimated_cost, fi);
    if (plan.estimated_savings > 0) cost += (fi ? " · Säästö " : " · Savings ") + money(plan.estimated_savings, fi);
    lines.push(cost);
  }
  if (plan.slowed) lines.push(fi ? "Lataus on hidastunut. Suunnitelma on päivitetty." : "Charging slowed down. The plan was updated.");
  if (plan.limit_conflict) lines.push(fi ? "Tarkista auton latausraja." : "Check the car's charge limit.");
  if (risk) lines.push(fi ? "Tavoite voi jäädä saavuttamatta." : "The target may be missed.");
  return `<div class="goal${risk ? " risk" : ""}">${lines.map(line => `<div>${escapeHtml(line)}</div>`).join("")}</div>`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Resolve all Lataamo entities from `hass.states`:
 * 1. Explicit config.entities overrides
 * 2. Exact `attributes.lataamo_key` tags exposed by custom_components/lataamo
 * 3. Suffix matching (works with MQTT discovery or older integration versions)
 */
export function resolveLataamoEntities(hass, config = {}) {
  const states = hass?.states || {};
  const explicit = config.entities || {};
  const prefix = (config.prefix || "").trim().toLowerCase();
  const resolved = {};

  for (const [key, eid] of Object.entries(explicit)) {
    if (eid && states[eid]) resolved[key] = eid;
  }

  const allIds = Object.keys(states);
  const filteredIds = prefix
    ? allIds.filter((eid) => {
        const objId = eid.split(".")[1] || "";
        return objId.startsWith(prefix);
      })
    : allIds;

  // Pass 1: exact lataamo_key attribute
  for (const eid of filteredIds) {
    const key = states[eid]?.attributes?.lataamo_key;
    if (key && SUFFIX_HINTS[key] && !resolved[key]) {
      resolved[key] = eid;
    }
  }

  // Pass 2: domain + suffix heuristics (prefers entities containing "lataamo")
  const lataamoFirst = [
    ...filteredIds.filter((id) => id.includes("lataamo")),
    ...filteredIds.filter((id) => !id.includes("lataamo")),
  ];
  for (const [key, spec] of Object.entries(SUFFIX_HINTS)) {
    if (resolved[key]) continue;
    for (const eid of lataamoFirst) {
      if (!eid.startsWith(`${spec.domain}.`)) continue;
      if (key === "mode") {
        const opts = states[eid]?.attributes?.options;
        if (Array.isArray(opts) && opts.includes("smart") && opts.includes("pv") && opts.includes("off")) {
          resolved[key] = eid;
          break;
        }
      }
      if (spec.suffixes.some((sfx) => eid.endsWith(sfx)) && (prefix || eid.includes("lataamo"))) {
        resolved[key] = eid;
        break;
      }
    }
  }

  return resolved;
}

const CARD_STYLES = `
  :host {
    display: block;
  }
  ha-card {
    padding: 16px;
    border-radius: var(--ha-card-border-radius, 14px);
    background: var(--ha-card-background, var(--card-background-color, #fff));
    color: var(--primary-text-color, #111);
    box-sizing: border-box;
    font-family: var(--paper-font-body1_-_font-family, inherit);
  }
  .stack {
    display: flex;
    flex-direction: column;
    gap: 13px;
  }
  .header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }
  .title-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .badge-icon {
    width: 38px;
    height: 38px;
    border-radius: 12px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    background: var(--lataamo-accent-soft, rgba(16, 185, 129, 0.14));
    color: var(--lataamo-accent, #10b981);
    transition: background 0.2s ease, color 0.2s ease;
  }
  .badge-icon svg {
    width: 20px;
    height: 20px;
  }
  .title-text {
    min-width: 0;
  }
  .title-line {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .title {
    font-size: 16px;
    font-weight: 700;
    line-height: 1.2;
    letter-spacing: -0.01em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .vehicle-pill {
    font-size: 11px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.12));
    color: var(--secondary-text-color);
  }
  .subtitle {
    margin-top: 2px;
    font-size: 12px;
    color: var(--secondary-text-color);
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .status-right {
    text-align: right;
    flex-shrink: 0;
  }
  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    padding: 3px 9px;
    border-radius: 999px;
    background: var(--lataamo-accent-soft, rgba(16, 185, 129, 0.14));
    color: var(--lataamo-accent, #10b981);
  }
  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
  }
  .status-dot.pulse {
    animation: lataamo-pulse 1.8s ease-in-out infinite;
  }
  @keyframes lataamo-pulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.45; transform: scale(0.82); }
  }
  .power-big {
    margin-top: 3px;
    font-size: 18px;
    font-weight: 700;
    line-height: 1.15;
    font-variant-numeric: tabular-nums;
  }
  .power-sub {
    font-size: 11px;
    font-weight: 500;
    color: var(--secondary-text-color);
    margin-left: 4px;
  }

  /* Battery SoC progress bar */
  .soc-row {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .soc-meta {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .soc-label {
    color: var(--secondary-text-color);
    font-weight: 500;
  }
  .soc-nums strong {
    font-size: 14px;
    font-weight: 700;
    color: var(--primary-text-color);
  }
  .soc-nums span {
    color: var(--secondary-text-color);
    margin-left: 4px;
  }
  .soc-track {
    position: relative;
    height: 8px;
    border-radius: 999px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.18));
    overflow: hidden;
  }
  .soc-fill {
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, #10b981, #34d399);
    transition: width 0.35s ease;
  }
  .soc-limit-tick {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    background: var(--primary-text-color);
    opacity: 0.55;
  }

  .level-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 12px;
  }
  .level-row label {
    font-weight: 600;
  }
  .level-row .ctrl-input {
    width: 60px;
    min-height: 34px;
    text-align: right;
    font-size: 14px;
  }
  .level-row .chip-btn {
    min-height: 34px;
    margin-left: 6px;
  }
  .level-help {
    font-size: 11px;
    color: var(--secondary-text-color);
  }
  .level-help[role="alert"] {
    color: var(--error-color, #ef4444);
  }

  /* Mode selector */
  .mode-picker {
    container-type: inline-size;
    text-align: center;
  }
  .modes {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 3px;
    padding: 4px;
    border-radius: 12px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.12));
  }
  .goal {
    padding: 10px 12px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.12));
    border-radius: 12px;
    line-height: 1.55;
    font-size: 13px;
  }
  .goal > :first-child { font-weight: 600; }
  .goal.risk { border: 1px solid var(--warning-color, #eab308); }
  @container (max-width: 248px) {
    .modes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  .mode-picker > .mode-btn { margin-top: 4px; padding-inline: 16px; }
  .meter-note { margin-top: 6px; font-size: 12px; color: var(--secondary-text-color); }
  .temporary {
    display: flex;
    gap: 5px;
  }
  .temporary button {
    flex: 1;
    color: var(--primary-text-color);
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.12));
    font: inherit;
    font-size: 12px;
    padding: 10px 4px;
    border-radius: 9px;
    border: 0;
    cursor: pointer;
  }
  .mode-btn {
    appearance: none;
    min-height: 40px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--secondary-text-color);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    padding: 8px 4px;
    border-radius: 9px;
    cursor: pointer;
    text-align: center;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease, transform 0.1s ease;
  }
  .mode-btn:hover {
    color: var(--primary-text-color);
  }
  .mode-btn:active {
    transform: scale(0.97);
  }
  .mode-btn.active {
    background: var(--ha-card-background, var(--card-background-color, #fff));
    color: var(--primary-text-color);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.14);
  }
  .mode-btn.active.tone-smart {
    background: rgba(16, 185, 129, 0.18);
    border-color: rgba(16, 185, 129, 0.45);
    color: var(--primary-text-color);
  }
  .mode-btn.active.tone-pv {
    background: rgba(245, 158, 11, 0.18);
    border-color: rgba(245, 158, 11, 0.45);
    color: var(--primary-text-color);
  }
  .mode-btn.active.tone-schedule {
    background: rgba(132, 204, 22, 0.18);
    border-color: rgba(132, 204, 22, 0.45);
    color: #84cc16;
  }
  .mode-btn.active.tone-now {
    background: rgba(14, 165, 233, 0.18);
    border-color: rgba(14, 165, 233, 0.45);
    color: #0ea5e9;
  }
  .mode-btn.active.tone-off {
    background: rgba(148, 163, 184, 0.22);
    border-color: rgba(148, 163, 184, 0.45);
    color: var(--primary-text-color);
  }

  /* Metric tiles */
  .metrics {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    font-variant-numeric: tabular-nums;
  }
  .tile {
    padding: 9px 10px;
    border-radius: 11px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.1));
    min-width: 0;
  }
  .tile-label {
    font-size: 11px;
    color: var(--secondary-text-color);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tile-val {
    margin-top: 3px;
    font-size: 14px;
    font-weight: 700;
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tile-sub {
    margin-top: 2px;
    font-size: 11px;
    color: var(--secondary-text-color);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tile-sub.plan-average {
    display: flex;
    flex-wrap: wrap;
    gap: 1px 4px;
    white-space: normal;
  }
  .plan-average strong {
    color: var(--primary-text-color);
    white-space: nowrap;
  }
  .tone-good { color: #10b981; }
  .tone-sun { color: #f59e0b; }

  /* Footer plan bar */
  .footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 9px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.18));
    font-size: 12px;
  }
  .plan-summary {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--secondary-text-color);
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .plan-summary strong {
    color: var(--primary-text-color);
    font-weight: 600;
  }
  .footer-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .chip-btn {
    appearance: none;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    background: transparent;
    color: var(--secondary-text-color);
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    padding: 4px 9px;
    border-radius: 999px;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
  }
  .chip-btn:hover {
    color: var(--primary-text-color);
    border-color: var(--primary-color, #10b981);
  }
  .chip-btn.on {
    background: rgba(16, 185, 129, 0.15);
    border-color: rgba(16, 185, 129, 0.45);
    color: #10b981;
  }

  /* Expandable quick controls drawer */
  .drawer {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 10px;
    border-top: 1px dashed var(--divider-color, rgba(127, 127, 127, 0.22));
    font-size: 12px;
  }
  .ctrl-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .ctrl-label {
    color: var(--secondary-text-color);
    font-weight: 500;
    min-width: 96px;
  }
  .ctrl-range {
    flex: 1;
    accent-color: #10b981;
    cursor: pointer;
  }
  .ctrl-val {
    min-width: 44px;
    text-align: right;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .ctrl-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .ctrl-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .ctrl-field label {
    font-size: 11px;
    color: var(--secondary-text-color);
  }
  .ctrl-input {
    width: 100%;
    box-sizing: border-box;
    padding: 6px 8px;
    border-radius: 8px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.1));
    color: var(--primary-text-color);
    font: inherit;
    font-size: 12px;
  }
  .open-link {
    align-self: flex-end;
    font-size: 12px;
    font-weight: 600;
    color: var(--primary-color, #10b981);
    text-decoration: none;
  }
  .open-link:hover {
    text-decoration: underline;
  }
  .empty {
    font-size: 13px;
    color: var(--secondary-text-color);
    padding: 8px 2px;
  }
`;

function iconSvg(kind) {
  if (kind === "charging") {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/></svg>`;
  }
  if (kind === "fault") {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>`;
  }
  if (kind === "off") {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" x2="12" y1="2" y2="12"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>`;
}

export class LataamoCard extends HTMLElement {
  static getStubConfig() {
    return {
      title: "Lataamo",
      compact: false,
      show_plan: true,
    };
  }

  static getConfigElement() {
    return document.createElement(EDITOR_TAG);
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = { title: "Lataamo", compact: false, show_plan: true };
    this._hass = null;
    this._drawerOpen = false;
    this._levelOpen = false;
    this._levelError = false;
    this._pendingMode = null;
    this._pendingTimer = null;
  }

  setConfig(config) {
    this._config = {
      title: "Lataamo",
      compact: false,
      show_plan: true,
      ...(config || {}),
    };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    // Clear optimistic mode once HA reports the updated state
    if (this._pendingMode) {
      const ids = resolveLataamoEntities(hass, this._config);
      const liveMode = strVal(hass.states?.[ids.mode]);
      if (liveMode === this._pendingMode) {
        this._pendingMode = null;
      }
    }
    // Avoid disrupting active slider/input edits inside the quick controls drawer
    const active = this.shadowRoot?.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "SELECT")) {
      return;
    }
    this._render();
  }

  getCardSize() {
    if (this._config?.compact) return 3;
    return this._drawerOpen ? 7 : 5;
  }

  getGridOptions() {
    return {
      columns: 12,
      min_columns: 6,
      rows: "auto",
    };
  }

  _call(domain, service, data) {
    if (!this._hass) return;
    this._hass.callService(domain, service, data);
  }

  _selectMode(modeId, modeEntityId) {
    if (!modeEntityId) return;
    this._pendingMode = modeId;
    window.clearTimeout(this._pendingTimer);
    this._pendingTimer = window.setTimeout(() => {
      this._pendingMode = null;
      this._render();
    }, 6000);
    this._render();
    this._call("select", "select_option", { entity_id: modeEntityId, option: modeId });
  }

  _render() {
    const root = this.shadowRoot;
    if (!root) return;
    if (!this._hass) {
      root.innerHTML = `<style>${CARD_STYLES}</style><ha-card><div class="empty">Lataamo…</div></ha-card>`;
      return;
    }

    const ids = resolveLataamoEntities(this._hass, this._config);
    const lang = cardLanguage(this._hass, this._config, ids);
    const t = TEXT[lang];
    const fi = lang === "fi";
    const locale = fi ? "fi-FI" : "en-GB";
    const st = (k) => (ids[k] ? this._hass.states[ids[k]] : null);

    if (!ids.mode && !ids.control_state && !ids.ev_power_w) {
      root.innerHTML = `<style>${CARD_STYLES}</style><ha-card lang="${lang}"><div class="empty">${escapeHtml(t.notFound)}</div></ha-card>`;
      return;
    }

    const selected = this._pendingMode || strVal(st("mode"), "smart");
    const mode = selected === "min_pv" ? "off" : selected;
    const showDeparture = mode !== "schedule" && mode !== "pv";
    const controlState = strVal(st("control_state"), "idle").toLowerCase();
    const isCharging =
      st("charging")?.state === "on" || controlState === "charging" || controlState === "disable_pending";
    const isConnected = st("vehicle_connected")?.state === "on" || isCharging;

    const powerW = numVal(st("ev_power_w"), 0);
    const powerKw = powerW / 1000;
    const offeredA = numVal(st("offered_current_a"), 0);
    const socPct = numVal(st("vehicle_soc_pct"), null);
    const limitSoc = numVal(st("limit_soc_pct"), null);
    const maxCurrentA = numVal(st("max_current_a"), 16);
    const priceC = numVal(st("active_price_c_kwh"), null);
    const planAverage = showDeparture ? numVal(st("plan_avg_price_c_kwh"), null) : null;
    const sessionKwh = numVal(st("session_energy_kwh"), 0);
    const sessionSolarPct = numVal(st("session_solar_share_pct"), 0);
    const sessionCost = numVal(st("session_cost_eur"), null);
    const costUnit = st("session_cost_eur")?.attributes?.unit_of_measurement || "€";
    const solarW = numVal(st("solar_power_w"), null);
    const gate = st("charging_access");
    const locked = gate?.state === "locked";
    const connection = gate?.attributes?.connection_id;
    const accessButton = locked
      ? (connection ? (lang === "fi" ? "Salli lataus" : "Allow charging") : (lang === "fi" ? "Lukittu" : "Locked"))
      : gate?.state === "unlocked" ? (lang === "fi" ? "Lukitse nyt" : "Lock now") : "";
    const temporary = strVal(st("temporary"), "");
    const actions = lang === "fi"
      ? {charge_30: "Lataa 30 min", charge_60: "Lataa 1 h", pause_30: "Tauko 30 min"}
      : {charge_30: "Charge 30 min", charge_60: "Charge 1 h", pause_30: "Pause 30 min"};
    const quick = !locked && temporary === "cancel" && isConnected && controlState !== "fault"
      ? Object.entries(actions)
        .filter(([id]) => id === "pause_30" ? mode !== "off" : mode !== "now")
        .map(([id, label]) => `<button data-quick="${id}">${label}</button>`).join("")
      : Object.hasOwn(actions, temporary)
        ? `<button data-quick="cancel">${actions[temporary]} · ${lang === "fi" ? "Peruuta" : "Cancel"}</button>` : "";
    const plan = st("mode")?.attributes?.lataamo_plan || {};
    const hasPlan = showDeparture && !!plan.departure_at;
    const oneTime = showDeparture && !plan.guest;
    const nextStart = mode !== "pv"
      ? formatClock(strVal(st("next_planned_start"), ""), locale, plan.time_zone ?? this._hass.config?.time_zone) : "";
    const plannerOn = showDeparture && st("planner_enabled")?.state === "on";
    const savedDeparture = strVal(st("planner_departure_time"), "07:00");
    const departureTime = fi ? savedDeparture.replace(":", ".") : savedDeparture;
    const plannerTarget = numVal(st("planner_target_value"), 80);
    const vehicle = strVal(st("active_vehicle"), "");
    const vehicleOptions = st("active_vehicle")?.attributes?.options || [];
    const phases = strVal(st("phases"), "auto");
    const phaseOptions = st("phases")?.attributes?.options || ["auto", "1", "3"];

    // Accent styling by state
    let accent = "#64748b";
    let accentSoft = "rgba(100, 116, 139, 0.14)";
    let iconKind = "plug";
    if (controlState === "fault" || controlState === "disconnected") {
      accent = "#ef4444";
      accentSoft = "rgba(239, 68, 68, 0.15)";
      iconKind = "fault";
    } else if (isCharging) {
      accent = "#10b981";
      accentSoft = "rgba(16, 185, 129, 0.16)";
      iconKind = "charging";
    } else if (mode === "off") {
      iconKind = "off";
    } else if (controlState === "enable_pending") {
      accent = "#f59e0b";
      accentSoft = "rgba(245, 158, 11, 0.16)";
      iconKind = "charging";
    } else if (isConnected) {
      accent = "#0ea5e9";
      accentSoft = "rgba(14, 165, 233, 0.15)";
    }

    const stateLabel = t.states[controlState] || controlState;

    // Context-aware subtitle
    let subtitle = "";
    if (controlState === "fault") {
      subtitle = t.faultSub;
    } else if (controlState === "disconnected") {
      subtitle = t.offlineSub;
    } else if (plan.stale) {
      subtitle = lang === "fi" ? "Lataustiedot ovat vanhentuneet" : "Charging data is outdated";
    } else if (locked || plan.reason === "approval_required") {
      subtitle = locked ? accessButton : (lang === "fi" ? "Odottaa hyväksyntää" : "Awaiting approval");
    } else if (plan.meter_stale) {
      subtitle = lang === "fi" ? "Mittaus on vanhentunut" : "Meter data outdated";
    } else if (plan.limited) {
      subtitle = lang === "fi" ? "Lataustehoa on rajoitettu" : "Charging power is limited";
    } else if (isCharging) {
      const parts = [t.modes[mode] || mode];
      if (offeredA > 0) parts.push(withUnit(offeredA, fi, "A", 0));
      if (solarW !== null && solarW >= 100) parts.push(`☀ ${withUnit(solarW / 1000, fi, "kW")}`);
      subtitle = parts.join(" · ");
    } else if (!isConnected) {
      subtitle = t.unpluggedSub;
    } else if (mode === "off") {
      subtitle = t.modeOffSub;
    } else if (plan.reason === "limit_energy_reached") {
      subtitle = lang === "fi" ? "Latauskerran energiaraja saavutettu" : "Session energy limit reached";
    } else if (controlState === "vehicle_full") {
      subtitle = hasPlan && plan.estimated_finish_at
        ? (lang === "fi" ? "Auto keskeytti latauksen" : "Car paused charging") : t.vehicleFullSub;
    } else if (mode === "schedule") {
      subtitle = nextStart ? t.waitingNext(nextStart) : t.waitingSchedule;
    } else if (mode === "pv") {
      subtitle = lang === "fi" ? "Odottaa aurinkoylijäämää" : "Waiting for solar surplus";
    } else if (mode === "smart" && plan.reason === "plan_blocked") {
      subtitle = lang === "fi" ? "Tarkista lataussuunnitelma" : "Check the charging plan";
    } else if (mode === "smart" && plan.reason === "plan_complete") {
      subtitle = t.vehicleFullSub;
    } else if (nextStart) {
      subtitle = mode === "smart" && plan.reason === "standby_smart_plan" && plan.strategy === "cheapest"
        && plan.estimated_savings > 0 && !plan.deadline_warning
        ? (lang === "fi" ? "Odotetaan edullisempaa aikaa · " : "Waiting for a cheaper slot · ") + nextStart
        : t.waitingNext(nextStart);
    } else {
      subtitle = t.waitingSolar;
    }

    if (plan.simulated || plan.shadow) {
      const label = plan.simulated ? "Demo"
        : (lang === "fi" ? "Vain seuranta" : "Monitoring only");
      subtitle = label + " · " + subtitle;
    }
    const title = this._config.title || "Lataamo";
    const showVehiclePill = vehicle && vehicle !== "default-ev";
    const compact = Boolean(this._config.compact);
    const showPlan = this._config.show_plan !== false && !compact;

    // Tile 1: Session energy when active/non-zero, else Next planned start
    const tile1Label = isCharging || sessionKwh > 0.05 ? t.session : nextStart ? t.nextCharge : t.session;
    const tile1Val =
      isCharging || sessionKwh > 0.05
        ? withUnit(sessionKwh, fi, "kWh")
        : nextStart
          ? `${t.at} ${nextStart}`
          : withUnit(0, fi, "kWh");
    const tile1Sub =
      (isCharging || sessionKwh > 0.05) && sessionCost !== null
        ? money(sessionCost, fi, costUnit)
        : plannerOn && !plan.routine && !plan.guest
          ? `${departureTime} · ${Math.round(plannerTarget)}`
          : "—";

    // Tile 2: Price
    const priceTone = priceC !== null && priceC <= 5 ? "tone-good" : "";
    const tile2Val = priceC !== null ? withUnit(priceC, fi, t.unitPrice) : "—";
    const priceDetail = planAverage === null
      ? `<div class="tile-sub">${escapeHtml(t.modes[mode] || mode)}</div>`
      : `<div class="tile-sub plan-average">
          <span>${escapeHtml(t.planAverage)}</span>
          <strong>≈ ${escapeHtml(withUnit(planAverage, fi, t.unitPrice))}</strong>
        </div>`;

    // Tile 3: Solar share / live solar
    const hasSessionSolar = (isCharging || sessionKwh > 0.05) && sessionSolarPct > 0;
    const tile3Val = hasSessionSolar
      ? `${percent(sessionSolarPct, fi)} ${t.solarShare}`
      : solarW !== null
        ? withUnit(solarW / 1000, fi, "kW")
        : "—";
    const tile3Sub =
      hasSessionSolar && solarW !== null
        ? `☀ ${withUnit(solarW / 1000, fi, "kW")}`
        : solarW !== null && solarW >= 100
          ? "☀ PV"
          : "—";

    // The entity is available only when the level can be entered. MQTT entities carry no plan details.
    const level = st("battery_level_pct");
    const levelSource = plan.battery_source || "";
    const canEnterLevel = !compact && !!level && level.state !== "unavailable" && isConnected &&
      (!st("mode")?.attributes?.lataamo_plan || (hasPlan && plan.target_type === "soc"));
    const oldReading = levelSource === "outdated";
    const levelHtml = canEnterLevel
      ? `
          <div class="soc-row">
            <div class="level-row">
              ${
                oldReading && !this._levelOpen
                  ? `<span class="level-help">${escapeHtml(t.levelHelp.outdated)}</span>
                    <button type="button" class="chip-btn" data-action="fix-level">${escapeHtml(t.levelFix)}</button>`
                  : `<label for="lataamo-level">${escapeHtml(t.level)}</label>
                    <span>
                      <input id="lataamo-level" class="ctrl-input" type="text" inputmode="decimal" autocomplete="off" data-ctrl="battery_level_pct" />&nbsp;%
                      <button type="button" class="chip-btn">${escapeHtml(t.levelUse)}</button>
                    </span>`
              }
            </div>
            ${
              this._levelError
                ? `<div class="level-help" role="alert">${escapeHtml(t.levelError)}</div>`
                : t.levelHelp[levelSource] && !(oldReading && !this._levelOpen)
                  ? `<div class="level-help">${escapeHtml(t.levelHelp[levelSource])}</div>`
                  : ""
            }
          </div>
        `
      : "";

    // Lataamo's percentage limit follows the car's own reading only.
    const estimated = socPct === null && isConnected;
    const shownSoc = estimated ? numVal(level, null) : socPct;
    const socHtml =
      shownSoc !== null
        ? `
          <div class="soc-row">
            <div class="soc-meta">
              <span class="soc-label">${escapeHtml(t.battery)}</span>
              <span class="soc-nums">
                <strong>${estimated ? "≈" : ""}${percent(shownSoc, fi)}</strong>
                ${limitSoc !== null && !estimated ? `<span>→ ${escapeHtml(t.limit)} ${percent(limitSoc, fi)}</span>` : ""}
              </span>
            </div>
            <div class="soc-track">
              <div class="soc-fill" style="width:${Math.max(0, Math.min(100, shownSoc))}%"></div>
              ${
                limitSoc !== null && limitSoc < 100 && !estimated
                  ? `<div class="soc-limit-tick" style="left:${Math.max(0, Math.min(100, limitSoc))}%"></div>`
                  : ""
              }
            </div>
          </div>
        `
        : "";

    const modeButton = (id) => {
      const active = mode === id;
      return `<button
        type="button"
        class="mode-btn ${active ? `active tone-${id}` : ""}"
        data-mode="${id}"
        aria-pressed="${active ? "true" : "false"}"
      >${escapeHtml(t.modes[id])}</button>`;
    };

    const active = plan.on_track === true && !plan.stale && mode === "smart" && st("mode")?.state === "smart" &&
      st("vehicle_connected")?.state === "on" && !locked && !plan.shadow && !plan.simulated &&
      !plan.limited && !plan.meter_stale && !Object.hasOwn(actions, temporary) &&
      (controlState === "connected_standby" || (controlState === "charging" && powerW > 0));
    const overview = showPlan && hasPlan ? planOverview(plan, locale, active) : "";
    const metricsHtml = !compact
      ? `
        <div class="metrics">
          <div class="tile">
            <div class="tile-label">${escapeHtml(tile1Label)}</div>
            <div class="tile-val">${escapeHtml(tile1Val)}</div>
            <div class="tile-sub">${escapeHtml(tile1Sub)}</div>
          </div>
          <div class="tile">
            <div class="tile-label">${escapeHtml(t.priceNow)}</div>
            <div class="tile-val ${priceTone}">${escapeHtml(tile2Val)}</div>
            ${priceDetail}
          </div>
          <div class="tile">
            <div class="tile-label">${escapeHtml(t.solar)}</div>
            <div class="tile-val ${solarW && solarW >= 100 ? "tone-sun" : ""}">${escapeHtml(tile3Val)}</div>
            <div class="tile-sub">${escapeHtml(tile3Sub)}</div>
          </div>
        </div>
      `
      : "";

    const footerHtml = showPlan
      ? `
        <div class="footer">
          <div class="plan-summary">
            <span>🕒</span>
            ${
              overview ? escapeHtml(mode === "smart" ? t.modes[mode] : (lang === "fi" ? "Esikatselu" : "Preview"))
                : !showDeparture ? escapeHtml(t.modes[mode]) : plan.guest ? escapeHtml(t.vehicle) : plannerOn
                ? `<span>${escapeHtml(t.plan)}: <strong>${escapeHtml(departureTime)}</strong> · ${Math.round(plannerTarget)}</span>`
                : `<span>${escapeHtml(t.plan)}: ${escapeHtml(t.planOff)}</span>`
            }
          </div>
          <div class="footer-actions">
            ${
              oneTime && !plan.routine && ids.planner_enabled
                ? `<button type="button" class="chip-btn ${plannerOn ? "on" : ""}" data-action="toggle-plan">${escapeHtml(plannerOn ? t.on : t.off)}</button>`
                : ""
            }
            <button type="button" class="chip-btn ${this._drawerOpen ? "on" : ""}" data-action="toggle-drawer">
              ${escapeHtml(t.controls)} ${this._drawerOpen ? "▴" : "▾"}
            </button>
          </div>
        </div>
      `
      : "";

    const drawerHtml =
      showPlan && this._drawerOpen
        ? `
          <div class="drawer">
            ${
              ids.limit_soc_pct && limitSoc !== null
                ? `<div class="ctrl-row">
                    <span class="ctrl-label">${escapeHtml(t.socLimit)}</span>
                    <input class="ctrl-range" type="range" min="20" max="100" step="5" value="${Math.round(limitSoc)}" data-ctrl="limit_soc_pct" />
                    <span class="ctrl-val" data-val="limit_soc_pct">${percent(limitSoc, fi)}</span>
                  </div>`
                : ""
            }
            ${
              this._hass.user?.is_admin && ids.max_current_a
                ? `<div class="ctrl-row">
                    <span class="ctrl-label">${escapeHtml(t.maxCurrent)}</span>
                    <input class="ctrl-range" type="range" min="6" max="${st("max_current_a")?.attributes?.max ?? 32}" step="1" value="${Math.round(maxCurrentA)}" data-ctrl="max_current_a" />
                    <span class="ctrl-val" data-val="max_current_a">${withUnit(maxCurrentA, fi, "A", 0)}</span>
                  </div>`
                : ""
            }
            ${oneTime && plan.routine ? `<div>${lang === "fi" ? "Kertalähtö" : "One-time plan"}
              ${ids.planner_enabled ? `<button class="chip-btn" data-action="toggle-plan">${escapeHtml(plannerOn ? t.on : t.off)}</button>` : ""}
              <p>${lang === "fi" ? "Muokkaa viikkorutiinia Lataamossa." : "Edit the weekly routine in Lataamo."}</p></div>` : ""}
            <div class="ctrl-grid">
              ${
                oneTime && ids.planner_departure_time
                  ? `<div class="ctrl-field">
                      <label>${escapeHtml(t.departure)}</label>
                      <input class="ctrl-input" type="time" value="${escapeHtml(savedDeparture)}" data-ctrl="planner_departure_time" />
                    </div>`
                  : ""
              }
              ${
                oneTime && ids.planner_target_value
                  ? `<div class="ctrl-field">
                      <label>${escapeHtml(t.target)}</label>
                      <input class="ctrl-input" type="number" min="1" max="120" step="1" value="${Math.round(plannerTarget)}" data-ctrl="planner_target_value" />
                    </div>`
                  : ""
              }
              ${
                ids.active_vehicle && vehicleOptions.length > 1
                  ? `<div class="ctrl-field">
                      <label>${escapeHtml(t.vehicle)}</label>
                      <select class="ctrl-input" data-ctrl="active_vehicle">
                        ${vehicleOptions
                          .map(
                            (opt) =>
                              `<option value="${escapeHtml(opt)}" ${opt === vehicle ? "selected" : ""}>${escapeHtml(carName(opt, fi))}</option>`,
                          )
                          .join("")}
                      </select>
                    </div>`
                  : ""
              }
              ${
                this._hass.user?.is_admin && ids.phases
                  ? `<div class="ctrl-field">
                      <label>${escapeHtml(t.phases)}</label>
                      <select class="ctrl-input" data-ctrl="phases">
                        ${phaseOptions
                          .map(
                            (opt) =>
                              `<option value="${escapeHtml(opt)}" ${opt === phases ? "selected" : ""}>${escapeHtml(opt === "auto" ? t.phaseAuto : `${opt}P`)}</option>`,
                          )
                          .join("")}
                      </select>
                    </div>`
                  : ""
              }
            </div>
            ${
              this._config.open_url
                ? `<a class="open-link" href="${escapeHtml(this._config.open_url)}">${escapeHtml(t.openApp)} ↗</a>`
                : ""
            }
          </div>
        `
        : "";

    root.innerHTML = `
      <style>${CARD_STYLES}</style>
      <ha-card lang="${lang}" style="--lataamo-accent:${accent};--lataamo-accent-soft:${accentSoft};">
        <div class="stack">
          <div class="header">
            <div class="title-wrap">
              <div class="badge-icon">${iconSvg(iconKind)}</div>
              <div class="title-text">
                <div class="title-line">
                  <span class="title">${escapeHtml(title)}</span>
                  ${showVehiclePill ? `<span class="vehicle-pill">${escapeHtml(carName(vehicle, fi))}</span>` : ""}
                </div>
                <div class="subtitle">${escapeHtml(subtitle)}</div>
              </div>
            </div>
            <div class="status-right">
              <div class="status-pill">
                <span class="status-dot ${isCharging ? "pulse" : ""}"></span>
                <span>${escapeHtml(stateLabel)}</span>
              </div>
              ${
                isCharging || powerW >= 50
                  ? `<div class="power-big">${withUnit(powerKw, fi, "kW")}${offeredA > 0 ? `<span class="power-sub">${withUnit(offeredA, fi, "A", 0)}</span>` : ""}</div>`
                  : ""
              }
            </div>
          </div>

          ${socHtml}
          ${levelHtml}

          <div class="mode-picker">
            <div class="modes" role="group" aria-label="${t.chargingMode}">
              ${PRIMARY_MODES.map(modeButton).join("")}
            </div>
            ${plan.has_grid_meter === false && !plan.simulated
              ? `<div class="meter-note">${lang === "fi" ? "Aurinko tarvitsee verkkomittarin." : "Solar needs a grid meter."}</div>` : ""}
            ${modeButton("schedule")}
          </div>

          ${overview}
          ${accessButton ? `<div class="temporary"><button data-access ${locked && !connection ? "disabled" : ""}>${accessButton}</button></div>` : ""}
          ${quick ? `<div class="temporary">${quick}</div>` : ""}
          ${metricsHtml}
          ${footerHtml}
          ${drawerHtml}
        </div>
      </ha-card>
    `;

    // Bind events
    root.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => this._selectMode(btn.dataset.mode, ids.mode));
    });

    root.querySelector("[data-access]")?.addEventListener("click", () => {
      this._call("lock", locked ? "unlock" : "lock", {
        entity_id: ids.charging_access, ...(locked ? {code: connection} : {}),
      });
    });

    root.querySelectorAll("[data-quick]").forEach((btn) => {
      btn.addEventListener("click", () => this._call("select", "select_option", {
        entity_id: ids.temporary, option: btn.dataset.quick,
      }));
    });

    const togglePlanBtn = root.querySelector('[data-action="toggle-plan"]');
    if (togglePlanBtn && ids.planner_enabled) {
      togglePlanBtn.addEventListener("click", () => {
        this._call("switch", plannerOn ? "turn_off" : "turn_on", { entity_id: ids.planner_enabled });
      });
    }

    const drawerBtn = root.querySelector('[data-action="toggle-drawer"]');
    if (drawerBtn) {
      drawerBtn.addEventListener("click", () => {
        this._drawerOpen = !this._drawerOpen;
        this._render();
      });
    }

    // Sliders: live preview on input, commit service call on change
    root.querySelectorAll('input[type="range"][data-ctrl]').forEach((input) => {
      const key = input.dataset.ctrl;
      input.addEventListener("input", () => {
        const label = root.querySelector(`[data-val="${key}"]`);
        if (label) label.textContent = key === "limit_soc_pct" ? percent(Number(input.value), fi) : withUnit(Number(input.value), fi, "A", 0);
      });
      input.addEventListener("change", () => {
        if (ids[key]) {
          this._call("number", "set_value", { entity_id: ids[key], value: Number(input.value) });
        }
      });
    });

    const depInput = root.querySelector('[data-ctrl="planner_departure_time"]');
    if (depInput && ids.planner_departure_time) {
      depInput.addEventListener("change", () => {
        if (/^([01]\d|2[0-3]):[0-5]\d$/.test(depInput.value)) {
          this._call("text", "set_value", { entity_id: ids.planner_departure_time, value: depInput.value });
        }
      });
    }

    root.querySelector('[data-action="fix-level"]')?.addEventListener("click", () => {
      this._levelOpen = true;
      this._render();
      this.shadowRoot.querySelector('[data-ctrl="battery_level_pct"]')?.focus();
    });

    // Enter and leaving the field both commit. Pressing the button leaves the field.
    const levelInput = root.querySelector('[data-ctrl="battery_level_pct"]');
    levelInput?.addEventListener("change", () => {
      const text = levelInput.value.trim();
      const value = Number(text.replace(",", "."));
      this._levelError = text !== "" && !(value >= 0 && value <= 100);
      if (text !== "" && !this._levelError) {
        this._levelOpen = false;
        this._call("number", "set_value", { entity_id: ids.battery_level_pct, value });
      }
      levelInput.blur();
      this._render();
    });

    const targetInput = root.querySelector('[data-ctrl="planner_target_value"]');
    if (targetInput && ids.planner_target_value) {
      targetInput.addEventListener("change", () => {
        const v = Number(targetInput.value);
        if (Number.isFinite(v) && v >= 1) {
          this._call("number", "set_value", { entity_id: ids.planner_target_value, value: v });
        }
      });
    }

    for (const selKey of ["active_vehicle", "phases"]) {
      const sel = root.querySelector(`select[data-ctrl="${selKey}"]`);
      if (sel && ids[selKey]) {
        sel.addEventListener("change", () => {
          this._call("select", "select_option", { entity_id: ids[selKey], option: sel.value });
        });
      }
    }
  }
}

class LataamoCardEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._hass = null;
  }

  setConfig(config) {
    this._config = { ...(config || {}) };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    const lang = cardLanguage(hass, this._config);
    if (lang !== this._lang) this._render(lang);
  }

  _emit(patch) {
    this._config = { ...this._config, ...patch };
    this.dispatchEvent(
      new CustomEvent("config-changed", {
        detail: { config: this._config },
        bubbles: true,
        composed: true,
      }),
    );
  }

  _render(lang = cardLanguage(this._hass, this._config)) {
    const root = this.shadowRoot;
    if (!root) return;
    this._lang = lang;
    const t = TEXT[lang];
    const languages = { auto: t.editorDefault, ha: t.editorHA, fi: "Suomi", en: "English" };
    const choice = this._config.language ?? "auto";

    root.innerHTML = `
      <style>
        .ed { display: flex; flex-direction: column; gap: 12px; padding: 6px 0; font-size: 13px; }
        .row { display: flex; flex-direction: column; gap: 4px; }
        .row label { color: var(--secondary-text-color); font-size: 12px; }
        .row input[type="text"], .row select {
          padding: 8px 10px;
          border-radius: 8px;
          border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
          background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
          color: var(--primary-text-color);
          font: inherit;
        }
        .chk { display: flex; align-items: center; gap: 8px; cursor: pointer; }
      </style>
      <div class="ed" lang="${lang}">
        <div class="row">
          <label>${escapeHtml(t.editorTitle)}</label>
          <input type="text" data-k="title" value="${escapeHtml(this._config.title ?? "Lataamo")}" />
        </div>
        <div class="row">
          <label for="language">${t.editorLanguage}</label>
          <select id="language" data-k="language">
            ${Object.entries(languages).map(([id, label]) =>
              `<option value="${id}" ${choice === id ? "selected" : ""}>${escapeHtml(label)}</option>`
            ).join("")}
          </select>
        </div>
        <label class="chk">
          <input type="checkbox" data-k="compact" ${this._config.compact ? "checked" : ""} />
          <span>${escapeHtml(t.editorCompact)}</span>
        </label>
        <label class="chk">
          <input type="checkbox" data-k="show_plan" ${this._config.show_plan !== false ? "checked" : ""} />
          <span>${escapeHtml(t.editorShowPlan)}</span>
        </label>
        <div class="row">
          <label>${escapeHtml(t.editorOpenUrl)}</label>
          <input type="text" data-k="open_url" value="${escapeHtml(this._config.open_url ?? "")}" placeholder="/lataamo" />
        </div>
        <div class="row">
          <label>${escapeHtml(t.editorPrefix)}</label>
          <input type="text" data-k="prefix" value="${escapeHtml(this._config.prefix ?? "")}" placeholder="lataamo" />
        </div>
      </div>
    `;

    root.querySelector('[data-k="language"]')?.addEventListener("change", (event) => {
      this._emit({ language: event.target.value });
      this._render();
    });
    root.querySelectorAll('input[type="text"]').forEach((el) => {
      el.addEventListener("change", () => {
        const val = el.value.trim();
        this._emit({ [el.dataset.k]: val || undefined });
      });
    });
    root.querySelectorAll('input[type="checkbox"]').forEach((el) => {
      el.addEventListener("change", () => {
        this._emit({ [el.dataset.k]: el.checked });
      });
    });
  }
}

if (typeof customElements !== "undefined") {
  if (!customElements.get(CARD_TAG)) {
    customElements.define(CARD_TAG, LataamoCard);
  }
  if (!customElements.get(EDITOR_TAG)) {
    customElements.define(EDITOR_TAG, LataamoCardEditor);
  }
}

if (typeof window !== "undefined") {
  window.customCards = window.customCards || [];
  if (!window.customCards.some((c) => c.type === CARD_TAG)) {
    window.customCards.push({
      type: CARD_TAG,
      name: "Lataamo EV Charger",
      description: "Charging status, mode switcher, solar share, and departure planner controls for Lataamo.",
      preview: true,
    });
  }
}

export { CARD_TAG, CARD_VERSION };
