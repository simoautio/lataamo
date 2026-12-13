import { useEffect, useState } from "react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import { formatDuration } from "../i18n/formatReason";
import type { AppSettings, LiveSnapshot } from "../types/api";

export function VehicleSocBar({
  snapshot,
  settings,
  onUpdated,
}: {
  snapshot: LiveSnapshot;
  settings: AppSettings | null;
  onUpdated: (s: LiveSnapshot) => void;
}) {
  const { lang } = useI18n();
  const fi = lang === "fi";
  const vehicle = snapshot.active_vehicle;
  const soc = snapshot.telemetry.vehicle_soc_pct;
  const rangeKm = snapshot.telemetry.vehicle_range_km;
  const isCharging = snapshot.control_state === "charging" && snapshot.charger.power_w > 50;

  const savedLimitSoc = vehicle?.limit_soc_pct ?? 80;
  const minSoc = vehicle?.min_soc_pct ?? 0;
  const savedLimitKwh = settings?.smart.limit_energy_kwh ?? 0;

  const [draftLimitSoc, setDraftLimitSoc] = useState(savedLimitSoc);
  const [draftLimitKwh, setDraftLimitKwh] = useState(savedLimitKwh);

  useEffect(() => {
    setDraftLimitSoc(savedLimitSoc);
  }, [savedLimitSoc]);

  useEffect(() => {
    setDraftLimitKwh(savedLimitKwh);
  }, [savedLimitKwh]);

  const commitLimitSoc = async (val: number) => {
    setDraftLimitSoc(val);
    const next = await api.updateVehicleLimits({ limit_soc_pct: val });
    onUpdated(next);
  };

  const commitLimitKwh = async (val: number) => {
    setDraftLimitKwh(val);
    const next = await api.updateVehicleLimits({ limit_energy_kwh: val });
    onUpdated(next);
  };

  const planTargetSoc =
    snapshot.plan && snapshot.plan.target_type === "soc" && snapshot.plan.departure_at
      ? Math.min(100, Math.round(snapshot.plan.target_value))
      : null;

  // Mode A: Vehicle has live SoC % (evcc signature VehicleSoc interactive bar)
  if (soc !== null) {
    const clampedSoc = Math.max(0, Math.min(100, soc));
    return (
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2.5">
            <span className="text-3xl font-bold tracking-tight">{Math.round(clampedSoc)}%</span>
            {rangeKm !== null && (
              <span className="text-sm text-slate-500 dark:text-slate-400">
                {Math.round(rangeKm)} km
              </span>
            )}
            {snapshot.estimated_remaining_s && snapshot.estimated_remaining_s > 60 && (
              <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                ~{formatDuration(snapshot.estimated_remaining_s)} {fi ? "jäljellä" : "left"}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              {fi ? "Latausraja" : "Limit"}{" "}
              <strong className="text-slate-900 dark:text-slate-100">{draftLimitSoc}%</strong>
            </span>
          </div>
        </div>

        {/* Chunky tactile evcc SoC bar with draggable Limit SoC overlay */}
        <div className="relative h-8 w-full overflow-hidden rounded-xl bg-slate-200 dark:bg-slate-800">
          {/* Min SoC reserve tint */}
          {minSoc > 0 && (
            <div
              className="pointer-events-none absolute top-0 bottom-0 left-0 bg-rose-500/20"
              style={{ width: `${minSoc}%` }}
            />
          )}

          {/* Limit SoC shaded target zone */}
          <div
            className="pointer-events-none absolute top-0 bottom-0 left-0 bg-emerald-500/15 transition-all"
            style={{ width: `${draftLimitSoc}%` }}
          />

          {/* Current SoC fill */}
          <div
            className={`relative h-full rounded-r-lg transition-all duration-500 ${
              isCharging ? "bg-emerald-500 charge-shimmer" : "bg-emerald-600/85 dark:bg-emerald-500/80"
            }`}
            style={{ width: `${clampedSoc}%` }}
          />

          {/* Min SoC marker pin */}
          {minSoc > 0 && (
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-rose-400"
              style={{ left: `${minSoc}%` }}
              title={`Min SoC ${minSoc}%`}
            />
          )}

          {/* Plan target pin */}
          {planTargetSoc !== null && (
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-1 bg-sky-400 shadow"
              style={{ left: `calc(${planTargetSoc}% - 2px)` }}
              title={`${fi ? "Suunnitelma" : "Plan"}: ${planTargetSoc}%`}
            />
          )}

          {/* Limit SoC vertical handle */}
          <div
            className="pointer-events-none absolute top-1 bottom-1 w-1 rounded-full bg-slate-900/70 dark:bg-white/90"
            style={{ left: `calc(${draftLimitSoc}% - 2px)` }}
          />

          {/* Transparent native range input across full bar for effortless dragging on touch & desktop */}
          <input
            type="range"
            min={20}
            max={100}
            step={5}
            value={draftLimitSoc}
            aria-label={fi ? "Latausraja %" : "Charge limit %"}
            onChange={(e) => setDraftLimitSoc(Number(e.target.value))}
            onMouseUp={(e) => commitLimitSoc(Number((e.target as HTMLInputElement).value))}
            onTouchEnd={(e) => commitLimitSoc(Number((e.target as HTMLInputElement).value))}
            onKeyUp={(e) => commitLimitSoc(Number((e.target as HTMLInputElement).value))}
            className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
          />
        </div>

        {/* Bottom scale markers */}
        <div className="flex items-center justify-between text-caption text-slate-500 dark:text-slate-400">
          <span>
            {minSoc > 0
              ? `Min ${minSoc}%`
              : fi
                ? "Vedä palkkia muuttaaksesi latausrajaa"
                : "Drag bar to adjust charge limit"}
          </span>
          {planTargetSoc !== null && (
            <span className="font-medium text-sky-500">
              {fi ? "Lähtötavoite" : "Plan goal"}: {planTargetSoc}%
            </span>
          )}
        </div>
      </div>
    );
  }

  // Mode B: Offline / Guest vehicle without SoC sensor -> Session Energy Limit bar (evcc style)
  const chargedKwh = snapshot.active_session?.total_kwh ?? 0;
  const maxBarKwh = Math.max(20, draftLimitKwh || 50, chargedKwh);
  const fillPct = Math.min(100, (chargedKwh / maxBarKwh) * 100);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-bold tracking-tight">{chargedKwh.toFixed(1)} kWh</span>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {fi ? "ladattu" : "charged"}
          </span>
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {fi ? "Energiaraja" : "Energy limit"}:{" "}
          <strong className="text-slate-900 dark:text-slate-100">
            {draftLimitKwh > 0 ? `${draftLimitKwh} kWh` : fi ? "Ei rajaa" : "Unlimited"}
          </strong>
        </span>
      </div>

      <div className="relative h-7 w-full overflow-hidden rounded-xl bg-slate-200 dark:bg-slate-800">
        <div
          className={`relative h-full rounded-r-lg transition-all duration-500 ${
            isCharging ? "bg-emerald-500 charge-shimmer" : "bg-emerald-600/80"
          }`}
          style={{ width: `${fillPct}%` }}
        />
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={draftLimitKwh}
          aria-label={fi ? "Energiaraja kWh" : "Energy limit kWh"}
          onChange={(e) => setDraftLimitKwh(Number(e.target.value))}
          onMouseUp={(e) => commitLimitKwh(Number((e.target as HTMLInputElement).value))}
          onTouchEnd={(e) => commitLimitKwh(Number((e.target as HTMLInputElement).value))}
          className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
        />
      </div>
    </div>
  );
}
