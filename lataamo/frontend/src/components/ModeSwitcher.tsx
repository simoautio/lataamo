import { useState } from "react";
import { Flame, Plug, Sliders, Sun } from "lucide-react";
import { api } from "../api/client";
import type { ChargeMode, ControlState, LiveSnapshot } from "../types/api";

const MODES: { id: ChargeMode; label: string; hint: string }[] = [
  { id: "off", label: "Off", hint: "Charging disabled" },
  { id: "pv", label: "PV", hint: "Solar surplus only" },
  { id: "min_pv", label: "Min+PV", hint: "6A min + solar boost" },
  { id: "smart", label: "Smart", hint: "Cheapest price + solar" },
  { id: "now", label: "Now", hint: "Immediate max safe power" },
];

const STATE_BADGE: Record<ControlState, { label: string; cls: string }> = {
  disconnected: { label: "Offline", cls: "bg-slate-800 text-slate-400 border-slate-700" },
  idle: { label: "Unplugged", cls: "bg-slate-800 text-slate-300 border-slate-700" },
  connected_standby: { label: "Standby", cls: "bg-slate-800 text-sky-300 border-sky-500/30" },
  enable_pending: { label: "Starting...", cls: "bg-amber-500/15 text-amber-300 border-amber-500/30" },
  charging: { label: "Charging", cls: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40" },
  disable_pending: { label: "Cloud Hold", cls: "bg-amber-500/15 text-amber-300 border-amber-500/30" },
  vehicle_full: { label: "Vehicle Full", cls: "bg-emerald-500/10 text-emerald-300 border-emerald-500/30" },
  fuse_paused: { label: "Fuse Guard", cls: "bg-rose-500/20 text-rose-300 border-rose-500/40" },
  fault: { label: "Fault / Fail-safe", cls: "bg-rose-500/20 text-rose-300 border-rose-500/40" },
};

export function ModeSwitcher({
  snapshot,
  onUpdated,
}: {
  snapshot: LiveSnapshot;
  onUpdated: (s: LiveSnapshot) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [showSim, setShowSim] = useState(false);

  const badge = STATE_BADGE[snapshot.control_state] ?? STATE_BADGE.idle;
  const isMock = snapshot.charger.protocol_version === "mock";

  const handleMode = async (mode: ChargeMode) => {
    setBusy(true);
    try {
      const next = await api.setMode(mode);
      onUpdated(next);
    } finally {
      setBusy(false);
    }
  };

  const simAction = async (payload: Parameters<typeof api.updateSimulator>[0]) => {
    const next = await api.updateSimulator(payload);
    onUpdated(next);
  };

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-lg">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h2 className="text-sm font-medium uppercase tracking-wider text-slate-400">
            Charging Mode
          </h2>
          <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${badge.cls}`}>
            {badge.label}
          </span>
        </div>

        {isMock && (
          <button
            type="button"
            onClick={() => setShowSim((v) => !v)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
          >
            <Sliders className="h-3.5 w-3.5" />
            Simulator Controls
          </button>
        )}
      </div>

      {/* Segmented control */}
      <div className="grid grid-cols-5 gap-1.5 rounded-xl bg-slate-950 p-1.5">
        {MODES.map((m) => {
          const active = snapshot.mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              disabled={busy}
              onClick={() => handleMode(m.id)}
              title={m.hint}
              className={`rounded-lg px-2 py-2.5 text-xs font-semibold transition sm:text-sm ${
                active
                  ? m.id === "off"
                    ? "bg-slate-700 text-white shadow"
                    : m.id === "now"
                      ? "bg-sky-500 text-slate-950 shadow"
                      : "bg-emerald-500 text-slate-950 shadow"
                  : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
              }`}
            >
              {m.label}
            </button>
          );
        })}
      </div>

      <p className="mt-3 text-xs text-slate-400">{snapshot.reason}</p>

      {/* Interactive Mock Simulator Drawer */}
      {isMock && showSim && (
        <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/80 p-3.5">
          <div className="mb-2 text-xs font-medium text-slate-300">
            Built-in EV & House Simulator (switch to OCPP 1.6J in Settings when connecting Wallbox)
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => simAction({ plugged: !snapshot.charger.vehicle_plugged })}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
            >
              <Plug className="h-3.5 w-3.5 text-emerald-400" />
              {snapshot.charger.vehicle_plugged ? "Unplug EV" : "Plug In EV"}
            </button>
            <button
              type="button"
              onClick={() =>
                simAction({ solar_w: snapshot.telemetry.solar_power_w > 1000 ? 0 : 7500 })
              }
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
            >
              <Sun className="h-3.5 w-3.5 text-amber-400" />
              {snapshot.telemetry.solar_power_w > 1000 ? "Cloud (0 W PV)" : "Sunny (7.5 kW PV)"}
            </button>
            <button
              type="button"
              onClick={() =>
                simAction({
                  sauna_spike_w: (snapshot.ocpp_diagnostics.sim_sauna_spike_w ?? 0) > 100 ? 0 : 9500,
                })
              }
              className="flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-950/50"
            >
              <Flame className="h-3.5 w-3.5 text-rose-400" />
              {(snapshot.ocpp_diagnostics.sim_sauna_spike_w ?? 0) > 100
                ? "Turn Off Sauna Spike"
                : "Simulate 9.5 kW Sauna Spike"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
