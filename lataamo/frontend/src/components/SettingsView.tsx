import { useState } from "react";
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  Cpu,
  FileText,
  Plug,
  Save,
  Shield,
  SlidersHorizontal,
  Sun,
  Zap,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import { useSettingsForm } from "./settings/useSettingsForm";
import { LogsTab } from "./settings/LogsTab";
import { ChargerSection } from "./settings/ChargerSection";
import { VehicleSection } from "./settings/VehicleSection";
import { FuseSection } from "./settings/FuseSection";
import { ConnectionsSection } from "./settings/ConnectionsSection";
import { GeneralSection } from "./settings/GeneralSection";
import { PriceSection } from "./settings/PriceSection";
import { BatterySection, SolarSection } from "./settings/SolarSection";
import type { AppSettings, LiveSnapshot } from "../types/api";

type Tab = "charger" | "fuse" | "price" | "solar" | "vehicles" | "connections" | "general" | "logs";

export function SettingsView({
  snapshot,
  timeZone,
  onSettingsSaved,
  onRunSetup,
}: {
  snapshot: LiveSnapshot | null;
  /** Saved site timezone, not the one being edited. */
  timeZone?: string;
  onSettingsSaved: (s: AppSettings) => void;
  onRunSetup?: () => void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("charger");
  const {
    form,
    loadError,
    patch,
    patchVehicle,
    setVehicles,
    save,
    saving,
    error,
    entities: haEntities,
    reloadEntities: loadHaEntities,
    applySuggestions,
    hints,
  } = useSettingsForm();
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  if (!form) {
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

  const doSave = async () => {
    setSavedMsg(null);
    const updated = await save();
    if (updated) {
      onSettingsSaved(updated);
      setSavedMsg(t.settings.savedMsg);
    }
  };
  const saveFailed = !!error;
  const statusMsg = error ? `${t.settings.saveFailed}: ${error}` : savedMsg;

  const autodetectHa = async () => {
    const { url, token } = form.home_assistant;
    await loadHaEntities(url, token);
    const res = await api.autodetectHaEntities(url, token);
    return applySuggestions(res.suggestions || {});
  };

  const tabs: { id: Tab; icon: React.ReactNode }[] = [
    { id: "charger", icon: <Cpu className="h-3.5 w-3.5" /> },
    { id: "fuse", icon: <Shield className="h-3.5 w-3.5" /> },
    { id: "price", icon: <Zap className="h-3.5 w-3.5" /> },
    { id: "solar", icon: <Sun className="h-3.5 w-3.5" /> },
    { id: "vehicles", icon: <Car className="h-3.5 w-3.5" /> },
    { id: "connections", icon: <Plug className="h-3.5 w-3.5" /> },
    { id: "general", icon: <SlidersHorizontal className="h-3.5 w-3.5" /> },
    { id: "logs", icon: <FileText className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="space-y-5">
      {/* Sub-navigation + Save */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="evcc-card flex w-full flex-wrap gap-1 rounded-2xl p-1.5 md:flex-1">
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition ${
                  active
                    ? "bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/30 dark:text-emerald-300"
                    : "text-[var(--evcc-muted)] hover:bg-[var(--evcc-surface-alt)] hover:text-[var(--evcc-text)]"
                }`}
              >
                <span className={active ? "text-emerald-500" : "opacity-75"}>{item.icon}</span>
                {t.settings.sections[item.id].title}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={doSave}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-b from-emerald-400 to-emerald-500 px-4 py-2.5 text-xs font-semibold text-slate-950 shadow-sm transition hover:brightness-105 disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {saving ? t.settings.saving : t.settings.save}
        </button>
      </div>

      {statusMsg && (
        <div
          role={saveFailed ? "alert" : "status"}
          className={`flex items-center gap-2.5 rounded-2xl border px-4 py-3 text-xs font-medium ${
            saveFailed
              ? "border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-300"
              : "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          }`}
        >
          {saveFailed ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
          )}
          <span>{statusMsg}</span>
        </div>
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

      {tab === "fuse" && <FuseSection form={form} patch={patch} entities={haEntities} />}
      {tab === "price" && <PriceSection form={form} patch={patch} entities={haEntities} />}
      {tab === "solar" && (
        <div className="space-y-5">
          <SolarSection form={form} patch={patch} entities={haEntities} />
          <BatterySection form={form} patch={patch} entities={haEntities} />
        </div>
      )}

      {tab === "vehicles" && (
        <VehicleSection
          vehicles={form.vehicles}
          patchVehicle={patchVehicle}
          setVehicles={setVehicles}
          entities={haEntities}
        />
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
    </div>
  );
}
