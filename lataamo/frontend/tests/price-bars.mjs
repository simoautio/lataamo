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
  assert.equal(real.match(/<button/g).length, 48);
  assert.equal(real.match(/absolute inset-x-0 rounded-sm bg-emerald-500/g).length, 2);
  assert.doesNotMatch(real, /role="status"/);
  assert.match(real, /Cheapest/);

  const partial = render(slots((h) => 10 + h, { knownHours: 30 }));
  assert.match(partial, /Prices are known until/);

  const flat = render(slots(() => 6));
  assert.match(flat, /All known prices are identical/);

  const none = render(slots(() => 6, { knownHours: 0 }));
  assert.match(none, /No price data received/);
  assert.doesNotMatch(none, /Cheapest/);

  const withDeparture = render(slots((h) => 10 + h), { departure_at: new Date(start + 20 * 3_600_000).toISOString() });
  assert.match(withDeparture, /border-rose-500/);
} finally {
  await server.close();
}
