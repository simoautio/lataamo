import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const load = (path) => server.ssrLoadModule(path);
  const { PriceBreakdown, PlanAheadChart, buildHourlyBuckets } = await load("/src/components/PlanAheadChart.tsx");
  const { PriceSection } = await load("/src/components/settings/PriceSection.tsx");
  const { SavingsModal } = await load("/src/components/modals/SavingsModal.tsx");
  const { SessionHistory } = await load("/src/components/SessionHistory.tsx");
  const { setupRows, fieldResults, matchesSection } = await load("/src/components/settings/guide.ts");
  const { I18nProvider } = await load("/src/i18n/I18nContext.tsx");
  const { translations: { fi, en } } = await load("/src/i18n/translations.ts");
  globalThis.window = { localStorage: { getItem: () => "fi" }, location: { pathname: "/", origin: "http://localhost", href: "http://localhost/" } };
  const text = (component, props) =>
    renderToStaticMarkup(createElement(I18nProvider, null, createElement(component, props)))
      .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  const tariff = {
    price_source: "consumption_effect", nordpool_area: "FI", vat_percent: 25, supplier_margin_c: 0.45,
    fixed_price_day_c: 8, fixed_price_night_c: 8, fixed_price_includes_vat: true, electricity_tax_c: 3,
    grid_transfer_day_c: 4, grid_transfer_night_c: 4, night_start_hour: 22, night_end_hour: 7,
    fallback_night_price_c: 6, feedin_mode: "spot", feedin_deduction_c: 0.3, feedin_includes_vat: false,
    currency: "EUR", smart_feedin_negative_price: true,
  };
  // 8 fixed + 2 spot − 6 average + 4 transfer + 3 tax = 11
  const slot = (i, extra = {}) => ({
    slot_start: new Date(Date.parse("2026-12-15T10:00:00Z") + i * 900_000).toISOString(),
    slot_end: new Date(Date.parse("2026-12-15T10:00:00Z") + (i + 1) * 900_000).toISOString(),
    spot_price_c_kwh: 2, fees_c_kwh: 9, total_price_c_kwh: 11, feedin_price_c_kwh: 1.3,
    fixed_price_c_kwh: 8, month_average_c_kwh: 6, known: true, is_current: i === 0, ...extra,
  });

  // The breakdown shows the parts of the contract instead of a buying margin.
  const [bucket] = buildHourlyBuckets([0, 1, 2, 3].map((i) => slot(i)));
  const parts = text(PriceBreakdown, { fi: true, prices: { tariff, price_source: tariff.price_source }, slot: bucket });
  assert.match(parts, /Kiinteä hinta 8\.00 Pörssihinta \+2\.00 Kuukauden keskihinta \(arvio\) −6\.00 Sähkönsiirto 4\.00 Sähkövero 3\.00 Ostohinta 11\.00/);
  assert.doesNotMatch(parts, /marginaali 0\.45/);
  // The chart's summary keeps the energy price and the network fees apart.
  const chart = text(PlanAheadChart, { plan: null, prices: {
    tariff, price_source: tariff.price_source, timezone: "Europe/Helsinki", currency: "EUR",
    today_solar_kwh: 0, tomorrow_solar_kwh: 0, slots: Array.from({ length: 192 }, (_, i) => slot(i)),
  } });
  assert.match(chart, /energia 4\.0 \+ 7\.0/);

  const form = {
    tariff, charger: { driver: "mock" }, home_assistant: { enabled: false, grid_meter_mode: "net", price_entity: "", co2_entity: "" },
    smart: {}, site: { timezone: "Europe/Helsinki" }, vehicles: [], battery: { enabled: false },
  };
  const settings = (props = {}) => text(PriceSection, { form, patch: () => {}, entities: [], savedTariff: tariff, ...props });
  const page = settings({ currentPrice: { ...slot(0), source: "nordpool" } });
  assert.match(page, /Kiinteä \+ kulutusvaikutus/);
  assert.match(page, /Kiinteä energiahinta.*Arvonlisävero|Kiinteä energiahinta.*ALV/);
  assert.match(page, /Nord Pool -hinta-alue/);
  assert.match(page, /Puuttuvien hintojen käsittely/);
  assert.doesNotMatch(page, /Ostomarginaali/);
  assert.match(page, /Nykyisellä pörssihinnalla · 8\.00 kiinteä \+ 2\.00 pörssi − 6\.00 kuukauden keskihinta \+ 4\.00 siirto \+ 3\.00 vero = 11\.00 snt\/kWh/);
  // Without the month's average the numbers are only an example.
  assert.match(settings({ currentPrice: { ...slot(0), month_average_c_kwh: null, source: "nordpool" } }), /Esimerkki · 8\.00 kiinteä \+ 6\.25 pörssi − 7\.50 kuukauden keskihinta/);
  // Other contracts keep their own fields.
  const other = (price_source) => settings({ form: { ...form, tariff: { ...tariff, price_source } } });
  assert.match(other("nordpool"), /Nord Pool -hinta-alue.*Ostomarginaali/);
  assert.doesNotMatch(other("nordpool"), /Kiinteä energiahinta|kuukauden keskihinta \+/);
  assert.doesNotMatch(other("fixed"), /Nord Pool -hinta-alue|Ostomarginaali|Puuttuvien hintojen/);

  const row = (lang) => setupRows(form, null, [], lang).find((r) => r.key === "price");
  assert.deepEqual(row(fi), { key: "price", status: "ok", reason: "Kiinteä + kulutusvaikutus 8 snt/kWh · FI" });
  assert.equal(row(en).reason, "Fixed + consumption effect 8 c/kWh · FI");
  assert(matchesSection("price", "kulutusvaikutus", fi));
  assert(matchesSection("price", "consumption effect", en));
  assert.equal(fieldResults(form, "hinta-alue", fi).length, 1);
  assert.equal(fieldResults(form, "yöhinnan", fi).length, 1);
  assert.equal(fieldResults(form, "ostomarginaali", fi).length, 0);

  // Costs of the current month are estimates, and only with this contract.
  const note = /Tämän kuun kustannukset ovat arvioita/;
  const savings = (current_price) => text(SavingsModal, { snapshot: { current_price }, onClose: () => {} });
  assert.match(savings(slot(0)), note);
  assert.doesNotMatch(savings(slot(0, { month_average_c_kwh: null })), note);
  assert.doesNotMatch(savings(null), note);
  assert.match(text(SessionHistory, { canEdit: false, consumptionEffect: true }), note);
  assert.doesNotMatch(text(SessionHistory, { canEdit: false }), note);
  console.log("Consumption effect tests passed");
} finally {
  await server.close();
}
