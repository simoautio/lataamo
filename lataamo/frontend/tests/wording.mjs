import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { createServer } from "vite";
import { renderToStaticMarkup } from "./helpers/render.mjs";

// One name for each thing. These words were replaced and must not come back.
const retired = [
  /sensor(i|ei)/i, /kojelau/i, /hallintapaneel/i, /varjotila/i, /simulaatio/i, /istunno|istunto/i, /lisäosa/i,
  /pääsytunnu/i, /käyttöoikeustunnist/i, /latausmood/i, /lataustapa(?!h)|lataustavan/i, /akku-boost/i, /varaustaso/i, /ulkoasu/i,
  /(?<!\p{L})Äly(?!\p{L})/u, /shadow mode/i, /simulation mode/i, /watch only/i, /activity & alerts/i, /dashboard view/i,
];
const sources = readdirSync("src", { recursive: true }).filter((name) => /\.tsx?$/.test(name)).map((name) => `src/${name}`);
const texts = [
  ...sources, "../../custom_components/lataamo/frontend/lataamo-card.js",
  ...readdirSync("../../custom_components/lataamo/translations").map((name) => `../../custom_components/lataamo/translations/${name}`),
  "../../docs/kayttoonotto.md", "../../docs/latauslukitus.md", "../../README.md", "../DOCS.md",
];
const search = /^ {2}\w+: ".*",$/; // Settings can still be found with the old words.
const found = texts.flatMap((name) => readFileSync(name, "utf8").split("\n").flatMap((line, i) =>
  (name.endsWith("settings/guide.ts") && search.test(line)) || /^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line) ? []
    : retired.filter((word) => word.test(line)).map((word) => `${name}:${i + 1} ${word} ${line.trim().slice(0, 160)}`)));
assert.deepEqual(found, []);

// Every button of the top bar shows its name, and every collapsible section looks the same.
assert.doesNotMatch(readFileSync("src/App.tsx", "utf8"), /(?<![-\w])md:(sr-only|hidden)/);
assert.deepEqual(sources.filter((name) => /\buppercase\b/.test(readFileSync(name, "utf8"))), ["src/App.tsx"]); // Only the FI/EN buttons.
const summaries = sources.filter((name) => name.endsWith(".tsx")).flatMap((name) =>
  [...readFileSync(name, "utf8").matchAll(/<summary[^>]*>/g)].filter(([tag]) => !/\bdisclosure\b/.test(tag)).map(([tag]) => `${name} ${tag}`));
assert.deepEqual(summaries, []);

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { translations } = await server.ssrLoadModule("/src/i18n/translations.ts");
  const { matchesSection } = await server.ssrLoadModule("/src/components/settings/guide.ts");
  const { SettingsIndex, tabs } = await server.ssrLoadModule("/src/components/settings/SettingsIndex.tsx");
  const { I18nProvider } = await server.ssrLoadModule("/src/i18n/I18nContext.tsx");
  const form = {
    tariff: { price_source: "nordpool", nordpool_area: "FI" }, charger: { driver: "mock" }, mqtt: {}, battery: {},
    home_assistant: {}, smart: {}, site: { language: "fi", timezone: "Europe/Helsinki" }, vehicles: [],
  };
  const named = { fi: { price: "Sähkösopimus", general: "Yleiset", logs: "Vianetsintä ja lokit", vehicles: "Autot" },
    en: { price: "Electricity contract", general: "General", logs: "Troubleshooting and logs", vehicles: "Cars" } };
  for (const lang of ["fi", "en"]) {
    const t = translations[lang];
    // The list, the page it opens and the setup step share a title.
    globalThis.window = { localStorage: { getItem: () => lang } };
    const list = renderToStaticMarkup(createElement(I18nProvider, null, createElement(SettingsIndex,
      { form, snapshot: null, entities: [], query: "", onQuery() {}, onOpen() {} })));
    for (const tab of tabs) assert(list.includes(`>${t.settings.sections[tab].title}</span>`), `${tab} has another name in the list`);
    for (const [tab, title] of Object.entries(named[lang])) assert.equal(t.settings.sections[tab].title, title);
    assert.equal(t.setup.steps.price.title, named[lang].price);
    assert.equal(t.app.dashboard, lang === "fi" ? "Etusivu" : "Home");
    for (const [tab, word] of [["general", "ulkoasu"], ["connections", "sensori"], ["charger", "varjotila"], ["logs", "lokit"], ["price", "sähkön hinta"]]) {
      assert(matchesSection(tab, word, t), `${word} no longer finds ${tab} in ${lang}`);
    }
  }
} finally {
  await server.close();
}
