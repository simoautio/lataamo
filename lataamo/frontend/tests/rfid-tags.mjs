import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "./helpers/render.mjs";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const load = (path) => server.ssrLoadModule(path);
  const { TagsCard } = await load("/src/components/settings/RfidTags.tsx");
  const { ChargerSection } = await load("/src/components/settings/ChargerSection.tsx");
  const { matchesSection } = await load("/src/components/settings/guide.ts");
  const { describeEvent } = await load("/src/i18n/events.ts");
  const { I18nProvider } = await load("/src/i18n/I18nContext.tsx");
  const { translations: { fi, en } } = await load("/src/i18n/translations.ts");
  let lang = "fi";
  globalThis.window = { localStorage: { getItem: () => lang }, location: { pathname: "/", origin: "http://localhost", href: "http://localhost/" } };
  const html = (component, props) => renderToStaticMarkup(createElement(I18nProvider, null, createElement(component, props)));
  const text = (component, props) => html(component, props).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  const tag = { id: 1, name: "Simon avaimenperä", hint: "34CD", added_at: "2026-12-30T10:00:00Z", last_used_at: "2026-12-31T15:42:00Z" };
  const props = (state = {}, extra = {}) => ({
    state: { tags: [tag, { ...tag, id: 2, name: "Vierastagi", hint: "00FF", last_used_at: null }], learning: null, reader: "ready", ...state },
    access: "pending", timeZone: "Europe/Helsinki", busy: false, message: "",
    onLearn() {}, onStop() {}, onSave() {}, onRemove() {}, ...extra,
  });
  const learning = { until: "2027-01-04T16:01:00Z", hint: null, known: null };

  const list = text(TagsCard, props());
  assert.match(list, /RFID-tagit/);
  assert.match(list, /Simon avaimenperä …34CD · viimeksi 31\.12\. klo 17\.42 Poista/);
  assert.match(list, /Vierastagi …00FF · ei vielä käytetty Poista/);
  assert.match(list, /Lisää tagi/);
  assert.doesNotMatch(list, /Vahvista poisto|pois päältä|Näytä tagia/);
  assert.match(text(TagsCard, props({ tags: [] })), /Ei vielä tageja/);

  // Without the lock anybody can charge, so say it where the tags are managed.
  assert.match(text(TagsCard, props({}, { access: "open" })), /Latauslukitus on pois päältä, joten lataus alkaa ilman tagia/);

  // Tags are optional. Without any, nothing looks unfinished or broken.
  for (const reader of ["ready", "disconnected", "denied"]) {
    const unused = props({ tags: [], reader }, { access: "open" });
    assert.match(text(TagsCard, unused), /Valinnainen.*Lisää tagi/);
    assert.doesNotMatch(text(TagsCard, unused), /pois päältä/);
    assert.doesNotMatch(html(TagsCard, unused), /amber/);
  }
  assert.match(html(TagsCard, props({ reader: "disconnected" })), /amber/);

  // Adding: wait for the reader, then ask for a name.
  const waiting = text(TagsCard, props({ learning }));
  assert.match(waiting, /Näytä tagia lukijalle/);
  assert.match(waiting, /Peruuta/);
  assert.doesNotMatch(waiting, /Lisää tagi|Nimi/);
  const found = props({ learning: { ...learning, hint: "9F01" } });
  assert.match(text(TagsCard, found), /Tagi …9F01 luettu.*Nimi.*Tallenna tagi.*Peruuta/);
  assert.match(html(TagsCard, found), /maxLength="40"/i);
  const known = text(TagsCard, props({ learning: { ...learning, hint: "34CD", known: "Simon avaimenperä" } }));
  assert.match(known, /Tämä tagi on jo lisätty nimellä Simon avaimenperä/);
  assert.doesNotMatch(known, /Tallenna tagi/);

  // Adding needs tag events from Home Assistant. Removing does not.
  for (const [reader, reason] of [["disconnected", /Tarkista Home Assistantin yhteys/], ["denied", /ylläpitäjän/]]) {
    const card = html(TagsCard, props({ reader }));
    assert.match(card, reason);
    assert.match(card, /disabled=""[^>]*>[^<]*(<svg.*?<\/svg>)?Lisää tagi/);
    assert.equal(card.match(/disabled=""/g).length, 1);
  }
  assert.match(text(TagsCard, props({}, { message: "Tagia ei luettu." })), /Tagia ei luettu/);

  // Only the normal settings page of a controllable charger manages tags.
  const form = {
    site: { loadpoint_name: "x", timezone: "Europe/Helsinki" }, smart: { shadow_mode: false, charging_efficiency: 0.9 },
    charger: { driver: "mock", min_current_a: 6, max_current_a: 16, default_phases: 3, ha_switch_entity: "" },
    home_assistant: { enabled: true },
  };
  const section = { form, patch() {}, entities: [], snapshot: null, lanHost: null };
  assert.match(text(ChargerSection, section), /RFID-tagit/);
  assert.doesNotMatch(text(ChargerSection, { ...section, wizard: true }), /RFID-tagit/);
  assert.doesNotMatch(text(ChargerSection, {
    ...section, form: { ...form, smart: { ...form.smart, shadow_mode: true }, charger: { ...form.charger, driver: "ha_entity" } },
  }), /RFID-tagit/);
  for (const query of ["rfid", "tagi", "lukija", "latauslukitus"]) assert(matchesSection("charger", query, fi), query);
  assert(matchesSection("charger", "tag reader", en));

  // History tells whose tag opened the charger.
  const event = (event_type, extra) => ({ id: 1, timestamp: "2027-01-04T16:00:00Z", event_type, from_state: "", to_state: "", reason: "", metadata: {}, ...extra });
  const opened = event("charging_access", { to_state: "approved", metadata: { tag: "Simo" } });
  assert.deepEqual(describeEvent(opened, true, "fi-FI"), { tone: "good", label: "Lukitus", text: "Lataus sallittu tagilla Simo" });
  assert.equal(describeEvent(opened, false, "en-GB").text, "Charging approved with tag Simo");
  assert.equal(describeEvent(event("charging_access", { to_state: "approved" }), true, "fi-FI").text, "Lataus sallittiin tälle kytkennälle");
  assert.equal(describeEvent(event("tag_rejected"), true, "fi-FI").text, "Tagi torjuttiin, koska sitä ei ole lisätty tällä lukijalla.");

  lang = "en";
  const english = text(TagsCard, props({ learning: null }, { access: "open" }));
  assert.match(english, /RFID tags.*Optional.*Charging access is open.*last used.*never used.*Add a tag/);
  console.log("RFID tag settings and history passed.");
} finally {
  await server.close();
}
