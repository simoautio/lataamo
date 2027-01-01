import { useCallback, useEffect, useRef, useState } from "react";
import { Coins, Download, Edit3, Leaf, RefreshCw, Sparkles, Zap } from "lucide-react";
import { api } from "../api/client";
import { formatDayTime } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import { ReplayPanel } from "./ReplayPanel";
import { SessionList } from "./SessionList";
import { SessionDetailModal } from "./modals/SessionDetailModal";
import type { ChargeMode, SessionSummary, SessionsResponse, VehicleProfile } from "../types/api";
import { cents, chartLabel, km, kwh, money, num, percent, shownName, signedMoney } from "../i18n/format";

export function SessionHistory({
  canEdit,
  vehicles = [],
  timeZone,
  consumptionEffect = false,
}: {
  canEdit: boolean;
  /** The contract's price depends on the month's average, so this month's costs still change. */
  consumptionEffect?: boolean;
  vehicles?: VehicleProfile[];
  timeZone?: string;
}) {
  const { t, lang, locale } = useI18n();
  const fi = lang === "fi";
  const [period, setPeriod] = useState("30d");
  const [vehicleId, setVehicleId] = useState("all");
  const [data, setData] = useState<SessionsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedSession, setSelectedSession] = useState<SessionSummary | null>(null);

  const revision = useRef(0);
  const load = useCallback(async () => {
    const current = ++revision.current;
    setLoading(true);
    try {
      const result = await api.getSessions(period, vehicleId);
      if (revision.current === current) setData(result);
    } finally {
      if (revision.current === current) setLoading(false);
    }
  }, [period, vehicleId]);

  useEffect(() => {
    void load();
    return () => { revision.current++; };
  }, [load]);

  const stats = data?.stats;
  const chart = data?.chart_series ?? [];
  const maxBarKwh = Math.max(5, ...chart.map((c) => c.total_kwh));

  const statusLabel = (s: string) => {
    if (s === "active") return t.sessions.statusActive;
    if (s === "completed") return t.sessions.statusCompleted;
    if (s === "interrupted") return t.sessions.statusInterrupted;
    return s;
  };

  const modeLabel = (m: string) => {
    const map: Record<ChargeMode, string> = {
      off: t.modes.off,
      pv: t.modes.pv,
      schedule: t.modes.schedule,
      smart: t.modes.smart,
      now: t.modes.now,
    };
    if (m === "min_pv") return "Min+PV";
    return map[m as ChargeMode] ?? m;
  };

  const periods = [
    { id: "day", label: fi ? "Tänään" : "Today" },
    { id: "week", label: fi ? "Tämä viikko" : "This week" },
    { id: "month", label: fi ? "Tämä kuukausi" : "This month" },
    { id: "year", label: fi ? "Tämä vuosi" : "This year" },
    { id: "30d", label: fi ? "30 päivää" : "30 days" },
    { id: "365d", label: fi ? "365 päivää" : "365 days" },
    { id: "all", label: fi ? "Kaikki" : "All" },
  ];

  return (
    <div className="space-y-5">
      {/* Filter Toolbar + CSV Export */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select value={period} onChange={(e) => setPeriod(e.target.value)} aria-label={fi ? "Ajanjakso" : "Period"}
            data-period="true" className="evcc-card min-h-11 cursor-pointer rounded-xl px-3 text-sm font-medium sm:hidden">
            {periods.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          <div className="evcc-card flex flex-wrap gap-1 rounded-xl p-1 text-xs font-semibold max-sm:hidden">
            {periods.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`rounded-lg px-3 py-1.5 transition ${
                  period === p.id
                    ? "bg-gradient-to-b from-emerald-400 to-emerald-500 text-slate-950 shadow-xs"
                    : "text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {vehicles.length > 0 && (
            <select
              value={vehicleId}
              onChange={(e) => setVehicleId(e.target.value)}
              aria-label={fi ? "Auto" : "Car"}
              className="evcc-card cursor-pointer rounded-xl px-3 py-2 text-xs font-medium transition hover:border-emerald-500/45 max-sm:min-h-11 max-sm:text-sm"
            >
              <option value="all">{fi ? "Kaikki autot" : "All vehicles"}</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {shownName(v.name, fi)}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2">
          <a
            href={api.exportSessionsCsvUrl(period, vehicleId)}
            download
            className="evcc-card inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-emerald-700 transition hover:border-emerald-500/50 hover:bg-emerald-500/8 dark:text-emerald-400"
          >
            <Download className="h-3.5 w-3.5" />
            {fi ? "Lataa CSV" : "Export CSV"}
          </a>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="evcc-card inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition hover:border-emerald-500/45"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {t.sessions.refresh}
          </button>
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
        <div className="evcc-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-caption font-medium text-[var(--evcc-muted)]">
            <span>{t.sessions.totalEnergy}</span>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg max-[359px]:hidden bg-sky-500/12 text-sky-500">
              <Zap className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-bold tracking-tight tabular-nums">
            {num(stats?.total_kwh ?? 0, fi)}{" "}
            <span className="text-sm font-medium text-[var(--evcc-muted)]">kWh</span>
          </div>
          <div className="mt-1 text-caption text-[var(--evcc-muted)] tabular-nums">
            {stats?.session_count ?? 0} {t.sessions.sessionsLogged}
          </div>
        </div>

        <div className="evcc-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-caption font-medium text-[var(--evcc-muted)]">
            <span>{t.sessions.solarShare}</span>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg max-[359px]:hidden bg-emerald-500/12 text-emerald-500">
              <Leaf className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-bold tracking-tight text-emerald-700 dark:text-emerald-400 tabular-nums">
            {percent(stats?.solar_share_pct ?? 0, fi)}
          </div>
          <div className="mt-1 text-caption text-[var(--evcc-muted)] tabular-nums">
            {kwh(stats?.solar_kwh ?? 0, fi)} ☀ / {kwh(stats?.grid_kwh ?? 0, fi)}{" "}
            {t.sessions.gridShort}
          </div>
        </div>

        <div className="evcc-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-caption font-medium text-[var(--evcc-muted)]">
            <span>{t.sessions.totalCost}</span>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg max-[359px]:hidden bg-amber-500/12 text-amber-500">
              <Coins className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-bold tracking-tight tabular-nums">
            {money(stats?.total_cost ?? 0, fi)}
          </div>
          <div className="mt-1 text-caption text-[var(--evcc-muted)] tabular-nums">
            {num(stats?.avg_price_c_kwh ?? 0, fi)} {fi ? "snt/kWh ka." : "c/kWh avg"}
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/14 via-emerald-500/8 to-teal-500/10 p-4 shadow-sm">
          <div className="flex items-center justify-between text-caption font-medium text-emerald-700 dark:text-emerald-300">
            <span>{t.sessions.estimatedSavings}</span>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg max-[359px]:hidden bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-bold tracking-tight text-emerald-700 tabular-nums dark:text-emerald-400">
            {money(stats?.estimated_savings ?? 0, fi)}
          </div>
          <div className="mt-1 text-caption text-emerald-700/75 dark:text-emerald-300/75">
            {t.sessions.vsImmediate}
          </div>
        </div>
      </div>

      {consumptionEffect && (
        <p className="text-caption text-[var(--evcc-muted)]">{t.sessions.monthEstimate}</p>
      )}

      {stats && stats.session_count > 0 && (
        <details className="evcc-card rounded-2xl p-4 text-xs tabular-nums">
          <summary className="disclosure min-h-6 font-semibold">
            {fi ? "Autokohtaiset kulut ja vertailu" : "Vehicle costs and comparison"} · {fi ? "Heti ladattuna" : "Immediate charging"} {money(stats.baseline_immediate_cost, fi)}
          </summary>
          <p className="mt-3 text-[var(--evcc-muted)]">{fi
            ? "Vertailu arvioi saman energiamäärän hinnan täydellä teholla heti kytkennästä. Jakso määräytyy latauksen aloitusajan mukaan."
            : "The comparison prices the same energy at full power from plug-in. Sessions are grouped by start time."}</p>
          {data?.by_vehicle?.map(row => (
            <div key={row.vehicle_id ?? "unknown"} className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-[var(--evcc-border)] pt-3">
              <strong>{shownName(vehicles.find(v => v.id === row.vehicle_id)?.name ?? row.vehicle_name ?? (fi ? "Tuntematon" : "Unknown"), fi)}</strong>
              <span>{kwh(row.total_kwh, fi)} · {money(row.total_cost, fi)}</span>
              <span>{cents(row.avg_price_c_kwh, fi, 2)}</span>
              <span>{fi ? "Aurinko" : "Solar"} {percent(row.solar_share_pct, fi)}</span>
              <span>{fi ? "Säästö" : "Savings"} {money(row.estimated_savings, fi)}</span>
              {row.cost_per_100km != null && <strong>{money(row.cost_per_100km, fi)}/100 km · {km(row.distance_km, fi)}</strong>}
            </div>
          ))}
          <p className="mt-3 text-[var(--evcc-muted)]">{fi
            ? "€/100 km on arvio Lataamoon kirjatuista latauksista jakson ensimmäisen ja viimeisen matkamittarilukeman välillä. Lisää lukemat latauskerran tiedoissa."
            : "€/100 km uses recorded charges between the first and last odometer readings in this period. Add readings in session details."}</p>
        </details>
      )}

      {chart.length > 0 && (
        <section className="evcc-card rounded-2xl p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">
              {fi ? "Ladattu energia" : "Charged energy"}
            </h2>
            <div className="flex items-center gap-3.5 text-caption text-[var(--evcc-muted)]">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />{" "}
                {fi ? "Aurinko" : "Solar"}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-slate-400 dark:bg-slate-600" />{" "}
                {fi ? "Verkko" : "Grid"}
              </span>
            </div>
          </div>

          <div className="flex h-40 items-end gap-2 overflow-x-auto border-b border-[var(--evcc-border)] pb-1">
            {chart.map((pt) => {
              const solH = (pt.solar_kwh / maxBarKwh) * 100;
              const grdH = (pt.grid_kwh / maxBarKwh) * 100;
              return (
                <div
                  key={pt.label}
                  className="group flex h-full min-w-14 flex-1 flex-col items-center justify-end gap-1.5"
                  title={`${chartLabel(pt.label, fi)}: ${kwh(pt.total_kwh, fi)} · ${fi ? "aurinkoa" : "solar"} ${kwh(pt.solar_kwh, fi)} · ${money(pt.total_cost, fi)}`}
                >
                  <span className="font-mono text-[10px] font-medium text-[var(--evcc-muted)] opacity-0 transition group-hover:opacity-100 tabular-nums">
                    {num(pt.total_kwh, fi)}
                  </span>
                  <div className="flex h-full w-full max-w-10 flex-col justify-end overflow-hidden rounded-t-lg bg-[var(--evcc-surface-alt)]/50 transition group-hover:brightness-110">
                    {grdH > 0 && (
                      <div
                        className="w-full bg-slate-400/90 dark:bg-slate-600"
                        style={{ height: `${grdH}%` }}
                      />
                    )}
                    {solH > 0 && (
                      <div
                        className="w-full bg-gradient-to-t from-emerald-600 to-emerald-400"
                        style={{ height: `${solH}%` }}
                      />
                    )}
                  </div>
                  <span className="truncate font-mono text-caption text-[var(--evcc-muted)]">
                    {chartLabel(pt.label, fi)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Sessions table with inline vehicle/notes editor */}
      <section className="evcc-card rounded-2xl p-4 sm:p-5">
        <h2 className="mb-2 text-sm font-semibold sm:mb-4">
          {t.sessions.historyTitle}
        </h2>

        {!data || data.sessions.length === 0 ? (
          <p className="py-10 text-center text-sm text-[var(--evcc-muted)]">{t.sessions.empty}</p>
        ) : (
          <>
          <SessionList sessions={data.sessions} timeZone={timeZone} onOpen={setSelectedSession} />
          <div className="overflow-x-auto max-sm:hidden">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[var(--evcc-border)] text-caption text-[var(--evcc-muted)]">
                  <th className="pb-2.5 pr-3 font-medium">{t.sessions.colStarted}</th>
                  <th className="pb-2.5 pr-3 font-medium">{fi ? "Auto" : "Vehicle"}</th>
                  <th className="pb-2.5 pr-3 font-medium">{t.sessions.colStatus}</th>
                  <th className="pb-2.5 pr-3 font-medium">{t.sessions.colMode}</th>
                  <th className="pb-2.5 pr-3 font-medium">{t.sessions.colEnergy}</th>
                  <th className="pb-2.5 pr-3 font-medium">{t.sessions.colSolar}</th>
                  <th className="pb-2.5 pr-3 font-medium">{t.sessions.colCost}</th>
                  <th className="pb-2.5 pr-3 font-medium">{t.sessions.colSaved}</th>
                  <th className="pb-2.5 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--evcc-border)]/70">
                {data.sessions.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => setSelectedSession(s)}
                    className="cursor-pointer transition hover:bg-[var(--evcc-surface-alt)]/55"
                  >
                    <td className="py-3 pr-3 font-mono whitespace-nowrap text-[var(--evcc-muted)]">
                      {formatDayTime(s.started_at, locale, timeZone)}
                    </td>
                    <td className="py-3 pr-3">
                      <div>
                        <div className="font-medium">{shownName(s.vehicle_name || s.vehicle_id || "—", fi)}</div>
                        <div className="flex flex-wrap items-center gap-x-2 text-caption text-[var(--evcc-muted)]">
                          {(s.start_soc_pct !== null || s.end_soc_pct !== null) && (
                            <span>
                              {num(s.start_soc_pct, fi, 0)} → {percent(s.end_soc_pct, fi)}
                            </span>
                          )}
                          {s.odometer_km !== null && <span>{km(s.odometer_km, fi)}</span>}
                          {s.notes && <span className="truncate max-w-40">{s.notes}</span>}
                        </div>
                      </div>
                    </td>
                    <td className="py-3 pr-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-caption font-medium ${
                          s.status === "active"
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-[var(--evcc-surface-alt)] text-[var(--evcc-muted)]"
                        }`}
                      >
                        {s.status === "active" && (
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        )}
                        {statusLabel(s.status)}
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-[var(--evcc-muted)]">
                      {modeLabel(s.mode_at_start)}
                    </td>
                    <td className="py-3 pr-3 font-mono font-medium">{kwh(s.total_kwh, fi, 2)}</td>
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-12 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                          <div
                            className="h-full rounded-full bg-emerald-500"
                            style={{ width: `${Math.min(100, s.solar_share_pct)}%` }}
                          />
                        </div>
                        <span className="font-mono text-emerald-700 dark:text-emerald-400">
                          {percent(s.solar_share_pct, fi)}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 pr-3 font-mono">{money(s.total_cost, fi)}</td>
                    <td className="py-3 pr-3 font-mono font-medium text-emerald-700 dark:text-emerald-400">
                      {signedMoney(s.estimated_savings, fi)}
                    </td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedSession(s);
                        }}
                        className="rounded-lg p-1.5 text-[var(--evcc-muted)] transition hover:bg-[var(--evcc-surface-alt)] hover:text-emerald-500"
                        title={canEdit ? (fi ? "Tiedot ja muokkaus" : "Details and editing") : (fi ? "Tiedot" : "Details")}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>

      <ReplayPanel timeZone={timeZone} />

      {selectedSession && (
        <SessionDetailModal
          canEdit={canEdit}
          session={selectedSession}
          vehicles={vehicles}
          timeZone={timeZone}
          onClose={() => setSelectedSession(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}
