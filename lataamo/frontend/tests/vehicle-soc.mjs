import assert from "node:assert/strict";
import { createElement } from "react";
import { plain, renderToStaticMarkup } from "./helpers/render.mjs";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { VehicleSocBar } = await server.ssrLoadModule("/src/components/VehicleSocBar.tsx");
  const { WallReadings } = await server.ssrLoadModule("/src/components/ChargeOverview.tsx");
  const snapshot = {
    timestamp: "2026-12-29T10:11:00Z",
    active_vehicle: { capacity_kwh: 77 },
    charger: { power_w: 11000 },
    telemetry: {
      vehicle_soc_pct: 17, vehicle_soc_estimated_pct: 19.34, vehicle_soc_updated_at: "2026-12-29T10:00:00Z",
    },
  };
  const render = (component) => renderToStaticMarkup(createElement(component, { snapshot, settings: null }));
  assert.match(render(VehicleSocBar), /19\.3.*estimate.*17.*11 min ago/i);
  assert.match(render(WallReadings), /≈19\.3%/);
  snapshot.telemetry.vehicle_soc_estimated_pct = null;
  assert.doesNotMatch(render(VehicleSocBar), /estimated|19\.3/i);
  assert.match(render(WallReadings), /17%/);

  const { PlanPanel } = await server.ssrLoadModule("/src/components/PlanPanel.tsx");
  const panel = (telemetry, { plugged = true, ...plan } = {}) => renderToStaticMarkup(
    createElement(PlanPanel, { onOpenPlanModal() {}, onUpdated() {}, snapshot: {
      timestamp: "2026-12-29T10:11:00Z", mode: "smart", schedule_change: "", active_vehicle: { capacity_kwh: 77 },
      charger: { vehicle_plugged: plugged }, telemetry,
      plan: { generated_at: "2026-12-29T10:11:00Z", departure_at: "2026-12-30T05:00:00Z", target_type: "soc", target_value: 80,
        amps_by_slot: {}, energy_by_slot: {}, grid_kwh: 0, expected_solar_kwh: 0, strategy: "cheapest", ...plan },
    } }));
  const assumed = { vehicle_soc_pct: null, vehicle_soc_source: "assumed", vehicle_soc_assumed_pct: 12 };
  assert.match(panel(assumed), /<strong[^>]*>80%.*Battery level now.*value="".*empty 77 kWh battery/);
  assert.doesNotMatch(panel(assumed), /12%|cannot reach/);
  assert.match(panel(assumed, { deadline_warning: true, shortfall_kwh: 9 }), /An empty battery cannot reach the target/);
  assert.match(panel(assumed, { plugged: false }), /enter the level once the car is plugged in/);
  assert.doesNotMatch(panel(assumed, { plugged: false }), /<input/);
  assert.doesNotMatch(panel(assumed, { target_type: "kwh", target_value: 20 }), /<input/);
  assert.doesNotMatch(panel({ vehicle_soc_pct: 17 }), /<input/);
  const entered = { vehicle_soc_pct: null, vehicle_soc_source: "entered", vehicle_soc_base_pct: 40, vehicle_soc_estimated_pct: 45.23 };
  assert.match(panel(entered), /≈45\.2% → 80%.*value="40".*Entered 40%, now an estimated 45\.2%/);
  assert.match(panel({ ...entered, vehicle_soc_base_pct: 45.5 }), /value="45\.5"/);
  assert.match(panel({ ...entered, vehicle_soc_source: "last" }), /value="".*last reading was 40%/);
  assert.match(panel({ ...entered, vehicle_soc_overridden_pct: 62 }), /old reading was 62%.*Clear the field/);
  const outdated = { vehicle_soc_pct: 62, vehicle_soc_source: "outdated", vehicle_soc_base_pct: 62, vehicle_soc_updated_at: "2026-12-29T07:11:00Z" };
  assert.match(panel(outdated), /62% → 80%.*reading of 62% is 3 h old.*Correct<\/button>/);
  assert.doesNotMatch(panel(outdated), /<input/);
  assert.doesNotMatch(panel(outdated, { plugged: false }), /Correct<\/button>/);
  // The percentage limit needs the car's own reading, so the energy limit stays in use.
  snapshot.telemetry = entered;
  assert.match(render(VehicleSocBar), /Energy limit/);

  const { describeEvent } = await server.ssrLoadModule("/src/i18n/events.ts");
  const event = (metadata) => plain(describeEvent({ event_type: "battery_entered", metadata, reason: "" }, true, "fi-FI").text);
  assert.equal(event({ soc: 45 }), "Syötetty 45 %");
  assert.match(event({ soc: null }), /tyhjä akku/);
  assert.match(event({ soc: 45, old_reading: 62 }), /Syötetty 45 %. Auton vanha lukema oli 62 %/);
  assert.match(event({ soc: null, old_reading: 62 }), /62 % on taas käytössä/);

  const { HaConnection } = await server.ssrLoadModule("/src/components/settings/ConnectionsSection.tsx");
  const connection = (notify_service) => renderToStaticMarkup(createElement(HaConnection, {
    form: { ha_supervisor_managed: true, home_assistant: { enabled: true, notify_deadline: false, notify_service }, battery: {} },
    patch() {}, entities: [], wizard: false, snapshot: null, onTested() {},
  }));
  assert.match(connection(""), /No phone notifications/);
  assert.doesNotMatch(connection(""), /Send a test notification/);
  // The saved phone stays selected even before Home Assistant answers.
  assert.match(connection("notify.mobile_app_my_phone"), /selected="">my phone<.*Send a test notification/);
} finally {
  await server.close();
}
