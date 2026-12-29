import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { VehicleFields, newVehicle } = await server.ssrLoadModule("/src/components/settings/VehicleSection.tsx");
  const vehicle = { ...newVehicle("Cupra"), soc_entity: "sensor.saved" };
  assert.equal(vehicle.adaptive_charging, false);
  assert.equal(vehicle.predict_charging_power, false);
  assert.equal(vehicle.learn_max_current, false);
  const learning = renderToStaticMarkup(createElement(VehicleFields, {
    vehicle: { ...vehicle, predict_charging_power: true }, entities: [], onChange() {},
  }));
  assert.match(learning, /does not affect scheduling/);
  assert.match(learning, /Automatic optimization.*Partially enabled/);
  const automatic = renderToStaticMarkup(createElement(VehicleFields, {
    vehicle: { ...vehicle, learn_max_current: true, capacity_kwh:60, planning_power_kw:6 },
    snapshot:{active_vehicle:vehicle, current_estimate:{peak_kw:7.5,history:[]}},
    efficiency:0.9, supply:{voltage:230, phases:3, maxCurrent:13}, entities:[], onChange(){},
  }));
  assert.match(automatic, /7.5 kW.*Manual.*6 kW.*20–80%.*6 h 40 min/);
  const singlePhase = renderToStaticMarkup(createElement(VehicleFields, {
    vehicle: { ...vehicle, capacity_kwh:60, planning_power_kw:11 },
    efficiency:0.9, supply:{voltage:230, phases:1, maxCurrent:16}, entities:[], onChange(){},
  }));
  assert.match(singlePhase, /20–80%.*10 h 52 min/);
  const sensors = [
    ["sensor.battery", "battery_soc"],
    ["number.target", "vehicle_target_soc"],
    ["sensor.range", "distance"],
    ["sensor.odometer", "distance"],
  ];
  const available = sensors.map(([entity_id, category]) => ({
    entity_id, friendly_name: entity_id, categories: [category], state: "1", unit: "",
  }));
  for (const wizard of [true, false]) {
    for (const entities of [[], available]) {
      const html = renderToStaticMarkup(createElement(VehicleFields, { vehicle, wizard, entities, onChange() {} }));
      assert.equal(html.includes("Learn charging efficiency"), !wizard);
      assert.equal(html.includes("Learn maximum charging current"), !wizard);
      assert.equal(html.includes("Predict charging power"), !wizard);
      assert.doesNotMatch(html, /Use learned power for scheduling/);
      const fields = html.match(/<select id=[\s\S]*?<\/select>/g) ?? [];
      assert.equal(fields.length, 4);
      assert.match(fields[0], /value="sensor\.saved" selected/);
      entities.forEach(({ entity_id }, i) => assert.ok(fields[i].includes(`value="${entity_id}"`), entity_id));
    }
  }
} finally {
  await server.close();
}
