import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "vite";
import { plain } from "./helpers/render.mjs";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const f = await server.ssrLoadModule("/src/i18n/format.ts");
  const both = (show) => [plain(show(true)), plain(show(false))];

  // One notation per language, as written in the design.
  assert.deepEqual(both((fi) => f.money(1.56, fi)), ["1,56 €", "€1.56"]);
  assert.deepEqual(both((fi) => f.money(-0.4, fi)), ["−0,40 €", "−€0.40"]);
  assert.deepEqual(both((fi) => f.signedMoney(1.56, fi)), ["+1,56 €", "+€1.56"]);
  assert.deepEqual(both((fi) => f.signedMoney(-0.4, fi)), ["−0,40 €", "−€0.40"]);
  assert.deepEqual(both((fi) => f.cents(12, fi)), ["12,0 snt/kWh", "12.0 c/kWh"]);
  assert.deepEqual(both((fi) => f.cents(8.456, fi, 2)), ["8,46 snt/kWh", "8.46 c/kWh"]);
  assert.deepEqual(both((fi) => f.kwh(14.2, fi)), ["14,2 kWh", "14.2 kWh"]);
  assert.deepEqual(both((fi) => f.kwh(16, fi, 2)), ["16,00 kWh", "16.00 kWh"]);
  assert.deepEqual(both((fi) => f.kw(4.9, fi)), ["4,9 kW", "4.9 kW"]);
  assert.deepEqual(both((fi) => f.power(4900, fi)), ["4,9 kW", "4.9 kW"]);
  assert.deepEqual(both((fi) => f.power(-4900, fi)), ["−4,9 kW", "−4.9 kW"]);
  assert.deepEqual(both((fi) => f.power(804.4, fi)), ["804 W", "804 W"]);
  assert.deepEqual(both((fi) => f.percent(42, fi)), ["42 %", "42%"]);
  assert.deepEqual(both((fi) => f.percent(45.24, fi, 1)), ["45,2 %", "45.2%"]);
  // Values the user has set or an exact tax rate are never rounded away.
  assert.deepEqual(both((fi) => f.percentUpTo(25.5, fi)), ["25,5 %", "25.5%"]);
  assert.deepEqual(both((fi) => f.percentUpTo(80, fi)), ["80 %", "80%"]);
  assert.deepEqual(both((fi) => f.kwhUpTo(12.5, fi)), ["12,5 kWh", "12.5 kWh"]);
  assert.deepEqual(both((fi) => f.kwhUpTo(20, fi)), ["20 kWh", "20 kWh"]);
  assert.deepEqual(both((fi) => f.amps(5.9, fi)), ["5,9 A", "5.9 A"]);
  assert.deepEqual(both((fi) => f.amps(16, fi)), ["16 A", "16 A"]);
  assert.deepEqual(both((fi) => f.km(12345, fi)), ["12 345 km", "12,345 km"]);
  assert.deepEqual(both((fi) => f.upTo(7.5, fi)), ["7,5", "7.5"]);
  assert.deepEqual(both((fi) => f.upTo(80, fi)), ["80", "80"]);
  assert.deepEqual(both((fi) => f.chartLabel("2026-12-05", fi)), ["5.12.", "5 Dec"]);
  assert.deepEqual(both((fi) => f.chartLabel("2026-12", fi)), ["joulu 2026", "Dec 2026"]);
  assert.deepEqual(both((fi) => f.chartLabel("14:00", fi)), ["14.00", "14:00"]);
  assert.equal(plain(f.duration(8100)), "2 h 15 min");
  assert.equal(plain(f.duration(300)), "5 min");
  assert.equal(plain(f.duration(-5)), "0 min");

  // A tiny negative amount is zero, not a loss. Large totals are grouped and never wrap.
  for (const show of [f.money, f.signedMoney]) assert.deepEqual(both((fi) => show(-0.004, fi)), ["0,00 €", "€0.00"]);
  assert.equal(plain(f.num(-0.04, true)), "0,0");
  assert.deepEqual(both((fi) => f.kwh(12345.6, fi)), ["12 345,6 kWh", "12,345.6 kWh"]);
  assert.deepEqual(both((fi) => f.money(1234.5, fi)), ["1 234,50 €", "€1,234.50"]);
  for (const text of [f.money(1, true), f.cents(1, true), f.kwh(12345, true), f.kw(1, false), f.percent(1, true), f.duration(8100)]) {
    assert.doesNotMatch(text, / /, `${text} may wrap between the number and its unit`);
  }
  for (const show of [f.num, f.upTo, f.money, f.signedMoney, f.cents, f.kwh, f.km, f.kw, f.power, f.amps, f.percent, f.percentUpTo, f.kwhUpTo]) {
    assert.equal(show(null, true), "—");
    assert.equal(show(undefined, false), "—");
    assert.equal(show(NaN, true), "—");
  }
  assert.equal(f.coord(1.25), "1.3");

  // Lataamo's own default names are translated. A name given by the user never changes.
  assert.deepEqual(both((fi) => f.shownName("My EV", fi)), ["Oma auto", "My EV"]);
  assert.deepEqual(both((fi) => f.shownName("EV charger", fi)), ["Laturi", "EV charger"]);
  for (const name of ["My EV 2", "Kona", "my ev", ""]) assert.equal(f.shownName(name, true), name);

  const { formatDayTime } = await server.ssrLoadModule("/src/i18n/formatReason.ts");
  assert.equal(formatDayTime("2026-12-29T09:15:00Z", "fi-FI", "Europe/Helsinki"), "29.12. klo 11.15");
  assert.equal(formatDayTime("2026-12-29T09:15:00Z", "en-GB", "Europe/Helsinki"), "29 Dec, 11:15");
  assert.equal(formatDayTime("2026-12-29T09:15:07Z", "fi-FI", "Europe/Helsinki", { second: "2-digit" }), "29.12. klo 11.15.07");

  // Every visible number goes through the shared notation.
  const files = readdirSync("src", { recursive: true }).filter((name) => /\.tsx?$/.test(name) && !name.endsWith("i18n/format.ts"));
  const stray = files.flatMap((name) => readFileSync(`src/${name}`, "utf8").split("\n").flatMap((line, i) =>
    /toFixed\(|€\{|€\$\{|\? "snt"|"c"\}/.test(line) || (/toLocaleString\(/.test(line) && !name.endsWith("formatReason.ts"))
      || (/[a-zA-Z)]\}%/.test(line) && !/(width|height|left|right|top|bottom)\b.*%/.test(line))
      || /(width|height|left|right|top|bottom|gradient).*\$\{percent/.test(line) // A style needs 90%, not the Finnish 90 %.
      || (/month: "short"/.test(line) && !name.endsWith("formatReason.ts")) || / \+ " (kWh|kW|A|W)"/.test(line)
      ? [`${name}:${i + 1} ${line.trim()}`] : []));
  assert.deepEqual(stray, []);
} finally {
  await server.close();
}
