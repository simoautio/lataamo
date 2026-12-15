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
  const { PlanPanel } = await server.ssrLoadModule("/src/components/PlanPanel.tsx");
  const panel = (plugged, withPlan = true) => renderToStaticMarkup(createElement(PlanPanel, {
    timeZone: "Europe/Helsinki",
    onOpenPlanModal: () => {},
    snapshot: {
      mode: "smart", schedule_change: "", shadow_mode: false,
      charger: { vehicle_plugged: plugged },
      plan: withPlan
        ? { ...plan, target_type: "hours", target_value: 1, grid_kwh: 3, expected_solar_kwh: 0.5 }
        : null,
    },
  }));
  const guest = panel(true);
  assert.match(guest, /Charging schedule/);
  assert.equal(guest.match(/€0\.42/g).length, 1);
  assert.match(guest, /Some prices are estimates/);
  assert.doesNotMatch(panel(false), /Charging schedule/);
  assert.match(panel(false), /€0\.42/);
  assert.match(panel(true, false), /No plan/);
  assert.doesNotMatch(html, /Preview only/);
  assert.match(render({}, false), /Preview only/);
  assert.match(render({ energy_by_slot: {} }), /Target reached/);
  const warning = render({ energy_by_slot: {}, deadline_warning: true, message: "SoC unavailable" });
  assert.match(warning, /SoC unavailable/);
  assert.doesNotMatch(warning, /Target reached|€/);
} finally {
  await server.close();
}
