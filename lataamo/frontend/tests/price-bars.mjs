import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false } });
try {
  const { PriceBars } = await server.ssrLoadModule("/src/components/PriceBars.tsx");
  const start = Date.parse("2026-12-15T00:00:00Z");
  const slots = (price, { knownHours = 48, planned = [] } = {}) =>
    Array.from({ length: 192 }, (_, k) => {
      const hour = Math.floor(k / 4);
      return {
        slot_start: new Date(start + k * 900_000).toISOString(),
        slot_end: new Date(start + (k + 1) * 900_000).toISOString(),
        spot_price_c_kwh: price(hour) - 5,
        fees_c_kwh: 5,
        total_price_c_kwh: price(hour),
        known: hour < knownHours,
        is_planned: planned.includes(hour),
        is_current: hour === 0,
      };
    });
  const render = (list, plan = null) => renderToStaticMarkup(createElement(PriceBars, {
    prices: { timezone: "Europe/Helsinki", slots: list, currency: "EUR", today_solar_kwh: 0, tomorrow_solar_kwh: 0 },
    plan,
  }));

  const real = render(slots((h) => 10 + (h % 24), { planned: [3, 4] }));
  assert.equal(real.match(/data-bar="true"/g).length, 48);
  assert.equal(real.match(/absolute inset-x-0 rounded-sm bg-emerald-500/g).length, 2);
  assert.doesNotMatch(real, /role="status"/);
  assert.match(real, /Cheapest/);

  // 15-minute price variation automatically renders 96 quarter-hour bars (24 h).
  const q15Slots = Array.from({ length: 192 }, (_, k) => ({
    slot_start: new Date(start + k * 900_000).toISOString(),
    slot_end: new Date(start + (k + 1) * 900_000).toISOString(),
    spot_price_c_kwh: 5 + (k % 8),
    fees_c_kwh: 5,
    total_price_c_kwh: 10 + (k % 8),
    known: true,
    is_planned: k === 4 || k === 5,
    is_current: k === 0,
  }));
  const q15 = render(q15Slots);
  assert.equal(q15.match(/data-bar="true"/g).length, 96);
  assert.match(q15, /24 h \(15 min\)/);
  assert.equal(q15.match(/absolute inset-x-0 rounded-sm bg-emerald-500/g).length, 2);

  const partial = render(slots((h) => 10 + h, { knownHours: 30 }));
  assert.match(partial, /Prices are known until/);

  const flat = render(slots(() => 6));
  assert.match(flat, /All known prices are identical/);

  const fixedFlat = renderToStaticMarkup(createElement(PriceBars, {
    prices: { timezone: "Europe/Helsinki", price_source: "fixed", slots: slots(() => 15), currency: "EUR", today_solar_kwh: 0, tomorrow_solar_kwh: 0 },
    plan: null,
  }));
  assert.doesNotMatch(fixedFlat, /All known prices are identical/);

  const none = render(slots(() => 6, { knownHours: 0 }));
  assert.match(none, /No price data received/);
  assert.doesNotMatch(none, /Cheapest/);

  const withDeparture = render(slots((h) => 10 + h), { departure_at: new Date(start + 20 * 3_600_000).toISOString() });
  assert.match(withDeparture, /border-rose-500/);
} finally {
  await server.close();
}
