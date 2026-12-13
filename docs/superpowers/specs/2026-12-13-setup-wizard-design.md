# First-run setup wizard and regrouped Settings

Date: 2026-12-13 · Status: draft for approval · App: Lataamo HA add-on (FastAPI backend in `lataamo/backend`, React/Vite/Tailwind frontend in `lataamo/frontend`)

## Intent

Settings today are hard to understand for someone installing Lataamo for the first time. The page has 7 tabs grouped by data source rather than purpose:
- **Site** is a grab bag of 12 unrelated fields.
- **Home Assistant** mixes the connection with sensors for fuse protection, solar, price and the home battery.
- There are almost no descriptions.
- Several meaningful backend settings have no UI at all. An example is the night tariff hours that decide when the night transfer price applies.

The audience is a **first-time installer**. They should finish setup knowing that the charger is connected, the fuse is protected and prices are right, without reading DOCS.md.

## Goals
- A step-by-step first-run wizard that gets a new install from "just installed" to "charging is controlled correctly".
- The regular Settings page grouped by purpose, in setup order, with a one-line purpose per section, a short help line per field, and rarely used fields under "Advanced".
- Live feedback while setting up: charger connection status and each picked sensor's current value, so a wrong pick is obvious.

## Non-goals
- Grid-company tariff presets, multi-charger setup, or changes to control logic.
- Editing runtime state in Settings: mode, plans, active vehicle, price threshold, battery boost/priorities. These stay in the dashboard and its modals (`BatteryModal`, `ChargingPlanModal`).

## Anti-goals (a failure even if it technically works)
- Existing installs being pushed through the wizard after upgrading.
- The wizard and Settings page drifting apart: the same setting labelled or explained differently, or validated differently.
- Losing what the user entered if they close the browser mid-wizard.
- A wizard that blocks the user. It must always be skippable.

## Constraints
- **Text:** both languages (en, fi) for all text. Texts live in `src/i18n/translations.ts`, typed so that the fi and en blocks must match.
- **Saving:** settings are saved through the existing `api.saveSettings` (full `AppSettings` PUT). Backend validation errors already come back as readable `loc: msg` strings and must be shown inline.
- **Styling:** use the existing `evcc-card`/`evcc-inset` styling, `Field`, `NumberField`, `EntityPicker` and `ModalShell` (native `<dialog>`). No new dependencies.
- **Add-on mode:** Supervisor auto-configures the HA URL/token and MQTT (`integrations/supervisor.py`). `api.autodetectHaEntities` already suggests sensors. `/ha/entities` returns each entity's `state` and `unit`.
- **Local network:** the OCPP server accepts only local addresses by default (v0.4.8). The URL the charger needs is `ws://<LAN address of the HA host>:8887/<charge point id>`. Under Ingress, `window.location.hostname` may not be that address; it can be a remote URL.

## Approaches considered
- **A. Guided Settings page only:** setup-ordered tabs, help texts, an "Advanced" fold, and a checklist of what's missing. One UI. A weaker first run.
- **B. Setup wizard plus a regrouped Settings page — chosen by the user.** This is the best first-run experience. The cost is two UIs over the same settings; the shared-text rule below keeps them in step.
- **C. Regroup and add descriptions only:** the smallest change, but first-timers still don't know what's required.

## Design

### Shared building blocks (keeps wizard and page in step)
- **One text source per field.** Every field shown in either UI takes its label and help text from one i18n entry. Suggested shape: `t.setup.fields.<key>.label` / `.help`. The wizard and the Settings page render the same entry.
- **Section components.** Each section, e.g. Electricity price, is one component that renders its fields from a `form` + `patch` pair. Both the wizard step and the Settings tab use it, so a field is defined once. The wizard may show a subset, or extra live-feedback UI, around it.
- **Field help.** Extend `Field` with an optional `help` line under the control. Required fields get a visible marker. A "missing" warning is plain text that says what won't work.
- **What is required** (from the code, `state_machine.py` step 5 and `ha_client.build_telemetry`):
  - With a real charger (OCPP or HA entities), Lataamo needs a grid power sensor or all three phase current sensors. Without them the readings count as stale, and the stale-sensor failsafe holds the charger at `failsafe_current_a` (default 0 A), so the car doesn't charge. One or two phase sensors don't count.
  - The wizard marks these as required. Next and Skip warn about a missing sensor but never block.
  - Control logic is not changed (non-goal).

### Backend
- **Completion flag.** Add `site.setup_complete: bool = False`. When stored settings exist but have no `setup_complete` key (an install from before this release), treat them as complete (`True`). New installs start at `False`. Do this in `Repository.load_settings`, plus a test that an old payload loads as complete.
  - *Call:* `PUT /api/settings` with no `setup_complete` key keeps the stored value, so a browser tab left open across the upgrade can't reset it.
- **Save whitelist.** `PUT /api/settings` keeps only the `smart` and `battery` fields listed in `SETTINGS_PAGE_SMART` / `SETTINGS_PAGE_BATTERY` (`api/routes_settings.py`). *Call:* add `battery.power_inverted` and `smart.charging_efficiency`, which this design puts in the UI. `smart.solar_forecast_enabled` stays editable only in `ChargingPlanModal`, where it already is, and is not added to the wizard or Settings.
- **OCPP address hint.** Provide the LAN address for the OCPP URL. *Call:* no new add-on permissions.
  - In add-on mode only, try in order:
    1. HA's websocket `network/url` command, whose internal URL falls back to HA's detected LAN IP when the user hasn't set one.
    2. `/api/config` `internal_url`.
    3. The browser hostname.
  - It is unconfirmed that the Supervisor proxy token may call the admin-only `network/url`. Verify on real HA; if it can't, step 2 is the first source.
  - In standalone mode, use the browser hostname. HA's URL points at the HA machine, which may not be where Lataamo runs.
  - Always show a hint to use the IP address of the machine running Lataamo.
  - Expose it as a field on the OCPP diagnostics or a small GET endpoint; the builder decides which. The wizard and the Settings page's OCPP URL box both use it.
- No other backend changes. Every other setting already exists in `AppSettings`.

### Wizard
- **When it shows.** It's a full-page view instead of the dashboard whenever `settings.site.setup_complete` is false.
  - "Skip setup" is on every step. It sets `setup_complete = true` and says that setup can be run again from Settings → General.
  - Settings → General gets "Run setup again", which opens the wizard without changing the flag until it is finished or skipped.
- **Saving.**
  - Next saves the whole form. On a validation error, stay on the step and show the error.
  - *Call:* the Charger step also saves as soon as the driver or charge point ID changes (on select / on blur). The OCPP server only accepts the *saved* ID, so without this the "✓ Connected" status could never appear on that step.
  - Back never saves.
  - The current step index is kept in `sessionStorage`, so a reload returns to the same step. Settings themselves are already saved per step.
- **Sensor pickers.** They show the live `state unit` of the chosen entity next to the picker; the HA entity list is refreshed when a step opens.
- **Auto-detect.** *Call:* auto-detect runs once when the wizard starts. Its suggestions are applied per step when that step opens, and only to empty fields. They are saved only with that step's Next, so unreviewed sensors are never saved.
- **Skipping a step.** *Call:* "Skip this step" and "I don't have solar" never clear stored values; they just move on. This keeps "Run setup again" from wiping an existing setup.
- **Steps.** Steps marked optional have a "Skip this step" button.

1. **Welcome.**
   - Language, applied immediately.
   - Timezone. *Call:* prefilled from HA's `/api/config` `time_zone` while the stored value is still the default; editable. The night tariff hours and plan times depend on it.
   - If HA is not connected (standalone Docker, or HA test fails): HA URL + token + Test button.
   - In add-on mode, it shows "✓ Connected to Home Assistant".
2. **Charger.** "How does Lataamo talk to your charger?" with four radio options:
   - **OCPP (recommended).** Shows the copyable URL with the LAN-address hint, an editable charge point ID, and a live status from `snapshot.ocpp_diagnostics`: "Waiting for the charger to connect…" or "✓ Connected: vendor model (firmware)". Next is allowed while it's still waiting, with a note.
   - **Home Assistant entities.** Shows the switch, current, power, energy and status pickers.
   - **Watch only (shadow mode).** Sets `shadow_mode = true` and driver `ha_entity`, as the current checkbox does. It shows the same HA pickers and explains in one sentence that nothing is controlled.
   - **Demo.** The mock driver; nothing is controlled.

   Then min/max current and phases, each with help text.
3. **Main fuse and meter.**
   - Main fuse size (A).
   - Grid power sensor, with a direction check: "should be positive while importing" and a live value; there's an invert checkbox.
   - L1–L3 phase current sensors, recommended.
   - Required: the grid power sensor or all three phase sensors (see "What is required").
   - Warnings:
     - Phase sensors missing: "Fuse protection uses total grid power, which can't see one overloaded phase."
     - Both missing: "Lataamo won't charge: without a house meter it holds the charger at the failsafe current (0 A)."
4. **Electricity price.**
   - Spot price sensor, with the detected unit shown on the unit select (existing `ha_price_unit` select).
   - "Sensor price includes VAT", VAT %.
   - Day/night transfer fees and the night hours (`tariff.night_start_hour` / `night_end_hour`, new in the UI). The night fields are hidden behind "My transfer price is the same day and night", in which case both prices are kept equal.
   - Electricity tax and supplier margin.
   - Feed-in (selling solar) belongs to step 5.
5. **Solar & home battery (optional).** It has a "I don't have solar" button.
   - Solar power sensor, today/tomorrow forecast sensors, and the feed-in mode and price. The forecast on/off toggle stays in the plan modal.
   - Home battery: enabled, power sensor (+ invert), SoC sensor, capacity, discharge lock switch.
6. **Vehicle.** It edits the first non-guest vehicle profile: name, battery capacity, charge limit %, SoC sensor (optional). There's a hint that more vehicles can be added in Settings.
7. **Done.**
   - One row per area: Charger, Fuse, Price, Solar, Vehicle. Each shows ✓, ⚠ or "Not used" with a one-line reason, and a ⚠ row links back to its step.
   - Solar shows "Not used" when no solar sensor is set. Fuse shows ⚠ "won't charge until a house meter sensor is set" when both sensor kinds are missing with a real charger.
   - "Finish" sets `setup_complete = true` and opens the dashboard.

### Regrouped Settings page
Tabs in setup order. Each starts with a one-line purpose. Fields marked (A) go under a collapsed "Advanced" disclosure (native `<details>`).

1. **Charger:**
   - Driver (with watch-only as above), min/max current, phases. Charging efficiency (A).
   - The OCPP block: URL with the LAN hint, protocol, charge point ID, pause strategy, meter interval, then diagnostics and tests. ID tag (A) and experimental 2.1 (A).
   - HA charger entities (when driver is `ha_entity`).
2. **Fuse protection:**
   - Main fuse, grid power sensor + invert, L1–L3 sensors.
   - (A): safety margin, failsafe current, fuse recovery delay, site phases, nominal voltage, stale-sensor timeout, grid power unit fallback.
3. **Electricity price:**
   - Sensor, unit, VAT included, VAT %, day/night transfer + night hours, tax, margin.
   - (A): fallback night price, currency, CO₂ intensity sensor.
4. **Solar & battery:**
   - Solar sensor, feed-in mode/price, negative-price absorb, forecast sensors, forecast confidence, house baseload, start/stop delays.
   - (A): residual grid power, solar power unit fallback.
   - Home battery as in wizard step 5, plus a line saying battery priorities are set from the dashboard's battery panel.
5. **Vehicles:** as today, plus per-vehicle (A): default mode, min/max current (existing `VehicleProfile` fields, not in the UI today).
6. **Connections:**
   - Home Assistant: enable, URL, token, Test, Auto-detect sensors.
   - MQTT: enable, host, port, user, password. Discovery prefix (A) and base topic (A).
7. **General:** language, theme, loadpoint name, timezone, "Run setup again".
8. **Logs:** unchanged.

Kept out of the UI on purpose (internal tuning or legacy): `control.tick_interval_s`, `control.min_profile_interval_s`, `home_assistant.poll_fallback_s`, `home_assistant.vehicle_soc_entity` (unused), `smart.vehicle_battery_kwh` (legacy fallback), `site.title`, plus all runtime state listed under non-goals.

Labels lose mixed-language text such as "Vähimmäisvaraus (Min SoC %)". Units go in the label, and explanations go in the help line.

## Testing
- **Backend:**
  - The completion flag defaults: an old payload counts as complete, new installs don't, and a PUT without the key keeps it.
  - The whitelist additions save.
  - The OCPP address hint, for each source in the fallback order.
- **Frontend:** `npx tsc --noEmit -p . && npm run build`.
- **Manual walkthrough in mock mode:**
  - A fresh DB shows the wizard.
  - Reloading mid-wizard returns to the same step.
  - Skip and Finish both land on the dashboard and don't show the wizard again.
  - "Run setup again" works.
  - An invalid value, e.g. an unknown timezone, shows the backend error inline.
  - An existing DB never shows the wizard.

## Left to the builder
- Component and file layout, the i18n key structure (as long as there's one entry per field), and the wizard's visual details. These include the progress indicator, wording of help texts in both languages (keep them to one line), and how the OCPP address hint is exposed.
- **Ordering:** build the shared section components and the regrouped Settings page first. The wizard then reuses them.
