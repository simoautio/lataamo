import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
} finally {
  await server.close();
}
