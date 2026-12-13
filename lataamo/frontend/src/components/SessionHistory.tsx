import { useCallback, useEffect, useState } from "react";
import { Check, Coins, Download, Edit3, Leaf, RefreshCw, Sparkles, X, Zap } from "lucide-react";
import { api } from "../api/client";
import { formatTime } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import type { ChargeMode, SessionsResponse, VehicleProfile } from "../types/api";

export function SessionHistory({
  vehicles = [],
  timeZone,
}: {
  vehicles?: VehicleProfile[];
  timeZone?: string;
}) {
  const { t, lang, locale } = useI18n();
  const fi = lang === "fi";
  const [period, setPeriod] = useState<"30d" | "365d" | "all">("30d");
  const [vehicleId, setVehicleId] = useState("all");
  const [data, setData] = useState<SessionsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editNotes, setEditNotes] = useState("");
  const [editVehicle, setEditVehicle] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.getSessions(period, vehicleId));
    } finally {
      setLoading(false);
    }
  }, [period, vehicleId]);

  useEffect(() => {
    load();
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
      min_pv: t.modes.min_pv,
      smart: t.modes.smart,
      now: t.modes.now,
    };
    return map[m as ChargeMode] ?? m;
  };

  const saveEdit = async (id: number) => {
    await api.patchSession(id, {
      vehicle_id: editVehicle || undefined,
      notes: editNotes,
    });
    setEditingId(null);
    load();
  };

  return (
    <div className="space-y-5">
      {/* Filter Toolbar + CSV Export */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="evcc-card flex gap-1 rounded-xl p-1 text-xs font-semibold">
            {(
              [
                { id: "30d", label: fi ? "30 pv" : "30 days" },
                { id: "365d", label: fi ? "12 kk" : "Year" },
                { id: "all", label: fi ? "Kaikki" : "All" },
              ] as const
            ).map((p) => (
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
              className="evcc-card cursor-pointer rounded-xl px-3 py-2 text-xs font-medium transition hover:border-emerald-500/45"
            >
              <option value="all">{fi ? "Kaikki autot" : "All vehicles"}</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2">
          <a
            href={api.exportSessionsCsvUrl(period, vehicleId)}
            download
            className="evcc-card inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-emerald-600 transition hover:border-emerald-500/50 hover:bg-emerald-500/8 dark:text-emerald-400"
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
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/12 text-sky-500">
              <Zap className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-bold tracking-tight tabular-nums">
            {(stats?.total_kwh ?? 0).toFixed(1)}{" "}
            <span className="text-sm font-medium text-[var(--evcc-muted)]">kWh</span>
          </div>
          <div className="mt-1 text-caption text-[var(--evcc-muted)] tabular-nums">
            {stats?.session_count ?? 0} {t.sessions.sessionsLogged}
          </div>
        </div>

        <div className="evcc-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-caption font-medium text-[var(--evcc-muted)]">
            <span>{t.sessions.solarShare}</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-500">
              <Leaf className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-bold tracking-tight text-emerald-500 tabular-nums">
            {(stats?.solar_share_pct ?? 0).toFixed(0)}%
          </div>
          <div className="mt-1 text-caption text-[var(--evcc-muted)] tabular-nums">
            {(stats?.solar_kwh ?? 0).toFixed(1)} kWh ☀ / {(stats?.grid_kwh ?? 0).toFixed(1)} kWh{" "}
            {t.sessions.gridShort}
          </div>
        </div>

        <div className="evcc-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-caption font-medium text-[var(--evcc-muted)]">
            <span>{t.sessions.totalCost}</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/12 text-amber-500">
              <Coins className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-bold tracking-tight tabular-nums">
            €{(stats?.total_cost ?? 0).toFixed(2)}
          </div>
          <div className="mt-1 text-caption text-[var(--evcc-muted)] tabular-nums">
            {(stats?.avg_price_c_kwh ?? 0).toFixed(1)} {fi ? "snt/kWh ka." : "c/kWh avg"}
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/14 via-emerald-500/8 to-teal-500/10 p-4 shadow-sm">
          <div className="flex items-center justify-between text-caption font-medium text-emerald-700 dark:text-emerald-300">
            <span>{t.sessions.estimatedSavings}</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-300">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-bold tracking-tight text-emerald-600 tabular-nums dark:text-emerald-400">
            €{(stats?.estimated_savings ?? 0).toFixed(2)}
          </div>
          <div className="mt-1 text-caption text-emerald-700/75 dark:text-emerald-300/75">
            {t.sessions.vsImmediate}
          </div>
        </div>
      </div>

      {/* Stacked Solar vs Grid Energy Bar Chart */}
      {chart.length > 0 && (
        <section className="evcc-card rounded-2xl p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold tracking-wide text-[var(--evcc-muted)] uppercase">
              {fi ? "Ladattu energia (Aurinko vs. Verkko)" : "Charged Energy (Solar vs. Grid)"}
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

          <div className="flex h-40 items-end gap-2 border-b border-[var(--evcc-border)] pb-1">
            {chart.map((pt) => {
              const solH = (pt.solar_kwh / maxBarKwh) * 100;
              const grdH = (pt.grid_kwh / maxBarKwh) * 100;
              return (
                <div
                  key={pt.label}
                  className="group flex h-full flex-1 flex-col items-center justify-end gap-1.5"
                  title={`${pt.label}: ${pt.total_kwh} kWh (${pt.solar_kwh} kWh solar, €${pt.total_cost})`}
                >
                  <span className="font-mono text-[10px] font-medium text-[var(--evcc-muted)] opacity-0 transition group-hover:opacity-100 tabular-nums">
                    {pt.total_kwh.toFixed(1)}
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
                    {pt.label.slice(-5)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Sessions table with inline vehicle/notes editor */}
      <section className="evcc-card rounded-2xl p-4 sm:p-5">
        <h2 className="mb-4 text-xs font-semibold tracking-wide text-[var(--evcc-muted)] uppercase">
          {t.sessions.historyTitle}
        </h2>

        {!data || data.sessions.length === 0 ? (
          <p className="py-10 text-center text-sm text-[var(--evcc-muted)]">{t.sessions.empty}</p>
        ) : (
          <div className="overflow-x-auto">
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
                    className="transition hover:bg-[var(--evcc-surface-alt)]/55"
                  >
                    <td className="py-3 pr-3 font-mono text-[var(--evcc-muted)]">
                      {formatTime(s.started_at, locale, timeZone, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="py-3 pr-3">
                      {editingId === s.id ? (
                        <div className="flex flex-col gap-1.5">
                          <select
                            value={editVehicle}
                            onChange={(e) => setEditVehicle(e.target.value)}
                            className="evcc-inset rounded-lg px-2 py-1 text-xs"
                          >
                            {vehicles.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.name}
                              </option>
                            ))}
                          </select>
                          <input
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            placeholder={fi ? "Muistiinpano..." : "Note..."}
                            className="evcc-inset rounded-lg px-2 py-1 text-xs"
                          />
                        </div>
                      ) : (
                        <div>
                          <div className="font-medium">{s.vehicle_name || s.vehicle_id || "—"}</div>
                          {s.notes && (
                            <div className="text-caption text-[var(--evcc-muted)]">{s.notes}</div>
                          )}
                        </div>
                      )}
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
                    <td className="py-3 pr-3 font-mono font-medium">{s.total_kwh.toFixed(2)} kWh</td>
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-12 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                          <div
                            className="h-full rounded-full bg-emerald-500"
                            style={{ width: `${Math.min(100, s.solar_share_pct)}%` }}
                          />
                        </div>
                        <span className="font-mono text-emerald-600 dark:text-emerald-400">
                          {s.solar_share_pct.toFixed(0)}%
                        </span>
                      </div>
                    </td>
                    <td className="py-3 pr-3 font-mono">€{s.total_cost.toFixed(2)}</td>
                    <td className="py-3 pr-3 font-mono font-medium text-emerald-600 dark:text-emerald-400">
                      {s.estimated_savings >= 0 ? "+" : ""}€{s.estimated_savings.toFixed(2)}
                    </td>
                    <td className="py-3 text-right">
                      {editingId === s.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => saveEdit(s.id)}
                            title={fi ? "Tallenna" : "Save"}
                            className="rounded-lg bg-emerald-500 p-1.5 text-slate-950 transition hover:bg-emerald-400"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            title={fi ? "Peruuta" : "Cancel"}
                            className="evcc-inset rounded-lg p-1.5 text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(s.id);
                            setEditVehicle(s.vehicle_id || vehicles[0]?.id || "");
                            setEditNotes(s.notes || "");
                          }}
                          className="rounded-lg p-1.5 text-[var(--evcc-muted)] transition hover:bg-[var(--evcc-surface-alt)] hover:text-emerald-500"
                          title={fi ? "Muokkaa" : "Edit"}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
