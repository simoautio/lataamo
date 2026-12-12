import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Cpu,
  Home,
  Radio,
  Save,
  Shield,
  Terminal,
  XCircle,
  Zap,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { Lang } from "../i18n/translations";
import type {
  AppSettings,
  ChargerDriverType,
  HaValidationResult,
  LiveSnapshot,
  OcppPauseStrategy,
} from "../types/api";

type Tab = "ha" | "charger" | "site" | "tariff" | "mqtt";

export function SettingsView({
  snapshot,
  onSettingsSaved,
}: {
  snapshot: LiveSnapshot | null;
  onSettingsSaved: (s: AppSettings) => void;
}) {
  const { t, lang, setLang, locale } = useI18n();
  const [tab, setTab] = useState<Tab>("charger");
  const [form, setForm] = useState<AppSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [validation, setValidation] = useState<HaValidationResult | null>(null);
  const [validating, setValidating] = useState(false);
  const [ocppMsg, setOcppMsg] = useState<string | null>(null);

  useEffect(() => {
    api.getSettings().then(setForm);
  }, []);

  if (!form) {
    return <div className="py-12 text-center text-sm text-slate-400">{t.settings.loading}</div>;
  }

  const save = async () => {
    setSaving(true);
    setSavedMsg(null);
    try {
      const updated = await api.saveSettings(form);
      setForm(updated);
      onSettingsSaved(updated);
      setSavedMsg(t.settings.savedMsg);
    } catch (err) {
      setSavedMsg(err instanceof Error ? err.message : t.settings.saveFailed);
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
        vehicle_soc: form.home_assistant.vehicle_soc_entity,
        solar_forecast_today: form.home_assistant.solar_forecast_entity,
        solar_forecast_tomorrow: form.home_assistant.solar_forecast_tomorrow_entity,
      });
      setValidation(res);
    } finally {
      setValidating(false);
    }
  };

  const runOcppCmd = async (action: string) => {
    setOcppMsg(t.settings.charger.sendingCmd);
    try {
      const res = await api.ocppCommand(action);
      setOcppMsg(res.message);
    } catch (err) {
      setOcppMsg(err instanceof Error ? err.message : t.settings.charger.cmdFailed);
    }
  };

  const diag = snapshot?.ocpp_diagnostics;
  const host = window.location.hostname || "localhost";
  const ocppPort = diag?.port ?? 8887;
  const ocppUrl = `ws://${host}:${ocppPort}/${form.charger.ocpp_charge_point_id || "wallbox-pulsar"}`;

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "charger", label: t.settings.tabs.charger, icon: <Cpu className="h-4 w-4" /> },
    { id: "ha", label: t.settings.tabs.ha, icon: <Home className="h-4 w-4" /> },
    { id: "site", label: t.settings.tabs.site, icon: <Shield className="h-4 w-4" /> },
    { id: "tariff", label: t.settings.tabs.tariff, icon: <Zap className="h-4 w-4" /> },
    { id: "mqtt", label: t.settings.tabs.mqtt, icon: <Radio className="h-4 w-4" /> },
  ];

  const inputCls =
    "w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none";

  return (
    <div className="space-y-5">
      {/* Sub-navigation + Save button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-800 bg-slate-900/70 p-1">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === item.id
                  ? "bg-slate-800 text-emerald-400"
                  : "text-slate-400 hover:text-slate-200"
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
          className="flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {saving ? t.settings.saving : t.settings.save}
        </button>
      </div>

      {savedMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-300">
          {savedMsg}
        </div>
      )}

      {/* TAB: Charger & Built-in OCPP 1.6J */}
      {tab === "charger" && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <h3 className="mb-4 text-sm font-semibold text-slate-100">
              {t.settings.charger.sectionTitle}
            </h3>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs text-slate-400">
                  {t.settings.charger.activeDriver}
                </label>
                <select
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
                <label className="mb-1 block text-xs text-slate-400">
                  {t.settings.charger.minCurrent}
                </label>
                <input
                  type="number"
                  min={6}
                  max={16}
                  value={form.charger.min_current_a}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      charger: { ...form.charger, min_current_a: Number(e.target.value) },
                    })
                  }
                  className={inputCls}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">
                  {t.settings.charger.maxCurrent}
                </label>
                <input
                  type="number"
                  min={6}
                  max={32}
                  value={form.charger.max_current_a}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      charger: { ...form.charger, max_current_a: Number(e.target.value) },
                    })
                  }
                  className={inputCls}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">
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

          {/* Built-in OCPP 1.6J Commissioning & Diagnostics */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  {t.settings.charger.ocppTitle}
                </h3>
                <p className="text-xs text-slate-400">{t.settings.charger.ocppHelp}</p>
              </div>
              <span
                className={`rounded-full px-3 py-1 text-xs font-medium ${
                  diag?.connected
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-slate-800 text-slate-400"
                }`}
              >
                {diag?.connected
                  ? `${t.settings.charger.connectedPrefix}: ${diag.vendor ?? "Charger"} ${diag.model ?? ""} (${diag.firmware_version ?? "v?"})`
                  : `${t.settings.charger.waitingPrefix} :${ocppPort} — ${t.settings.charger.waitingSuffix}`}
              </span>
            </div>

            <div className="mb-4 rounded-xl border border-slate-800 bg-slate-950 px-4 py-2.5 font-mono text-xs text-emerald-300">
              {ocppUrl}
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs text-slate-400">
                  {t.settings.charger.chargePointId}
                </label>
                <input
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
                <label className="mb-1 block text-xs text-slate-400">
                  {t.settings.charger.pauseStrategy}
                </label>
                <select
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
                <label className="mb-1 block text-xs text-slate-400">
                  {t.settings.charger.meterInterval}
                </label>
                <input
                  type="number"
                  min={5}
                  max={120}
                  value={form.charger.ocpp_meter_interval_s}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      charger: { ...form.charger, ocpp_meter_interval_s: Number(e.target.value) },
                    })
                  }
                  className={inputCls}
                />
              </div>
            </div>

            {/* Quick OCPP commissioning test buttons */}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {[
                { id: "test_6a", label: t.settings.charger.btnTest6a },
                { id: "test_pause", label: t.settings.charger.btnTestPause },
                { id: "trigger_meter", label: t.settings.charger.btnTriggerMeter },
                { id: "clear_profile", label: t.settings.charger.btnClearProfile },
              ].map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => runOcppCmd(btn.id)}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                >
                  {btn.label}
                </button>
              ))}
              {ocppMsg && <span className="text-xs text-sky-300">{ocppMsg}</span>}
            </div>

            {/* Live OCPP message log */}
            {diag?.logs && diag.logs.length > 0 && (
              <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950 p-3">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-400">
                  <Terminal className="h-3.5 w-3.5" />
                  {t.settings.charger.liveLog}
                </div>
                <div className="max-h-40 space-y-1 overflow-y-auto font-mono text-[11px]">
                  {diag.logs.slice(0, 15).map((entry, idx) => (
                    <div key={idx} className="flex gap-2 text-slate-300">
                      <span className="text-slate-500">
                        {new Date(entry.timestamp).toLocaleTimeString(locale)}
                      </span>
                      <span
                        className={
                          entry.direction === "in"
                            ? "text-sky-400"
                            : entry.direction === "out"
                              ? "text-emerald-400"
                              : "text-amber-400"
                        }
                      >
                        [{entry.direction.toUpperCase()}]
                      </span>
                      <span className="font-semibold text-slate-200">{entry.action}</span>
                      <span className="truncate text-slate-400">{entry.summary}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Fallback HA Charger Entities */}
          {form.charger.driver === "ha_entity" && (
            <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
              <h3 className="mb-4 text-sm font-semibold text-slate-100">
                {t.settings.charger.haFallbackTitle}
              </h3>
              <div className="grid gap-4 sm:grid-cols-2">
                {[
                  ["ha_switch_entity", t.settings.charger.haSwitch],
                  ["ha_current_entity", t.settings.charger.haCurrent],
                  ["ha_power_entity", t.settings.charger.haPower],
                  ["ha_status_entity", t.settings.charger.haStatus],
                  ["ha_energy_entity", t.settings.charger.haEnergy],
                ].map(([key, label]) => (
                  <div key={key}>
                    <label className="mb-1 block text-xs text-slate-400">{label}</label>
                    <input
                      value={String(form.charger[key as keyof AppSettings["charger"]])}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          charger: { ...form.charger, [key]: e.target.value },
                        })
                      }
                      className={inputCls}
                    />
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB: Home Assistant */}
      {tab === "ha" && (
        <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-100">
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
            </label>

            <button
              type="button"
              disabled={validating}
              onClick={validateHa}
              className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/25"
            >
              {validating ? t.settings.ha.testing : t.settings.ha.testBtn}
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-slate-400">{t.settings.ha.url}</label>
              <input
                value={form.home_assistant.url}
                onChange={(e) =>
                  setForm({
                    ...form,
                    home_assistant: { ...form.home_assistant, url: e.target.value },
                  })
                }
                placeholder="http://homeassistant.local:8123"
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">{t.settings.ha.token}</label>
              <input
                type="password"
                value={form.home_assistant.token}
                onChange={(e) =>
                  setForm({
                    ...form,
                    home_assistant: { ...form.home_assistant, token: e.target.value },
                  })
                }
                placeholder="eyJhbGciOi..."
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">{t.settings.ha.gridPower}</label>
              <input
                value={form.home_assistant.grid_power_entity}
                onChange={(e) =>
                  setForm({
                    ...form,
                    home_assistant: { ...form.home_assistant, grid_power_entity: e.target.value },
                  })
                }
                placeholder="sensor.shelly_3em_total_power"
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">{t.settings.ha.solarPower}</label>
              <input
                value={form.home_assistant.solar_power_entity}
                onChange={(e) =>
                  setForm({
                    ...form,
                    home_assistant: { ...form.home_assistant, solar_power_entity: e.target.value },
                  })
                }
                placeholder="sensor.inverter_active_power"
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">{t.settings.ha.spotPrice}</label>
              <input
                value={form.home_assistant.price_entity}
                onChange={(e) =>
                  setForm({
                    ...form,
                    home_assistant: { ...form.home_assistant, price_entity: e.target.value },
                  })
                }
                placeholder="sensor.nordpool_kwh_fi_eur_3_10_0255"
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">{t.settings.ha.vehicleSoc}</label>
              <input
                value={form.home_assistant.vehicle_soc_entity}
                onChange={(e) =>
                  setForm({
                    ...form,
                    home_assistant: { ...form.home_assistant, vehicle_soc_entity: e.target.value },
                  })
                }
                placeholder="sensor.my_ev_battery_level"
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">
                {t.settings.ha.solarForecastToday}
              </label>
              <input
                value={form.home_assistant.solar_forecast_entity}
                onChange={(e) =>
                  setForm({
                    ...form,
                    home_assistant: {
                      ...form.home_assistant,
                      solar_forecast_entity: e.target.value,
                    },
                  })
                }
                placeholder="sensor.solcast_pv_forecast_forecast_today"
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">
                {t.settings.ha.solarForecastTomorrow}
              </label>
              <input
                value={form.home_assistant.solar_forecast_tomorrow_entity}
                onChange={(e) =>
                  setForm({
                    ...form,
                    home_assistant: {
                      ...form.home_assistant,
                      solar_forecast_tomorrow_entity: e.target.value,
                    },
                  })
                }
                placeholder="sensor.solcast_pv_forecast_forecast_tomorrow"
                className={inputCls}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            {(["phase_l1_current_entity", "phase_l2_current_entity", "phase_l3_current_entity"] as const).map(
              (field, idx) => (
                <div key={field}>
                  <label className="mb-1 block text-xs text-slate-400">
                    L{idx + 1} {t.settings.ha.phaseCurrent}
                  </label>
                  <input
                    value={form.home_assistant[field]}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        home_assistant: { ...form.home_assistant, [field]: e.target.value },
                      })
                    }
                    placeholder={`sensor.meter_current_l${idx + 1}`}
                    className={inputCls}
                  />
                </div>
              )
            )}
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={form.home_assistant.grid_power_inverted}
              onChange={(e) =>
                setForm({
                  ...form,
                  home_assistant: { ...form.home_assistant, grid_power_inverted: e.target.checked },
                })
              }
              className="h-4 w-4 accent-emerald-500"
            />
            {t.settings.ha.invertGrid}
          </label>

          {validation && (
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs">
              <div className="mb-2 flex items-center gap-2 font-medium">
                {validation.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <XCircle className="h-4 w-4 text-rose-400" />
                )}
                <span>{validation.ha_message}</span>
              </div>
              <div className="space-y-1.5">
                {Object.entries(validation.entities).map(([key, info]) => (
                  <div key={key} className="flex items-center justify-between text-slate-300">
                    <span className="font-mono text-slate-400">{info.entity_id}</span>
                    {info.valid ? (
                      <span className="text-emerald-400">
                        OK: {info.state} {info.unit}
                      </span>
                    ) : (
                      <span className="text-rose-400">{info.error}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB: Fuse & Hysteresis */}
      {tab === "site" && (
        <section className="grid gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs text-slate-400">{t.settings.site.language}</label>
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
            <label className="mb-1 block text-xs text-slate-400">{t.settings.site.mainFuse}</label>
            <input
              type="number"
              value={form.site.main_fuse_a}
              onChange={(e) =>
                setForm({ ...form, site: { ...form.site, main_fuse_a: Number(e.target.value) } })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              {t.settings.site.safetyMargin}
            </label>
            <input
              type="number"
              step="0.01"
              value={form.site.fuse_safety_margin}
              onChange={(e) =>
                setForm({
                  ...form,
                  site: { ...form.site, fuse_safety_margin: Number(e.target.value) },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              {t.settings.site.failsafeCurrent}
            </label>
            <input
              type="number"
              value={form.site.failsafe_current_a}
              onChange={(e) =>
                setForm({
                  ...form,
                  site: { ...form.site, failsafe_current_a: Number(e.target.value) },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              {t.settings.site.enableDelay}
            </label>
            <input
              type="number"
              value={form.control.enable_delay_s}
              onChange={(e) =>
                setForm({
                  ...form,
                  control: { ...form.control, enable_delay_s: Number(e.target.value) },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              {t.settings.site.disableDelay}
            </label>
            <input
              type="number"
              value={form.control.disable_delay_s}
              onChange={(e) =>
                setForm({
                  ...form,
                  control: { ...form.control, disable_delay_s: Number(e.target.value) },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              {t.settings.site.fuseRecovery}
            </label>
            <input
              type="number"
              value={form.control.fuse_recovery_delay_s}
              onChange={(e) =>
                setForm({
                  ...form,
                  control: { ...form.control, fuse_recovery_delay_s: Number(e.target.value) },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">{t.settings.site.timezone}</label>
            <input
              value={form.site.timezone}
              onChange={(e) => setForm({ ...form, site: { ...form.site, timezone: e.target.value } })}
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              {t.settings.site.batteryCapacity}
            </label>
            <input
              type="number"
              value={form.smart.vehicle_battery_kwh}
              onChange={(e) =>
                setForm({
                  ...form,
                  smart: { ...form.smart, vehicle_battery_kwh: Number(e.target.value) },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              {t.settings.site.solarConfidence}
            </label>
            <input
              type="number"
              step="0.05"
              min={0.1}
              max={1.0}
              value={form.smart.solar_forecast_confidence}
              onChange={(e) =>
                setForm({
                  ...form,
                  smart: { ...form.smart, solar_forecast_confidence: Number(e.target.value) },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              {t.settings.site.expectedBaseload}
            </label>
            <input
              type="number"
              step="50"
              min={0}
              value={form.smart.expected_house_baseload_w}
              onChange={(e) =>
                setForm({
                  ...form,
                  smart: { ...form.smart, expected_house_baseload_w: Number(e.target.value) },
                })
              }
              className={inputCls}
            />
          </div>
          <label className="flex items-center gap-2 self-end pb-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={form.smart.solar_forecast_enabled}
              onChange={(e) =>
                setForm({
                  ...form,
                  smart: { ...form.smart, solar_forecast_enabled: e.target.checked },
                })
              }
              className="h-4 w-4 accent-emerald-500"
            />
            {t.settings.site.solarForecastEnabled}
          </label>
        </section>
      )}

      {/* TAB: Tariff */}
      {tab === "tariff" && (
        <section className="grid gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              {t.settings.tariff.dayTransfer}
            </label>
            <input
              type="number"
              step="0.01"
              value={form.tariff.grid_transfer_day_c}
              onChange={(e) =>
                setForm({
                  ...form,
                  tariff: { ...form.tariff, grid_transfer_day_c: Number(e.target.value) },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              {t.settings.tariff.nightTransfer}
            </label>
            <input
              type="number"
              step="0.01"
              value={form.tariff.grid_transfer_night_c}
              onChange={(e) =>
                setForm({
                  ...form,
                  tariff: { ...form.tariff, grid_transfer_night_c: Number(e.target.value) },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              {t.settings.tariff.electricityTax}
            </label>
            <input
              type="number"
              step="0.01"
              value={form.tariff.electricity_tax_c}
              onChange={(e) =>
                setForm({
                  ...form,
                  tariff: { ...form.tariff, electricity_tax_c: Number(e.target.value) },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              {t.settings.tariff.supplierMargin}
            </label>
            <input
              type="number"
              step="0.01"
              value={form.tariff.supplier_margin_c}
              onChange={(e) =>
                setForm({
                  ...form,
                  tariff: { ...form.tariff, supplier_margin_c: Number(e.target.value) },
                })
              }
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">{t.settings.tariff.vat}</label>
            <input
              type="number"
              step="0.1"
              value={form.tariff.vat_percent}
              onChange={(e) =>
                setForm({
                  ...form,
                  tariff: { ...form.tariff, vat_percent: Number(e.target.value) },
                })
              }
              className={inputCls}
            />
          </div>
          <label className="flex items-center gap-2 self-end pb-2 text-xs text-slate-300">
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
        </section>
      )}

      {/* TAB: MQTT Auto-Discovery */}
      {tab === "mqtt" && (
        <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <input
                type="checkbox"
                checked={form.mqtt.enabled}
                onChange={(e) =>
                  setForm({ ...form, mqtt: { ...form.mqtt, enabled: e.target.checked } })
                }
                className="h-4 w-4 accent-emerald-500"
              />
              {t.settings.mqtt.enable}
            </label>
            <span
              className={`rounded-full px-3 py-1 text-xs ${
                snapshot?.mqtt_connected
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              {snapshot?.mqtt_connected ? t.settings.mqtt.connected : t.settings.mqtt.disconnected}
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-slate-400">{t.settings.mqtt.host}</label>
              <input
                value={form.mqtt.host}
                onChange={(e) => setForm({ ...form, mqtt: { ...form.mqtt, host: e.target.value } })}
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">{t.settings.mqtt.port}</label>
              <input
                type="number"
                value={form.mqtt.port}
                onChange={(e) =>
                  setForm({ ...form, mqtt: { ...form.mqtt, port: Number(e.target.value) } })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">{t.settings.mqtt.username}</label>
              <input
                value={form.mqtt.username}
                onChange={(e) =>
                  setForm({ ...form, mqtt: { ...form.mqtt, username: e.target.value } })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">{t.settings.mqtt.password}</label>
              <input
                type="password"
                value={form.mqtt.password}
                onChange={(e) =>
                  setForm({ ...form, mqtt: { ...form.mqtt, password: e.target.value } })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">
                {t.settings.mqtt.discoveryPrefix}
              </label>
              <input
                value={form.mqtt.discovery_prefix}
                onChange={(e) =>
                  setForm({ ...form, mqtt: { ...form.mqtt, discovery_prefix: e.target.value } })
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">{t.settings.mqtt.baseTopic}</label>
              <input
                value={form.mqtt.base_topic}
                onChange={(e) =>
                  setForm({ ...form, mqtt: { ...form.mqtt, base_topic: e.target.value } })
                }
                className={inputCls}
              />
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
