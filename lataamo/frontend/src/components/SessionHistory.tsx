import { useEffect, useState } from "react";
import { Coins, Leaf, RefreshCw, Zap } from "lucide-react";
import { api } from "../api/client";
import type { SessionsResponse } from "../types/api";

export function SessionHistory() {
  const [data, setData] = useState<SessionsResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setData(await api.getSessions());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const stats = data?.stats;

  return (
    <div className="space-y-5">
      {/* KPI cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Energy</span>
            <Zap className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-slate-50">
            {(stats?.total_kwh ?? 0).toFixed(1)} kWh
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {stats?.session_count ?? 0} sessions logged
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Solar Share</span>
            <Leaf className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-emerald-400">
            {(stats?.solar_share_pct ?? 0).toFixed(0)}%
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {(stats?.solar_kwh ?? 0).toFixed(1)} kWh solar / {(stats?.grid_kwh ?? 0).toFixed(1)} kWh grid
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Cost</span>
            <Coins className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-slate-50">
            €{(stats?.total_cost ?? 0).toFixed(2)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Immediate baseline: €{(stats?.baseline_immediate_cost ?? 0).toFixed(2)}
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-emerald-300">
            <span>Estimated Savings</span>
            <Coins className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-emerald-400">
            €{(stats?.estimated_savings ?? 0).toFixed(2)}
          </div>
          <div className="mt-1 text-xs text-emerald-300/70">vs. charging immediately</div>
        </div>
      </div>

      {/* Sessions table */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-lg">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-medium uppercase tracking-wider text-slate-400">
            Charging Sessions
          </h2>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {!data || data.sessions.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">
            No charging sessions recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="pb-2.5 pr-4 font-medium">Started</th>
                  <th className="pb-2.5 pr-4 font-medium">Status</th>
                  <th className="pb-2.5 pr-4 font-medium">Mode</th>
                  <th className="pb-2.5 pr-4 font-medium">Energy</th>
                  <th className="pb-2.5 pr-4 font-medium">Solar %</th>
                  <th className="pb-2.5 pr-4 font-medium">Cost</th>
                  <th className="pb-2.5 font-medium">Saved</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {data.sessions.map((s) => (
                  <tr key={s.id} className="text-slate-200 hover:bg-slate-800/30">
                    <td className="py-3 pr-4 font-mono text-slate-300">
                      {new Date(s.started_at).toLocaleString([], {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          s.status === "active"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-slate-800 text-slate-400"
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="py-3 pr-4 uppercase text-slate-400">{s.mode_at_start}</td>
                    <td className="py-3 pr-4 font-mono">{s.total_kwh.toFixed(2)} kWh</td>
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className="h-full bg-emerald-400"
                            style={{ width: `${Math.min(100, s.solar_share_pct)}%` }}
                          />
                        </div>
                        <span className="font-mono text-emerald-400">
                          {s.solar_share_pct.toFixed(0)}%
                        </span>
                      </div>
                    </td>
                    <td className="py-3 pr-4 font-mono">€{s.total_cost.toFixed(2)}</td>
                    <td className="py-3 font-mono text-emerald-400">
                      {s.estimated_savings >= 0 ? "+" : ""}€{s.estimated_savings.toFixed(2)}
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
