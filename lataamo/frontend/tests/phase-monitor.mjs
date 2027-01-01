import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "./helpers/render.mjs";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { chargeHeading, PhaseStatus } = await server.ssrLoadModule("/src/components/ChargeOverview.tsx");
  const { GridSection } = await server.ssrLoadModule("/src/components/settings/GridSection.tsx");
  const form = { charger: {driver:"ocpp"}, smart: {shadow_mode:false}, site:{}, control:{}, home_assistant:{grid_power_entity:""} };
  const panel = renderToStaticMarkup(createElement(GridSection, {form, entities:[], patch:()=>{}}));
  assert.match(panel, /L1.*L2.*L3.*limit per phase/s);
  assert.doesNotMatch(panel, /status_description/);
  const snapshot = {
    control_state: "charging", target_current_a: 13,
    charger: { power_w: 0, status: "SuspendedEVSE", measured_current_a: 0, acknowledged_current_a: 13 },
    telemetry: { grid_currents_a: [10,23,11] },
    load_management: { phase: 2, limit_a: 25, headroom_a: 2, waiting: true },
  };
  assert.match(chargeHeading(snapshot,true), /Odottaa/);
  const render = () => renderToStaticMarkup(createElement(PhaseStatus, {snapshot,fi:true}));
  assert.match(render(), /13 A.*0 A.*L2.*23.*25 A.*kuormanhallinta/i);
  snapshot.load_management = { source:"ocpp", reason:"power_boost", waiting:true };
  assert.match(render(), /OCPP.*Power Boost/);
  assert.doesNotMatch(render(), /L2/);
  snapshot.load_management = null;
  snapshot.charger.reported_offer_a = 0;
  assert.match(render(), /Tarjottu 0 A/);
  assert.doesNotMatch(render(), /kuormanhallinta/i);
  assert.doesNotMatch(chargeHeading(snapshot,true), /Käynnistyy/);
} finally {
  await server.close();
}
