# Lataamon viimeistely: toteutussuunnitelma

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lataamon luvut, nimet, tapahtumat ja pienet yksityiskohdat näyttävät valmiilta tuotteelta suomeksi ja englanniksi.

**Architecture:** Yksi muotoilutiedosto (`i18n/format.ts`) tuottaa kaikki näkyvät luvut. Tapahtumien selitykset muodostetaan selaimessa tallennetuista syykoodeista ja asetuspoluista, joten palvelin ja tietokanta eivät muutu. Home Assistant -kortti on erillinen tiedosto, joten siinä on oma pieni vastaava muotoilu.

**Tech Stack:** React 19, TypeScript, Tailwind 4, `node --test`, pytest. Ei uusia riippuvuuksia.

**Spec:** `docs/superpowers/specs/2027-01-01-viimeistely-design.md`

## Global Constraints

- Suomi: `1,56 €`, `12,0 snt/kWh`, `42 %`, `5.12.`, `joulu 2026`, `07.00`. Englanti: `€1.56`, `12.0 c/kWh`, `42%`, `5 Dec`, `Dec 2026`, `07:00`. Kesto molemmilla `2 h 15 min`.
- Luvun ja yksikön välissä on sitova välilyönti (`\u00a0`). Puuttuva arvo on `—`. Nollaksi pyöristyvä negatiivinen luku on nolla.
- Nimet speksin osan 2 taulukosta. Asetushaun vanhat hakusanat (`keywords` tiedostossa `settings/guide.ts`) säilyvät.
- Lokit, raportti, tietokanta, rajapinta, HA-tunnukset ja MQTT-aiheet eivät muutu.
- Ei committeja eikä julkaisua ennen käyttäjän lupaa. Muutokset jäävät työhakemistoon.

## Review Focus

1. Pieni negatiivinen säästö (−0,004 €) näkyy muodossa `0,00 €` ilman etumerkkiä. → Task 1
2. Tuhansien kilowattituntien historia näkyy ryhmiteltynä (`12 345,6 kWh`) eikä katkea kesken rivin. → Task 1
3. Vanha tapahtuma ilman syykoodia tai katkennut asetusmuutosteksti ei näytä koodia eikä kaada ikkunaa. → Task 4
4. Pitkä auton nimi ja negatiivinen säästö mahtuvat puhelimen latauskertaan 320 pikselin leveydellä. → Task 7
5. Käyttäjän itse antama nimi ei koskaan muutu, vain täsmälleen `My EV` ja `EV charger` käännetään. → Task 5

---

### Task 1: Yhteinen luku- ja aikamuotoilu

**Files:** Create `lataamo/frontend/src/i18n/format.ts`, `lataamo/frontend/tests/format.mjs`. Modify `i18n/formatReason.ts`, `i18n/events.ts` ja kaikki `components/**`, joissa on `toFixed`, `€` tai `snt`.

**Produces** (`n` = `number | null | undefined`, paluuarvo `string`):
`num(n, fi, digits = 1)`, `upTo(n, fi, digits = 2)` (ei lopun nollia), `money(n, fi)`, `signedMoney(n, fi)`, `cents(n, fi, digits = 1)` (sisältää `snt/kWh` tai `c/kWh`), `kwh(n, fi, digits = 1)`, `km(n, fi)`, `power(watts, fi)` (alle 1000 W wattina), `kw(kilowatts, fi, digits = 1)`, `amps(n, fi)`, `percent(n, fi, digits = 0)`, `duration(seconds)`, `chartLabel(label, fi)` (`2026-12-05`, `2026-12`, `14:00`), `coord(n)` (SVG-polut, aina piste).

- [ ] Testi `format.mjs`: jokainen speksin osan 1 rivi molemmilla kielillä sekä `signedMoney(-0.004, true) === "0,00 €"`, `kwh(12345.6, true) === "12 345,6 kWh"`, `money(null, true) === "—"`, `coord(1.25) === "1.3"`. Vertailussa `\u00a0` muutetaan välilyönniksi, ja erikseen tarkistetaan, että luvun ja yksikön välissä on `\u00a0`.
- [ ] Testi samaan tiedostoon: missään `src/**/*.ts(x)`-tiedostossa paitsi `i18n/format.ts` ei ole `toFixed(`, `€{`, `€$` eikä `.toLocaleString(`-kutsua luvuille. `formatTime` on sallittu poikkeus.
- [ ] Aja `node --test tests/format.mjs`: epäonnistuu, koska tiedostoa ei ole.
- [ ] Toteuta `format.ts` (`Intl.NumberFormat`, välimuisti kielen ja desimaalien mukaan) ja vaihda kaikki kohdat. `formatPower`, `formatDuration` ja `formatVehicleSoc` korvautuvat näillä tai käyttävät niitä.
- [ ] Päivitä nykyiset testit: renderöintiapurit vaihtavat `\u00a0` → välilyönti, ja kestot odottavat muotoa `1 h 43 min`.
- [ ] Aja `npx tsc --noEmit -p .` ja `npm test`: kaikki läpi.

### Task 2: Home Assistant -kortti

**Files:** Modify `custom_components/lataamo/frontend/lataamo-card.js`, `tests/lataamo-card.mjs`.

- [ ] Testi: suomeksi `11,0 kW`, `64 %`, `raja 80 %`, `14,2 kWh`, `0,68 €`, `4,8 snt/kWh`, `38 % osuus`; englanniksi `12.5 c/kWh`, `€0.68`, `64%`. Otsikko on `Latauskerta` eikä `Istunto`. Auton nimi `My EV` näkyy suomeksi `Oma auto`, mutta valinta lähettää Home Assistantille edelleen alkuperäisen arvon.
- [ ] Aja `node tests/lataamo-card.mjs`: epäonnistuu. Toteuta. Aja uudelleen: läpi.

### Task 3: Yhdet nimet

**Files:** Modify `i18n/translations.ts`, `i18n/formatReason.ts`, `i18n/alerts.ts`, `App.tsx`, `components/**`, `components/settings/SettingsIndex.tsx`, `custom_components/lataamo/translations/*.json`, `docs/kayttoonotto.md`, `docs/latauslukitus.md`, `README.md`, `lataamo/DOCS.md`. Create `lataamo/frontend/tests/wording.mjs`.

- [ ] Testi `wording.mjs`: lähdekoodin merkkijonoissa ja suomenkielisissä ohjeissa ei ole sanoja `sensori`, `kojelau`, `hallintapaneel`, `varjotila`, `simulaatiotila`, `istunto`, `lisäosa`, `pääsytunnu`, `käyttöoikeustunnist`, `latausmoodi`, `akku-boost`, `varaustaso`, `ulkoasu` eikä itsenäistä sanaa `Äly`. Poikkeus: `keywords` tiedostossa `settings/guide.ts`.
- [ ] Testi: asetusluettelon otsikot ovat samat kuin avautuvien sivujen otsikot kaikilla osioilla (`SettingsIndex` käyttää `t.settings.sections[tab].title`), ja haku `ulkoasu`, `sensori`, `varjotila` löytää edelleen osion.
- [ ] Aja: epäonnistuu. Muuta tekstit. Aja `npm test`: läpi.

### Task 4: Tapahtumat selvällä kielellä

**Files:** Create `i18n/reasons.ts`, `i18n/settingNames.ts`, `lataamo/frontend/tests/events.mjs`, `lataamo/backend/tests/test_reason_texts.py`. Modify `i18n/events.ts`, `components/modals/EventsModal.tsx`.

**Produces:** `reasonNames: Record<string, { fi: string; en: string }>`, `stateNames: Record<string, { fi: string; en: string }>`, `settingChanges(text: string, fi: boolean): string[]`. `describeEvent` palauttaa nyt tekstin myös tyypeille `state_change` ja `charging_access`, eikä enää koskaan `null` muille kuin tuntemattomille tyypeille.

- [ ] Backend-testi: kerää `ast`:lla kaikki `make_decision`-kutsujen syykoodit ja `reason_code=`-arvot tiedostoista `core/state_machine.py` ja `core/controller.py` ja vaadi, että jokaisella on avain tiedostossa `reasons.ts`.
- [ ] Testi `events.mjs`: `state_change` → `charging`, `charging_now` antaa `Ladataan` ja `Heti-tila`; `mode_off` antaa `Odottaa` ja `Lataus on pois päältä`; tuntematon koodi antaa pelkän tilan. `smart.active_mode: off → smart` antaa `Lataustila: Pois → Älykäs`; `vehicles[x].limit_soc_pct: 80 → 90` antaa `Latausraja: 80 % → 90 %`; tuntematon polku antaa `Muita asetuksia muutettiin` vain kerran; katkennut teksti ei kaadu. Millään tapahtumalla suomenkielinen teksti ei sisällä alaviivaa eikä sanoja `Mode` tai `standby`.
- [ ] Testi: latauskerran tapahtumaluettelo (`SessionEvents`) jättää `state_change`-rivit edelleen pois, koska käyrät kertovat ne.
- [ ] Aja: epäonnistuu. Toteuta. `EventsModal` käyttää vain `describeEvent`-tekstiä, ja luettelosta poistuu oma vieritys. Aja: läpi.

### Task 5: Oletusnimet

**Files:** Modify `i18n/format.ts` ja kohdat, joissa näkyy `loadpoint_name`, `vehicle_name` tai `v.name`. Test `lataamo/frontend/tests/format.mjs`.

**Produces:** `shownName(name: string, fi: boolean): string`.

- [ ] Testi: `My EV` → `Oma auto`, `EV charger` → `Laturi` vain suomeksi; `My EV 2` ja `Kona` ennallaan. `VehicleSection`-korttiin ei renderöidy `(default-ev)` nimen viereen, mutta tunnus löytyy lisäasetuksista. Nimen muokkauskenttä näyttää saman nimen, ja lomake on muuttumaton ennen muokkausta.
- [ ] Aja: epäonnistuu. Toteuta. Aja: läpi.

### Task 6: Yläpalkki

**Files:** Modify `App.tsx`. Test `lataamo/frontend/tests/wording.mjs`.

- [ ] Testi: jokaisella yläpalkin painikkeella on näkyvä nimi (ei `md:sr-only`-luokkaa lähdekoodissa).
- [ ] Nimet `Tapahtumat`, `Energia`, `Ennuste`, `Näkymä`, `Teema` (`Activity`, `Energy`, `Forecast`, `View`, `Theme`) näkyvät vähintään 1180 pikselin leveydellä. Kapeammalla on Lisää-valikko. Avautuvien ikkunoiden otsikot alkavat samalla sanalla.
- [ ] Katso selaimessa leveyksillä 390, 768, 1180 ja 1440 molemmilla kielillä: mikään ei rivity tai leikkaudu.

### Task 7: Latauskerrat puhelimessa

**Files:** Create `components/SessionList.tsx`. Modify `components/SessionHistory.tsx`. Test `lataamo/frontend/tests/session-history.mjs`.

**Produces:** `SessionList({ sessions, timeZone, onOpen })`, näkyy alle 640 pikselin leveydellä. Taulukko näkyy siitä ylöspäin.

- [ ] Testi: rivillä ovat `29.12. klo 11.15`, `1,44 €`, `Oma auto`, `40 → 80 %`, `16,00 kWh`, `Säästö +0,80 €`, `Aurinkoa 20 %`. Valmis lataus ei näytä tilaa; `käynnissä` ja `keskeytynyt` näkyvät. Ajanjakson valinta on puhelimessa `select`, jossa on samat seitsemän vaihtoehtoa.
- [ ] Testi: pylväskaavion selitteet ovat `5.12.` ja `joulu 2026`.
- [ ] Aja: epäonnistuu. Toteuta. Aja: läpi. Katso selaimessa 320 pikselin leveydellä pitkä auton nimi ja negatiivinen säästö.

### Task 8: Yhtenäiset yksityiskohdat

**Files:** Modify `index.css`, `components/settings/Field.tsx`, `components/PlanAheadChart.tsx`, `components/SetupWizard.tsx` ja tiedostot, joissa on `<details>`. Test `price-bars.mjs`, `wording.mjs`.

- [ ] Testi: kaavion selitteessä ei ole `Suunniteltu lataus`, kun yhtään latausta ei ole suunniteltu, eikä `Hinta-arvio`, kun arvioita ei ole näkyvissä. Lähdekoodissa jokaisella `<summary>`-elementillä on luokka `disclosure`.
- [ ] `.disclosure` tyyliin `index.css`: selaimen oma nuoli pois, sama väkänen rivin oikeassa reunassa, kääntyy avattaessa. Yksittäiset nuolikuvakkeet poistuvat.
- [ ] `inputCls`-kentät ja valikot saavat saman vähimmäiskorkeuden 2,75 rem. Käyttöönoton `s.optionalHa`-teksti alkaa samasta kohdasta kuin muu teksti.
- [ ] Aja `npm test`: läpi.

### Task 9: Koko tarkistus

- [ ] Rinnakkain: ruff, kaikki backend-testit, `tsc`, `npm test`, `vite build`, `git diff --check`, `ha_smoke.py --addon` ja `--automations`.
- [ ] Kuvaa kaikki näkymät suomeksi ja englanniksi, vaaleana ja tummana, leveyksillä 390, 768 ja 1440. Katso jokainen kuva. Tarkista koneellisesti, ettei mikään sivu vieri sivusuunnassa ja ettei selaimessa tule virheitä.
- [ ] Hae suomenkielisistä sivuista muoto `\d\.\d` ja englanninkielisiä sanoja.
- [ ] Kirjoita muutosloki ja pyydä käyttäjältä lupa julkaisuun.
