# Setup Wizard and Regrouped Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take a first-time installer from "just installed" to "charging is controlled correctly" with a step-by-step wizard. Regroup the Settings page by purpose, in setup order, with a help line under every field.

**Architecture:**
- **Backend:** add a `site.setup_complete` flag, two whitelist entries, and one `GET /api/settings/hints` endpoint (HA timezone + LAN host).
- **Shared section components:** each settings area (charger, fuse, price, solar/battery, vehicle, connections, general) is one component taking `{form, patch, entities, wizard?}`. Both the Settings page tabs and the wizard steps render these same components, and every field's label and help come from a single `t.fields.<key>` entry.
- **Wizard:** a full-page view in `App` whenever `setup_complete` is false or the user chose "Run setup again".

**Tech Stack:** FastAPI + pydantic v2 + SQLAlchemy async (backend); React 19 + TypeScript + Vite + Tailwind v4 (frontend). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-13-setup-wizard-design.md`. Read it alongside this plan: it has the step contents and the reasons behind each call.

## Global Constraints

- **Text:** every user-visible string exists in both `en` and `fi` in `lataamo/frontend/src/i18n/translations.ts`. New and changed section code has no inline `fi ? … : …` strings.
- **One i18n entry per field:** `t.fields.<key> = { label, help }`, spread into the control (`<Field {...t.fields.mainFuse}>`, `<EntityPicker {...t.fields.gridPower} …>`).
  - Labels are single-language, with units in the label ("Main fuse (A)").
  - The help text is one line.
- **Saving:** only through `api.saveSettings` (the full `AppSettings` PUT). Backend errors come back as `loc: msg` strings and are shown inline, in red, next to the button that saved.
- **Styling:** use `evcc-card`/`evcc-inset`, `Field`, `NumberField`, `EntityPicker`. "Advanced" is a native `<details>`. No new dependencies.
- **No control-logic changes.**
- **Kept out of the UI:** `control.tick_interval_s`, `control.min_profile_interval_s`, `home_assistant.poll_fallback_s`, `home_assistant.vehicle_soc_entity`, `smart.vehicle_battery_kwh`, `site.title`, and runtime state (mode, plans, active vehicle, price threshold, battery boost/priorities). `smart.solar_forecast_enabled` stays only in `ChargingPlanModal`.
- **Checks:**
  - Backend, in `lataamo/backend`: `.venv/bin/pytest -q` and `.venv/bin/ruff check app tests`.
  - Frontend, in `lataamo/frontend`: `npx tsc --noEmit -p . && npm run build`.
- **Process:** write the regression test before each backend change. One commit per task. The version bump and CHANGELOG entry happen only in Task 12.
- **Manual runs (mock driver = fresh DB):**
  ```bash
  cd lataamo/backend && LATAAMO_PASSWORD=test LATAAMO_DB_PATH="$(mktemp -d)/dev.db" .venv/bin/uvicorn app.main:app --port 7070
  cd lataamo/frontend && npm run dev   # open the printed URL, sign in as lataamo / test
  ```

## Review Focus

1. **Upgrading installs:** an install upgrading from 0.4.x must never see the wizard. That includes a stored payload that also needs salvaging (an invalid field) → Task 1 test, parametrized over the salvage path.
2. **Save responses vs. typing:** a save response that arrives after the user typed more must not wipe the newer typing. This applies to the Charger step auto-save → the `save()` guard in Task 3, manual check in Task 11.
3. **HA unreachable or slow:** when the wizard or Settings opens, `GET /api/settings/hints` returns nulls (no 500, no hang past ~5 s) and the page still works → Task 2 test with `httpx.ConnectError`.
4. **"Run setup again" on a configured install:** skipping steps, "I don't have solar" and auto-detect never clear or overwrite stored sensors → manual check in Task 11.
5. **Bad stored step index:** if the index in `sessionStorage` is out of range or not a number, or storage is blocked, the wizard opens at Welcome without crashing → clamp + try/catch, manual check in Task 10.

---

### Task 1: Setup flag and save whitelist (backend)

**Files:**
- Modify: `lataamo/backend/app/core/models.py` (`SiteSettings`)
- Modify: `lataamo/backend/app/db/repository.py:33-51,118-128` (`_salvage_settings`, `load_settings`)
- Modify: `lataamo/backend/app/api/routes_settings.py:39-48` (whitelists, `put_settings`)
- Modify: `lataamo/frontend/src/types/api.ts` (`AppSettings.site`)
- Test: `lataamo/backend/tests/test_api.py`

**Interfaces:**
- Produces:
  - `SiteSettings.setup_complete: bool = False`; TS `site.setup_complete: boolean`.
  - `SETTINGS_PAGE_SMART` gains `"charging_efficiency"`; `SETTINGS_PAGE_BATTERY` gains `"power_inverted"`.

- [ ] **Step 1: Write the failing tests** in `tests/test_api.py`

```python
@pytest.mark.parametrize("needs_salvage", [False, True])
async def test_settings_from_before_the_wizard_count_as_set_up(tmp_path, needs_salvage) -> None:
    db = Database(tmp_path / "old.db")
    await db.init()
    old = json.loads(AppSettings().model_dump_json())
    del old["site"]["setup_complete"]
    if needs_salvage:
        old["charger"]["ocpp_id_tag"] = ""
    async with db.session_factory() as session:
        session.add(SettingsRow(id=1, schema_version=2, payload_json=json.dumps(old), updated_at=datetime.now(UTC)))
        await session.commit()
    try:
        assert (await Repository(db).load_settings()).site.setup_complete is True
    finally:
        await db.close()


def test_setup_flag_on_new_install_and_settings_put(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(runtime_config, "password", "test")
    with TestClient(create_app(db_path=tmp_path / "test.db", enable_ocpp=False)) as client:
        client.auth = ("lataamo", "test")
        form = client.get("/api/settings").json()
        assert form["site"]["setup_complete"] is False
        form["site"]["setup_complete"] = True
        form["battery"]["power_inverted"] = True
        form["smart"]["charging_efficiency"] = 0.85
        body = client.put("/api/settings", json=form).json()
        assert body["site"]["setup_complete"] is True
        assert body["battery"]["power_inverted"] is True
        assert body["smart"]["charging_efficiency"] == 0.85
        del form["site"]["setup_complete"]  # a tab opened before the upgrade
        assert client.put("/api/settings", json=form).json()["site"]["setup_complete"] is True
```

(Move the imports the existing salvage test does locally, plus `pytest`, to module level.)

- [ ] **Step 2: Run the tests to verify they fail**

Run: `.venv/bin/pytest tests/test_api.py -q -k "setup"`
Expected: FAIL (`KeyError: 'setup_complete'` / no such field).

- [ ] **Step 3: Implement**
  - Add the field.
  - In `load_settings`, parse the stored JSON once. Before validating, `setdefault("setup_complete", True)` on its `site` dict. Pass that dict to `_salvage_settings(data: dict)`, which now takes a dict instead of a string.
  - In `put_settings`: if `"setup_complete" not in body.site.model_fields_set`, copy `old.site.setup_complete` into the body.
  - Add the two whitelist entries.
  - Add the TS field.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `.venv/bin/pytest -q && .venv/bin/ruff check app tests` → all pass. Then, in `lataamo/frontend`: `npx tsc --noEmit -p .` → no errors.

- [ ] **Step 5: Commit** `Settings: setup_complete flag; save battery invert and charging efficiency`

---

### Task 2: Setup hints endpoint (backend)

**Files:**
- Modify: `lataamo/backend/app/integrations/ha_client.py`
- Modify: `lataamo/backend/app/api/routes_settings.py`
- Modify: `lataamo/frontend/src/api/client.ts`, `lataamo/frontend/src/types/api.ts`
- Test: `lataamo/backend/tests/test_supervisor.py`

**Interfaces:**
- Produces:
  - `HomeAssistantClient.setup_hints() -> dict[str, str | None]` with keys `time_zone` and `lan_host`.
  - `HomeAssistantClient._network_internal_url(url: str, token: str) -> str | None`.
  - `GET /api/settings/hints`.
  - TS `SetupHints = { time_zone: string | null; lan_host: string | null }` and `api.getHints(): Promise<SetupHints>`.

- [ ] **Step 1: Write the failing tests** in `tests/test_supervisor.py`

```python
async def test_setup_hints_follow_the_fallback_order(monkeypatch) -> None:
    settings = AppSettings()
    settings.home_assistant.url, settings.home_assistant.token = "http://supervisor/core", "t"
    config = {"time_zone": "Europe/Stockholm", "internal_url": "http://ha.lan:8123"}
    ws_internal = "http://192.168.1.20:8123"

    async def network_url(url, token):
        return ws_internal

    client = HomeAssistantClient(get_settings=lambda: settings)
    client._http = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, json=config)))
    monkeypatch.setattr(client, "_network_internal_url", network_url)
    monkeypatch.setenv("SUPERVISOR_TOKEN", "t")
    assert await client.setup_hints() == {"time_zone": "Europe/Stockholm", "lan_host": "192.168.1.20"}
    ws_internal = None
    assert (await client.setup_hints())["lan_host"] == "ha.lan"
    config["internal_url"] = None
    assert (await client.setup_hints())["lan_host"] is None
    ws_internal, config["internal_url"] = "http://192.168.1.20:8123", "http://ha.lan:8123"
    monkeypatch.delenv("SUPERVISOR_TOKEN")
    assert await client.setup_hints() == {"time_zone": "Europe/Stockholm", "lan_host": None}


async def test_setup_hints_survive_unreachable_ha(monkeypatch) -> None:
    settings = AppSettings()
    settings.home_assistant.url, settings.home_assistant.token = "http://supervisor/core", "t"

    def refuse(request):
        raise httpx.ConnectError("refused")

    async def no_url(url, token):
        return None

    client = HomeAssistantClient(get_settings=lambda: settings)
    client._http = httpx.AsyncClient(transport=httpx.MockTransport(refuse))
    monkeypatch.setattr(client, "_network_internal_url", no_url)
    monkeypatch.setenv("SUPERVISOR_TOKEN", "t")
    assert await client.setup_hints() == {"time_zone": None, "lan_host": None}
    settings.home_assistant.token = ""
    assert await client.setup_hints() == {"time_zone": None, "lan_host": None}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `.venv/bin/pytest tests/test_supervisor.py -q -k setup_hints`
Expected: FAIL (`AttributeError: ... setup_hints`).

- [ ] **Step 3: Implement**
  - `setup_hints()`:
    - Without a URL or token in settings, it returns nulls and makes no request.
    - Otherwise, `GET {url}/api/config` gives `time_zone` and `internal_url`. Any exception counts as "no config".
    - `lan_host` is taken only when `is_running_in_supervisor()`: first from `_network_internal_url(...)`, otherwise from `internal_url`, using `urlsplit(...).hostname`.
  - `_network_internal_url`:
    - Open one websocket to `self._ws_url(url)`, authenticate as `_run_loop` does, send `{"id": 1, "type": "network/url"}`, and return `result["internal"]` on success.
    - The whole exchange is bounded to 5 s (`asyncio.timeout`). Any exception, auth failure or `success: false` returns `None`.
    - Comment that admin access for the Supervisor token is unverified (spec, "OCPP address hint").
  - Route: `GET /api/settings/hints` returns `await controller.ha_client.setup_hints()`.
  - Add the TS type and the client call.

- [ ] **Step 4: Run the checks** (backend + `tsc`). Expected: all pass.

- [ ] **Step 5: Commit** `Settings: timezone and LAN address hints from Home Assistant`

---

### Task 3: Shared building blocks and the settings form hook

**Files:**
- Modify: `lataamo/frontend/src/components/settings/Field.tsx`
- Modify: `lataamo/frontend/src/components/EntityPicker.tsx`
- Create: `lataamo/frontend/src/components/settings/useSettingsForm.ts`
- Modify: `lataamo/frontend/src/components/SettingsView.tsx` (use the hook; no layout change yet)
- Modify: `lataamo/frontend/src/i18n/translations.ts`

**Interfaces:**
- Produces (Field.tsx):
  - `Field({ label, help?, required?, children })`. Help goes under the control. A required field gets a visible `*` after the label, with `t.settings.required` as its title.
  - `CheckField({ label, help?, checked, onChange: (v: boolean) => void })`.
  - `Advanced({ children })`: a `<details>` whose summary is `t.settings.advanced`, with children in the same grid as the card.
  - `Card({ title, purpose?, actions?, children })`: an `evcc-card` section with an h3, a one-line purpose under it, and optional `actions` on the right.
- Produces (EntityPicker): new props `help?: string`, `required?: boolean`.
  - The label is linked to the input with `useId`.
  - Under the input:
    - When `value` matches a loaded entity, it shows `t.settings.liveValue: {state} {unit}`.
    - When `value` is set, entities are loaded and none matches, it shows `t.settings.entityNotFound` in amber.
  - Its two English-only strings move to `t.settings.entityFilter` / `t.settings.entityNoMatch`.
- Produces (useSettingsForm.ts):
  ```ts
  export type Section = Exclude<keyof AppSettings, "vehicles">;
  export type Patch = <K extends Section>(section: K, partial: Partial<AppSettings[K]>) => void;
  export type SectionProps = { form: AppSettings; patch: Patch; entities: HaEntityItem[]; wizard?: boolean };
  export const SUGGESTION_FIELDS: Record<string, [Section, string]>; // autodetect key → form field
  export function useSettingsForm(): {
    form: AppSettings | null; saved: AppSettings | null; loadError: string | null;
    patch: Patch; patchVehicle: (id: string, partial: Partial<VehicleProfile>) => void;
    setVehicles: (vehicles: VehicleProfile[]) => void;
    save: (next?: AppSettings) => Promise<AppSettings | null>; saving: boolean; error: string | null;
    entities: HaEntityItem[]; reloadEntities: (url?: string, token?: string) => Promise<void>;
    applySuggestions: (s: Record<string, string>, keys?: string[]) => number;
    hints: SetupHints;
  };
  ```
  - `save(next = form)`:
    - On success it sets `saved` to the response, and replaces `form` only if `form` is still the object that was sent: `setForm(f => f === sent ? updated : f)`. Otherwise it keeps the newer edits.
    - It returns the response, or `null` with `error` set.
  - `applySuggestions` fills only empty fields, maps `battery_soc_entity`/`battery_power_entity` to `battery.soc_entity`/`power_entity`, and returns how many fields it filled.
  - `hints` starts as `{time_zone: null, lan_host: null}` and is fetched once on mount; a failure keeps the nulls.
  - Entities load on mount when HA is enabled.

- [ ] **Step 1: Implement** the components, the hook and the i18n keys: `settings.advanced`, `required`, `liveValue`, `entityNotFound`, `entityFilter`, `entityNoMatch`, in en + fi.
- [ ] **Step 2: Move SettingsView onto the hook.** Delete its own load/save/entity state. Save calls `save()` and passes a non-null result to `onSettingsSaved`. The Auto-detect button calls `applySuggestions(...)` and reports the count. Behaviour change: it now fills only empty fields.
- [ ] **Step 3: Run the frontend checks.** Expected: tsc OK, build OK.
- [ ] **Step 4: Manual check.** Settings loads, Save works, a bad timezone shows the red `timezone: …` error, and an entity picker shows the live value.
- [ ] **Step 5: Commit** `Settings: field help, live sensor values, shared form hook`

---

### Task 4: Charger section

**Files:**
- Create: `lataamo/frontend/src/components/settings/ChargerSection.tsx`
- Modify: `lataamo/frontend/src/components/settings/OcppSettings.tsx`
- Modify: `lataamo/frontend/src/components/SettingsView.tsx`, `lataamo/frontend/src/i18n/translations.ts`

**Interfaces:**
- Consumes: `SectionProps`, `Field`, `CheckField`, `Advanced`, `Card` (Task 3); `hints.lan_host` (Task 2).
- Produces:
  - `type DriverChoice = "ocpp" | "ha_entity" | "shadow" | "mock"`.
  - `driverChoice(form: AppSettings): DriverChoice`: returns `"shadow"` when `smart.shadow_mode`, otherwise `charger.driver`.
  - `ChargerSection(props: SectionProps & { snapshot: LiveSnapshot | null; lanHost: string | null; timeZone?: string; onIdBlur?: () => void })`.
  - `OcppConnect({ charger, diag, lanHost, onChange, onIdBlur })`, exported from `OcppSettings.tsx`. It holds the status pill, the URL box, the LAN hint and the charge point ID field. `OcppSettings` gains a `lanHost` prop and renders `OcppConnect` first.
  - i18n:
    - `fields.driverOcpp|driverHa|driverShadow|driverMock|minCurrent|maxCurrent|phases|efficiency|haSwitch|haCurrent|haPower|haEnergy|haStatus|chargePointId|ocppProtocol|ocppExperimental21|pauseStrategy|meterInterval|ocppIdTag`;
    - `settings.sections.charger {title, purpose}`;
    - `settings.lanHint`;
    - `setup.ocppWaiting`, `setup.ocppConnected`.

- [ ] **Step 1: Implement ChargerSection.**
  - The driver choice is a radio group, each option with its help line. The choices set:
    - `ocpp`: driver `ocpp`, shadow off.
    - `ha_entity`: driver `ha_entity`, shadow off.
    - `shadow`: driver `ha_entity`, shadow on.
    - `mock`: driver `mock`, shadow off.
  - Then min/max current and phases. In settings mode only, `smart.charging_efficiency` goes under Advanced.
  - When the choice is `ocpp`: wizard mode renders `OcppConnect`, settings mode renders the full `OcppSettings`.
  - When the driver is `ha_entity`: the five HA charger pickers.
- [ ] **Step 2: Adjust OcppSettings.**
  - The URL host is `lanHost ?? window.location.hostname`. `settings.lanHint` is always shown under the URL.
  - The status reads "✓ Connected: vendor model (firmware)" or "Waiting for the charger to connect…".
  - ID tag (`ocpp_id_tag`) and experimental 2.1 go under Advanced.
  - Labels come from `t.fields`.
- [ ] **Step 3:** The Charger tab renders `ChargerSection` with `lanHost={hints.lan_host}`. Delete its old inline JSX and the now-unused `settings.charger.*` keys. Keep the diagnostics/test-button keys that `OcppSettings` still uses.
- [ ] **Step 4: Run the frontend checks.** Expected: OK.
- [ ] **Step 5: Manual check.** Pick each of the 4 choices, Save, reload: the choice persists, and "shadow" stores driver `ha_entity`. The OCPP URL shows the hint.
- [ ] **Step 6: Commit** `Settings: Charger section with driver choices and LAN hint`

---

### Task 5: Fuse protection section

**Files:**
- Create: `lataamo/frontend/src/components/settings/FuseSection.tsx`
- Modify: `lataamo/frontend/src/components/SettingsView.tsx`, `lataamo/frontend/src/i18n/translations.ts`

**Interfaces:**
- Consumes: Task 3 building blocks.
- Produces:
  - `realCharger(form: AppSettings): boolean`: driver is not `mock` and shadow mode is off.
  - `meterStatus(form: AppSettings): "ok" | "noPhases" | "noMeter"`:
    - `ok`: all of L1–L3 are set.
    - `noPhases`: the grid sensor is set, but not all three phases.
    - `noMeter`: otherwise. One or two phase sensors count as missing.
  - `FuseSection(props: SectionProps)`.
  - i18n:
    - `fields.mainFuse|gridPower|gridInverted|phaseCurrents|safetyMargin|failsafeCurrent|fuseRecovery|sitePhases|nominalVoltage|staleTimeout|gridPowerUnit`;
    - `settings.sections.fuse`;
    - `setup.warnNoPhases`, `setup.warnNoMeter`.

- [ ] **Step 1: Implement.**
  - Fields: main fuse; grid power picker (`required`) with invert checkbox; one "phase currents" group with three pickers labelled L1/L2/L3 (`phaseCurrents.help` says "recommended").
  - Advanced: safety margin, failsafe current, fuse recovery delay, site phases, nominal voltage, stale-sensor timeout, grid power unit.
  - The grid power help line is: "Should read positive while you use power from the grid; if not, tick Invert."
  - Warnings, both `role="alert"`, in amber:
    - `noPhases` shows `warnNoPhases`.
    - `noMeter` shows `warnNoMeter`, only when `realCharger(form)`. Copy, per the spec: "Lataamo won't charge: without a house meter it holds the charger at the failsafe current (0 A)."
- [ ] **Step 2:** Add the "fuse" tab. Remove these fields from the old tabs and delete their unused i18n keys.
- [ ] **Step 3: Run the frontend checks.** Expected: OK.
- [ ] **Step 4: Manual check.** With driver OCPP, clear both sensor kinds: the 0 A warning shows. Set grid only: the phase warning shows. Set L1–L3: no warning.
- [ ] **Step 5: Commit** `Settings: Fuse protection section with house meter warnings`

---

### Task 6: Electricity price section

**Files:**
- Create: `lataamo/frontend/src/components/settings/PriceSection.tsx`
- Modify: `lataamo/frontend/src/components/SettingsView.tsx`, `lataamo/frontend/src/i18n/translations.ts`

**Interfaces:**
- Consumes: Task 3 building blocks.
- Produces:
  - `PriceSection(props: SectionProps)`.
  - i18n:
    - `fields.priceSensor|priceUnit|includesVat|vat|sameDayNight|transfer|dayTransfer|nightTransfer|nightStart|nightEnd|electricityTax|supplierMargin|fallbackNightPrice|currency|co2Sensor`;
    - `settings.sections.price`.
  - The existing `priceUnitAuto/Detected/None` keys move under `settings.price`.

- [ ] **Step 1: Implement.**
  - Fields: price picker; unit select with the detected unit (the existing logic); VAT included; VAT %.
  - "Same day and night":
    - It is local state, initialised to `day === night`.
    - While it is ticked, show one `fields.transfer` input that writes both `grid_transfer_day_c` and `grid_transfer_night_c`.
    - Ticking it copies the day price into the night price.
    - Unticked, show the day price, the night price, and `night_start_hour`/`night_end_hour` as `<select>` 0–23 shown as `HH:00`.
  - Then tax and margin.
  - Advanced: fallback night price, currency, CO₂ sensor.
- [ ] **Step 2:** Add the "price" tab. Remove these fields from the old tabs and delete their unused keys.
- [ ] **Step 3: Run the frontend checks.** Expected: OK.
- [ ] **Step 4: Manual check.** Untick "same", set night 23–6, Save, reload: the values persist.
- [ ] **Step 5: Commit** `Settings: Electricity price section with night tariff hours`

---

### Task 7: Solar & battery section

**Files:**
- Create: `lataamo/frontend/src/components/settings/SolarSection.tsx`
- Modify: `lataamo/frontend/src/components/SettingsView.tsx`, `lataamo/frontend/src/i18n/translations.ts`

**Interfaces:**
- Consumes: Task 3 building blocks.
- Produces:
  - `SolarSection(props: SectionProps)` and `BatterySection(props: SectionProps)`.
  - i18n:
    - `fields.solarPower|feedinMode|feedinDeduction|feedinFixed|absorbNegative|forecastToday|forecastTomorrow|forecastConfidence|baseload|enableDelay|disableDelay|residualGrid|solarPowerUnit|batteryEnabled|batteryPower|batteryInverted|batterySoc|batteryCapacity|batteryLock`;
    - `settings.sections.solar`, `settings.batteryPrioritiesNote`.

- [ ] **Step 1: Implement.**
  - **Solar, both modes:** solar picker, forecast today/tomorrow, feed-in mode + price. The price field is `feedinDeduction` when the mode is `spot`, `feedinFixed` otherwise.
  - **Solar, settings mode only:** negative-price absorb, forecast confidence, house baseload, start/stop delays (`control.enable_delay_s`/`disable_delay_s`). Advanced: residual grid power, solar power unit.
  - **Battery, same in both modes:** the enabled checkbox; when enabled, power picker + invert, SoC, capacity, discharge lock; the priorities note.
- [ ] **Step 2:** Add the "solar" tab (both sections). Remove these fields from the old tabs and delete their unused keys.
- [ ] **Step 3: Run the frontend checks.** Expected: OK.
- [ ] **Step 4: Manual check.** Tick battery invert, Save, reload: it persists (Task 1 whitelist).
- [ ] **Step 5: Commit** `Settings: Solar and home battery section`

---

### Task 8: Vehicles section

**Files:**
- Create: `lataamo/frontend/src/components/settings/VehicleSection.tsx`
- Modify: `lataamo/frontend/src/components/SettingsView.tsx`, `lataamo/frontend/src/i18n/translations.ts`

**Interfaces:**
- Consumes: `patchVehicle`, `setVehicles` (Task 3).
- Produces:
  - `newVehicle(name: string): VehicleProfile` (the current `addVehicle` defaults).
  - `VehicleFields({ vehicle, onChange, entities, wizard }: { vehicle: VehicleProfile; onChange: (p: Partial<VehicleProfile>) => void; entities: HaEntityItem[]; wizard?: boolean })`.
  - i18n:
    - `fields.vehicleName|vehicleCapacity|vehicleLimit|vehicleMinSoc|vehicleSoc|vehicleRange|vehicleOdometer|vehicleDefaultMode|vehicleMinCurrent|vehicleMaxCurrent`;
    - `settings.sections.vehicles`, `settings.addVehicle`, `settings.newVehicleName`, `settings.chargerDefault`.

- [ ] **Step 1: Implement.**
  - **Both modes:** name, capacity, charge limit %, SoC sensor.
  - **Settings mode only:** min SoC, range, odometer.
  - **Advanced (settings only):**
    - Default mode: `""` plus the five modes with `t.modes` labels. `""` means `null`.
    - Min/max current: a `<select>` whose first option is `settings.chargerDefault` (`null`), then 6–16 (min) and 6–32 (max).
- [ ] **Step 2:** The Vehicles tab maps `VehicleFields` over `form.vehicles` and keeps add/delete. The guest profile can't be deleted.
- [ ] **Step 3: Run the frontend checks.** Expected: OK.
- [ ] **Step 4: Manual check.** Set a per-vehicle max current, then reset it to the charger default; after Save + reload it is `null`.
- [ ] **Step 5: Commit** `Settings: Vehicles section with per-vehicle defaults`

---

### Task 9: Connections and General sections; retire the old tabs

**Files:**
- Create: `lataamo/frontend/src/components/settings/ConnectionsSection.tsx`, `lataamo/frontend/src/components/settings/GeneralSection.tsx`
- Modify: `lataamo/frontend/src/components/SettingsView.tsx`, `lataamo/frontend/src/i18n/translations.ts`

**Interfaces:**
- Consumes: `reloadEntities`, `applySuggestions` (Task 3).
- Produces:
  - `HaConnection(props: SectionProps & { onTested: (ok: boolean) => void; onAutodetect?: () => void })`:
    - The Test button and the validation result list.
    - Wizard mode hides the enable checkbox and Auto-detect, and editing the URL or token also sets `enabled: true`.
  - `MqttSection(props: SectionProps)`.
  - `GeneralSection(props: SectionProps & { onRunSetup?: () => void })`:
    - Language, applied at once with `setLang` + patch. Timezone.
    - Settings mode only: theme, loadpoint name, and a "Run setup again" button when `onRunSetup` is given.
  - `SettingsView` gains the prop `onRunSetup?: () => void`.
  - i18n:
    - `fields.haEnabled|haUrl|haToken|mqttEnabled|mqttHost|mqttPort|mqttUser|mqttPassword|mqttPrefix|mqttBaseTopic|language|theme|loadpointName|timezone`;
    - `settings.sections.connections|general`, `settings.runSetup`.

- [ ] **Step 1: Implement both files.** MQTT discovery prefix and base topic go under Advanced.
- [ ] **Step 2: Set the final tab list:** `charger, fuse, price, solar, vehicles, connections, general, logs`. The default tab is `charger`. Each tab starts with its `Card` purpose line.
  - Delete the old `ha`, `site`, `tariff`, `mqtt` tabs.
  - Delete every i18n key that no longer has a reference: grep each `t.settings.*` key under `ha`, `site`, `tariff`, `mqtt`, `tabs`.
- [ ] **Step 3: Run the frontend checks.** Expected: OK.
- [ ] **Step 4: Manual check.** Every field listed in the spec's "Regrouped Settings page" appears exactly once. Grep `SettingsView.tsx` and `settings/*.tsx` for `fi ?` in field labels: none left (diagnostics in `OcppSettings` may keep theirs).
- [ ] **Step 5: Commit** `Settings: regrouped tabs in setup order`

---

### Task 10: Wizard shell, Welcome and Done steps, App gating

**Files:**
- Create: `lataamo/frontend/src/components/SetupWizard.tsx`
- Modify: `lataamo/frontend/src/App.tsx`, `lataamo/frontend/src/i18n/translations.ts`

**Interfaces:**
- Consumes: every section component (Tasks 4–9), `useSettingsForm` (Task 3), `meterStatus`/`realCharger` (Task 5), `driverChoice` (Task 4).
- Produces:
  - `SetupWizard({ snapshot, onDone }: { snapshot: LiveSnapshot | null; onDone: (s: AppSettings) => void })`.
  - `STEPS = ["welcome", "charger", "fuse", "price", "solar", "vehicle", "done"] as const`.
  - `sessionStorage` key `lataamo_setup_step`.
  - i18n `setup.*`: step titles + one-line intros, `next`, `back`, `skipSetup`, `skippedNote`, `finish`, `haConnected`, `noSolar`, `vehicleMoreHint`, Done row reasons, `fix`.

- [ ] **Step 1: Build the wizard shell.**
  - A progress row of step titles, with the current step highlighted.
  - Back never saves.
  - Next calls `save()`. On `null`, it stays on the step and shows `error` inline. Otherwise it advances.
  - The step index is read from and written to `sessionStorage`, inside try/catch. A stored value that is not an integer in range becomes 0.
  - "Skip setup" is on every step:
    - It shows `skippedNote` ("You can run setup again from Settings → General").
    - It calls `save({...saved, site: {...saved.site, setup_complete: true}})`, so unreviewed edits on the current step aren't stored, clears the stored step, then calls `onDone`.
- [ ] **Step 2: Welcome step.**
  - `GeneralSection` with `wizard`.
  - If `snapshot?.telemetry.ha_connected`, show `setup.haConnected`. Otherwise show `HaConnection` with `wizard`; `onTested(true)` reloads the entities using the typed URL and token.
  - Prefill the timezone once: when `hints.time_zone` is set, `saved.site.timezone === "Europe/Helsinki"` (the default) and the two differ, patch it.
- [ ] **Step 3: Middle steps (plain for now).** Each renders its section(s) with `wizard`:
  - charger: `ChargerSection` with `lanHost={hints.lan_host}`.
  - fuse: `FuseSection`.
  - price: `PriceSection`.
  - solar: `SolarSection` + `BatterySection`.
  - vehicle: `VehicleFields` for the first non-guest vehicle, plus `vehicleMoreHint`.
- [ ] **Step 4: Done step.** One row each for Charger, Fuse, Price, Solar and Vehicle, showing ✓ / ⚠ / "Not used" with a one-line reason. A ⚠ row has a `fix` button that jumps to its step. The rules:
  - **Charger:**
    - ocpp + `ocpp_diagnostics.connected` → ✓ with vendor/model; ocpp not connected → ⚠ waiting.
    - ha_entity with a switch and a current entity → ✓; ha_entity missing either → ⚠.
    - shadow → ✓ "watch only".
    - mock → ⚠ "demo, nothing is controlled".
  - **Fuse:**
    - `noMeter` with `realCharger` → ⚠ "won't charge until a house meter sensor is set".
    - `noMeter` without a real charger → "Not used".
    - `noPhases` → ✓ "total grid power only".
    - `ok` → ✓.
  - **Price:** price sensor set → ✓; unset → ⚠.
  - **Solar:** no solar sensor → "Not used"; set → ✓.
  - **Vehicle:** ✓ with name · capacity.
  - "Finish" calls `save({...saved, site: {...saved.site, setup_complete: true}})`, clears the stored step, then calls `onDone`.
- [ ] **Step 5: Gate the wizard in App.**
  - Add `const [setupOpen, setSetupOpen] = useState(false)`.
  - After all hooks: when `settings && (!settings.site.setup_complete || setupOpen)`, return the wizard, full page.
  - `onDone` runs the same handler as `onSettingsSaved` (theme, language, prices), then `setSetupOpen(false)` and `setPage("dashboard")`.
  - Pass `onRunSetup={() => setSetupOpen(true)}` to `SettingsView` → `GeneralSection`.
- [ ] **Step 6: Run the frontend checks.** Expected: OK.
- [ ] **Step 7: Manual check.**
  - A fresh DB shows the wizard.
  - A reload on step 3 returns to step 3.
  - Set `sessionStorage.lataamo_setup_step = "99"` and reload: Welcome opens.
  - Skip lands on the dashboard, and a reload doesn't show the wizard.
  - "Run setup again" opens it; Finish returns to the dashboard.
  - An invalid timezone shows the backend error inline on Welcome.
- [ ] **Step 8: Commit** `Setup wizard: steps, skip, finish and resume after reload`

---

### Task 11: Wizard live behaviour

**Files:**
- Modify: `lataamo/frontend/src/components/SetupWizard.tsx`, `lataamo/frontend/src/i18n/translations.ts`

**Interfaces:**
- Consumes: `applySuggestions`, `reloadEntities`, `saved`, `save` (Task 3); `driverChoice` (Task 4); `newVehicle` (Task 8).
- Produces: `STEP_SUGGESTIONS: Partial<Record<(typeof STEPS)[number], string[]>>`:
  - fuse: `grid_power_entity`, `phase_l1_current_entity`, `phase_l2_current_entity`, `phase_l3_current_entity`.
  - price: `price_entity`.
  - solar: `solar_power_entity`, `solar_forecast_entity`, `solar_forecast_tomorrow_entity`, `battery_soc_entity`, `battery_power_entity`.

- [ ] **Step 1: Entities and auto-detect.**
  - Each time a step opens, call `reloadEntities()`.
  - The first time a step after Welcome opens (this also covers a reload mid-wizard), fetch `api.autodetectHaEntities()` once and keep the suggestions in state.
  - When a step opens or the suggestions arrive, call `applySuggestions(suggestions, STEP_SUGGESTIONS[step])` at most once per step per wizard session (a `useRef<Set>`). It saves nothing; Next does.
- [ ] **Step 2: Charger step auto-save.**
  - While the step is `charger`, save as soon as `driverChoice(form)` differs from `driverChoice(saved)`.
  - Pass `onIdBlur` that saves when `form.charger.ocpp_charge_point_id !== saved.charger.ocpp_charge_point_id`.
  - Show "Waiting for the charger to connect…" with a note that Next is allowed meanwhile.
- [ ] **Step 3: Solar step.** It gets a `noSolar` button that advances without saving and without clearing anything.
- [ ] **Step 4: Vehicle step.** If no non-guest vehicle exists, add `newVehicle(t.settings.newVehicleName)` to the form when the step opens. Next saves it.
- [ ] **Step 5: Run the frontend checks.** Expected: OK.
- [ ] **Step 6: Manual checks.**
  - **Charger auto-save:** choose OCPP; the network tab shows a PUT at once. Then type a max current within a second: the typed value survives the PUT response (Review Focus 2).
  - **"Run setup again" on a configured install:** press "I don't have solar" and Next through every step, then open Settings. No stored sensor was cleared or replaced (Review Focus 4).
- [ ] **Step 7: Commit** `Setup wizard: auto-detect per step, live charger connection`

---

### Task 12: Release 0.5.0

**Files:**
- Modify: `lataamo/config.yaml`, `lataamo/backend/pyproject.toml`, `lataamo/frontend/package.json`, `lataamo/frontend/package-lock.json` (version `0.5.0`)
- Modify: `lataamo/CHANGELOG.md`, `lataamo/DOCS.md` ("Installation & First Startup", "Configuring Sensors")

- [ ] **Step 1: Bump the version** in the four files, then run `.venv/bin/pip install --no-deps -e .` in `lataamo/backend` so `importlib.metadata` reports 0.5.0.
- [ ] **Step 2: CHANGELOG.** Add a `## 0.5.0` entry:
  - New installs open a setup wizard; existing installs don't.
  - Settings is regrouped by purpose, with help text under each field.
  - New in the UI: night tariff hours, battery power invert, charging efficiency, per-vehicle defaults, OCPP ID tag, MQTT topics.
  - The OCPP URL shows Home Assistant's LAN address.
- [ ] **Step 3: DOCS.md.**
  - First startup: the wizard, and how to rerun it (Settings → General).
  - Configuring Sensors: use the new tab names. State that the house meter (a grid power sensor or all three phase currents) is required for charging with a real charger.
- [ ] **Step 4: Run all checks:** backend pytest + ruff, frontend tsc + build. Expected: all pass, including `test_reported_version_matches_pyproject`.
- [ ] **Step 5: Manual walkthrough** (spec "Testing"), on a fresh DB and then on a copy of a pre-0.5 DB:
  - The fresh DB shows the wizard; the old DB never does.
  - Reloading mid-wizard resumes the step.
  - Skip and Finish both land on the dashboard and stay there.
  - "Run setup again" works.
  - An unknown timezone shows the backend error inline.
- [ ] **Step 6: Commit** `v0.5.0: First-run setup wizard and regrouped Settings`
