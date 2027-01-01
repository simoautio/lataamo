import assert from "node:assert/strict";

// Minimal DOM shim so the Lovelace card module can be exercised in Node without a browser.
class FakeShadowRoot {
  constructor() {
    this.innerHTML = "";
    this.activeElement = null;
  }
  querySelectorAll() {
    return [];
  }
  querySelector() {
    return null;
  }
}

globalThis.HTMLElement = class {
  attachShadow() {
    this.shadowRoot = new FakeShadowRoot();
    return this.shadowRoot;
  }
};
globalThis.window = {
  customCards: [],
  setTimeout,
  clearTimeout,
};
globalThis.customElements = {
  _map: new Map(),
  get(name) {
    return this._map.get(name);
  },
  define(name, ctor) {
    this._map.set(name, ctor);
  },
};

const { LataamoCard, resolveLataamoEntities, CARD_TAG } = await import(
  "../custom_components/lataamo/frontend/lataamo-card.js"
);

// 1. Custom card registered in HA picker
assert.equal(globalThis.customElements.get(CARD_TAG), LataamoCard);
assert.equal(globalThis.window.customCards.length, 1);
assert.equal(globalThis.window.customCards[0].type, "lataamo-card");

// 2. Entity discovery via exact lataamo_key (even with custom renamed entity IDs)
const hassTagged = {
  locale: { language: "fi" },
  calls: [],
  callService(domain, service, data) {
    this.calls.push({ domain, service, data });
  },
  states: {
    "select.autotalli_tila": {
      state: "smart",
      attributes: { lataamo_key: "mode", options: ["off", "pv", "schedule", "smart", "now"] },
    },
    "sensor.autotalli_state": { state: "charging", attributes: { lataamo_key: "control_state" } },
    "binary_sensor.autotalli_plug": { state: "on", attributes: { lataamo_key: "vehicle_connected" } },
    "binary_sensor.autotalli_chg": { state: "on", attributes: { lataamo_key: "charging" } },
    "sensor.autotalli_power": { state: "11000", attributes: { lataamo_key: "ev_power_w" } },
    "sensor.autotalli_amp": { state: "16", attributes: { lataamo_key: "offered_current_a" } },
    "sensor.autotalli_soc": { state: "64", attributes: { lataamo_key: "vehicle_soc_pct" } },
    "number.autotalli_limit": { state: "80", attributes: { lataamo_key: "limit_soc_pct" } },
    "number.autotalli_maxa": { state: "16", attributes: { lataamo_key: "max_current_a", max: 16 } },
    "sensor.autotalli_kwh": { state: "14.2", attributes: { lataamo_key: "session_energy_kwh" } },
    "sensor.autotalli_sol_pct": { state: "38", attributes: { lataamo_key: "session_solar_share_pct" } },
    "sensor.autotalli_cost": {
      state: "0.68",
      attributes: { lataamo_key: "session_cost_eur", unit_of_measurement: "EUR" },
    },
    "sensor.autotalli_price": { state: "4.8", attributes: { lataamo_key: "active_price_c_kwh" } },
    "sensor.autotalli_solar": { state: "3400", attributes: { lataamo_key: "solar_power_w" } },
    "switch.autotalli_plan": { state: "on", attributes: { lataamo_key: "planner_enabled" } },
    "text.autotalli_dep": { state: "07:00", attributes: { lataamo_key: "planner_departure_time" } },
    "number.autotalli_target": { state: "80", attributes: { lataamo_key: "planner_target_value" } },
  },
};

const resolved = resolveLataamoEntities(hassTagged);
assert.equal(resolved.mode, "select.autotalli_tila");
assert.equal(resolved.ev_power_w, "sensor.autotalli_power");
assert.equal(resolved.vehicle_soc_pct, "sensor.autotalli_soc");

// 3. Suffix fallback discovery (MQTT / older integration without lataamo_key)
const hassFallback = {
  locale: { language: "en" },
  states: {
    "select.lataamo_charging_mode": {
      state: "pv",
      attributes: { options: ["off", "pv", "schedule", "smart", "now"] },
    },
    "sensor.lataamo_controller_state": { state: "connected_standby", attributes: {} },
    "sensor.lataamo_ev_charging_power": { state: "0", attributes: {} },
    "sensor.lataamo_active_electricity_price": { state: "12.5", attributes: {} },
    "sensor.lataamo_solar_power": { state: "2100", attributes: {} },
  },
};
const fallbackIds = resolveLataamoEntities(hassFallback);
assert.equal(fallbackIds.mode, "select.lataamo_charging_mode");
assert.equal(fallbackIds.ev_power_w, "sensor.lataamo_ev_charging_power");
assert.equal(fallbackIds.solar_power_w, "sensor.lataamo_solar_power");

// 4. Render Mockup 1 in Finnish (active charging)
const card = new LataamoCard();
card.setConfig(LataamoCard.getStubConfig());
card.hass = hassTagged;
/** Numbers are joined to their units with a no-break space. Tests compare the text with ordinary spaces. */
const plain = (html) => html.replace(/[\u00a0\u202f]/g, " ");
const htmlFi = plain(card.shadowRoot.innerHTML);
// The card writes numbers and names the way the app does.
assert.doesNotMatch(htmlFi.split("</style>").pop(), /\d\.\d+ (kW|€|snt)|\d%[^;"]|Istunto/);
assert.match(htmlFi, /Latauskerta/);
assert.match(htmlFi, /☀ 3,4 kW/);
assert.match(htmlFi, /Ladataan/);
assert.match(htmlFi, /11,0 kW/);
assert.match(htmlFi, /64 %/);
assert.match(htmlFi, /raja 80 %/);
assert.match(htmlFi, /14,2 kWh/);
assert.match(htmlFi, /0,68 €/);
assert.match(htmlFi, /4,8 snt\/kWh/);
assert.match(htmlFi, /38 % osuus/);
assert.match(htmlFi, /07\.00/);
assert.match(htmlFi, /data-mode="smart"[^>]*aria-pressed="true"/);

const primaryModes = html => html.match(/<div class="modes"[^>]*>(.*?)<\/div>/s)?.[1] ?? "";
assert.match(primaryModes(htmlFi), /data-mode="off".*data-mode="smart".*data-mode="pv"[^>]*>Aurinko<.*data-mode="now"/s);
assert.doesNotMatch(htmlFi, /Muut lataustavat/);
const weekly = structuredClone(hassTagged.states);
weekly["select.autotalli_tila"].attributes.lataamo_plan = {
  target_type:"soc", target_value:90, departure_at:"2026-12-29T06:15:00Z",
  estimated_finish_at:"2026-12-29T05:30:00Z", time_zone:"Europe/Helsinki",
  routine:true, routine_changed:true, on_track:true, estimated_cost:1.55, estimated_savings:0.72,
};
const planned = new LataamoCard();
planned.setConfig({});
planned.hass = {...hassTagged, states:weekly};
assert.match(plain(planned.shadowRoot.innerHTML), /90 %.*08[.:]15.*07[.:]30.*1,55.*0,72/s);
assert.doesNotMatch(plain(planned.shadowRoot.innerHTML), /07:00|toggle-plan/);
assert.match(plain(planned.shadowRoot.innerHTML), /Muutettu lähtö/);
for (const [key, state] of [["select.autotalli_tila", "unavailable"], ["binary_sensor.autotalli_plug", "off"],
    ["sensor.autotalli_state", "vehicle_full"], ["sensor.autotalli_power", "0"]]) {
  const blocked = structuredClone(weekly);
  blocked[key].state = state;
  planned.hass = {...hassTagged, states:blocked};
  assert.doesNotMatch(plain(planned.shadowRoot.innerHTML), /Valmis arviolta/);
}
weekly["select.autotalli_tila"].attributes.lataamo_plan.on_track = false;
planned.hass = {...hassTagged, states:weekly};
assert.doesNotMatch(plain(planned.shadowRoot.innerHTML), /Valmis arviolta/);
weekly["select.autotalli_tila"].attributes.lataamo_plan.deadline_warning = true;
planned.hass = {...hassTagged, states:weekly};
assert.match(plain(planned.shadowRoot.innerHTML), /Tavoite voi jäädä saavuttamatta/);
assert.doesNotMatch(plain(planned.shadowRoot.innerHTML), /07[.:]30/);
planned._drawerOpen = true;
planned.hass = {...hassTagged, states:weekly};
assert.match(plain(planned.shadowRoot.innerHTML), /Kertalähtö.*toggle-plan/s);
const guestPlan = weekly["select.autotalli_tila"].attributes.lataamo_plan;
Object.assign(guestPlan, { target_type:"hours", target_value:2.5, guest:true, routine:false, routine_changed:false });
planned.hass = {...hassTagged, states:weekly};
assert.match(plain(planned.shadowRoot.innerHTML), /2,5 h/);
assert.doesNotMatch(plain(planned.shadowRoot.innerHTML), /toggle-plan|data-ctrl="planner_target_value"/);

assert.match(htmlFi, /data-mode="schedule"[^>]*>Ajastus<\/button>/);
assert.doesNotMatch(htmlFi, /min_pv|Min\+PV/i);
card._drawerOpen = true;
card.hass = { ...hassTagged, user: { is_admin: false } };
assert.doesNotMatch(card.shadowRoot.innerHTML, /data-ctrl="max_current_a"/);
assert.match(card.shadowRoot.innerHTML, /data-ctrl="limit_soc_pct"/);
card.hass = { ...hassTagged, user: { is_admin: true } };
assert.match(card.shadowRoot.innerHTML, /data-ctrl="max_current_a"/);
card._drawerOpen = false;
card.hass = hassTagged;

// 5. Mode switch calls HA select.select_option
card._selectMode("pv", resolved.mode);
assert.equal(hassTagged.calls.length, 1);
assert.deepEqual(hassTagged.calls[0], {
  domain: "select",
  service: "select_option",
  data: { entity_id: "select.autotalli_tila", option: "pv" },
});
clearTimeout(card._pendingTimer);

// 6. Compact mode hides metrics & footer
card.setConfig({ title: "Lataamo", compact: true });
assert.match(primaryModes(card.shadowRoot.innerHTML), /data-mode="pv"[^>]*aria-pressed="true"/);
assert.doesNotMatch(card.shadowRoot.innerHTML, /class="metrics"/);
assert.doesNotMatch(card.shadowRoot.innerHTML, /class="footer"/);
assert.equal(card.getCardSize(), 3);

// 7. English rendering on fallback entities
const cardEn = new LataamoCard();
cardEn.setConfig({ title: "Lataamo" });
cardEn.hass = hassFallback;
assert.match(plain(cardEn.shadowRoot.innerHTML), /Standby/);
assert.match(plain(cardEn.shadowRoot.innerHTML), /12\.5 c\/kWh/);
assert.match(plain(cardEn.shadowRoot.innerHTML), /Solar/);

// A card without a language setting follows its own controller, even on an English dashboard.
const englishHA = { ...hassTagged, locale: { language: "en-GB" }, states: structuredClone(hassTagged.states) };
const modeAttrs = englishHA.states[resolved.mode].attributes;
modeAttrs.lataamo_language = "fi";
const localized = new LataamoCard();
localized.setConfig({ title: "Autotalli" });
localized.hass = englishHA;
assert.match(localized.shadowRoot.innerHTML, /Ladataan/);
assert.match(localized.shadowRoot.innerHTML, /aria-label="Lataustila"/);
assert.match(localized.shadowRoot.innerHTML, /Sähkön hinta/);
assert.doesNotMatch(localized.shadowRoot.innerHTML, /Charging mode/);
localized.setConfig({ language: "ha" });
assert.match(localized.shadowRoot.innerHTML, /Electricity price/);
localized.setConfig({ language: "en" });
localized.hass = { ...englishHA, locale: { language: "fi-FI" } };
assert.match(localized.shadowRoot.innerHTML, /Charging mode/);
localized.setConfig({ language: "auto" });
modeAttrs.lataamo_language = "en";
localized.hass = { ...englishHA, locale: { language: "fi-FI" } };
assert.match(localized.shadowRoot.innerHTML, /Electricity price/);
modeAttrs.lataamo_language = "fi";
localized.hass = englishHA;
assert.match(localized.shadowRoot.innerHTML, /Sähkön hinta/);

// Pick the correct controller on dashboards with multiple Lataamo installations.
const secondMode = "select.toinen_tila";
localized.hass = { ...englishHA, states: {
  ...englishHA.states,
  [secondMode]: { state: "smart", attributes: { lataamo_key: "mode", lataamo_language: "en" } },
} };
localized.setConfig({ entities: { mode: secondMode } });
assert.match(localized.shadowRoot.innerHTML, /Electricity price/);
localized.setConfig({ prefix: "autotalli" });
assert.match(localized.shadowRoot.innerHTML, /Sähkön hinta/);
localized.setConfig({});

// Older controllers and MQTT keep the HA fallback and support a per-card language.
localized.hass = { ...hassFallback, locale: { language: "fi-FI" } };
assert.match(localized.shadowRoot.innerHTML, /Valmiustila/);
localized.hass = hassFallback;
assert.match(localized.shadowRoot.innerHTML, /Standby/);
localized.setConfig({ language: "fi" });
assert.match(localized.shadowRoot.innerHTML, /Valmiustila/);

// The editor uses the same language as the card and tracks changes without reopening it.
const Editor = customElements.get("lataamo-card-editor");
const editor = new Editor();
editor.setConfig({ title: "Autotalli" });
editor.hass = englishHA;
assert.match(editor.shadowRoot.innerHTML, /Kortin kieli/);
assert.match(editor.shadowRoot.innerHTML, /<option value="auto" selected/);
modeAttrs.lataamo_language = "en";
editor.hass = englishHA;
assert.match(editor.shadowRoot.innerHTML, /Card language/);
editor.setConfig({ language: "fi" });
assert.match(editor.shadowRoot.innerHTML, /<option value="fi" selected/);
assert.match(editor.shadowRoot.innerHTML, /Otsikko/);

const scheduled = structuredClone(hassTagged.states);
scheduled["select.autotalli_tila"].attributes.lataamo_plan = {has_grid_meter:false};
scheduled["select.autotalli_tila"].state = "schedule";
scheduled["binary_sensor.autotalli_chg"].state = "off";
scheduled["sensor.autotalli_state"].state = "connected_standby";
const timerCard = new LataamoCard();
timerCard.setConfig(LataamoCard.getStubConfig());
timerCard.hass = { ...hassTagged, states: scheduled };
assert.match(timerCard.shadowRoot.innerHTML, /data-mode="schedule"[^>]*aria-pressed="true"/);
assert.match(timerCard.shadowRoot.innerHTML, /Odottaa ajastettua latausaikaa/);
assert.match(timerCard.shadowRoot.innerHTML, /Aurinko tarvitsee verkkomittarin/);
assert.doesNotMatch(timerCard.shadowRoot.innerHTML, /07:00|toggle-plan/);

// An enabled Smart plan must stay hidden even before there is a session cost.
scheduled["sensor.autotalli_kwh"].state = "0";
for (const mode of ["schedule", "pv"]) {
  scheduled["select.autotalli_tila"].state = mode;
  const idle = new LataamoCard();
  idle.setConfig(LataamoCard.getStubConfig());
  idle.hass = { ...hassTagged, states: scheduled };
  assert.doesNotMatch(idle.shadowRoot.innerHTML, /07:00|toggle-plan/);
}
scheduled["select.autotalli_tila"].state = "schedule";
scheduled["select.autotalli_temp"] = {state: "cancel", attributes: {lataamo_key: "temporary"}};
timerCard.hass = { ...hassTagged, states: structuredClone(scheduled) };
assert.match(timerCard.shadowRoot.innerHTML, /data-quick="charge_30"/);
scheduled["select.autotalli_temp"].state = "pause_30";
timerCard.hass = { ...hassTagged, states: structuredClone(scheduled) };
assert.match(timerCard.shadowRoot.innerHTML, /Tauko 30 min · Peruuta/);
scheduled["select.autotalli_temp"].state = "cancel";
scheduled["lock.autotalli_access"] = {
  state: "locked", attributes: {lataamo_key: "charging_access", connection_id: "cable"},
};
timerCard.hass = { ...hassTagged, states: structuredClone(scheduled) };
assert.match(timerCard.shadowRoot.innerHTML, /Salli lataus/);
assert.doesNotMatch(timerCard.shadowRoot.innerHTML, /data-quick="charge_30"/);

// The battery level can be entered when the car reports none or an old one.
const manual = structuredClone(hassTagged.states);
manual["sensor.autotalli_soc"].state = "unknown";
manual["number.autotalli_level"] = { state: "unknown", attributes: { lataamo_key: "battery_level_pct" } };
const manualPlan = manual["select.autotalli_tila"].attributes.lataamo_plan = {
  target_type: "soc", target_value: 80, departure_at: "2026-12-29T06:15:00Z", battery_source: "assumed",
};
const levelCard = (change = () => {}, config = {}, prepare = () => {}) => {
  const states = structuredClone(manual);
  change(states, states["select.autotalli_tila"].attributes.lataamo_plan);
  const el = new LataamoCard();
  el.setConfig(config);
  prepare(el);
  el.hass = { ...hassTagged, states };
  return plain(el.shadowRoot.innerHTML);
};
const field = /data-ctrl="battery_level_pct"/;
assert.match(levelCard(), field);
assert.match(levelCard(), /Akun varaus nyt.*akku oletetaan tyhjäksi/s);
assert.doesNotMatch(levelCard(), /soc-fill"/);
const enteredLevel = levelCard((states, plan) => {
  states["number.autotalli_level"].state = "47.3";
  plan.battery_source = "entered";
});
assert.match(enteredLevel, /≈47 %.*width:47\.3%.*syötetyn varauksen/s);
assert.doesNotMatch(enteredLevel, /raja 80 %|class="soc-limit-tick"/);
const old = (states, plan) => {
  states["sensor.autotalli_soc"].state = states["number.autotalli_level"].state = "62";
  plan.battery_source = "outdated";
};
assert.match(levelCard(old), /62 %.*raja 80 %.*ei ole muuttunut.*Korjaa/s);
assert.doesNotMatch(levelCard(old), field);
assert.match(levelCard(old, {}, (el) => { el._levelOpen = true; }), field);
for (const hide of [
  (states) => { states["number.autotalli_level"].state = "unavailable"; },
  (states) => { delete states["number.autotalli_level"]; },  // Older integration
  (states, plan) => { plan.target_type = "kwh"; },
  (states, plan) => { delete plan.departure_at; },
]) assert.doesNotMatch(levelCard(hide), field);
assert.doesNotMatch(levelCard(undefined, { compact: true }), field);
assert.match(levelCard((states) => { delete states["select.autotalli_tila"].attributes.lataamo_plan; }), field);

// English uses its own notation for the same values.
const english = structuredClone(hassTagged.states);
english["select.autotalli_tila"].attributes.lataamo_plan = { target_type: "kwh", target_value: 12.5,
  departure_at: "2026-12-29T06:15:00Z", estimated_cost: 1.56, estimated_savings: 0.4 };
const cardGb = new LataamoCard();
cardGb.setConfig({ language: "en" });
cardGb.hass = { ...hassTagged, states: english };
const htmlEn = plain(cardGb.shadowRoot.innerHTML);
for (const text of ["64%", "limit 80%", "14.2 kWh", "€0.68", "4.8 c/kWh", "38% share", "12.5 kWh", "€1.56", "€0.40"]) assert(htmlEn.includes(text), text);

// The ready-made car name is shown in Finnish, but Home Assistant still gets the original option.
const renamed = structuredClone(hassTagged.states);
renamed["select.autotalli_auto"] = { state: "My EV", attributes: { lataamo_key: "active_vehicle", options: ["My EV", "My EV 2"] } };
const carCard = (language, state = "My EV") => {
  const el = new LataamoCard();
  el.setConfig({ language });
  el._drawerOpen = true;
  renamed["select.autotalli_auto"].state = state;
  el.hass = { ...hassTagged, states: renamed };
  return el.shadowRoot.innerHTML;
};
assert.match(carCard("fi"), /vehicle-pill">Oma auto<.*<option value="My EV" selected>Oma auto<.*<option value="My EV 2" >My EV 2</s);
assert.match(carCard("fi"), /type="time" value="07:00"/); // The browser's own field needs a colon.
assert.match(carCard("fi", "My EV 2"), /vehicle-pill">My EV 2</);
assert.match(carCard("en"), /vehicle-pill">My EV</);
console.log("lataamo-card tests OK");
