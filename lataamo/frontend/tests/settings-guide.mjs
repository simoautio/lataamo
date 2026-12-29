import assert from "node:assert/strict";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { setupSteps, setupRows, settingsIssue, matchesSection, validZone } =
    await server.ssrLoadModule("/src/components/settings/guide.ts");
  const { translations } = await server.ssrLoadModule("/src/i18n/translations.ts");
  const { fi, en } = translations;
  assert.deepEqual(setupSteps(false), ["welcome", "charger", "price", "vehicle", "done"]);
  assert.deepEqual(setupSteps(true), ["welcome", "charger", "grid", "price", "solar", "vehicle", "done"]);
  assert(validZone("Europe/Helsinki"));
  assert(!validZone("Helsinki/Unknown"));
  assert(matchesSection("charger", "  GO-E  ", fi));
  assert(matchesSection("grid", "Power Boost", fi));
  assert(matchesSection("grid", "phase currents", en));
  assert(matchesSection("price", "siirto", fi));
  assert(matchesSection("price", "puuttuvien hintojen", fi));
  assert(matchesSection("price", "forecast prices", en));
  assert(matchesSection("connections", "home assistant", en));
  assert(matchesSection("general", "vaalea", fi));
  assert(matchesSection("general", "dark mode", en));
  assert(!matchesSection("general", "MQTT", en));

  const saved = {
    charger: {driver:"mock", min_current_a:6, max_current_a:16},
    home_assistant: {enabled:false, grid_meter_mode:"net", grid_power_entity:""},
    tariff: {price_source:"nordpool", nordpool_area:"FI"},
    smart:{shadow_mode:false}, site:{timezone:"Europe/Helsinki"}, vehicles:[], battery:{enabled:false},
  };
  const { fieldResults } = await server.ssrLoadModule("/src/components/settings/guide.ts");
  const car = { ...saved, vehicles:[{ id: "car" }] };
  assert.deepEqual(fieldResults(car, "maksimivirta", fi).map(f => f.tab), ["charger", "vehicles"]);
  assert.deepEqual(fieldResults(car, "max current", en).slice(0, 2).map(f => f.tab), ["charger", "vehicles"]);
  assert.equal(fieldResults(car, "suunnitteluteho", fi)[0].label, fi.fields.vehiclePlanningPower.label);
  assert.equal(fieldResults(car, "optimointi", fi)[0].label, "Automaattinen optimointi");
  assert.equal(fieldResults(car, "learn charging efficiency", en)[0].tab, "vehicles");
  const ocpp = { ...car, charger: { ...car.charger, driver:"ocpp" } };
  assert.equal(fieldResults(ocpp, "L1", fi)[0].label, "L1 · Verkkovirta");
  assert.equal(fieldResults(ocpp, en.fields.solarPowerUnit.label, en)[0].tab, "solar");
  assert.equal(fieldResults(ocpp, en.fields.fallbackNightPrice.label, en)[0].tab, "price");
  const draft = structuredClone(saved);
  const phases = structuredClone(saved);
  phases.home_assistant.grid_phase_limit_a = 25;
  assert.equal(settingsIssue(phases, saved, [], fi).tab, "grid");
  Object.assign(phases.home_assistant, {phase_l1_current_entity:"sensor.a", phase_l2_current_entity:"sensor.b", phase_l3_current_entity:"sensor.c"});
  assert.equal(settingsIssue(phases, saved, [], fi), null);
  assert.equal(settingsIssue(draft, saved, [], fi), null);
  draft.site.timezone = "Bad/Zone";
  assert.equal(settingsIssue(draft, saved, [], fi).tab, "general");
  draft.site.timezone = "UTC";
  draft.tariff.price_source = "home_assistant";
  assert.equal(settingsIssue(draft, saved, [], fi).tab, "price");
  draft.home_assistant.enabled = true;
  draft.home_assistant.price_entity = "sensor.price";
  draft.home_assistant.grid_meter_mode = "split";
  draft.home_assistant.grid_import_entity = draft.home_assistant.grid_export_entity = "sensor.grid";
  assert.equal(settingsIssue(draft, saved, [], fi).tab, "grid");
  draft.home_assistant.grid_export_entity = "sensor.export";
  assert.equal(settingsIssue(draft, saved, [], fi), null);
  draft.charger.driver = "ocpp";
  draft.charger.ocpp_charge_point_id = "station";
  const get = (snapshot, key) => setupRows(draft, snapshot, [], en).find(r=>r.key===key);
  assert.equal(get(null,"charger").status,"warn");
  assert.equal(get(null,"grid").status,"warn");
  assert.equal(get(null,"price").status,"warn");
  assert.equal(get({telemetry:{ha_connected:true}},"grid").status,"ok");
  assert.equal(get({ocpp_diagnostics:{connected:true,charge_point_id:"other"}},"charger").status,"warn");
  assert.equal(get({ocpp_diagnostics:{connected:true,charge_point_id:"station"}},"charger").status,"ok");
  Object.assign(draft.charger, {driver:"ha_entity", ha_switch_entity:"switch.charge", ha_switch_inverted:false,
    ha_current_entity:"number.amps", ha_status_entity:"binary_sensor.cable"});
  const live = {telemetry:{ha_connected:true}, charger:{protocol_version:"ha_entity", connected:true}};
  const controls = [{entity_id:"number.amps", state:"16"}, {entity_id:"switch.charge", state:"unavailable"}];
  assert.equal(setupRows(draft, live, controls, fi).find(r=>r.key==="charger").status, "warn");
  controls[1].state="off";
  assert.equal(setupRows(draft, live, controls, fi).find(r=>r.key==="charger").status, "ok");
  assert.equal(setupRows(saved,null,[],fi).find(r=>r.key==="grid").status,"unused");
} finally {
  await server.close();
}
