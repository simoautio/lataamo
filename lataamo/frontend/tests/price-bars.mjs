import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "./helpers/render.mjs";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { PriceBars, PlanAheadChart, buildHourlyBuckets, buildQuarterBuckets } =
    await server.ssrLoadModule("/src/components/PriceBars.tsx");
  const { PriceBreakdown } = await server.ssrLoadModule("/src/components/PlanAheadChart.tsx");
  const fees = renderToStaticMarkup(createElement(PriceBreakdown, {
    fi: true, prices: { tariff: { supplier_margin_c: 0.4, electricity_tax_c: 2.79, vat_percent: 25.5,
      feedin_mode: "spot", feedin_deduction_c: 0 } },
    slot: { spot: 2.4, total: 8.8, fees: 6.4, feedin: 1.912, known: true },
  }));
  assert.match(fees, /ilman ALV:tä.*1.91.*Ostomarginaali.*0.40.*Sähkönsiirto.*3.21.*Sähkövero.*2.79.*8.80.*Myyntihinta.*1.91/);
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
  assert.match(partial, /data-price-boundary/);
  const gap = slots(h => 10 + h);
  gap[8].known = false;
  assert.doesNotMatch(render(gap), /Prices are known until/);
  assert.match(render(gap), /hatched/i);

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

  // Basic price-only payload collapses Band 2 so simple setups stay uncluttered.
  assert.doesNotMatch(real, /data-power-band="true"/);

  // Unified Plan Ahead payload renders Band 2 with solar, planned EV power (solar + grid), house, and SoC.
  const richSlots = Array.from({ length: 192 }, (_, k) => {
    const hour = Math.floor(k / 4);
    const solarW = hour >= 9 && hour <= 15 ? 4500 : 0;
    const houseW = 800 + (hour % 4) * 150;
    const isCharging = hour >= 10 && hour <= 12;
    const plannedW = isCharging ? 7400 : 0;
    const plannedSolarW = isCharging ? Math.min(plannedW, Math.max(0, solarW - houseW)) : 0;
    const soc = hour < 10 ? 40 : hour <= 12 ? 40 + (hour - 9) * 12 : 76;
    return {
      slot_start: new Date(start + k * 900_000).toISOString(),
      slot_end: new Date(start + (k + 1) * 900_000).toISOString(),
      spot_price_c_kwh: 6 + (k % 8),
      fees_c_kwh: 5,
      total_price_c_kwh: 11 + (k % 8),
      feedin_price_c_kwh: 5 + (k % 8),
      known: true,
      is_planned: isCharging,
      is_current: k === 0,
      predicted_solar_w: solarW,
      house_w: houseW,
      planned_w: plannedW,
      planned_solar_w: plannedSolarW,
      vehicle_soc: soc,
      battery_soc: 55 + (hour % 6),
    };
  });

  const hourly = buildHourlyBuckets(richSlots);
  assert.equal(hourly.length, 48);
  assert.equal(hourly[10].solarKw, 4.5);
  assert.equal(hourly[10].plannedKw, 7.4);
  assert.ok(hourly[10].plannedSolarKw > 3 && hourly[10].plannedGridKw > 3);
  assert.equal(hourly[10].vehicleSoc, 52);

  const quarter = buildQuarterBuckets(richSlots);
  assert.equal(quarter.length, 96);
  assert.equal(quarter[40].plannedKw, 7.4);

  const richHtml = renderToStaticMarkup(createElement(PlanAheadChart, {
    prices: {
      timezone: "Europe/Helsinki",
      slots: richSlots,
      currency: "EUR",
      solar_forecast_enabled: true,
      today_solar_kwh: 24.5,
      tomorrow_solar_kwh: 18.2,
    },
    plan: {
      departure_at: new Date(start + 16 * 3_600_000).toISOString(),
      target_type: "soc",
      target_value: 80,
    },
    targetSocPct: 80,
  }));
  assert.match(richHtml, /data-power-band="true"/);
  assert.match(richHtml, /data-series="solar"/);
  assert.match(richHtml, /data-series="planned-power"/);
  assert.match(richHtml, /data-series="house"/);
  assert.match(richHtml, /data-series="vehicle-soc"/);
  assert.match(richHtml, /data-series="battery-soc"/);
  assert.match(richHtml, /Plan ahead, 24 h \(15 min\)/);
  assert.match(richHtml, /Solar charging/);
  // Each chart explains its own colors directly below it. There are no layer toggles.
  assert.doesNotMatch(richHtml, /data-layer-toggle|Chart layers/);
  const legend = (html, name) =>
    html.match(new RegExp(`data-legend="${name}".*?</div>`))?.[0].replace(/<[^>]+>/g, "|") ?? "";
  assert.match(legend(richHtml, "price"), /Electricity price.*Planned charging.*Now.*Departure/);
  assert.doesNotMatch(legend(richHtml, "price"), /Solar|House|battery/);
  assert.match(legend(richHtml, "power"), /Charging power.*Solar charging.*Solar forecast.*House load.*Car battery \(%\).*Home battery \(%\)/);
  assert.ok(richHtml.indexOf('data-legend="price"') < richHtml.indexOf('data-power-band="true"'));
  assert.ok(richHtml.indexOf('data-legend="power"') > richHtml.indexOf('data-power-band="true"'));
  assert.equal(legend(real, "power"), "");
  assert.match(richHtml, /rounded-sm bg-indigo-500/);
  assert.match(richHtml, /aria-label="Expand chart"/);
  assert.match(richHtml, /role="slider".*aria-valuetext="[^"]*c\/kWh/);

  // Rounded current and partial slots do not describe the energy actually allocated.
  // Start mid-hour and put the second allocation just outside the 24-hour view.
  const partialSlots = richSlots.slice(1).map((s, i) => ({
    ...s,
    is_planned: i === 0 || i === 96,
    planned_w: i === 0 || i === 96 ? 4140 : 0,
    planned_solar_w: 0,
  }));
  const first = partialSlots[0].slot_start.replace(".000Z", "+00:00");
  const second = partialSlots[96].slot_start;
  const energySummary = (defaultResolution) => renderToStaticMarkup(createElement(PlanAheadChart, {
    prices: { timezone: "Europe/Helsinki", slots: partialSlots },
    plan: {
      energy_by_slot: { [first]: 0.4, [second]: 0.8 },
      solar_energy_by_slot: { [first]: 0.2, [second]: 0.1 },
    },
    defaultResolution,
  })).replace(/<[^>]+>/g, "");
  assert.match(energySummary("15m"), /Plan 0\.4 kWh\(0\.2 ☀\)/);
  assert.match(energySummary("1h"), /Plan 1\.2 kWh\(0\.3 ☀\)/);

  // Embedded modal mode omits evcc-card chrome and respects defaultResolution="1h".
  const embeddedHtml = renderToStaticMarkup(createElement(PlanAheadChart, {
    prices: {
      timezone: "Europe/Helsinki",
      slots: richSlots,
      currency: "EUR",
      solar_forecast_enabled: true,
      today_solar_kwh: 24.5,
      tomorrow_solar_kwh: 18.2,
    },
    plan: null,
    embedded: true,
    defaultResolution: "1h",
  }));
  assert.doesNotMatch(embeddedHtml, /evcc-card/);
  assert.equal(embeddedHtml.match(/data-bar="true"/g).length, 48);
  assert.match(embeddedHtml, /Plan ahead, 48 h/);

  // The legend explains only what the chart shows.
  const priceLegend = (list) => renderToStaticMarkup(createElement(PlanAheadChart, { prices: { timezone: "Europe/Helsinki", slots: list }, plan: null }))
    .match(/data-legend="price">(.*?)<\/div>/)[1].replace(/<[^>]+>/g, "|");
  assert.match(priceLegend(slots((h) => 10 + h, { planned: [3] })), /Electricity price.*Planned charging.*Now/);
  const unplanned = priceLegend(slots((h) => 10 + h));
  assert.match(unplanned, /Electricity price.*Now/);
  assert.doesNotMatch(unplanned, /Planned charging|Estimated price/);
  assert.match(priceLegend(slots((h) => 10 + h, { knownHours: 20 })), /Estimated price/);
  // Estimates that begin after the visible 24 hours are not explained.
  const later = q15Slots.map((s, k) => ({ ...s, known: k < 120 }));
  assert.doesNotMatch(priceLegend(later), /Estimated price/);
  assert.doesNotMatch(render(later), /Prices are known until/);
} finally {
  await server.close();
}
