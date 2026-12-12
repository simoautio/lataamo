import { ShieldAlert, ShieldCheck } from "lucide-react";
import { useI18n } from "../i18n/I18nContext";
import type { LiveSnapshot } from "../types/api";

export function FuseLoadBar({
  snapshot,
  mainFuseA = 25,
}: {
  snapshot: LiveSnapshot;
  mainFuseA?: number;
}) {
  const { t } = useI18n();
  const phases = snapshot.telemetry.grid_phase_currents_a;
  const isPaused = snapshot.control_state === "fuse_paused";

  const bars = phases
    ? [
        { label: "L1", amps: phases[0] },
        { label: "L2", amps: phases[1] },
        { label: "L3", amps: phases[2] },
      ]
    : [
        {
          label: t.fuse.siteAvg,
          amps: Math.max(0, snapshot.telemetry.grid_power_w / (230 * 3)),
        },
      ];

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-lg">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          {isPaused ? (
            <ShieldAlert className="h-4 w-4 text-rose-400" />
          ) : (
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
          )}
          <h2 className="text-sm font-medium uppercase tracking-wider text-slate-400">
            {t.fuse.title}
          </h2>
        </div>
        <span className="text-xs text-slate-400">
          {t.fuse.maxEvSafe}:{" "}
          <strong className={snapshot.fuse_limit_a < 6 ? "text-rose-400" : "text-slate-100"}>
            {snapshot.fuse_limit_a} A
          </strong>{" "}
          / {mainFuseA} A {t.fuse.fuseUnit}
        </span>
      </div>

      <div className="space-y-2.5">
        {bars.map((b) => {
          const pct = Math.min(100, Math.max(0, (Math.max(0, b.amps) / mainFuseA) * 100));
          const color =
            pct >= 90 ? "bg-rose-500" : pct >= 75 ? "bg-amber-400" : "bg-emerald-500";
          return (
            <div key={b.label} className="flex items-center gap-3 text-xs">
              <span className="w-16 font-mono text-slate-400">{b.label}</span>
              <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-950">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${color}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className="w-16 text-right font-mono text-slate-200">
                {b.amps.toFixed(1)} A
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
