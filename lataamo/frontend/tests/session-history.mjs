import assert from "node:assert/strict";
import { createElement } from "react";
import { plain, renderToStaticMarkup } from "./helpers/render.mjs";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { SessionCharts, SessionEvents, pointsFromSamples } = await server.ssrLoadModule("/src/components/SessionCharts.tsx");
  const { describeEvent } = await server.ssrLoadModule("/src/i18n/events.ts");
  const start = Date.parse("2026-12-30T00:00:00Z");
  const iso = (minutes) => new Date(start + minutes * 60_000).toISOString();
  const session = { id: 1, started_at: iso(0), ended_at: iso(600), status: "completed", solar_kwh: 0, total_kwh: 30 };
  const point = (minute, power_w, extra = {}) => ({
    timestamp: iso(minute), interval_s: 60, power_w, requested_w: power_w ? 9000 : 0, target_a: power_w ? 13 : 0,
    offered_a: 13, measured_a: power_w / 690, soc_pct: 50 + minute / 60, house_w: null, grid_w: null, solar_w: null,
    phase_peak_a: null, price_c_kwh: 10, status: "Charging", state: "charging", reason: "charging_plan_slot", ...extra,
  });
  const render = (props) => renderToStaticMarkup(createElement(SessionCharts, {
    session, points: [], samples: [], events: [], timeZone: "Europe/Helsinki", ...props,
  }));

  // Ten hours of charging must all be visible, not only the latest samples.
  const points = Array.from({ length: 600 }, (_, i) => point(i + 1, i < 300 ? 8800 : 4100));
  const events = [
    { id: 1, timestamp: iso(306), event_type: "power_reduced", reason: "", metadata: { since: iso(300), power_kw: 4.1, expected_kw: 9, requested_a: 13, offered_a: 6, measured_a: 5.9, house_w: 8700 } },
    { id: 2, timestamp: iso(420), event_type: "departure_missed", reason: "", metadata: { target: 80, target_type: "soc", soc: 68, short_kwh: 9, reduced_s: 7200, lost_kwh: 9.8 } },
    { id: 3, timestamp: iso(500), event_type: "state_change", to_state: "charging", reason: "x", metadata: {} },
  ];
  const html = render({ points, events });
  const path = html.match(/<path d="([^"]+)" data-series="power"/)[1];
  assert.match(path, /^M0\.0,/);
  assert.match(path, /L1000\.0,[\d.]+$/);
  assert.match(html, /Average.*6\.5 kW.*Peak.*8\.8 kW.*Charging time.*10 h 0 min/);
  assert.deepEqual([...html.matchAll(/data-chart="(\w+)"/g)].map((m) => m[1]), ["power", "battery", "price"]);
  assert.deepEqual([...html.matchAll(/data-legend="(\w+)"/g)].map((m) => m[1]), ["power", "battery", "price"]);
  assert.equal(html.match(/data-price="charging"/g).length, 40);
  assert.equal(html.match(/data-departure="true"/g).length, 3);
  assert.equal(html.match(/data-reduced="true"/g).length, 3); // Still reduced: shaded to the end in every chart.
  assert.match(html, /Target 80%/);
  assert.doesNotMatch(html, /NaN|Infinity|Other house load/);
  assert.match(render({ points: points.map((p) => ({ ...p, house_w: 2000 })) }), /Other house load/);

  // Older sessions have energy samples only. Show their power and leave out what was never measured.
  const samples = [1, 2, 3].map((m) => ({ id: m, timestamp: iso(m), interval_s: 60, ev_kwh_delta: 0.12, solar_kwh_delta: 0, total_price_c_kwh: 9, offered_current_a: 11 }));
  assert.equal(Math.round(pointsFromSamples(samples)[0].power_w), 7200);
  const old = render({ samples });
  assert.match(old, /Average.*7\.2 kW/);
  assert.doesNotMatch(old, /data-chart="battery"|data-series="requested"|NaN/);
  assert.match(render({}), /No power history/);
  assert.doesNotMatch(render({ points: points.slice(0, 5).map((p) => ({ ...p, power_w: 0, interval_s: 0 })) }), /NaN|Infinity/);

  // A restart leaves a gap instead of a made-up line.
  const gap = render({ points: [point(1, 8000), point(2, 8000), point(30, 8000), point(31, 8000)] });
  assert.equal(gap.match(/<path d="([^"]+)" data-series="power"/)[1].match(/M/g).length, 2);

  const moved = { id: 4, timestamp: iso(200), event_type: "plan_changed", reason: "", metadata: { changed: ["schedule"], departure_at: iso(420) } };
  const list = renderToStaticMarkup(createElement(SessionEvents, { events: [...events, moved], timeZone: "Europe/Helsinki" }));
  assert.equal(list.match(/<li /g).length, 2);
  assert.match(list, /Power reduced.*4\.1 kW instead of 9\.0 kW.*charger offered 6 A.*Goal missed at departure.*80%, battery 68%.*Missing 9\.0 kWh/);
  const fi = (event) => {
    const shown = describeEvent(event, true, "fi-FI", "Europe/Helsinki");
    return shown && { ...shown, text: plain(shown.text) };
  };
  assert.match(fi(events[0]).text, /4,1 kW, kun odotus oli 9,0 kW.*laturi tarjosi 6 A.*Talon muu kulutus 8,7 kW/);
  assert.match(fi(events[1]).label + fi(events[1]).text, /vajaaksi.*Puuttui 9,0 kWh.*2 h 0 min.*9,8 kWh/);
  assert.match(fi({ event_type: "plan_changed", metadata: { target: 80, target_type: "soc", departure_at: iso(420), short_kwh: 0,
    windows: [[iso(60), iso(120)]] } }).text, /80 %, lähtö ke 0?9[.:]00\. Lataus ke 0?3[.:]00–0?4[.:]00\./);
  assert.deepEqual([fi(events[2]).label, fi(events[2]).text], ["Ladataan", ""]);

  // On a phone each session is a short card instead of a row of nine columns.
  const { SessionList } = await server.ssrLoadModule("/src/components/SessionList.tsx");
  const { I18nProvider } = await server.ssrLoadModule("/src/i18n/I18nContext.tsx");
  const cards = (row, lang = "fi") => {
    globalThis.window = { localStorage: { getItem: () => lang }, location: { pathname: "/", origin: "http://localhost" } };
    return renderToStaticMarkup(createElement(I18nProvider, null, createElement(SessionList, {
      timeZone: "Europe/Helsinki", onOpen() {}, sessions: [{
        id: 7, status: "completed", started_at: "2026-12-29T09:15:00Z", vehicle_id: "default-ev", vehicle_name: "My EV", start_soc_pct: 40,
        end_soc_pct: 80, total_kwh: 16, solar_share_pct: 20, total_cost: 1.44, estimated_savings: 0.8, ...row,
      }],
    }))).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
  };
  assert.equal(cards(), "|29.12. klo 11.15|1,44 €|Oma auto|40 → 80 %|16,00 kWh|Säästö +0,80 €|Aurinkoa 20 %|");
  assert.equal(cards({}, "en"), "|29 Dec, 11:15|€1.44|My EV|40 → 80%|16.00 kWh|Savings +€0.80|Solar 20%|");
  assert.match(cards({ status: "active" }), /\|Käynnissä\|/);
  assert.match(cards({ status: "interrupted" }), /\|Keskeytynyt\|/);
  assert.match(cards({ estimated_savings: -0.4 }), /Säästö −0,40 €/);
  // What was never measured is left out.
  assert.doesNotMatch(cards({ start_soc_pct: null, end_soc_pct: null, vehicle_name: null, vehicle_id: null }), /→|null|undefined/);

  const { SessionHistory } = await server.ssrLoadModule("/src/components/SessionHistory.tsx");
  const page = renderToStaticMarkup(createElement(I18nProvider, null, createElement(SessionHistory, { canEdit: true })));
  const periods = page.match(/<select[^>]*data-period="true"[^>]*>(.*?)<\/select>/)[1];
  assert.equal(periods.match(/<option/g).length, 7);
} finally {
  await server.close();
}
