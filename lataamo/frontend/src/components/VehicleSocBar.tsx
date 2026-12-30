import { useEffect, useState } from "react";
import { Target } from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import { formatTime } from "../i18n/formatReason";
import type { AppSettings, LiveSnapshot } from "../types/api";
import { PowerPrediction } from "./Predictions";

const SOC_PRESETS = [60, 80, 90, 100];
const KWH_PRESETS = [0, 10, 20, 40];

export function VehicleSocBar({
  snapshot,
  settings,
  onUpdated,
}: {
  snapshot: LiveSnapshot;
  settings: AppSettings | null;
  onUpdated: (s: LiveSnapshot) => void;
}) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const vehicle = snapshot.active_vehicle;
  const { vehicle_soc_pct: reported, vehicle_soc_estimated_pct: estimate, vehicle_soc_updated_at: updated } = snapshot.telemetry;
  // Lataamo's percentage limit follows the car's own reading only.
  const soc = reported == null ? null : estimate ?? reported;
  const minutes = updated ? Math.max(0, Math.floor((Date.parse(snapshot.timestamp) - Date.parse(updated)) / 60000)) : 0;
  const rangeKm = snapshot.telemetry.vehicle_range_km;
  const isCharging = snapshot.control_state === "charging" && snapshot.charger.power_w > 50;

  const savedLimitSoc = vehicle?.limit_soc_pct ?? 80;
  const minSoc = vehicle?.min_soc_pct ?? 0;
  const savedLimitKwh = settings?.smart.limit_energy_kwh ?? 0;
  const capacityKwh = vehicle?.capacity_kwh ?? settings?.smart.vehicle_battery_kwh ?? 64;

  const [draftLimitSoc, setDraftLimitSoc] = useState(savedLimitSoc);
  const [draftLimitKwh, setDraftLimitKwh] = useState(savedLimitKwh);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    setDraftLimitSoc(savedLimitSoc);
  }, [savedLimitSoc]);

  useEffect(() => {
    setDraftLimitKwh(savedLimitKwh);
  }, [savedLimitKwh]);

  const commitLimitSoc = async (val: number) => {
    setDragging(false);
    setDraftLimitSoc(val);
    const next = await api.updateVehicleLimits({ limit_soc_pct: val });
    onUpdated(next);
  };

  const commitLimitKwh = async (val: number) => {
    setDragging(false);
    setDraftLimitKwh(val);
    const next = await api.updateVehicleLimits({ limit_energy_kwh: val });
    onUpdated(next);
  };

  const planTargetSoc =
    snapshot.plan && snapshot.plan.target_type === "soc" && snapshot.plan.departure_at
      ? Math.min(100, Math.round(snapshot.plan.target_value))
      : null;

  const readings = [
    { label: fi ? "Toimintamatka" : "Range", source: vehicle?.range_entity, value: rangeKm, unit: " km" },
    { label: fi ? "Auton tavoite" : "Car target", source: vehicle?.target_soc_entity, value: snapshot.telemetry.vehicle_target_soc_pct, unit: "%" },
    { label: fi ? "Matkamittari" : "Odometer", source: vehicle?.odometer_entity, value: snapshot.telemetry.vehicle_odometer_km, unit: " km" },
  ].filter((item) => item.source || item.value != null);
  const vehicleReadings = readings.length > 0 && (
    <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm tabular-nums">
      {readings.map(({ label, value, unit }) => (
        <div key={label}>
          <dt className="text-caption text-[var(--evcc-muted)]">{label}</dt>
          <dd className="font-semibold">
            {value == null ? "—" : Math.round(value).toLocaleString(locale) + unit}
          </dd>
        </div>
      ))}
    </dl>
  );

  // Mode A: Vehicle has live SoC % (signature interactive battery bar)
  if (soc !== null) {
    const clampedSoc = Math.max(0, Math.min(100, soc));
    const addKwh = Math.max(0, ((draftLimitSoc - clampedSoc) / 100) * capacityKwh);
    const estRangeAtLimit =
      rangeKm != null && reported != null && reported > 5 ? Math.round((rangeKm / reported) * draftLimitSoc) : null;

    return (
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <span className="text-4xl leading-none font-bold tracking-tight tabular-nums">
              {estimate == null ? Math.round(clampedSoc) :
                clampedSoc.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
              <span className="ml-0.5 text-xl font-semibold text-[var(--evcc-muted)]">%</span>
            </span>
            {estimate != null && reported != null && updated ? (
              <span className="flex flex-col gap-0.5 text-caption text-[var(--evcc-muted)]">
                <strong className="text-[var(--evcc-text)]">{fi ? "Arvio" : "Estimate"}</strong>
                <span title={formatTime(updated, locale, settings?.site.timezone)}>
                  {fi ? "Auto ilmoitti" : "Car reported"} {reported.toLocaleString(locale)} % ·{" "}
                  {minutes < 1 ? (fi ? "juuri nyt" : "just now") : minutes + (fi ? " min sitten" : " min ago")}
                </span>
              </span>
            ) : updated && (
              <span className="text-caption text-[var(--evcc-muted)]">
                {fi ? "Home Assistant päivitetty" : "Home Assistant updated"}{" "}
                {formatTime(updated, locale, settings?.site.timezone,
                  { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
              </span>
            )}
          </div>

          <div
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-caption font-medium tabular-nums transition ${
              dragging
                ? "bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/40 dark:text-emerald-300"
                : "evcc-inset text-[var(--evcc-muted)]"
            }`}
          >
            <Target className="h-3 w-3 text-emerald-500" />
            <span>{fi ? "Lataamon raja" : "Lataamo limit"}</span>
            <strong className="font-semibold text-[var(--evcc-text)]">{draftLimitSoc}%</strong>
            {addKwh > 0.5 && (
              <span className="hidden opacity-75 sm:inline">(+{addKwh.toFixed(0)} kWh)</span>
            )}
          </div>
        </div>

        {vehicleReadings}

        {/* Tactile SoC gauge with floating drag tooltip & draggable Limit SoC overlay */}
        <div className="relative pt-1">
          {dragging && (
            <div
              className="pointer-events-none absolute -top-7 z-30 -translate-x-1/2 rounded-lg bg-slate-900 px-2 py-0.5 text-caption font-semibold whitespace-nowrap text-white shadow-lg tabular-nums dark:bg-emerald-400 dark:text-slate-950"
              style={{ left: `${Math.min(92, Math.max(8, draftLimitSoc))}%` }}
            >
              {draftLimitSoc}%
              {estRangeAtLimit !== null ? ` · ~${estRangeAtLimit} km` : addKwh > 0.5 ? ` · +${addKwh.toFixed(0)} kWh` : ""}
            </div>
          )}

          <div className="group relative h-11 w-full overflow-hidden rounded-2xl border border-[var(--evcc-border)] bg-slate-200/80 shadow-inner dark:bg-slate-900/90">
            {/* Subtle 20/40/60/80% reference ticks */}
            {[20, 40, 60, 80].map((tick) => (
              <div
                key={tick}
                className="pointer-events-none absolute top-2 bottom-2 z-10 w-px bg-slate-900/10 dark:bg-white/8"
                style={{ left: `${tick}%` }}
              />
            ))}

            {/* Min SoC reserve tint */}
            {minSoc > 0 && (
              <div
                className="pointer-events-none absolute top-0 bottom-0 left-0 bg-rose-500/18"
                style={{ width: `${minSoc}%` }}
              />
            )}

            {/* Limit SoC shaded target zone */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 left-0 bg-emerald-500/14 transition-all duration-150"
              style={{ width: `${draftLimitSoc}%` }}
            />

            {/* Current SoC fill */}
            <div
              className={`relative h-full rounded-r-xl transition-all duration-500 ${
                isCharging
                  ? "charge-shimmer bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-400 shadow-[0_0_24px_rgba(16,185,129,0.45)]"
                  : "bg-gradient-to-r from-emerald-600/90 to-emerald-500/85"
              }`}
              style={{ width: `${clampedSoc}%` }}
            >
              {isCharging && clampedSoc > 3 && (
                <div className="absolute top-0 right-0 bottom-0 w-1 bg-white/60 blur-[1px]" />
              )}
            </div>

            {/* Min SoC marker pin */}
            {minSoc > 0 && (
              <div
                className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 bg-rose-400"
                style={{ left: `${minSoc}%` }}
                title={`${fi ? "Vähimmäisvaraus" : "Minimum charge"} ${minSoc}%`}
              />
            )}

            {/* Plan target pin */}
            {planTargetSoc !== null && (
              <div
                className="pointer-events-none absolute top-0 bottom-0 z-20 w-1 bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.6)]"
                style={{ left: `calc(${planTargetSoc}% - 2px)` }}
                title={`${fi ? "Suunnitelma" : "Plan"}: ${planTargetSoc}%`}
              />
            )}

            {/* Limit SoC tactile draggable handle */}
            <div
              className={`pointer-events-none absolute top-1.5 bottom-1.5 z-20 flex w-2 items-center justify-center rounded-full shadow-md transition-transform ${
                dragging
                  ? "scale-y-105 bg-emerald-400"
                  : "bg-slate-900/80 group-hover:scale-110 dark:bg-white/95"
              }`}
              style={{ left: `calc(${draftLimitSoc}% - 4px)` }}
            >
              <span className="h-3.5 w-0.5 rounded-full bg-white/70 dark:bg-slate-900/50" />
            </div>

            {/* Transparent native range input across full bar for effortless dragging on touch & desktop */}
            <input
              type="range"
              min={20}
              max={100}
              step={5}
              value={draftLimitSoc}
              aria-label={fi ? "Latausraja %" : "Charge limit %"}
              onPointerDown={() => setDragging(true)}
              onChange={(e) => setDraftLimitSoc(Number(e.target.value))}
              onMouseUp={(e) => commitLimitSoc(Number((e.target as HTMLInputElement).value))}
              onTouchEnd={(e) => commitLimitSoc(Number((e.target as HTMLInputElement).value))}
              onKeyUp={(e) => commitLimitSoc(Number((e.target as HTMLInputElement).value))}
              onBlur={() => setDragging(false)}
              className="absolute inset-0 z-30 h-full w-full cursor-ew-resize opacity-0"
            />
          </div>
        </div>

        {/* Bottom markers + quick limit preset buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-[var(--evcc-muted)]">
          <div className="flex flex-wrap items-center gap-2.5">
            {minSoc > 0 && (
              <span className="inline-flex items-center gap-1 text-rose-500 dark:text-rose-400">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                Min {minSoc}%
              </span>
            )}
            {planTargetSoc !== null && (
              <span className="inline-flex items-center gap-1 font-medium text-sky-600 tabular-nums dark:text-sky-400">
                <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
                {fi ? "Lähtötavoite" : "Plan"}: {planTargetSoc}%
              </span>
            )}
            {minSoc === 0 && planTargetSoc === null && (
              <span>
                {fi ? "Vedä palkkia tai valitse raja" : "Drag bar or pick limit"}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 tabular-nums">
            {SOC_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => void commitLimitSoc(preset)}
                className={`min-h-8 rounded-lg px-2 text-caption font-semibold transition ${
                  draftLimitSoc === preset
                    ? "bg-emerald-500/18 text-emerald-700 ring-1 ring-emerald-500/35 dark:text-emerald-300"
                    : "evcc-inset text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
                }`}
              >
                {preset}%
              </button>
            ))}
          </div>
        </div>
        <PowerPrediction estimate={snapshot.power_estimate} fi={fi} />
      </div>
    );
  }

  // Mode B: Offline / Guest vehicle without SoC sensor -> Session Energy Limit bar
  const chargedKwh = snapshot.active_session?.total_kwh ?? 0;
  const maxBarKwh = Math.max(20, draftLimitKwh || 50, chargedKwh);
  const fillPct = Math.min(100, (chargedKwh / maxBarKwh) * 100);

  return (
    <div className="space-y-2.5">
      {vehicle?.soc_entity && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          {fi ? "Auton varaustaso ei ole saatavilla Home Assistantista." : "Vehicle battery level unavailable from Home Assistant."}
        </p>
      )}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <span className="text-3xl leading-none font-bold tracking-tight tabular-nums">
            {chargedKwh.toFixed(1)}
            <span className="ml-1 text-base font-semibold text-[var(--evcc-muted)]">kWh</span>
          </span>
          <span className="text-xs text-[var(--evcc-muted)]">{fi ? "ladattu" : "charged"}</span>
        </div>
        <span className="evcc-inset inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-caption text-[var(--evcc-muted)] tabular-nums">
          <Target className="h-3 w-3 text-emerald-500" />
          {fi ? "Energiaraja" : "Energy limit"}:{" "}
          <strong className="font-semibold text-[var(--evcc-text)]">
            {draftLimitKwh > 0 ? `${draftLimitKwh} kWh` : fi ? "Ei rajaa" : "Unlimited"}
          </strong>
        </span>
      </div>

      {vehicleReadings}

      <div className="relative h-9 w-full overflow-hidden rounded-2xl border border-[var(--evcc-border)] bg-slate-200/80 shadow-inner dark:bg-slate-900/90">
        <div
          className={`relative h-full rounded-r-xl transition-all duration-500 ${
            isCharging
              ? "charge-shimmer bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-400"
              : "bg-gradient-to-r from-emerald-600/85 to-emerald-500/80"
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
          onPointerDown={() => setDragging(true)}
          onChange={(e) => setDraftLimitKwh(Number(e.target.value))}
          onMouseUp={(e) => commitLimitKwh(Number((e.target as HTMLInputElement).value))}
          onTouchEnd={(e) => commitLimitKwh(Number((e.target as HTMLInputElement).value))}
          onBlur={() => setDragging(false)}
          className="absolute inset-0 z-30 h-full w-full cursor-ew-resize opacity-0"
        />
      </div>

      <div className="flex items-center justify-end gap-1 tabular-nums">
        {KWH_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => void commitLimitKwh(preset)}
            className={`min-h-8 rounded-lg px-2 text-caption font-semibold transition ${
              draftLimitKwh === preset
                ? "bg-emerald-500/18 text-emerald-700 ring-1 ring-emerald-500/35 dark:text-emerald-300"
                : "evcc-inset text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
            }`}
          >
            {preset === 0 ? "∞" : `${preset} kWh`}
          </button>
        ))}
      </div>
    </div>
  );
}
