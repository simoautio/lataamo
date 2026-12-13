import { useCallback, useEffect, useState } from "react";
import {
  Battery,
  Car,
  CheckCircle2,
  Cpu,
  FileText,
  Home,
  Plus,
  Radio,
  Save,
  Shield,
  Sparkles,
  Trash2,
  XCircle,
  Zap,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import { NumberField } from "./NumberField";
import { EntityPicker } from "./EntityPicker";
import { Field, inputCls } from "./settings/Field";
import { LogsTab } from "./settings/LogsTab";
import { OcppSettings } from "./settings/OcppSettings";
import type { Lang } from "../i18n/translations";
import type {
  AppSettings,
  ChargerDriverType,
  HaEntityItem,
  HaValidationResult,
  LiveSnapshot,
  ThemeMode,
} from "../types/api";

type Tab = "ha" | "charger" | "vehicles" | "site" | "tariff" | "mqtt" | "logs";
type Section = Exclude<keyof AppSettings, "vehicles">;

export function SettingsView({
  snapshot,
  timeZone,
  onSettingsSaved,
}: {
  snapshot: LiveSnapshot | null;
  /** Saved site timezone, not the one being edited. */
  timeZone?: string;
  onSettingsSaved: (s: AppSettings) => void;
}) {
  const { t, lang, setLang } = useI18n();
  const fi = lang === "fi";
  const [tab, setTab] = useState<Tab>("ha");
  const [form, setForm] = useState<AppSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [validation, setValidation] = useState<HaValidationResult | null>(null);
  const [validating, setValidating] = useState(false);
  const [haEntities, setHaEntities] = useState<HaEntityItem[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [detectMsg, setDetectMsg] = useState<string | null>(null);

  const patch = <K extends Section>(section: K, partial: Partial<AppSettings[K]>) =>
    setForm((f) => f && { ...f, [section]: { ...f[section], ...partial } });

  const loadHaEntities = useCallback(async (url?: string, token?: string) => {
    try {
      const res = await api.listHaEntities(url, token);
      setHaEntities(res.entities || []);
    } catch {
      setHaEntities([]);
    }
  }, []);

  useEffect(() => {
    api
      .getSettings()
      .then((s) => {
        setForm(s);
        if (s.home_assistant.enabled && s.home_assistant.url) {
          loadHaEntities(s.home_assistant.url, s.home_assistant.token);
        }
      })
      .catch((err) => setLoadError(err instanceof Error ? err.message : String(err)));
  }, [loadHaEntities]);

  if (!form) {
    return (
      <div role={loadError ? "alert" : undefined} className={`py-12 text-center text-sm ${loadError ? "text-rose-500" : "text-slate-400"}`}>
        {loadError ? `${t.app.backendError}: ${loadError}` : t.settings.loading}
      </div>
    );
  }

  const save = async () => {
    setSaving(true);
    setSavedMsg(null);
    try {
      const updated = await api.saveSettings(form);
      setForm(updated);
      onSettingsSaved(updated);
      setSavedMsg(t.settings.savedMsg);
      setSaveFailed(false);
    } catch (err) {
      setSavedMsg(`${t.settings.saveFailed}: ${err instanceof Error ? err.message : String(err)}`);
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const validateHa = async () => {
    setValidating(true);
    try {
      const res = await api.validateHa(form.home_assistant.url, form.home_assistant.token, {
        grid_power: form.home_assistant.grid_power_entity,
        phase_l1: form.home_assistant.phase_l1_current_entity,
        phase_l2: form.home_assistant.phase_l2_current_entity,
        phase_l3: form.home_assistant.phase_l3_current_entity,
        solar_power: form.home_assistant.solar_power_entity,
        spot_price: form.home_assistant.price_entity,
        solar_forecast_today: form.home_assistant.solar_forecast_entity,
        solar_forecast_tomorrow: form.home_assistant.solar_forecast_tomorrow_entity,
        battery_soc: form.battery.soc_entity,
        battery_power: form.battery.power_entity,
      });
      setValidation(res);
      if (res.ok) {
        await loadHaEntities(form.home_assistant.url, form.home_assistant.token);
      }
    } finally {
      setValidating(false);
    }
  };

  const autodetectHa = async () => {
    setDetecting(true);
    setDetectMsg(null);
    try {
      await loadHaEntities(form.home_assistant.url, form.home_assistant.token);
      const res = await api.autodetectHaEntities(form.home_assistant.url, form.home_assistant.token);
      const s = res.suggestions || {};
      const count = Object.keys(s).length;
      if (count === 0) {
        setDetectMsg(
          fi
            ? "Ei löydetty uusia sensoreita — tarkista HA-yhteys tai valitse listasta."
            : "No sensors auto-detected — check HA connection or pick from the dropdown."
        );
        return;
      }
      setForm({
        ...form,
        home_assistant: {
          ...form.home_assistant,
          price_entity: s.price_entity || form.home_assistant.price_entity,
          solar_forecast_entity: s.solar_forecast_entity || form.home_assistant.solar_forecast_entity,
          solar_forecast_tomorrow_entity:
            s.solar_forecast_tomorrow_entity || form.home_assistant.solar_forecast_tomorrow_entity,
          grid_power_entity: s.grid_power_entity || form.home_assistant.grid_power_entity,
          phase_l1_current_entity:
            s.phase_l1_current_entity || form.home_assistant.phase_l1_current_entity,
          phase_l2_current_entity:
            s.phase_l2_current_entity || form.home_assistant.phase_l2_current_entity,
          phase_l3_current_entity:
            s.phase_l3_current_entity || form.home_assistant.phase_l3_current_entity,
          solar_power_entity: s.solar_power_entity || form.home_assistant.solar_power_entity,
          co2_entity: s.co2_entity || form.home_assistant.co2_entity,
        },
        battery: {
          ...form.battery,
          soc_entity: s.battery_soc_entity || form.battery.soc_entity,
          power_entity: s.battery_power_entity || form.battery.power_entity,
        },
      });
      setDetectMsg(
        fi
          ? `Löydettiin ${count} sensoria automaattisesti! Tarkista ja tallenna asetukset.`
          : `Auto-detected ${count} Home Assistant sensors! Review and click Save.`
      );
    } finally {
      setDetecting(false);
    }
  };

  const addVehicle = () => {
    const id = `ev-${Date.now()}`;
    setForm({
      ...form,
      vehicles: [
        ...form.vehicles,
        {
          id,
          name: fi ? "Uusi sähköauto" : "New EV",
          icon: "car",
          capacity_kwh: 64,
          soc_entity: "",
          range_entity: "",
          odometer_entity: "",
          min_soc_pct: 0,
          limit_soc_pct: 80,
          default_mode: null,
          min_current_a: null,
          max_current_a: null,
        },
      ],
    });
  };

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "ha", label: t.settings.tabs.ha, icon: <Home className="h-3.5 w-3.5" /> },
    { id: "charger", label: t.settings.tabs.charger, icon: <Cpu className="h-3.5 w-3.5" /> },
    { id: "vehicles", label: fi ? "Autot" : "Vehicles", icon: <Car className="h-3.5 w-3.5" /> },
    { id: "site", label: t.settings.tabs.site, icon: <Shield className="h-3.5 w-3.5" /> },
    { id: "tariff", label: t.settings.tabs.tariff, icon: <Zap className="h-3.5 w-3.5" /> },
    { id: "mqtt", label: t.settings.tabs.mqtt, icon: <Radio className="h-3.5 w-3.5" /> },
    { id: "logs", label: fi ? "Lokit" : "Logs", icon: <FileText className="h-3.5 w-3.5" /> },
  ];

  // undefined = price entity not in the loaded HA list; "" = entity has no unit.
  const detectedPriceUnit = haEntities.find(
    (e) => e.entity_id === form.home_assistant.price_entity,
  )?.unit;

  return (
    <div className="space-y-5">
      {/* Sub-navigation + Save */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="evcc-card flex w-full flex-wrap gap-1 rounded-xl p-1 md:flex-1">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                tab === item.id
                  ? "bg-sky-500/15 text-sky-800 dark:text-sky-300"
                  : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={save}
          className="flex items-center gap-2 rounded-full bg-sky-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {saving ? t.settings.saving : t.settings.save}
        </button>
      </div>

      {savedMsg && (
        <div
          role={saveFailed ? "alert" : "status"}
          className={`rounded-xl border px-4 py-2.5 text-xs ${
            saveFailed
              ? "border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300"
              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
          }`}
        >
          {savedMsg}
        </div>
      )}

      {/* TAB: Home Assistant + Live Entity Picker + Auto-Detect + Home Battery */}
      {tab === "ha" && (
        <div className="space-y-5">
          <section className="evcc-card space-y-4 rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input
                  type="checkbox"
                  checked={form.home_assistant.enabled}
                  onChange={(e) => patch("home_assistant", { enabled: e.target.checked })}
                  className="h-4 w-4 accent-emerald-500"
                />
                {t.settings.ha.enable}
                {haEntities.length > 0 && (
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-caption font-medium text-emerald-600 dark:text-emerald-400">
                    {haEntities.length} {fi ? "entiteettiä ladattu" : "entities loaded"}
                  </span>
                )}
              </label>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={detecting}
                  onClick={autodetectHa}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-300"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {detecting
                    ? fi
                      ? "Tunnistetaan..."
                      : "Detecting..."
                    : fi
                      ? "Tunnista HA-sensorit"
                      : "Auto-Detect Sensors"}
                </button>
                <button
                  type="button"
                  disabled={validating}
                  onClick={validateHa}
                  className="rounded-xl border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-600 hover:bg-sky-500/20 dark:text-sky-300"
                >
                  {validating ? t.settings.ha.testing : t.settings.ha.testBtn}
                </button>
              </div>
            </div>

            {detectMsg && (
              <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-600 dark:text-sky-300">
                {detectMsg}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t.settings.ha.url}>
                <input
                  value={form.home_assistant.url}
                  onChange={(e) => patch("home_assistant", { url: e.target.value })}
                  placeholder="http://supervisor/core"
                  className={inputCls}
                />
              </Field>
              <Field label={t.settings.ha.token}>
                <input
                  type="password"
                  value={form.home_assistant.token}
                  autoComplete="new-password"
                  onChange={(e) => patch("home_assistant", { token: e.target.value })}
                  placeholder={fi?"Tyhjä säilyttää nykyisen avaimen":"Leave blank to keep saved token"}
                  className={inputCls}
                />
              </Field>

              <EntityPicker
                label={t.settings.ha.gridPower}
                value={form.home_assistant.grid_power_entity}
                onChange={(v) => patch("home_assistant", { grid_power_entity: v })}
                entities={haEntities}
                categories={["power", "sensor"]}
                placeholder="sensor.shelly_3em_total_power"
              />
              <EntityPicker
                label={t.settings.ha.solarPower}
                value={form.home_assistant.solar_power_entity}
                onChange={(v) => patch("home_assistant", { solar_power_entity: v })}
                entities={haEntities}
                categories={["power", "sensor"]}
                placeholder="sensor.inverter_active_power"
              />
              <EntityPicker
                label={t.settings.ha.spotPrice}
                value={form.home_assistant.price_entity}
                onChange={(v) => patch("home_assistant", { price_entity: v })}
                entities={haEntities}
                categories={["price", "sensor"]}
                placeholder="sensor.nordpool_kwh_fi_eur_3_10_0255"
              />
              <EntityPicker
                label={fi ? "CO₂-intensiteetti (valinnainen)" : "CO₂ Intensity Entity (optional)"}
                value={form.home_assistant.co2_entity}
                onChange={(v) => patch("home_assistant", { co2_entity: v })}
                entities={haEntities}
                categories={["co2", "sensor"]}
                placeholder="sensor.electricity_maps_co2_intensity"
              />
              <EntityPicker
                label={t.settings.ha.solarForecastToday}
                value={form.home_assistant.solar_forecast_entity}
                onChange={(v) => patch("home_assistant", { solar_forecast_entity: v })}
                entities={haEntities}
                categories={["solar_forecast", "sensor"]}
                placeholder="sensor.solcast_pv_forecast_forecast_today"
              />
              <EntityPicker
                label={t.settings.ha.solarForecastTomorrow}
                value={form.home_assistant.solar_forecast_tomorrow_entity}
                onChange={(v) => patch("home_assistant", { solar_forecast_tomorrow_entity: v })}
                entities={haEntities}
                categories={["solar_forecast", "sensor"]}
                placeholder="sensor.solcast_pv_forecast_forecast_tomorrow"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              {(["phase_l1_current_entity", "phase_l2_current_entity", "phase_l3_current_entity"] as const).map(
                (field, idx) => (
                  <EntityPicker
                    key={field}
                    label={`L${idx + 1} ${t.settings.ha.phaseCurrent}`}
                    value={form.home_assistant[field]}
                    onChange={(v) => patch("home_assistant", { [field]: v })}
                    entities={haEntities}
                    categories={["current", "sensor"]}
                    placeholder={`sensor.meter_current_l${idx + 1}`}
                  />
                )
              )}
            </div>

            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={form.home_assistant.grid_power_inverted}
                onChange={(e) => patch("home_assistant", { grid_power_inverted: e.target.checked })}
                className="h-4 w-4 accent-emerald-500"
              />
              {t.settings.ha.invertGrid}
            </label>

            {validation && (
              <div className="evcc-inset rounded-xl p-4 text-xs">
                <div className="mb-2 flex items-center gap-2 font-medium">
                  {validation.ok ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <XCircle className="h-4 w-4 text-rose-500" />
                  )}
                  <span>{validation.ha_message}</span>
                </div>
                <div className="space-y-1">
                  {Object.entries(validation.entities).map(([key, info]) => (
                    <div key={key} className="flex items-center justify-between">
                      <span className="font-mono text-slate-500">{info.entity_id}</span>
                      {info.valid ? (
                        <span className="text-emerald-600 dark:text-emerald-400">
                          OK: {info.state} {info.unit}
                        </span>
                      ) : (
                        <span className="text-rose-500">{info.error}</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Home Battery Sensors */}
          <section className="evcc-card space-y-4 rounded-2xl p-5">
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input
                type="checkbox"
                checked={form.battery.enabled}
                onChange={(e) => patch("battery", { enabled: e.target.checked })}
                className="h-4 w-4 accent-teal-500"
              />
              <Battery className="h-4 w-4 text-teal-500" />
              {fi ? "Kotiakku (Home Battery -koordinaatio)" : "Home Battery Coordination (optional)"}
            </label>

            {form.battery.enabled && (
              <div className="grid gap-4 sm:grid-cols-3">
                <EntityPicker
                  label={fi ? "Kotiakun tehosensori (+ purku, - lataus)" : "Battery Power Entity (+ discharge, - charge)"}
                  value={form.battery.power_entity}
                  onChange={(v) => patch("battery", { power_entity: v })}
                  entities={haEntities}
                  categories={["power", "sensor"]}
                  placeholder="sensor.battery_power"
                />
                <EntityPicker
                  label={fi ? "Kotiakun varaustaso (SoC %)" : "Battery SoC Entity (%)"}
                  value={form.battery.soc_entity}
                  onChange={(v) => patch("battery", { soc_entity: v })}
                  entities={haEntities}
                  categories={["battery_soc", "sensor"]}
                  placeholder="sensor.battery_soc"
                />
                <EntityPicker
                  label={fi ? "Purun esto (ON estää purun)" : "Discharge lock switch (ON blocks discharge)"}
                  value={form.battery.discharge_lock_entity}
                  onChange={(v) => patch("battery", { discharge_lock_entity: v })}
                  entities={haEntities} categories={["switch"]}
                  placeholder="switch.inverter_discharge_lock"
                />
                <Field label={fi ? "Kapasiteetti (kWh)" : "Capacity (kWh)"}>
                  <NumberField
                    value={form.battery.capacity_kwh}
                    onChange={(v) => patch("battery", { capacity_kwh: v })}
                    className={inputCls}
                  />
                </Field>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB: Charger & Built-in OCPP */}
      {tab === "charger" && (
        <div className="space-y-5">
          <section className="evcc-card rounded-2xl p-5">
            <h3 className="mb-4 text-sm font-semibold">{t.settings.charger.sectionTitle}</h3>
            <label className="mb-4 flex items-start gap-3 text-sm">
              <input type="checkbox" checked={form.smart.shadow_mode}
                onChange={e => {
                  patch("smart", { shadow_mode: e.target.checked });
                  if (e.target.checked) patch("charger", { driver: "ha_entity" });
                }} />
              {fi ? "Varjotila · Seuraa Home Assistantin latausantureita lähettämättä ohjauskomentoja. Poistaminen palauttaa ohjauksen."
                  : "Shadow mode · Observe Home Assistant charger sensors without sending commands. Unchecking enables live control."}
            </label>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label={t.settings.charger.activeDriver}>
                <select
                  disabled={form.smart.shadow_mode}
                  value={form.charger.driver}
                  onChange={(e) => patch("charger", { driver: e.target.value as ChargerDriverType })}
                  className={inputCls}
                >
                  <option value="ocpp">{t.settings.charger.driverOcpp}</option>
                  <option value="ha_entity">{t.settings.charger.driverHa}</option>
                  <option value="mock">{t.settings.charger.driverMock}</option>
                </select>
              </Field>
              <Field label={t.settings.charger.minCurrent}>
                <NumberField
                  min={6}
                  max={16}
                  value={form.charger.min_current_a}
                  onChange={(v) => patch("charger", { min_current_a: v })}
                  className={inputCls}
                />
              </Field>
              <Field label={t.settings.charger.maxCurrent}>
                <NumberField
                  min={6}
                  max={32}
                  value={form.charger.max_current_a}
                  onChange={(v) => patch("charger", { max_current_a: v })}
                  className={inputCls}
                />
              </Field>
              <Field label={t.settings.charger.defaultPhases}>
                <select
                  value={form.charger.default_phases}
                  onChange={(e) => patch("charger", { default_phases: Number(e.target.value) })}
                  className={inputCls}
                >
                  <option value={3}>{t.settings.charger.phases3}</option>
                  <option value={1}>{t.settings.charger.phases1}</option>
                </select>
              </Field>
            </div>
          </section>

          <OcppSettings
            snapshot={snapshot}
            charger={form.charger}
            shadowMode={form.smart.shadow_mode}
            onChange={(p) => patch("charger", p)}
            timeZone={timeZone}
          />

          {form.charger.driver === "ha_entity" && (
            <section className="evcc-card rounded-2xl p-5">
              <h3 className="mb-4 text-sm font-semibold">{t.settings.charger.haFallbackTitle}</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <EntityPicker
                  label={t.settings.charger.haSwitch}
                  value={form.charger.ha_switch_entity}
                  onChange={(v) => patch("charger", { ha_switch_entity: v })}
                  entities={haEntities}
                  categories={["switch", "input_boolean"]}
                />
                <EntityPicker
                  label={t.settings.charger.haCurrent}
                  value={form.charger.ha_current_entity}
                  onChange={(v) => patch("charger", { ha_current_entity: v })}
                  entities={haEntities}
                  categories={["number", "input_number"]}
                />
                <EntityPicker
                  label={t.settings.charger.haPower}
                  value={form.charger.ha_power_entity}
                  onChange={(v) => patch("charger", { ha_power_entity: v })}
                  entities={haEntities}
                  categories={["power", "sensor"]}
                />
                <EntityPicker
                  label={fi ? "Laturin energiamittari (Wh tai kWh)" : "Charger energy meter (Wh or kWh)"}
                  value={form.charger.ha_energy_entity}
                  onChange={(v) => patch("charger", { ha_energy_entity: v })}
                  entities={haEntities} categories={["sensor"]}
                />
                <EntityPicker
                  label={t.settings.charger.haStatus}
                  value={form.charger.ha_status_entity}
                  onChange={(v) => patch("charger", { ha_status_entity: v })}
                  entities={haEntities}
                  categories={["sensor"]}
                />
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB: Vehicles Manager */}
      {tab === "vehicles" && (
        <div className="space-y-4">
          {form.vehicles.map((veh, idx) => (
            <section key={veh.id} className="evcc-card space-y-4 rounded-2xl p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-semibold">
                  <Car className="h-4 w-4 text-emerald-500" />
                  <span>{veh.name}</span>
                  <span className="font-mono text-caption text-slate-500">({veh.id})</span>
                </div>
                {form.vehicles.length > 1 && veh.id !== "guest" && (
                  <button
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        vehicles: form.vehicles.filter((v) => v.id !== veh.id),
                      })
                    }
                    className="text-rose-500 hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Field label={fi ? "Auton nimi" : "Vehicle Name"}>
                  <input
                    value={veh.name}
                    onChange={(e) => {
                      const next = [...form.vehicles];
                      next[idx] = { ...veh, name: e.target.value };
                      setForm({ ...form, vehicles: next });
                    }}
                    className={inputCls}
                  />
                </Field>
                <Field label={fi ? "Akun kapasiteetti (kWh)" : "Battery Capacity (kWh)"}>
                  <NumberField
                    value={veh.capacity_kwh}
                    onChange={(v) => {
                      const next = [...form.vehicles];
                      next[idx] = { ...veh, capacity_kwh: v };
                      setForm({ ...form, vehicles: next });
                    }}
                    className={inputCls}
                  />
                </Field>
                <Field label={fi ? "Vähimmäisvaraus (Min SoC %)" : "Emergency Min SoC (%)"}>
                  <NumberField
                    min={0}
                    max={80}
                    value={veh.min_soc_pct}
                    onChange={(v) => {
                      const next = [...form.vehicles];
                      next[idx] = { ...veh, min_soc_pct: v };
                      setForm({ ...form, vehicles: next });
                    }}
                    className={inputCls}
                  />
                </Field>
                <Field label={fi ? "Oletuslatausraja (Limit SoC %)" : "Default Limit SoC (%)"}>
                  <NumberField
                    min={20}
                    max={100}
                    value={veh.limit_soc_pct}
                    onChange={(v) => {
                      const next = [...form.vehicles];
                      next[idx] = { ...veh, limit_soc_pct: v };
                      setForm({ ...form, vehicles: next });
                    }}
                    className={inputCls}
                  />
                </Field>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <EntityPicker
                  label={fi ? "HA Varaustaso-sensori (SoC %)" : "HA Battery SoC Entity (%)"}
                  value={veh.soc_entity}
                  onChange={(v) => {
                    const next = [...form.vehicles];
                    next[idx] = { ...veh, soc_entity: v };
                    setForm({ ...form, vehicles: next });
                  }}
                  entities={haEntities}
                  categories={["battery_soc", "sensor"]}
                  placeholder="sensor.ev_battery_level"
                />
                <EntityPicker
                  label={fi ? "HA Toimintamatka-sensori (km)" : "HA Range Entity (km, optional)"}
                  value={veh.range_entity}
                  onChange={(v) => {
                    const next = [...form.vehicles];
                    next[idx] = { ...veh, range_entity: v };
                    setForm({ ...form, vehicles: next });
                  }}
                  entities={haEntities}
                  categories={["distance", "sensor"]}
                  placeholder="sensor.ev_range"
                />
                <EntityPicker
                  label={fi ? "HA Matkamittari (km)" : "HA Odometer Entity (km, optional)"}
                  value={veh.odometer_entity}
                  onChange={(v) => {
                    const next = [...form.vehicles];
                    next[idx] = { ...veh, odometer_entity: v };
                    setForm({ ...form, vehicles: next });
                  }}
                  entities={haEntities}
                  categories={["distance", "sensor"]}
                  placeholder="sensor.ev_odometer"
                />
              </div>
            </section>
          ))}

          <button
            type="button"
            onClick={addVehicle}
            className="evcc-card inline-flex w-full items-center justify-center gap-2 rounded-2xl py-3 text-xs font-semibold hover:border-emerald-500"
          >
            <Plus className="h-4 w-4 text-emerald-500" />
            {fi ? "Lisää sähköauto" : "Add Vehicle Profile"}
          </button>
        </div>
      )}

      {/* TAB: Site, Fuse, Solar Forecast Confidence & Theme */}
      {tab === "site" && (
        <section className="evcc-card grid gap-4 rounded-2xl p-5 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={fi ? "Latauspisteen nimi" : "Loadpoint Name"}>
            <input
              value={form.site.loadpoint_name}
              onChange={(e) => patch("site", { loadpoint_name: e.target.value })}
              className={inputCls}
            />
          </Field>
          <Field label={t.settings.site.language}>
            <select
              value={form.site.language ?? lang}
              onChange={(e) => {
                const next = e.target.value as Lang;
                setLang(next);
                patch("site", { language: next });
              }}
              className={inputCls}
            >
              <option value="fi">Suomi (Finnish)</option>
              <option value="en">English</option>
            </select>
          </Field>
          <Field label={fi ? "Teema" : "Theme"}>
            <select
              value={form.site.theme}
              onChange={(e) => patch("site", { theme: e.target.value as ThemeMode })}
              className={inputCls}
            >
              <option value="system">{fi ? "Järjestelmä" : "System"}</option>
              <option value="dark">{fi ? "Tumma" : "Dark"}</option>
              <option value="light">{fi ? "Vaalea" : "Light"}</option>
            </select>
          </Field>
          <Field label={t.settings.site.mainFuse}>
            <NumberField
              value={form.site.main_fuse_a}
              onChange={(v) => patch("site", { main_fuse_a: v })}
              className={inputCls}
            />
          </Field>
          <Field label={t.settings.site.safetyMargin}>
            <NumberField
              step="0.01"
              value={form.site.fuse_safety_margin}
              onChange={(v) => patch("site", { fuse_safety_margin: v })}
              className={inputCls}
            />
          </Field>
          <Field label={t.settings.site.failsafeCurrent}>
            <NumberField
              value={form.site.failsafe_current_a}
              onChange={(v) => patch("site", { failsafe_current_a: v })}
              className={inputCls}
            />
          </Field>
          <Field label={t.settings.site.enableDelay}>
            <NumberField
              value={form.control.enable_delay_s}
              onChange={(v) => patch("control", { enable_delay_s: v })}
              className={inputCls}
            />
          </Field>
          <Field label={t.settings.site.disableDelay}>
            <NumberField
              value={form.control.disable_delay_s}
              onChange={(v) => patch("control", { disable_delay_s: v })}
              className={inputCls}
            />
          </Field>
          <Field label={t.settings.site.fuseRecovery}>
            <NumberField
              value={form.control.fuse_recovery_delay_s}
              onChange={(v) => patch("control", { fuse_recovery_delay_s: v })}
              className={inputCls}
            />
          </Field>
          <Field label={t.settings.site.solarConfidence}>
            <NumberField
              step="0.05"
              min={0.1}
              max={1.0}
              value={form.smart.solar_forecast_confidence}
              onChange={(v) => patch("smart", { solar_forecast_confidence: v })}
              className={inputCls}
            />
          </Field>
          <Field label={t.settings.site.expectedBaseload}>
            <NumberField
              step="50"
              min={0}
              value={form.smart.expected_house_baseload_w}
              onChange={(v) => patch("smart", { expected_house_baseload_w: v })}
              className={inputCls}
            />
          </Field>
          <Field label={t.settings.site.timezone}>
            <input
              value={form.site.timezone}
              onChange={(e) => patch("site", { timezone: e.target.value })}
              className={inputCls}
            />
          </Field>
        </section>
      )}

      {/* TAB: Tariff & Feed-in */}
      {tab === "tariff" && (
        <section className="evcc-card grid gap-4 rounded-2xl p-5 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={t.settings.tariff.dayTransfer}>
            <NumberField
              step="0.01"
              value={form.tariff.grid_transfer_day_c}
              onChange={(v) => patch("tariff", { grid_transfer_day_c: v })}
              className={inputCls}
            />
          </Field>
          <Field label={t.settings.tariff.nightTransfer}>
            <NumberField
              step="0.01"
              value={form.tariff.grid_transfer_night_c}
              onChange={(v) => patch("tariff", { grid_transfer_night_c: v })}
              className={inputCls}
            />
          </Field>
          <Field label={t.settings.tariff.electricityTax}>
            <NumberField
              step="0.01"
              value={form.tariff.electricity_tax_c}
              onChange={(v) => patch("tariff", { electricity_tax_c: v })}
              className={inputCls}
            />
          </Field>
          <Field label={t.settings.tariff.supplierMargin}>
            <NumberField
              step="0.01"
              value={form.tariff.supplier_margin_c}
              onChange={(v) => patch("tariff", { supplier_margin_c: v })}
              className={inputCls}
            />
          </Field>
          <Field label={t.settings.tariff.vat}>
            <NumberField
              step="0.1"
              value={form.tariff.vat_percent}
              onChange={(v) => patch("tariff", { vat_percent: v })}
              className={inputCls}
            />
          </Field>
          <Field label={t.settings.tariff.priceUnit}>
            <select
              value={form.tariff.ha_price_unit}
              onChange={(e) =>
                patch("tariff", { ha_price_unit: e.target.value as AppSettings["tariff"]["ha_price_unit"] })
              }
              className={inputCls}
            >
              <option value="auto">
                {t.settings.tariff.priceUnitAuto}
                {detectedPriceUnit !== undefined &&
                  ` (${t.settings.tariff.priceUnitDetected}: ${detectedPriceUnit || t.settings.tariff.priceUnitNone})`}
              </option>
              <option value="eur_kwh">EUR/kWh</option>
              <option value="eur_mwh">EUR/MWh</option>
              <option value="c_kwh">c/kWh</option>
            </select>
          </Field>
          <Field label={fi ? "Myyntisähkön hinnoittelu" : "Feed-in Tariff Mode"}>
            <select
              value={form.tariff.feedin_mode}
              onChange={(e) => patch("tariff", { feedin_mode: e.target.value as "fixed" | "spot" })}
              className={inputCls}
            >
              <option value="spot">{fi ? "Pörssihinta − välityspalkkio" : "Spot minus fee"}</option>
              <option value="fixed">{fi ? "Kiinteä hinta" : "Fixed rate"}</option>
            </select>
          </Field>
          <Field
            label={
              form.tariff.feedin_mode === "spot"
                ? fi
                  ? "Myynnin välityspalkkio (snt/kWh)"
                  : "Export Fee Deduction (c/kWh)"
                : fi
                  ? "Kiinteä myyntihinta (snt/kWh)"
                  : "Fixed Feed-in Price (c/kWh)"
            }
          >
            <NumberField
              step="0.05"
              value={
                form.tariff.feedin_mode === "spot"
                  ? form.tariff.feedin_deduction_c
                  : form.tariff.feedin_fixed_c
              }
              onChange={(v) =>
                patch(
                  "tariff",
                  form.tariff.feedin_mode === "spot" ? { feedin_deduction_c: v } : { feedin_fixed_c: v },
                )
              }
              className={inputCls}
            />
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-xs">
            <input
              type="checkbox"
              checked={form.tariff.ha_price_includes_vat}
              onChange={(e) => patch("tariff", { ha_price_includes_vat: e.target.checked })}
              className="h-4 w-4 accent-emerald-500"
            />
            {t.settings.tariff.includesVat}
          </label>
          <label className="flex items-center gap-2 self-end pb-2 text-xs">
            <input
              type="checkbox"
              checked={form.tariff.smart_feedin_negative_price}
              onChange={(e) => patch("tariff", { smart_feedin_negative_price: e.target.checked })}
              className="h-4 w-4 accent-emerald-500"
            />
            {fi ? "Lataa autoon jos myyntihinta < 0 snt" : "Absorb solar into EV when export price < 0"}
          </label>
        </section>
      )}

      {/* TAB: MQTT Auto-Discovery */}
      {tab === "mqtt" && (
        <section className="evcc-card space-y-4 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input
                type="checkbox"
                checked={form.mqtt.enabled}
                onChange={(e) => patch("mqtt", { enabled: e.target.checked })}
                className="h-4 w-4 accent-emerald-500"
              />
              {t.settings.mqtt.enable}
            </label>
            <span
              className={`rounded-full px-3 py-1 text-xs ${
                snapshot?.mqtt_connected
                  ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-300"
                  : "evcc-inset text-slate-500"
              }`}
            >
              {snapshot?.mqtt_connected ? t.settings.mqtt.connected : t.settings.mqtt.disconnected}
            </span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t.settings.mqtt.host}>
              <input
                value={form.mqtt.host}
                onChange={(e) => patch("mqtt", { host: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label={t.settings.mqtt.port}>
              <NumberField
                value={form.mqtt.port}
                onChange={(v) => patch("mqtt", { port: v })}
                className={inputCls}
              />
            </Field>
            <Field label={t.settings.mqtt.username}>
              <input
                value={form.mqtt.username}
                onChange={(e) => patch("mqtt", { username: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label={t.settings.mqtt.password}>
              <input
                type="password"
                value={form.mqtt.password}
                autoComplete="new-password"
                onChange={(e) => patch("mqtt", { password: e.target.value })}
                className={inputCls}
              />
            </Field>
          </div>
        </section>
      )}

      {/* TAB: In-App Live Logs Viewer */}
      {tab === "logs" && <LogsTab timeZone={timeZone} />}
    </div>
  );
}
