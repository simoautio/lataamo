import { BatteryCharging, Home, Sun, UtilityPole, Zap } from "lucide-react";
import type { LiveSnapshot } from "../types/api";

function formatPower(watts: number): string {
  const abs = Math.abs(watts);
  if (abs >= 1000) {
    return `${(watts / 1000).toFixed(2)} kW`;
  }
  return `${Math.round(watts)} W`;
}

export function EnergyFlowCard({ snapshot }: { snapshot: LiveSnapshot }) {
  const { telemetry, charger, current_price } = snapshot;
  const solarW = Math.max(0, telemetry.solar_power_w);
  const houseW = Math.max(0, telemetry.house_power_w);
  const evW = Math.max(0, charger.power_w);
  const gridW = telemetry.grid_power_w; // >0 import, <0 export
  const exporting = gridW < -25;
  const importing = gridW > 25;

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-lg">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-medium uppercase tracking-wider text-slate-400">
            Live Energy Flow
          </h2>
          <p className="text-xs text-slate-500">
            {charger.vendor ? `${charger.vendor} ${charger.model ?? ""}` : "EV Charger"} •{" "}
            {charger.active_phases}P • {snapshot.target_current_a} A target
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {current_price && (
            <div className="flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/80 px-3 py-1 text-xs">
              <Zap className="h-3.5 w-3.5 text-amber-400" />
              <span className="font-semibold text-slate-100">
                {current_price.total_price_c_kwh.toFixed(1)} c/kWh
              </span>
              <span className="text-slate-400">
                (spot {current_price.spot_price_c_kwh.toFixed(1)})
              </span>
            </div>
          )}
          {telemetry.vehicle_soc_pct !== null && (
            <div className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
              <BatteryCharging className="h-3.5 w-3.5" />
              SoC {telemetry.vehicle_soc_pct.toFixed(0)}%
            </div>
          )}
        </div>
      </div>

      {/* Minimalist evcc-inspired 4-node flow grid */}
      <div className="relative grid grid-cols-2 gap-4 sm:grid-cols-4">
        {/* Solar */}
        <div className="rounded-xl border border-amber-500/20 bg-slate-950/60 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-amber-400">Solar PV</span>
            <Sun className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold tracking-tight text-slate-50">
            {formatPower(solarW)}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Surplus {snapshot.pv_surplus_a > 0 ? `+${snapshot.pv_surplus_a.toFixed(1)} A` : `${snapshot.pv_surplus_a.toFixed(1)} A`}
          </div>
        </div>

        {/* House */}
        <div className="rounded-xl border border-slate-700/70 bg-slate-950/60 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-300">House</span>
            <Home className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold tracking-tight text-slate-50">
            {formatPower(houseW)}
          </div>
          <div className="mt-1 text-xs text-slate-400">Non-EV load</div>
        </div>

        {/* Grid */}
        <div
          className={`rounded-xl border p-4 ${
            exporting
              ? "border-emerald-500/30 bg-emerald-950/20"
              : importing
                ? "border-sky-500/30 bg-sky-950/20"
                : "border-slate-700/70 bg-slate-950/60"
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className={`text-xs font-medium ${
                exporting ? "text-emerald-400" : importing ? "text-sky-400" : "text-slate-400"
              }`}
            >
              {exporting ? "Grid Export" : importing ? "Grid Import" : "Grid"}
            </span>
            <UtilityPole
              className={`h-4 w-4 ${
                exporting ? "text-emerald-400" : importing ? "text-sky-400" : "text-slate-400"
              }`}
            />
          </div>
          <div className="mt-2 text-2xl font-semibold tracking-tight text-slate-50">
            {formatPower(Math.abs(gridW))}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Fuse headroom {snapshot.fuse_limit_a} A
          </div>
        </div>

        {/* EV Charger */}
        <div
          className={`rounded-xl border p-4 ${
            evW > 50
              ? "border-emerald-400/50 bg-emerald-950/30"
              : "border-slate-700/70 bg-slate-950/60"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-emerald-400">EV Charger</span>
            <BatteryCharging
              className={`h-4 w-4 ${evW > 50 ? "text-emerald-400 animate-pulse" : "text-slate-500"}`}
            />
          </div>
          <div className="mt-2 text-2xl font-semibold tracking-tight text-slate-50">
            {formatPower(evW)}
          </div>
          <div className="mt-1 flex items-center justify-between text-xs text-slate-400">
            <span>
              {charger.offered_current_a} A ({charger.active_phases}P)
            </span>
            <span className="truncate text-slate-300">{charger.status}</span>
          </div>
        </div>
      </div>

      {/* Clean animated SVG flow bar */}
      <div className="mt-4 hidden sm:block">
        <svg viewBox="0 0 800 34" className="h-8 w-full">
          <line x1="100" y1="17" x2="300" y2="17" stroke="#1e293b" strokeWidth="3" strokeLinecap="round" />
          <line x1="300" y1="17" x2="500" y2="17" stroke="#1e293b" strokeWidth="3" strokeLinecap="round" />
          <line x1="500" y1="17" x2="700" y2="17" stroke="#1e293b" strokeWidth="3" strokeLinecap="round" />

          {solarW > 50 && (
            <line
              x1="100"
              y1="17"
              x2="300"
              y2="17"
              stroke="#fbbf24"
              strokeWidth="3"
              className="flow-line"
            />
          )}
          {importing && (
            <line
              x1="300"
              y1="17"
              x2="500"
              y2="17"
              stroke="#38bdf8"
              strokeWidth="3"
              className="flow-line-reverse"
            />
          )}
          {exporting && (
            <line
              x1="300"
              y1="17"
              x2="500"
              y2="17"
              stroke="#34d399"
              strokeWidth="3"
              className="flow-line"
            />
          )}
          {evW > 50 && (
            <line
              x1="500"
              y1="17"
              x2="700"
              y2="17"
              stroke="#10b981"
              strokeWidth="3"
              className="flow-line"
            />
          )}

          <circle cx="100" cy="17" r="5" fill={solarW > 50 ? "#fbbf24" : "#334155"} />
          <circle cx="300" cy="17" r="5" fill="#94a3b8" />
          <circle cx="500" cy="17" r="5" fill={exporting ? "#34d399" : importing ? "#38bdf8" : "#334155"} />
          <circle cx="700" cy="17" r="5" fill={evW > 50 ? "#10b981" : "#334155"} />
        </svg>
      </div>

      {/* Active session bar */}
      {snapshot.active_session && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-slate-400">
              Session:{" "}
              <strong className="text-slate-100">
                {snapshot.active_session.total_kwh.toFixed(2)} kWh
              </strong>
            </span>
            <span className="text-slate-400">
              Solar:{" "}
              <strong className="text-emerald-400">
                {snapshot.active_session.solar_share_pct.toFixed(0)}%
              </strong>
            </span>
            <span className="text-slate-400">
              Cost:{" "}
              <strong className="text-slate-100">
                €{snapshot.active_session.total_cost.toFixed(2)}
              </strong>
            </span>
            <span className="text-slate-400">
              Saved:{" "}
              <strong className="text-emerald-400">
                €{snapshot.active_session.estimated_savings.toFixed(2)}
              </strong>
            </span>
          </div>
          <span className="text-slate-500">
            {charger.vehicle_plugged ? "Plugged in" : "Unplugged"}
          </span>
        </div>
      )}
    </section>
  );
}
