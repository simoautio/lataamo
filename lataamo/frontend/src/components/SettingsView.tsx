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
  RefreshCw,
  Save,
  Shield,
  Sparkles,
  Terminal,
  Trash2,
  XCircle,
  Zap,
} from "lucide-react";
import { api } from "../api/client";
import { formatDuration } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import { NumberField } from "./NumberField";
import { EntityPicker } from "./EntityPicker";
import type { Lang } from "../i18n/translations";
import type {
  AppSettings,
  ChargerDriverType,
  HaEntityItem,
  HaValidationResult,
  LiveSnapshot,
  LogEntry,
  OcppPauseStrategy,
  ThemeMode,
} from "../types/api";

type Tab = "ha" | "charger" | "vehicles" | "site" | "tariff" | "mqtt" | "logs";

export function SettingsView({
  snapshot,
  onSettingsSaved,
}: {
  snapshot: LiveSnapshot | null;
  onSettingsSaved: (s: AppSettings) => void;
}) {
  const { t, lang, setLang, locale } = useI18n();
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
  const [ocppFilter, setOcppFilter] = useState("");
  const [ocppBusy, setOcppBusy] = useState(false);
  const [ocppMsg, setOcppMsg] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logCategory, setLogCategory] = useState("all");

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

  const loadLogs = useCallback(async (cat: string) => {
    try {
      const res = await api.getLogs(cat);
      setLogs(res.entries || []);
    } catch {
      setLogs([]);
    }
  }, []);

  useEffect(() => {
    if (tab === "logs") {
      loadLogs(logCategory);
    }
  }, [tab, logCategory, loadLogs]);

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

  const runOcppCmd = async (action: string) => {
    setOcppBusy(true);
    setOcppMsg(t.settings.charger.sendingCmd);
    try {
      const res = await api.ocppCommand(action);
      const status = res.ok ? (fi ? "Onnistui" : "Successful") : t.settings.charger.cmdFailed;
      const latency = res.latency_ms ?? res.result?.latency_ms;
      setOcppMsg(latency == null ? status : status + " · " + latency + " ms");
    } catch {
      setOcppMsg(t.settings.charger.cmdFailed);
    } finally {
      setOcppBusy(false);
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

  const diag = snapshot?.ocpp_diagnostics;
  const host = window.location.hostname || "localhost";
  const ocppPort = diag?.port ?? 8887;
  const canTest = diag?.connected && !ocppBusy && form.charger.driver === "ocpp"
    && !form.smart.shadow_mode && !snapshot?.shadow_mode && form.charger.ocpp_charge_point_id === diag.charge_point_id;
  const caps = diag?.capabilities;
  const localTime = (value?: string | null) => value ? new Date(value).toLocaleString(locale) : "—";
  const amps = (value?: number | null) => value == null ? "—" : value.toLocaleString(locale) + " A";
  const ocppUrl = `${diag?.secure ? "wss" : "ws"}://${host}:${ocppPort}/${form.charger.ocpp_charge_point_id || "wallbox-pulsar"}`;

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "ha", label: t.settings.tabs.ha, icon: <Home className="h-3.5 w-3.5" /> },
    { id: "charger", label: t.settings.tabs.charger, icon: <Cpu className="h-3.5 w-3.5" /> },
    { id: "vehicles", label: fi ? "Autot" : "Vehicles", icon: <Car className="h-3.5 w-3.5" /> },
    { id: "site", label: t.settings.tabs.site, icon: <Shield className="h-3.5 w-3.5" /> },
    { id: "tariff", label: t.settings.tabs.tariff, icon: <Zap className="h-3.5 w-3.5" /> },
    { id: "mqtt", label: t.settings.tabs.mqtt, icon: <Radio className="h-3.5 w-3.5" /> },
    { id: "logs", label: fi ? "Lokit" : "Logs", icon: <FileText className="h-3.5 w-3.5" /> },
  ];

  const inputCls =
    "evcc-inset w-full rounded-xl px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none";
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
                  onChange={(e) =>
                    setForm({
                      ...form,
                      home_assistant: { ...form.home_assistant, enabled: e.target.checked },
                    })
                  }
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
              <div>
                <label className="mb-1 block text-xs text-slate-500">{t.settings.ha.url}</label>
                <input
                  value={form.home_assistant.url}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      home_assistant: { ...form.home_assistant, url: e.target.value },
                    })
                  }
                  placeholder="http://supervisor/core"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">{t.settings.ha.token}</label>
                <input
                  type="password"
                  value={form.home_assistant.token}
                  autoComplete="new-password"
                  onChange={(e) =>
                    setForm({
                      ...form,
                      home_assistant: { ...form.home_assistant, token: e.target.value },
                    })
                  }
                  placeholder={fi?"Tyhjä säilyttää nykyisen avaimen":"Leave blank to keep saved token"}
                  className={inputCls}
                />
              </div>

              <EntityPicker
                label={t.settings.ha.gridPower}
                value={form.home_assistant.grid_power_entity}
                onChange={(v) =>
                  setForm({ ...form, home_assistant: { ...form.home_assistant, grid_power_entity: v } })
                }
                entities={haEntities}
                categories={["power", "sensor"]}
                placeholder="sensor.shelly_3em_total_power"
              />
              <EntityPicker
                label={t.settings.ha.solarPower}
                value={form.home_assistant.solar_power_entity}
                onChange={(v) =>
                  setForm({ ...form, home_assistant: { ...form.home_assistant, solar_power_entity: v } })
                }
                entities={haEntities}
                categories={["power", "sensor"]}
                placeholder="sensor.inverter_active_power"
              />
              <EntityPicker
                label={t.settings.ha.spotPrice}
                value={form.home_assistant.price_entity}
                onChange={(v) =>
                  setForm({ ...form, home_assistant: { ...form.home_assistant, price_entity: v } })
                }
                entities={haEntities}
                categories={["price", "sensor"]}
                placeholder="sensor.nordpool_kwh_fi_eur_3_10_0255"
              />
              <EntityPicker
                label={fi ? "CO₂-intensiteetti (valinnainen)" : "CO₂ Intensity Entity (optional)"}
                value={form.home_assistant.co2_entity}
                onChange={(v) =>
                  setForm({ ...form, home_assistant: { ...form.home_assistant, co2_entity: v } })
                }
                entities={haEntities}
                categories={["co2", "sensor"]}
                placeholder="sensor.electricity_maps_co2_intensity"
              />
              <EntityPicker
                label={t.settings.ha.solarForecastToday}
                value={form.home_assistant.solar_forecast_entity}
                onChange={(v) =>
                  setForm({
                    ...form,
                    home_assistant: { ...form.home_assistant, solar_forecast_entity: v },
                  })
                }
                entities={haEntities}
                categories={["solar_forecast", "sensor"]}
                placeholder="sensor.solcast_pv_forecast_forecast_today"
              />
              <EntityPicker
                label={t.settings.ha.solarForecastTomorrow}
                value={form.home_assistant.solar_forecast_tomorrow_entity}
                onChange={(v) =>
                  setForm({
                    ...form,
                    home_assistant: { ...form.home_assistant, solar_forecast_tomorrow_entity: v },
                  })
                }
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
                    onChange={(v) =>
                      setForm({ ...form, home_assistant: { ...form.home_assistant, [field]: v } })
                    }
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
                onChange={(e) =>
                  setForm({
                    ...form,
                    home_assistant: {
                      ...form.home_assistant,
                      grid_power_inverted: e.target.checked,
                    },
                  })
                }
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
                onChange={(e) =>
                  setForm({ ...form, battery: { ...form.battery, enabled: e.target.checked } })
                }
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
                  onChange={(v) => setForm({ ...form, battery: { ...form.battery, power_entity: v } })}
                  entities={haEntities}
                  categories={["power", "sensor"]}
                  placeholder="sensor.battery_power"
                />
                <EntityPicker
                  label={fi ? "Kotiakun varaustaso (SoC %)" : "Battery SoC Entity (%)"}
                  value={form.battery.soc_entity}
                  onChange={(v) => setForm({ ...form, battery: { ...form.battery, soc_entity: v } })}
                  entities={haEntities}
                  categories={["battery_soc", "sensor"]}
                  placeholder="sensor.battery_soc"
                />
                <EntityPicker
                  label={fi ? "Purun esto (ON estää purun)" : "Discharge lock switch (ON blocks discharge)"}
                  value={form.battery.discharge_lock_entity}
                  onChange={v => setForm({...form,battery:{...form.battery,discharge_lock_entity:v}})}
                  entities={haEntities} categories={["switch"]}
                  placeholder="switch.inverter_discharge_lock"
                />
                <div>
                  <label className="mb-1 block text-xs text-slate-500">
                    {fi ? "Kapasiteetti (kWh)" : "Capacity (kWh)"}
                  </label>
                  <NumberField
                    value={form.battery.capacity_kwh}
                    onChange={(v) =>
                      setForm({
                        ...form,
                        battery: { ...form.battery, capacity_kwh: v },
                      })
                    }
                    className={inputCls}
                  />
                </div>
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
                onChange={e => setForm({...form, smart:{...form.smart, shadow_mode:e.target.checked},
                  charger:{...form.charger,driver:e.target.checked ? "ha_entity" : form.charger.driver}})} />
              {fi ? "Varjotila · Seuraa Home Assistantin latausantureita lähettämättä ohjauskomentoja. Poistaminen palauttaa ohjauksen."
                  : "Shadow mode · Observe Home Assistant charger sensors without sending commands. Unchecking enables live control."}
            </label>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs text-slate-500">
                  {t.settings.charger.activeDriver}
                </label>
                <select
                  disabled={form.smart.shadow_mode}
                  value={form.charger.driver}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      charger: { ...form.charger, driver: e.target.value as ChargerDriverType },
                    })
                  }
                  className={inputCls}
                >
                  <option value="ocpp">{t.settings.charger.driverOcpp}</option>
                  <option value="ha_entity">{t.settings.charger.driverHa}</option>
                  <option value="mock">{t.settings.charger.driverMock}</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">
                  {t.settings.charger.minCurrent}
                </label>
                <NumberField
                  min={6}
                  max={16}
                  value={form.charger.min_current_a}
                  onChange={(v) =>
                    setForm({
                      ...form,
                      charger: { ...form.charger, min_current_a: v },
                    })
                  }
                  className={inputCls}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">
                  {t.settings.charger.maxCurrent}
                </label>
                <NumberField
                  min={6}
                  max={32}
                  value={form.charger.max_current_a}
                  onChange={(v) =>
                    setForm({
                      ...form,
                      charger: { ...form.charger, max_current_a: v },
                    })
                  }
                  className={inputCls}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">
                  {t.settings.charger.defaultPhases}
                </label>
                <select
                  value={form.charger.default_phases}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      charger: { ...form.charger, default_phases: Number(e.target.value) },
                    })
                  }
                  className={inputCls}
                >
                  <option value={3}>{t.settings.charger.phases3}</option>
                  <option value={1}>{t.settings.charger.phases1}</option>
                </select>
              </div>
            </div>
          </section>

          <section className="evcc-card rounded-2xl p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">{t.settings.charger.ocppTitle}</h3>
                <p className="text-xs text-slate-500">{t.settings.charger.ocppHelp}</p>
              </div>
              <span
                className={`rounded-full px-3 py-1 text-xs font-medium ${
                  diag?.connected
                    ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-300"
                    : "evcc-inset text-slate-500"
                }`}
              >
                {diag?.connected
                  ? `${t.settings.charger.connectedPrefix}: ${diag.vendor ?? "OCPP"} ${diag.model ?? ""} (${diag.firmware_version ?? "v?"})`
                  : !diag?.listening ? (fi ? "Pois käytöstä" : "Disabled")
                  : `${t.settings.charger.waitingPrefix} :${ocppPort} — ${t.settings.charger.waitingSuffix}`}
              </span>
            </div>

            <div className="evcc-inset mb-4 rounded-xl px-4 py-2.5 font-mono text-xs text-emerald-600 dark:text-emerald-400">
              <span className="break-all">{ocppUrl}</span>
            </div>
            <div className="mb-4 flex flex-wrap items-end gap-4 text-xs">
              <label className="min-w-44">
                <span className="mb-1 block text-slate-500">{fi ? "Protokolla" : "Protocol"}</span>
                <select className={inputCls} value={form.charger.ocpp_protocol}
                  onChange={e => setForm({ ...form, charger: { ...form.charger,
                    ocpp_protocol: e.target.value as AppSettings["charger"]["ocpp_protocol"] } })}>
                  <option value="auto">{fi ? "Automaattinen" : "Automatic"}</option>
                  <option value="ocpp1.6">OCPP 1.6J</option>
                  <option value="ocpp2.0.1">OCPP 2.0.1</option>
                  <option value="ocpp2.1">OCPP 2.1 ({fi ? "kokeellinen" : "experimental"})</option>
                </select>
              </label>
              {form.charger.ocpp_protocol === "auto" && (
                <label className="flex items-center gap-2 py-2">
                  <input type="checkbox" checked={form.charger.ocpp_experimental_21}
                    onChange={e => setForm({ ...form, charger: { ...form.charger, ocpp_experimental_21: e.target.checked } })} />
                  {fi ? "Salli kokeellinen OCPP 2.1" : "Allow experimental OCPP 2.1"}
                </label>
              )}
              <p className="py-2 text-slate-500">{fi ? "Käytössä" : "Enabled"} · {diag?.supported_protocols?.join(", ")}</p>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs text-slate-500">
                  {t.settings.charger.chargePointId}
                </label>
                <input
                  aria-label={t.settings.charger.chargePointId}
                  value={form.charger.ocpp_charge_point_id}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      charger: { ...form.charger, ocpp_charge_point_id: e.target.value },
                    })
                  }
                  className={inputCls}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">
                  {t.settings.charger.pauseStrategy}
                </label>
                <select
                  aria-label={t.settings.charger.pauseStrategy}
                  value={form.charger.ocpp_pause_strategy}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      charger: {
                        ...form.charger,
                        ocpp_pause_strategy: e.target.value as OcppPauseStrategy,
                      },
                    })
                  }
                  className={inputCls}
                >
                  <option value="zero_amp">{t.settings.charger.pauseZeroAmp}</option>
                  <option value="remote_stop">{t.settings.charger.pauseRemoteStop}</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">
                  {t.settings.charger.meterInterval}
                </label>
                <NumberField
                  min={5}
                  max={120}
                  aria-label={t.settings.charger.meterInterval}
                  value={form.charger.ocpp_meter_interval_s}
                  onChange={(v) =>
                    setForm({
                      ...form,
                      charger: { ...form.charger, ocpp_meter_interval_s: v },
                    })
                  }
                  className={inputCls}
                />
              </div>
            </div>

            {diag?.connected && (
              <>
                <dl className="evcc-inset mt-5 grid grid-cols-2 gap-4 rounded-xl p-4 text-xs sm:grid-cols-3">
                  {[
                    [fi ? "Yhteys" : "Connection", diag.protocol_version],
                    [fi ? "Sarjanumero" : "Serial number", diag.serial_number],
                    [fi ? "Yhteyden kesto" : "Uptime", formatDuration(diag.uptime_s ?? 0)],
                    [fi ? "Uudelleenyhteydet" : "Reconnects", diag.reconnect_count],
                    [fi ? "Viimeisin syke" : "Last heartbeat", localTime(diag.last_heartbeat_at)],
                    [fi ? "Viimeisin mittaus" : "Last meter reading", localTime(diag.last_meter_at)],
                    [fi ? "Pyydetty virta" : "Requested current", amps(diag.requested_current_a)],
                    [fi ? "Vahvistettu virta" : "Acknowledged current", amps(diag.acknowledged_current_a)],
                    [fi ? "Mitattu virta" : "Measured current", amps(diag.measured_current_a)],
                    [fi ? "Lataustapahtuma" : "Transaction", diag.transaction_id],
                    [fi ? "Latausprofiili" : "Charging profile", diag.profile_status],
                    [fi ? "Epäonnistuneet komennot" : "Command failures", diag.command_failures],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-slate-500">{label}</dt>
                      <dd className="mt-1 break-all font-medium tabular-nums">{value ?? "—"}</dd>
                    </div>
                  ))}
                </dl>
                {(diag.meter_stale || diag.current_mismatch) && (
                  <p role="alert" className="mt-3 text-sm text-amber-600">
                    {diag.meter_stale ? (fi ? "Mittaus vanhentunut" : "Meter reading stale")
                      : (fi ? "Virta ylittää rajan" : "Current exceeds limit")}
                    {" · "}{fi ? "Taukoa pyydetty" : "Pause requested"}
                  </p>
                )}
                {diag.last_command && (
                  <p className="mt-3 break-words text-xs">
                    {diag.last_command.action} · {diag.last_command.status} · {diag.last_command.latency_ms} ms
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2 text-xs">
                  {([
                    ["profile", fi ? "Profiilit" : "Profiles"],
                    ["start", fi ? "Käynnistys" : "Start"],
                    ["stop", fi ? "Lopetus" : "Stop"],
                    ["trigger_meter", fi ? "Mittauspyyntö" : "Meter request"],
                    ["configure", fi ? "Määritys" : "Configuration"],
                  ] as const).map(([key, label]) => (
                    <span key={key} className="evcc-inset rounded-lg px-2 py-1">
                      {label} · {caps?.[key] == null ? (fi ? "ei testattu" : "untested")
                        : caps[key] ? (fi ? "tuettu" : "supported") : (fi ? "ei tuettu" : "unsupported")}
                    </span>
                  ))}
                </div>
              </>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {[
                { id: "ping", label: t.settings.charger.btnPing },
                { id: "trigger_meter", label: t.settings.charger.btnTriggerMeter, disabled: caps?.trigger_meter === false },
                { id: "test_6a", label: t.settings.charger.btnTest6a,
                  disabled: caps?.profile === false || diag?.meter_stale || diag?.current_mismatch ||
                    diag?.transaction_id == null || (diag.acknowledged_current_a ?? 0) < 6 ||
                    (diag.requested_current_a ?? 0) < 6 || (snapshot?.target_current_a ?? 0) < 6 ||
                    form.charger.min_current_a > 6 || (snapshot?.active_vehicle?.min_current_a ?? 0) > 6 || !diag?.vehicle_plugged },
                { id: "test_pause", label: t.settings.charger.btnTestPause,
                  disabled: caps?.profile === false && (!diag?.transaction_id || caps?.stop === false) },
              ].map((btn) => (
                <button key={btn.id} type="button" disabled={!canTest || btn.disabled}
                  onClick={() => runOcppCmd(btn.id)}
                  className="evcc-inset rounded-xl px-3 py-1.5 text-xs font-medium hover:border-emerald-500 disabled:cursor-not-allowed disabled:opacity-40">
                  {btn.label}
                </button>
              ))}
              <span role="status" className="text-xs text-sky-500">{ocppMsg}</span>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              {fi ? "6 A:n testi edellyttää, että ohjaus sallii vähintään 6 A. Testi on voimassa seuraavaan ohjauspäivitykseen asti."
                : "The 6 A test requires a control limit of at least 6 A. Tests last until the next control update."}
            </p>

            {diag?.logs && diag.logs.length > 0 && (
              <div className="evcc-inset mt-4 rounded-xl p-3">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <Terminal className="h-3.5 w-3.5" />
                  {t.settings.charger.liveLog}
                  <input type="search" className="ml-auto w-28 rounded-lg bg-transparent px-2 py-1 ring-1 ring-slate-500/30 sm:w-48"
                    placeholder={fi ? "Suodata" : "Filter"} aria-label={fi ? "Suodata lokia" : "Filter logs"}
                    value={ocppFilter} onChange={e => setOcppFilter(e.target.value)} />
                </div>
                <div className="max-h-40 space-y-1 overflow-y-auto font-mono text-caption">
                  {diag.logs.filter(entry => Object.values(entry).join(" ").toLowerCase().includes(ocppFilter.toLowerCase())).map((entry, idx) => (
                    <div key={idx} className="flex gap-2">
                      <span className="text-slate-500">
                        {new Date(entry.timestamp).toLocaleTimeString(locale)}
                      </span>
                      <span
                        className={
                          entry.direction === "in"
                            ? "text-sky-500"
                            : entry.direction === "out"
                              ? "text-emerald-500"
                              : "text-amber-500"
                        }
                      >
                        [{entry.direction.toUpperCase()}]
                      </span>
                      <span className="font-semibold">{entry.action}</span>
                      <span className="truncate text-slate-500">{entry.summary}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {form.charger.driver === "ha_entity" && (
            <section className="evcc-card rounded-2xl p-5">
              <h3 className="mb-4 text-sm font-semibold">{t.settings.charger.haFallbackTitle}</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <EntityPicker
                  label={t.settings.charger.haSwitch}
                  value={form.charger.ha_switch_entity}
                  onChange={(v) => setForm({ ...form, charger: { ...form.charger, ha_switch_entity: v } })}
                  entities={haEntities}
                  categories={["switch", "input_boolean"]}
                />
                <EntityPicker
                  label={t.settings.charger.haCurrent}
                  value={form.charger.ha_current_entity}
                  onChange={(v) => setForm({ ...form, charger: { ...form.charger, ha_current_entity: v } })}
                  entities={haEntities}
                  categories={["number", "input_number"]}
                />
                <EntityPicker
                  label={t.settings.charger.haPower}
                  value={form.charger.ha_power_entity}
                  onChange={(v) => setForm({ ...form, charger: { ...form.charger, ha_power_entity: v } })}
                  entities={haEntities}
                  categories={["power", "sensor"]}
                />
                <EntityPicker
                  label={fi ? "Laturin energiamittari (Wh tai kWh)" : "Charger energy meter (Wh or kWh)"}
                  value={form.charger.ha_energy_entity}
                  onChange={v => setForm({...form, charger:{...form.charger,ha_energy_entity:v}})}
                  entities={haEntities} categories={["sensor"]}
                />
                <EntityPicker
                  label={t.settings.charger.haStatus}
                  value={form.charger.ha_status_entity}
                  onChange={(v) => setForm({ ...form, charger: { ...form.charger, ha_status_entity: v } })}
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
                <div>
                  <label className="mb-1 block text-xs text-slate-500">
                    {fi ? "Auton nimi" : "Vehicle Name"}
                  </label>
                  <input
                    value={veh.name}
                    onChange={(e) => {
                      const next = [...form.vehicles];
                      next[idx] = { ...veh, name: e.target.value };
                      setForm({ ...form, vehicles: next });
                    }}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-500">
                    {fi ? "Akun kapasiteetti (kWh)" : "Battery Capacity (kWh)"}
                  </label>
                  <NumberField
                    value={veh.capacity_kwh}
                    onChange={(v) => {
                      const next = [...form.vehicles];
                      next[idx] = { ...veh, capacity_kwh: v };
                      setForm({ ...form, vehicles: next });
                    }}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-500">
                    {fi ? "Vähimmäisvaraus (Min SoC %)" : "Emergency Min SoC (%)"}
                  </label>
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
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-500">
                    {fi ? "Oletuslatausraja (Limit SoC %)" : "Default Limit SoC (%)"}
                  </label>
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
                </div>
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
          <div>
            <label className="mb-1 block text-xs text-slate-500">
              {fi ? "Latauspisteen nimi" : "Loadpoint Name"}
            </label>
            <input
              value={form.site.loadpoint_name}
              onChange={(e) =>
                setForm({ ...form, site: { ...form.site, loadpoint_name: e.target.value } })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">{t.settings.site.language}</label>
            <select
              value={form.site.language ?? lang}
              onChange={(e) => {
                const next = e.target.value as Lang;
                setLang(next);
                setForm({ ...form, site: { ...form.site, language: next } });
              }}
              className={inputCls}
            >
              <option value="fi">Suomi (Finnish)</option>
              <option value="en">English</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">{fi ? "Teema" : "Theme"}</label>
            <select
              value={form.site.theme}
              onChange={(e) =>
                setForm({ ...form, site: { ...form.site, theme: e.target.value as ThemeMode } })
              }
              className={inputCls}
            >
              <option value="system">{fi ? "Järjestelmä" : "System"}</option>
              <option value="dark">{fi ? "Tumma" : "Dark"}</option>
              <option value="light">{fi ? "Vaalea" : "Light"}</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">{t.settings.site.mainFuse}</label>
            <NumberField
              value={form.site.main_fuse_a}
              onChange={(v) =>
                setForm({ ...form, site: { ...form.site, main_fuse_a: v } })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">
              {t.settings.site.safetyMargin}
            </label>
            <NumberField
              step="0.01"
              value={form.site.fuse_safety_margin}
              onChange={(v) =>
                setForm({
                  ...form,
                  site: { ...form.site, fuse_safety_margin: v },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">
              {t.settings.site.failsafeCurrent}
            </label>
            <NumberField
              value={form.site.failsafe_current_a}
              onChange={(v) =>
                setForm({
                  ...form,
                  site: { ...form.site, failsafe_current_a: v },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">{t.settings.site.enableDelay}</label>
            <NumberField
              value={form.control.enable_delay_s}
              onChange={(v) =>
                setForm({
                  ...form,
                  control: { ...form.control, enable_delay_s: v },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">{t.settings.site.disableDelay}</label>
            <NumberField
              value={form.control.disable_delay_s}
              onChange={(v) =>
                setForm({
                  ...form,
                  control: { ...form.control, disable_delay_s: v },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">{t.settings.site.fuseRecovery}</label>
            <NumberField
              value={form.control.fuse_recovery_delay_s}
              onChange={(v) =>
                setForm({
                  ...form,
                  control: { ...form.control, fuse_recovery_delay_s: v },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">
              {t.settings.site.solarConfidence}
            </label>
            <NumberField
              step="0.05"
              min={0.1}
              max={1.0}
              value={form.smart.solar_forecast_confidence}
              onChange={(v) =>
                setForm({
                  ...form,
                  smart: { ...form.smart, solar_forecast_confidence: v },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">
              {t.settings.site.expectedBaseload}
            </label>
            <NumberField
              step="50"
              min={0}
              value={form.smart.expected_house_baseload_w}
              onChange={(v) =>
                setForm({
                  ...form,
                  smart: { ...form.smart, expected_house_baseload_w: v },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">{t.settings.site.timezone}</label>
            <input
              value={form.site.timezone}
              onChange={(e) => setForm({ ...form, site: { ...form.site, timezone: e.target.value } })}
              className={inputCls}
            />
          </div>
        </section>
      )}

      {/* TAB: Tariff & Feed-in */}
      {tab === "tariff" && (
        <section className="evcc-card grid gap-4 rounded-2xl p-5 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs text-slate-500">{t.settings.tariff.dayTransfer}</label>
            <NumberField
              step="0.01"
              value={form.tariff.grid_transfer_day_c}
              onChange={(v) =>
                setForm({
                  ...form,
                  tariff: { ...form.tariff, grid_transfer_day_c: v },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">
              {t.settings.tariff.nightTransfer}
            </label>
            <NumberField
              step="0.01"
              value={form.tariff.grid_transfer_night_c}
              onChange={(v) =>
                setForm({
                  ...form,
                  tariff: { ...form.tariff, grid_transfer_night_c: v },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">
              {t.settings.tariff.electricityTax}
            </label>
            <NumberField
              step="0.01"
              value={form.tariff.electricity_tax_c}
              onChange={(v) =>
                setForm({
                  ...form,
                  tariff: { ...form.tariff, electricity_tax_c: v },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">
              {t.settings.tariff.supplierMargin}
            </label>
            <NumberField
              step="0.01"
              value={form.tariff.supplier_margin_c}
              onChange={(v) =>
                setForm({
                  ...form,
                  tariff: { ...form.tariff, supplier_margin_c: v },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">{t.settings.tariff.vat}</label>
            <NumberField
              step="0.1"
              value={form.tariff.vat_percent}
              onChange={(v) =>
                setForm({ ...form, tariff: { ...form.tariff, vat_percent: v } })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="ha-price-unit" className="mb-1 block text-xs text-slate-500">
              {t.settings.tariff.priceUnit}
            </label>
            <select
              id="ha-price-unit"
              value={form.tariff.ha_price_unit}
              onChange={(e) =>
                setForm({
                  ...form,
                  tariff: {
                    ...form.tariff,
                    ha_price_unit: e.target.value as AppSettings["tariff"]["ha_price_unit"],
                  },
                })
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
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">
              {fi ? "Myyntisähkön hinnoittelu" : "Feed-in Tariff Mode"}
            </label>
            <select
              value={form.tariff.feedin_mode}
              onChange={(e) =>
                setForm({
                  ...form,
                  tariff: { ...form.tariff, feedin_mode: e.target.value as "fixed" | "spot" },
                })
              }
              className={inputCls}
            >
              <option value="spot">{fi ? "Pörssihinta − välityspalkkio" : "Spot minus fee"}</option>
              <option value="fixed">{fi ? "Kiinteä hinta" : "Fixed rate"}</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">
              {form.tariff.feedin_mode === "spot"
                ? fi
                  ? "Myynnin välityspalkkio (snt/kWh)"
                  : "Export Fee Deduction (c/kWh)"
                : fi
                  ? "Kiinteä myyntihinta (snt/kWh)"
                  : "Fixed Feed-in Price (c/kWh)"}
            </label>
            <NumberField
              step="0.05"
              value={
                form.tariff.feedin_mode === "spot"
                  ? form.tariff.feedin_deduction_c
                  : form.tariff.feedin_fixed_c
              }
              onChange={(v) =>
                setForm({
                  ...form,
                  tariff:
                    form.tariff.feedin_mode === "spot"
                      ? { ...form.tariff, feedin_deduction_c: v }
                      : { ...form.tariff, feedin_fixed_c: v },
                })
              }
              className={inputCls}
            />
          </div>
          <label className="flex items-center gap-2 self-end pb-2 text-xs">
            <input
              type="checkbox"
              checked={form.tariff.ha_price_includes_vat}
              onChange={(e) =>
                setForm({
                  ...form,
                  tariff: { ...form.tariff, ha_price_includes_vat: e.target.checked },
                })
              }
              className="h-4 w-4 accent-emerald-500"
            />
            {t.settings.tariff.includesVat}
          </label>
          <label className="flex items-center gap-2 self-end pb-2 text-xs">
            <input
              type="checkbox"
              checked={form.tariff.smart_feedin_negative_price}
              onChange={(e) =>
                setForm({
                  ...form,
                  tariff: { ...form.tariff, smart_feedin_negative_price: e.target.checked },
                })
              }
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
                onChange={(e) => setForm({ ...form, mqtt: { ...form.mqtt, enabled: e.target.checked } })}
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
            <div>
              <label className="mb-1 block text-xs text-slate-500">{t.settings.mqtt.host}</label>
              <input
                value={form.mqtt.host}
                onChange={(e) => setForm({ ...form, mqtt: { ...form.mqtt, host: e.target.value } })}
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">{t.settings.mqtt.port}</label>
              <NumberField
                value={form.mqtt.port}
                onChange={(v) =>
                  setForm({ ...form, mqtt: { ...form.mqtt, port: v } })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">{t.settings.mqtt.username}</label>
              <input
                value={form.mqtt.username}
                onChange={(e) =>
                  setForm({ ...form, mqtt: { ...form.mqtt, username: e.target.value } })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">{t.settings.mqtt.password}</label>
              <input
                type="password"
                value={form.mqtt.password}
                autoComplete="new-password"
                onChange={(e) =>
                  setForm({ ...form, mqtt: { ...form.mqtt, password: e.target.value } })
                }
                className={inputCls}
              />
            </div>
          </div>
        </section>
      )}

      {/* TAB: In-App Live Logs Viewer */}
      {tab === "logs" && (
        <section className="evcc-card space-y-3 rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(["all", "control", "ocpp", "ha", "mqtt"] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setLogCategory(cat)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold uppercase ${
                    logCategory === cat
                      ? "bg-emerald-500 text-slate-950"
                      : "evcc-inset text-slate-500"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => loadLogs(logCategory)}
              className="evcc-inset inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {fi ? "Päivitä" : "Refresh"}
            </button>
          </div>

          <div className="evcc-inset max-h-96 space-y-1 overflow-y-auto rounded-xl p-3 font-mono text-caption">
            {logs.length === 0 ? (
              <div className="py-8 text-center text-slate-500">
                {fi ? "Ei lokimerkintöjä" : "No log entries yet"}
              </div>
            ) : (
              logs.map((entry, idx) => (
                <div key={idx} className="flex gap-2">
                  <span className="shrink-0 text-slate-500">
                    {new Date(entry.timestamp).toLocaleTimeString(locale)}
                  </span>
                  <span
                    className={`shrink-0 font-semibold ${
                      entry.level === "ERROR"
                        ? "text-rose-500"
                        : entry.level === "WARNING"
                          ? "text-amber-500"
                          : "text-emerald-500"
                    }`}
                  >
                    [{entry.category.toUpperCase()}]
                  </span>
                  <span className="break-all">{entry.message}</span>
                </div>
              ))
            )}
          </div>
        </section>
      )}
    </div>
  );
}
