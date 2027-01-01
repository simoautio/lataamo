import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "./helpers/render.mjs";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { PowerPrediction, SolarAccuracy } = await server.ssrLoadModule("/src/components/Predictions.tsx");
  const render = (component, props) => renderToStaticMarkup(createElement(component, props));
  assert.equal(render(PowerPrediction, { estimate: null }), "");
  const estimate = {
    target_soc_pct: 95, charge_minutes: 103, schedule_risk: true, uses_rated_power: true,
    bands: [
      { start_pct: 0, end_pct: 70, samples: 3, power_kw: null },
      { start_pct: 70, end_pct: 90, samples: 12, power_kw: 8 },
      { start_pct: 90, end_pct: 100, samples: 5, power_kw: 4.5 },
    ],
  };
  const power = render(PowerPrediction, { estimate, fi: false });
  assert.match(power, /1 h 43 min.*95%/);
  assert.match(power, /3\/4.*8\.0 kW.*4\.5 kW/);
  assert.match(power, /planning power/);
  assert.match(power, /may need more time/);
  assert.doesNotMatch(render(PowerPrediction, {
    estimate: { ...estimate, charge_minutes: null, schedule_risk: false }, fi: true,
  }), /1 h 43 min|NaN|undefined/);
  const empty = { samples: 0, days: 0, mae_w: null, bias_w: null, hours: [] };
  const current = {
    samples: 48, days: 3, mae_w: 400, bias_w: -100,
    hours: [{ hour: 9, samples: 8, mae_w: 575, bias_w: 125 }],
  };
  const solar = render(SolarAccuracy, { reports: { current, ahead: empty }, fi: false });
  assert.match(solar, /Solar forecast accuracy/);
  assert.match(solar, /400 W.*100 W.*low/);
  assert.match(solar, /09:00.*575 W.*\+125 W/);
  const cold = render(SolarAccuracy, { reports: { current: empty, ahead: empty }, fi: true });
  assert.match(cold, /Aurinkoennusteen tarkkuus/);
  assert.doesNotMatch(cold, /\b0 W|NaN|undefined/);
} finally {
  await server.close();
}
