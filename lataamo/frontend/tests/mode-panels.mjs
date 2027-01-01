import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "./helpers/render.mjs";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { cheapestHour, SchedulePanel, SolarPanel } = await server.ssrLoadModule("/src/components/ModePanels.tsx");
  const now = Date.parse("2026-06-01T10:00:00Z");
  const slot = n => new Date(now + 900000 * n).toISOString();
  const slots = [0, 10, 4, 5, 6, 9].map((total_price_c_kwh, i) => ({
    slot_start: slot(i), slot_end: slot(i + 1), total_price_c_kwh, known: true,
  }));
  assert.equal(cheapestHour(now, slots), 6);
  assert.equal(cheapestHour(now, slots.filter((_, i) => i !== 2)), Infinity);
  assert.equal(cheapestHour(now, slots.map((s, i) => ({...s, known: i !== 3}))), Infinity);
  const render = (component, props) => renderToStaticMarkup(createElement(component, props));
  assert.match(render(SchedulePanel, {
    windows: [{start: "22:00", end: "06:00", weekdays: [0,1,2,3,4]}],
  }), /22:00–06:00 \(\+1\)/);
  const next = render(SchedulePanel, { windows: [], transition: slot(2), zone: "UTC", active: true });
  assert.match(next, /10[.:]30/);
  const { ScheduleTiming } = await server.ssrLoadModule("/src/components/ScheduleTiming.tsx");
  const auto = render(ScheduleTiming, { plan: {
    departure_at: slot(6), charge_by: slot(2), departure_margin_min: 60,
    auto_margin: true, margin_extra_cost: 0.041, target_kwh_remaining: 3,
  }});
  assert.match(auto, /60 min/);
  assert.match(auto, /4[.,]1/);
  const solar = price => render(SolarPanel, {
    snapshot: {timestamp: slot(0), charger: {active_phases: 3}, current_price: {feedin_price_c_kwh: price}},
    settings: {charger: {min_current_a: 6, max_current_a: 13}, site: {nominal_voltage_v: 230}},
    prices: {slots},
  });
  assert.match(solar(7), /4[.,]14 kW/);
  assert.match(solar(7), /Selling may pay off|Myynti voi kannattaa/);
  assert.doesNotMatch(solar(6), /Selling may pay off|Myynti voi kannattaa/);
} finally {
  await server.close();
}
