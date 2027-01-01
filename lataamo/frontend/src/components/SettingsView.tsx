import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowLeft, CheckCircle2, RotateCcw, Save } from "lucide-react";
import { SettingsIndex, tabs } from "./settings/SettingsIndex";
import { settingsIssue, type Tab } from "./settings/guide";
import { inputCls } from "./settings/Field";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import { useSettingsForm } from "./settings/useSettingsForm";
import { LogsTab } from "./settings/LogsTab";
import { ChargerSection } from "./settings/ChargerSection";
import { VehicleSection, VehicleSensorList } from "./settings/VehicleSection";
import { GridSection, realCharger } from "./settings/GridSection";
import { ConnectionsSection } from "./settings/ConnectionsSection";
import { GeneralSection } from "./settings/GeneralSection";
import { PriceSection } from "./settings/PriceSection";
import { BatterySection, SolarSection } from "./settings/SolarSection";
import type { AppSettings, LiveSnapshot } from "../types/api";

export function SettingsView({
  snapshot,
  timeZone,
  onSettingsSaved,
  onRunSetup,
  onEditState,
  onRoutines,
}: {
  snapshot: LiveSnapshot | null;
  /** Saved site timezone, not the one being edited. */
  timeZone?: string;
  onSettingsSaved: (s: AppSettings) => void;
  onRunSetup?: () => void;
  onRoutines: () => void;
  onEditState: (state: "saved" | "dirty" | "saving") => void;
}) {
  const { t, lang, setLang } = useI18n();
  const [tab, setTab] = useState<Tab | null>(null);
  const [query, setQuery] = useState("");
  const [field, setField] = useState<string>();
  useEffect(() => {
    if (!tab || !field) return;
    const target = Array.from(document.querySelectorAll<HTMLElement>("[data-field]"))
      .find(node => node.dataset.field === field);
    if (!target) return;
    for (let node = target.parentElement; node; node = node.parentElement) {
      if (node instanceof HTMLDetailsElement) node.open = true;
    }
    target.querySelector<HTMLElement>("input,select,button")?.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center" });
  }, [tab, field]);
  const open = (next: Tab | null, label?: string) => {
    setField(label);
    setTab(next);
    window.scrollTo(0, 0);
  };
  const {
    form,
    saved,
    dirty,
    reset,
    loadError,
    patch,
    patchVehicle,
    setVehicles,
    save,
    saving,
    error,
    entities: haEntities,
    loadingEntities,
    entitiesError,
    reloadEntities: loadHaEntities,
    applySuggestions,
    hints,
  } = useSettingsForm();
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    onEditState(saving ? "saving" : dirty ? "dirty" : "saved");
  }, [dirty, saving, onEditState]);
  useEffect(() => {
    if (dirty || !savedMsg) return;
    const timeout = setTimeout(() => setSavedMsg(null), 3000);
    return () => clearTimeout(timeout);
  }, [dirty, savedMsg]);
  const issue = form && saved ? settingsIssue(form, saved, haEntities, t) : null;
  const doSave = useCallback(async () => {
    if (issue) return;
    setSavedMsg(null);
    const updated = await save();
    if (updated) {
      onSettingsSaved(updated);
      setSavedMsg(t.settings.savedMsg);
    }
  }, [save, onSettingsSaved, t.settings.savedMsg, issue]);

  // Cmd/Ctrl+S keyboard shortcut & beforeunload warning for unsaved edits
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (dirty && !saving) void doSave();
      }
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [dirty, saving, doSave]);

  if (!form || !saved) {
    return (
      <div
        role={loadError ? "alert" : undefined}
        className={`evcc-card rounded-2xl py-14 text-center text-sm ${
          loadError ? "text-rose-500" : "text-[var(--evcc-muted)]"
        }`}
      >
        {loadError ? `${t.app.backendError}: ${loadError}` : t.settings.loading}
      </div>
    );
  }
  const saveFailed = !!error || !!issue;
  const statusMsg = issue ? issue.message : error ? `${t.settings.saveFailed}: ${error}` : dirty ? null : savedMsg;

  const autodetectHa = async () => {
    const { url, token } = form.home_assistant;
    await loadHaEntities(url, token);
    const res = await api.autodetectHaEntities(url, token);
    return applySuggestions(res.suggestions || {});
  };

  const discard = () => {
    setLang(saved.site.language);
    setSavedMsg(null);
    reset();
  };
  return (
    <div className="space-y-4">
      {tab ? (
        <div className="flex items-center justify-between gap-3">
          <button type="button" onClick={() => open(null)}
            className="evcc-inset flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold">
            <ArrowLeft className="size-4" />{t.setup.all}
          </button>
          <select className={inputCls + " min-h-11 min-w-0 max-w-60"} aria-label={t.app.settings}
            value={tab} onChange={e => open(e.target.value as Tab)}>
            {tabs.map(key => <option key={key} value={key}>{t.settings.sections[key].title}</option>)}
          </select>
        </div>
      ) : (
        <SettingsIndex form={form} entities={haEntities} snapshot={snapshot}
          onRoutines={onRoutines} busy={dirty || saving} query={query} onQuery={setQuery} onOpen={open} onRunSetup={onRunSetup} />
      )}

      {saved && realCharger(form) && !realCharger(saved) && (
        <p role="status" className="rounded-xl bg-emerald-500/10 p-3 text-sm">{t.setup.handover}</p>
      )}

      {/* TAB: Charger & Built-in OCPP */}
      {tab === "charger" && (
        <ChargerSection
          form={form}
          patch={patch}
          entities={haEntities}
          snapshot={snapshot}
          lanHost={hints.lan_host}
          timeZone={timeZone}
        />
      )}

      {tab === "grid" && <GridSection form={form} patch={patch} entities={haEntities} />}
      {tab === "price" && <PriceSection savedTariff={saved?.tariff} currentPrice={snapshot?.current_price} form={form} patch={patch} entities={haEntities} />}
      {tab === "solar" && (
        <div className="space-y-5">
          <SolarSection form={form} patch={patch} entities={haEntities} snapshot={snapshot} />
          <BatterySection form={form} patch={patch} entities={haEntities} />
        </div>
      )}

      {tab === "vehicles" && (
        <>
          <details className="evcc-card space-y-3 rounded-xl p-3">
            <summary className="disclosure min-h-8 text-sm">{lang === "fi" ? "Home Assistantin anturit" : "Home Assistant sensors"}</summary>
            <VehicleSensorList count={haEntities.length} loading={loadingEntities} error={entitiesError}
            refresh={() => loadHaEntities(form.home_assistant.url, form.home_assistant.token)} />
          </details>
          <VehicleSection
            snapshot={snapshot} efficiency={form.smart.charging_efficiency}
            supply={{
              voltage: form.site.nominal_voltage_v,
              phases: form.charger.phases_configured || snapshot?.charger.active_phases || form.charger.default_phases,
              maxCurrent: form.charger.max_current_a,
            }}
            vehicles={form.vehicles}
            patchVehicle={patchVehicle}
            setVehicles={setVehicles}
            entities={haEntities}
          />
        </>
      )}

      {tab === "connections" && (
        <ConnectionsSection
          form={form}
          patch={patch}
          entities={haEntities}
          snapshot={snapshot}
          onAutodetect={autodetectHa}
          onTested={(ok) => {
            if (ok) void loadHaEntities(form.home_assistant.url, form.home_assistant.token);
          }}
        />
      )}
      {tab === "general" && (
        <GeneralSection form={form} patch={patch} entities={haEntities} onRunSetup={onRunSetup} />
      )}

      {/* TAB: In-App Live Logs Viewer */}
      {tab === "logs" && <LogsTab timeZone={timeZone} />}

      {(dirty || statusMsg || saving) && (
        <div className="evcc-card sticky bottom-2 z-10 flex flex-wrap items-center justify-between gap-2 rounded-2xl p-3 shadow-lg">
          <div role={saveFailed ? "alert" : "status"}
            className={`min-w-0 flex-1 basis-44 text-xs [overflow-wrap:anywhere] ${saveFailed ? "text-rose-700 dark:text-rose-300" : ""}`}>
            <span className="flex items-center gap-2">
              {saveFailed ? <AlertTriangle className="size-4 shrink-0" /> :
                !dirty && <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />}
              {statusMsg || t.setup.changed}
            </span>
            {issue && tab !== issue.tab && (
              <button type="button" onClick={() => open(issue.tab)} className="mt-1 min-h-8 font-semibold underline">
                {t.setup.edit} · {t.settings.sections[issue.tab].title}
              </button>
            )}
          </div>
          {dirty && <div className="ml-auto flex items-center gap-2">
            <button type="button" aria-label={t.setup.discard} disabled={saving} onClick={discard}
              className="evcc-inset inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-xs font-medium">
              <RotateCcw className="size-4" />{lang === "fi" ? "Kumoa" : "Discard"}
            </button>
            <button type="button" aria-label={t.settings.save} disabled={saving || !!issue} onClick={() => void doSave()}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-400 px-4 text-xs font-semibold text-slate-950 disabled:opacity-50">
              <Save className="size-4" />{saving ? t.settings.saving : lang === "fi" ? "Tallenna" : "Save"}
            </button>
          </div>}
        </div>
      )}
    </div>
  );
}
