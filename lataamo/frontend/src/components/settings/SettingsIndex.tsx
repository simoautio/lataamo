import { useI18n } from "../../i18n/I18nContext";
import type { AppSettings, HaEntityItem, LiveSnapshot } from "../../types/api";
import { CalendarClock, Settings2, House, AlertTriangle, Car, ChevronRight, Cpu, FileText, Plug, Search, Shield, SlidersHorizontal, Sun, WandSparkles, Zap } from "lucide-react";
import { fieldResults, matchesSection, setupRows, type Tab } from "./guide";

export const sections = {
  charger: Cpu, vehicles: Car, price: Zap, grid: Shield, solar: Sun,
  connections: Plug, general: SlidersHorizontal, logs: FileText,
};
export const tabs = Object.keys(sections) as Tab[];

export function SettingsIndex({ form, snapshot, entities, query, onQuery, onOpen, onRunSetup, onRoutines, busy }: {
  form: AppSettings;
  snapshot: LiveSnapshot | null;
  entities: HaEntityItem[];
  query: string;
  onQuery: (value: string) => void;
  onOpen: (tab: Tab, field?: string) => void;
  onRoutines?: () => void;
  busy?: boolean;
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
  const searching = !!query.trim();
  const fields = fieldResults(form, query, t);
  const routines = form.smart.repeating_plans?.filter(r => r.active && r.weekdays.length) ?? [];
  const hasRoutines = onRoutines && form.smart.active_vehicle_id !== "guest";
  const showRoutines = hasRoutines && (!searching || query.trim().toLowerCase().split(/\s+/)
    .every(q => "viikkoajat lähtöaika lähtö lataussuunnitelma latausrutiinit weekly routine departure plan".includes(q)));
  const titles = {
    vehicles: fi ? "Autot" : "Cars", price: fi ? "Sähkösopimus" : "Electricity contract",
    general: fi ? "Ulkoasu" : "Appearance", logs: fi ? "Vianetsintä ja lokit" : "Troubleshooting and logs",
    charger: fi ? "Laturi" : "Charger", connections: fi ? "Yhteydet" : "Connections",
    grid: t.settings.sections.grid.title, solar: t.settings.sections.solar.title,
  };
  const results = tabs.filter(tab => matchesSection(tab, query, t) ||
    titles[tab].toLowerCase().includes(query.trim().toLowerCase()));
  const technical = [
    { tab: "charger", label: t.fields.efficiency.label },
    { tab: "grid", label: t.fields.failsafeCurrent.label },
    { tab: "grid", label: t.fields.staleTimeout.label },
    { tab: "grid", label: t.fields.nominalVoltage.label },
    { tab: "connections", label: t.fields.mqttPrefix.label },
  ] as const;
  const links = (items: readonly {tab: Tab; label: string}[]) => items.map(({tab, label}) =>
    <button type="button" className="evcc-inset flex min-h-11 items-center justify-between gap-2 rounded-xl px-3 text-left text-sm"
      key={tab + label} onClick={() => onOpen(tab, label)}>
      <span>{label} <small className="text-[var(--evcc-muted)]">· {titles[tab]}</small></span><ChevronRight className="size-4" />
    </button>);
  const rowClass = "evcc-card flex min-w-0 items-center gap-3 rounded-2xl p-3 text-left transition hover:border-emerald-500/60 sm:p-4";
  const heading = "mb-2 text-sm font-semibold text-[var(--evcc-muted)]";
  const group = "grid gap-2 sm:grid-cols-2 sm:gap-3";
  const energy = rows.filter(r => (r.key === "solar" || r.key === "grid") && r.status !== "unused");
  const sectionButton = (tab: Tab) => {
    const Icon = sections[tab];
    const section = t.settings.sections[tab];
    const row = rows.find(r => r.key === (tab === "vehicles" ? "vehicle" : tab === "general" ? "welcome" : tab));
    const warning = row?.status === "warn" || (tab === "connections" && (
      (ha && !snapshot?.telemetry.ha_connected) || (form.mqtt.enabled && !snapshot?.mqtt_connected)
    ));
    const description = tab === "connections" ? connections || section.purpose
      : tab === "vehicles" && names.length ? names.join(" · ")
      : tab === "general" ? [form.site.language.toUpperCase(), form.site.timezone].join(" · ")
      : tab === "charger" && !warning ? `${row?.reason || form.charger.driver} · ${form.charger.min_current_a}–${form.charger.max_current_a} A`
      : row?.status === "unused" ? s.later + " · " + s.notUsed
      : row?.reason || section.purpose;
    return (
      <button type="button" key={tab} onClick={() => onOpen(tab)}
        className={rowClass}>
        <span className="evcc-inset grid size-10 shrink-0 place-items-center rounded-xl">
          <Icon className="size-5 text-emerald-700 dark:text-emerald-400" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{titles[tab]}</span>
          <span className={`mt-1 flex items-start gap-1.5 text-xs [overflow-wrap:anywhere] ${warning ? "text-amber-700 dark:text-amber-300" : "text-[var(--evcc-muted)]"}`}>
            {warning && <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />}{description}
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-[var(--evcc-muted)]" />
      </button>
    );
  };
  function routineButton() {
    return <button type="button" className={rowClass} onClick={onRoutines} disabled={busy}>
      <span className="evcc-inset grid size-10 place-items-center rounded-xl"><CalendarClock className="size-5 text-emerald-600" /></span>
      <span className="min-w-0 flex-1 text-sm font-semibold">{fi ? "Latausrutiinit" : "Charging routines"}
        <span className="mt-1 block text-xs font-normal text-[var(--evcc-muted)]">
          {busy ? (fi ? "Tallenna tai peru muutokset ensin" : "Save or discard edits first")
            : routines.map(r => r.departure_time).join(" · ") || (fi ? "Lisää viikkoaika" : "Add a weekly departure")}
        </span>
      </span>
      <ChevronRight className="size-4" />
    </button>;
  }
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
      {searching && fields.length > 0 && <div className={group}>{links(fields)}</div>}
      {!searching && <section>
        <h3 className={heading}>{fi ? "Käyttäjän asetukset" : "User settings"}</h3>
        <div className={group}>
          {sectionButton("vehicles")}
          {showRoutines && routineButton()}
          {sectionButton("price")}
          {sectionButton("general")}
        </div>
      </section>}
      {!searching && <section>
        <h3 className={heading}>{fi ? "Laitteisto" : "Equipment"}</h3>
        <div className={group}>
          {sectionButton("charger")}
          <details className="group min-w-0">
            <summary className={rowClass + " cursor-pointer list-none"}>
              <span className="evcc-inset grid size-10 shrink-0 place-items-center rounded-xl">
                <House className="size-5 text-emerald-600" />
              </span>
              <span className="min-w-0 flex-1 text-sm font-semibold">{fi ? "Kodin energia" : "Home energy"}
                <span className={`mt-1 block text-xs font-normal ${energy.some(r => r.status === "warn")
                  ? "text-amber-700 dark:text-amber-300" : "text-[var(--evcc-muted)]"}`}>
                  {[...energy.map(r => r.reason), form.battery.enabled && t.settings.sections.battery.title].filter(Boolean).join(" · ") || s.notUsed}
                </span>
              </span>
              <ChevronRight className="size-4 group-open:rotate-90" />
            </summary>
            <div className="mt-2 grid gap-2 pl-3">{sectionButton("grid")}{sectionButton("solar")}</div>
          </details>
          {sectionButton("connections")}
        </div>
      </section>}
      {!searching && <section>
        <h3 className={heading}>{fi ? "Ylläpito" : "Maintenance"}</h3>
        <div className={group}>
          {sectionButton("logs")}
          <details className="group">
            <summary className={rowClass + " cursor-pointer list-none"}>
              <span className="evcc-inset grid size-10 place-items-center rounded-xl"><Settings2 className="size-5 text-emerald-600" /></span>
              <span className="flex-1 text-sm font-semibold">{fi ? "Tekniset lisäasetukset" : "Advanced settings"}</span>
              <ChevronRight className="size-4 group-open:rotate-90" />
            </summary>
            <div className="mt-2 grid gap-2 pl-3">{links(technical)}</div>
          </details>
        </div>
      </section>}
      {searching && <div className={group}>
        {showRoutines && routineButton()}
        {results.map(sectionButton)}
      </div>}
      {!results.length && !fields.length && !showRoutines && <div role="status" className="space-y-3 py-6 text-center text-sm">
        <p>{s.noResults}</p>
        <button type="button" onClick={() => onQuery("")} className="evcc-inset min-h-10 rounded-xl px-4">{s.all}</button>
      </div>}
    </div>
  );
}
