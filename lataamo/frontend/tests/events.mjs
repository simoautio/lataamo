import assert from "node:assert/strict";
import { createElement } from "react";
import { createServer } from "vite";
import { plain, renderToStaticMarkup } from "./helpers/render.mjs";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const load = (path) => server.ssrLoadModule(path);
  const { describeEvent } = await load("/src/i18n/events.ts");
  const { reasonNames, stateNames } = await load("/src/i18n/reasons.ts");
  const { settingChanges } = await load("/src/i18n/settingNames.ts");
  const { SessionEvents } = await load("/src/components/SessionCharts.tsx");
  const event = (event_type, extra = {}) => ({ id: 1, timestamp: "2026-12-30T04:00:00Z", event_type, from_state: "", to_state: "", reason: "", metadata: {}, ...extra });
  const say = (fi, ...args) => {
    const { label, text } = describeEvent(event(...args), fi, fi ? "fi-FI" : "en-GB", "Europe/Helsinki");
    return [label, plain(text)];
  };
  const state = (to_state, reason_code) => ["state_change", { to_state, reason: "Mode is Off: standby", metadata: reason_code ? { reason_code } : {} }];

  // A change of state tells what the charger does and why, from the stored code.
  assert.deepEqual(say(true, ...state("charging", "charging_now")), ["Ladataan", "Heti-tila"]);
  assert.deepEqual(say(false, ...state("charging", "charging_now")), ["Charging", "Now mode"]);
  assert.deepEqual(say(true, ...state("connected_standby", "mode_off")), ["Odottaa", "Lataus on pois päältä"]);
  // Nothing is made up for an unknown code or an old event without one.
  assert.deepEqual(say(true, ...state("connected_standby", "something_new")), ["Odottaa", ""]);
  assert.deepEqual(say(true, ...state("vehicle_full")), ["Valmis", ""]);
  // Waiting for the charger's status does not mean that the car is unplugged.
  assert.equal(say(true, ...state("idle", "charger_status_unknown"))[0], "Odottaa");
  assert.equal(say(true, ...state("idle", "unplugged"))[0], "Auto irti");

  const changes = (text, fi = true) => settingChanges(text, fi).map(plain);
  assert.deepEqual(changes("smart.active_mode: off → smart"), ["Lataustila: Pois → Älykäs"]);
  assert.deepEqual(changes("smart.active_mode: off → smart", false), ["Charging mode: Off → Smart"]);
  assert.deepEqual(changes("vehicles[x].limit_soc_pct: 80 → 90"), ["Latausraja: 80 % → 90 %"]);
  assert.deepEqual(changes("tariff.supplier_margin_c: 0.45 → 0.5"), ["Ostomarginaali: 0,45 snt/kWh → 0,5 snt/kWh"]);
  assert.deepEqual(changes("smart.require_approval: false → true"), ["Latauslupa: pois → päällä"]);
  assert.deepEqual(changes("smart.limit_energy_kwh: 0.0 → 12.5"), ["Latauskerran energiaraja: ei rajaa → 12,5 kWh"]);
  assert.deepEqual(changes("smart.planner_departure_time: 07:00 → 08:15"), ["Kertalähdön aika: 07.00 → 08.15"]);
  // A one-time departure is stored as an exact moment.
  assert.deepEqual(settingChanges("smart.planner_departure_time: 07:00 → 2027-01-02T05:00:00+00:00", true, "Europe/Helsinki").map(plain),
    ["Kertalähdön aika: 07.00 → 2.1. klo 07.00"]);
  assert.deepEqual(say(false, "settings_changed", { reason: "Settings changed: smart.planner_departure_time: 2027-01-02T05:00:00+00:00 → 07:00" }),
    ["Settings changed", "One-time departure time: 2 Jan, 07:00 → 07:00"]);
  assert.deepEqual(changes("smart.missing_price_policy: balanced → forecast"), ["Puuttuvien hintojen käsittely: Tasapainoinen → Suosi hintaennustetta"]);
  // Secrets, sensor names and lists only tell that they changed.
  assert.deepEqual(changes("home_assistant.token: (hidden) → (hidden)"), ["Käyttöoikeustunnus muutettiin"]);
  assert.deepEqual(changes("home_assistant.solar_power_entity: sensor.old_one → sensor.new_one"), ["Aurinkotuoton anturi muutettiin"]);
  assert.deepEqual(changes('smart.schedule: [] → [{"weekdays": [0], "start": "22:00", "end": "06:00"}]'), ["Viikkoajastus muutettiin"]);
  // Related rows are told once.
  assert.deepEqual(changes("smart.repeating_plans[a].active: (none) → true; smart.repeating_plans[a].departure_time: (none) → 07:00"), ["Latausrutiinit muutettiin"]);
  assert.deepEqual(changes("vehicles[b].name: (none) → Leaf; vehicles[b].capacity_kwh: (none) → 40.0"), ["Auto lisättiin: Leaf"]);
  assert.deepEqual(changes("vehicles[b].name: Leaf → (none); vehicles[b].capacity_kwh: 40.0 → (none)"), ["Auto poistettiin: Leaf"]);
  assert.deepEqual(changes("a.b: 1 → 2; smart.active_mode: pv → now; c.d_e: 1 → 2"), ["Lataustila: Aurinko → Heti", "Muita asetuksia muutettiin"]);
  // A name may contain separators, and a long list is cut in the middle of a value.
  assert.deepEqual(changes("vehicles[x].name: A; B → C → D; vehicles[x].limit_soc_pct: 80 → 90").at(-1), "Latausraja: 80 % → 90 %");
  const cut = ("vehicles[x].limit_soc_pct: 80 → 90; " + "a.b: 1 → 2; ".repeat(300)).slice(0, 1990) + "; tariff.supplier_margin_c: 0.45 → 0.5";
  assert.deepEqual(changes(cut.slice(0, 2000)), ["Latausraja: 80 % → 90 %", "Muita asetuksia muutettiin"]);
  assert.deepEqual(changes(""), ["Muita asetuksia muutettiin"]);

  assert.deepEqual(say(true, "settings_changed", { reason: "Settings changed: smart.active_mode: off → smart; site.theme: dark → light" }),
    ["Asetuksia muutettiin", "Lataustila: Pois → Älykäs. Oletusteema: Tumma → Vaalea"]);
  assert.deepEqual(say(true, "charging_access", { to_state: "approved" }), ["Lukitus", "Lataus sallittiin tälle kytkennälle"]);
  assert.deepEqual(say(false, "charging_access", { to_state: "pending" }), ["Charging access", "Waiting for charging approval"]);
  assert.equal(describeEvent(event("not_known"), true, "fi-FI"), null);

  // No English and no names from the code.
  const all = [
    ...Object.keys(reasonNames).flatMap((code) => Object.keys(stateNames).map((to) => state(to, code))),
    ...["open", "locked", "pending", "approved"].map((to_state) => ["charging_access", { to_state }]),
    ["alert_opened", { metadata: { alert_code: "sensor_stale" } }], ["tag_rejected"], ["battery_asked"], ["started", { reason: "Lataamo 0.38.0 started" }],
  ];
  for (const args of all) {
    const finnish = say(true, ...args).join(" ");
    assert.doesNotMatch(finnish, /_|\bMode\b|standby|undefined|null/, finnish);
    assert.doesNotMatch(say(false, ...args).join(" "), /_|undefined|null|[äö]/);
  }
  for (const [name, text] of Object.entries({ ...reasonNames, ...stateNames })) assert(text.fi && text.en, name);

  // The curves of a session already show the changes of state.
  const rows = renderToStaticMarkup(createElement(SessionEvents, { events: [event(...state("charging", "charging_now")), event("battery_asked")] }));
  assert.equal(rows.match(/<li /g).length, 1);
} finally {
  await server.close();
}
