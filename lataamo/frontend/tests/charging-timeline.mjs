import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false } });
try {
  const { ChargingTimeline } = await server.ssrLoadModule("/src/components/ChargingTimeline.tsx");
  const plan = {
    generated_at: "2026-12-15T21:10:00Z",
    departure_at: "2026-12-15T22:10:00Z",
    energy_by_slot: {
      "2026-12-15T22:00:00Z": 1,
      "2026-12-15T21:15:00Z": 2,
      "2026-12-15T21:00:00Z": 0.5,
    },
    estimated_cost: 0.42,
    awaiting_tomorrow_prices: true,
  };
  const render = (overrides = {}, smart = true) => renderToStaticMarkup(
    createElement(ChargingTimeline, { plan: { ...plan, ...overrides }, smart, timeZone: "Europe/Helsinki" })
  );
  const html = render();
  assert.equal(html.match(/<li /g).length, 2);
  assert.match(html, /Now – Tue,? 23:30.*2\.5 kWh.*Wed,? 00:00 – Wed,? 00:10.*1\.0 kWh/);
  const { LoadpointCard } = await server.ssrLoadModule("/src/components/LoadpointCard.tsx");
  const card = (plugged) => renderToStaticMarkup(createElement(LoadpointCard, {
    settings: null,
    snapshot: {
      mode: "smart", active_vehicle: { id: "guest" }, telemetry: { vehicle_soc_pct: null },
      charger: { vehicle_plugged: plugged, status: "Connected", power_w: 0 },
      plan: { ...plan, target_type: "hours", target_value: 1, grid_kwh: 3, expected_solar_kwh: 0.5 },
    },
  }));
  const guest = card(true);
  assert.match(guest, /Charging schedule/);
  assert.match(guest, /1 h/);
  assert.equal(guest.match(/€0\.42/g).length, 1);
  assert.match(guest, /Some prices are estimates/);
  assert.doesNotMatch(card(false), /Charging schedule/);
  assert.doesNotMatch(html, /Preview only/);
  assert.match(render({}, false), /Preview only/);
  assert.match(render({ energy_by_slot: {} }), /Target reached/);
  const warning = render({ energy_by_slot: {}, deadline_warning: true, message: "SoC unavailable" });
  assert.match(warning, /SoC unavailable/);
  assert.doesNotMatch(warning, /Target reached|€/);
} finally {
  await server.close();
}
