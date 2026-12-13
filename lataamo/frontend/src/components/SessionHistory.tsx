import { useCallback, useEffect, useState } from "react";
import { Coins, Download, Edit3, Leaf, RefreshCw, Zap } from "lucide-react";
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
          <div className="evcc-card flex rounded-xl p-1 text-xs font-semibold">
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
                    ? "bg-emerald-500 text-slate-950"
                    : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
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
              className="evcc-card rounded-xl px-3 py-2 text-xs font-medium"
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
            className="evcc-card inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-emerald-600 hover:border-emerald-500 dark:text-emerald-400"
          >
            <Download className="h-3.5 w-3.5" />
            {fi ? "Lataa CSV" : "Export CSV"}
          </a>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="evcc-card inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {t.sessions.refresh}
          </button>
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="evcc-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{t.sessions.totalEnergy}</span>
            <Zap className="h-4 w-4 text-sky-500" />
          </div>
          <div className="mt-2 text-2xl font-bold">{(stats?.total_kwh ?? 0).toFixed(1)} kWh</div>
          <div className="mt-1 text-xs text-slate-500">
            {stats?.session_count ?? 0} {t.sessions.sessionsLogged}
          </div>
        </div>

        <div className="evcc-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{t.sessions.solarShare}</span>
            <Leaf className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-500">
            {(stats?.solar_share_pct ?? 0).toFixed(0)}%
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {(stats?.solar_kwh ?? 0).toFixed(1)} kWh ☀ / {(stats?.grid_kwh ?? 0).toFixed(1)} kWh{" "}
            {t.sessions.gridShort}
          </div>
        </div>

        <div className="evcc-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{t.sessions.totalCost}</span>
            <Coins className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 text-2xl font-bold">€{(stats?.total_cost ?? 0).toFixed(2)}</div>
          <div className="mt-1 text-xs text-slate-500">
            {(stats?.avg_price_c_kwh ?? 0).toFixed(1)} {fi ? "snt/kWh ka." : "c/kWh avg"}
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4">
          <div className="flex items-center justify-between text-xs text-emerald-600 dark:text-emerald-300">
            <span>{t.sessions.estimatedSavings}</span>
            <Coins className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            €{(stats?.estimated_savings ?? 0).toFixed(2)}
          </div>
          <div className="mt-1 text-xs text-emerald-600/70 dark:text-emerald-300/70">
            {t.sessions.vsImmediate}
          </div>
        </div>
      </div>

      {/* Stacked Solar vs Grid Energy Bar Chart */}
      {chart.length > 0 && (
        <section className="evcc-card rounded-2xl p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {fi ? "Ladattu energia (Aurinko vs. Verkko)" : "Charged Energy (Solar vs. Grid)"}
            </h2>
            <div className="flex items-center gap-3 text-caption text-slate-500">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> {fi ? "Aurinko" : "Solar"}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-slate-400 dark:bg-slate-600" />{" "}
                {fi ? "Verkko" : "Grid"}
              </span>
            </div>
          </div>

          <div className="flex h-36 items-end gap-2">
            {chart.map((pt) => {
              const solH = (pt.solar_kwh / maxBarKwh) * 100;
              const grdH = (pt.grid_kwh / maxBarKwh) * 100;
              return (
                <div
                  key={pt.label}
                  className="group flex h-full flex-1 flex-col items-center justify-end gap-1"
                  title={`${pt.label}: ${pt.total_kwh} kWh (${pt.solar_kwh} kWh solar, €${pt.total_cost})`}
                >
                  <div className="flex h-full w-full max-w-10 flex-col justify-end overflow-hidden rounded-t-md">
                    {grdH > 0 && (
                      <div
                        className="w-full bg-slate-400 dark:bg-slate-600"
                        style={{ height: `${grdH}%` }}
                      />
                    )}
                    {solH > 0 && (
                      <div className="w-full bg-emerald-500" style={{ height: `${solH}%` }} />
                    )}
                  </div>
                  <span className="truncate text-caption font-mono text-slate-500">
                    {pt.label.slice(-5)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Sessions table with inline vehicle/notes editor */}
      <section className="evcc-card rounded-2xl p-5 shadow-sm">
        <h2 className="mb-4 text-xs font-semibold uppercase tracking-wider text-slate-500">
          {t.sessions.historyTitle}
        </h2>

        {!data || data.sessions.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">{t.sessions.empty}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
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
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {data.sessions.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="py-3 pr-3 font-mono">
                      {formatTime(s.started_at, locale, timeZone, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="py-3 pr-3">
                      {editingId === s.id ? (
                        <div className="flex flex-col gap-1">
                          <select
                            value={editVehicle}
                            onChange={(e) => setEditVehicle(e.target.value)}
                            className="evcc-inset rounded px-2 py-1 text-xs"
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
                            className="evcc-inset rounded px-2 py-1 text-xs"
                          />
                        </div>
                      ) : (
                        <div>
                          <div className="font-medium">{s.vehicle_name || s.vehicle_id || "—"}</div>
                          {s.notes && <div className="text-caption text-slate-500">{s.notes}</div>}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-caption font-medium ${
                          s.status === "active"
                            ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-300"
                            : "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                        }`}
                      >
                        {statusLabel(s.status)}
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-slate-500">{modeLabel(s.mode_at_start)}</td>
                    <td className="py-3 pr-3 font-mono">{s.total_kwh.toFixed(2)} kWh</td>
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-12 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                          <div
                            className="h-full bg-emerald-500"
                            style={{ width: `${Math.min(100, s.solar_share_pct)}%` }}
                          />
                        </div>
                        <span className="font-mono text-emerald-600 dark:text-emerald-400">
                          {s.solar_share_pct.toFixed(0)}%
                        </span>
                      </div>
                    </td>
                    <td className="py-3 pr-3 font-mono">€{s.total_cost.toFixed(2)}</td>
                    <td className="py-3 pr-3 font-mono text-emerald-600 dark:text-emerald-400">
                      {s.estimated_savings >= 0 ? "+" : ""}€{s.estimated_savings.toFixed(2)}
                    </td>
                    <td className="py-3 text-right">
                      {editingId === s.id ? (
                        <button
                          type="button"
                          onClick={() => saveEdit(s.id)}
                          className="rounded bg-emerald-500 px-2 py-1 text-caption font-semibold text-slate-950"
                        >
                          {fi ? "Tallenna" : "Save"}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(s.id);
                            setEditVehicle(s.vehicle_id || vehicles[0]?.id || "");
                            setEditNotes(s.notes || "");
                          }}
                          className="text-slate-400 hover:text-emerald-500"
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
