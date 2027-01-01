import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "./helpers/render.mjs";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { chargerIssue, validStationId } = await server.ssrLoadModule("/src/components/settings/chargerSetup.ts");
  const { OcppConnect, validChargerHost } = await server.ssrLoadModule("/src/components/settings/OcppSettings.tsx");
  const { ChargerSection } = await server.ssrLoadModule("/src/components/settings/ChargerSection.tsx");
  const render = (component, props) => renderToStaticMarkup(createElement(component, props));
  for (const id of ["", ".", "..", "garage/ev", "a b", "a".repeat(129)]) assert.equal(validStationId(id), false);
  for (const host of ["", "localhost", "127.0.0.1", "[::1]", "https://host", "host/ev", "host:80"]) {
    assert.equal(validChargerHost(host), false, host);
  }
  const charger = { driver: "ocpp", min_current_a: 6, max_current_a: 16, ocpp_charge_point_id: "garage-1" };
  const form = { charger, site: {}, smart: {}, home_assistant: {enabled: false} };
  const url = render(OcppConnect, {
    charger, lanHost: "station.local",
    diag: { secure: true, listening: true, connected: true, charge_point_id: "old", port: 9090 },
  });
  assert.match(url, /wss:\/\/station.local:9090\/garage-1<\/code>/);
  assert.match(url, /wss:\/\/station.local:9090<\/code>/);
  assert.doesNotMatch(url, /✓ Connected/);
  assert.match(render(OcppConnect, { charger, lanHost: "fd00::2" }), /ws:\/\/\[fd00::2\]:8887/);
  assert.doesNotMatch(render(OcppConnect, { charger, lanHost: "localhost" }), /<code>/);
  assert.equal(chargerIssue(form), null);
  charger.ocpp_charge_point_id = "";
  assert.equal(chargerIssue(form), "stationId");
  charger.driver = "ha_entity";
  assert.equal(chargerIssue(form), "haDisabled");
  form.home_assistant.enabled = true;
  assert.equal(chargerIssue(form), "haMissing");
  Object.assign(charger, { ha_current_entity: "sensor.amps", ha_switch_entity: "switch.enabled" });
  assert.equal(chargerIssue(form), "haMissing");
  charger.ha_current_entity = "number.amps";
  assert.equal(chargerIssue(form), "haDirection");
  charger.ha_switch_inverted = false;
  assert.equal(chargerIssue(form, [{ entity_id: "number.amps", unit: "%" }]), "haAmps");
  assert.equal(chargerIssue(form), null);
  const props = { form, wizard: true, entities: [], snapshot: null };
  assert.match(render(ChargerSection, props), /Pause\/resume switch/);
  assert.match(render(ChargerSection, props), /V2C/);
  charger.ha_switch_entity = "select.force_state";
  assert.equal(chargerIssue(form), "haOptions");
  Object.assign(charger, { ha_enable_option: "charge", ha_pause_option: "charge" });
  assert.equal(chargerIssue(form), "haOptions");
  charger.ha_pause_option = "dont_charge";
  assert.equal(chargerIssue(form), null);
  const entities = [{ entity_id: "select.force_state", categories: ["select"], state: "charge", friendly_name: "Force state", options: ["neutral", "charge", "dont_charge"] }];
  assert.match(render(ChargerSection, { ...props, entities }), /neutral/);
  assert.equal(chargerIssue(form, [{ ...entities[0], options: ["neutral", "charge"] }]), "haOptions");
  form.smart.shadow_mode = true;
  assert.equal(chargerIssue(form), "shadowMissing");
  charger.ha_status_entity = "binary_sensor.ev_cable";
  assert.equal(chargerIssue(form), null);
  const shadow = render(ChargerSection, props);
  assert.match(shadow, /binary_sensor.ev_cable/);
  assert.doesNotMatch(shadow, /Pause\/resume switch|Max current number/);
} finally {
  await server.close();
}
