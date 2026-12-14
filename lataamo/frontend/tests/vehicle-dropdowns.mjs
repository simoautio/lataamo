import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false } });
try {
  const { VehicleFields, newVehicle } = await server.ssrLoadModule("/src/components/settings/VehicleSection.tsx");
  const vehicle = { ...newVehicle("Cupra"), soc_entity: "sensor.saved" };
  const sensors = [
    ["binary_sensor.cable", "binary_sensor"],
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
      const fields = html.match(/<select id=[\s\S]*?<\/select>/g) ?? [];
      assert.equal(fields.length, 5);
      assert.match(fields[1], /value="sensor\.saved" selected/);
      entities.forEach(({ entity_id }, i) => assert.ok(fields[i].includes(`value="${entity_id}"`), entity_id));
    }
  }
} finally {
  await server.close();
}
