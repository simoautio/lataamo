import { useI18n } from "../../i18n/I18nContext";
import type { AppSettings, HaEntityItem, LiveSnapshot } from "../../types/api";
import { AlertTriangle, Car, ChevronRight, Cpu, FileText, Plug, Search, Shield, SlidersHorizontal, Sun, WandSparkles, Zap } from "lucide-react";
import { matchesSection, setupRows, type Tab } from "./guide";

export const sections = {
  charger: Cpu, vehicles: Car, price: Zap, grid: Shield, solar: Sun,
  connections: Plug, general: SlidersHorizontal, logs: FileText,
};
export const tabs = Object.keys(sections) as Tab[];

export function SettingsIndex({ form, snapshot, entities, query, onQuery, onOpen, onRunSetup }: {
  form: AppSettings;
  snapshot: LiveSnapshot | null;
  entities: HaEntityItem[];
  query: string;
  onQuery: (value: string) => void;
  onOpen: (tab: Tab) => void;
  onRunSetup?: () => void;
}) {
  const { t, lang } = useI18n();
  const fi = lang === "fi";
  const s = t.setup;
  const rows = setupRows(form, snapshot, entities, t);
  const ha = form.home_assistant.enabled;
  const names = form.vehicles.filter(v => v.id !== "guest").map(v => v.name);
  const connections = [
    ha && (snapshot?.telemetry.ha_connected ? s.haConnected : s.haWaiting),
    form.mqtt.enabled && (snapshot?.mqtt_connected ? "MQTT ✓" : (fi ? "MQTT odottaa" : "Waiting for MQTT")),
  ].filter(Boolean).join(" · ");
  const results = tabs.filter(tab => matchesSection(tab, query, t));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold tracking-tight">{t.app.settings}</h2>
        {onRunSetup && (
          <button type="button" onClick={onRunSetup}
            className="flex min-h-11 items-center gap-2 rounded-xl bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-500/25 dark:text-emerald-300">
            <WandSparkles className="size-4" />{s.startSetup}
          </button>
        )}
      </div>
      <label className="evcc-card flex items-center gap-3 rounded-xl px-4 focus-within:ring-2 focus-within:ring-emerald-500">
        <Search className="size-4 shrink-0 text-[var(--evcc-muted)]" />
        <input type="search" value={query} aria-label={s.search} onChange={e => onQuery(e.target.value)}
          placeholder={s.search + " · " + s.searchHint} className="min-h-12 w-full min-w-0 bg-transparent text-sm outline-none" />
      </label>
      <div className="grid gap-2 sm:grid-cols-2 sm:gap-3">
        {results.map(tab => {
          const Icon = sections[tab];
          const section = t.settings.sections[tab];
          const row = rows.find(r => r.key === (tab === "vehicles" ? "vehicle" : tab === "general" ? "welcome" : tab));
          const warning = row?.status === "warn" || (tab === "connections" && (
            (ha && !snapshot?.telemetry.ha_connected) || (form.mqtt.enabled && !snapshot?.mqtt_connected)
          ));
          const description = tab === "connections" ? connections || section.purpose
            : tab === "vehicles" && names.length ? names.join(" · ")
            : tab === "general" ? section.purpose
            : row?.status === "unused" ? s.later + " · " + s.notUsed
            : row?.reason || section.purpose;
          return (
            <button type="button" key={tab} onClick={() => onOpen(tab)}
              className="evcc-card flex min-w-0 items-center gap-3 rounded-2xl p-3 text-left transition hover:border-emerald-500/60 sm:p-4">
              <span className="evcc-inset grid size-10 shrink-0 place-items-center rounded-xl">
                <Icon className="size-5 text-emerald-700 dark:text-emerald-400" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{section.title}</span>
                <span className={`mt-1 flex items-start gap-1.5 text-xs [overflow-wrap:anywhere] ${warning ? "text-amber-700 dark:text-amber-300" : "text-[var(--evcc-muted)]"}`}>
                  {warning && <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />}{description}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-[var(--evcc-muted)]" />
            </button>
          );
        })}
      </div>
      {!results.length && <div role="status" className="space-y-3 py-6 text-center text-sm">
        <p>{s.noResults}</p>
        <button type="button" onClick={() => onQuery("")} className="evcc-inset min-h-10 rounded-xl px-4">{s.all}</button>
      </div>}
    </div>
  );
}
