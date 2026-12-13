import { useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Battery,
  BatteryCharging,
  ChevronDown,
  Home,
  ShieldAlert,
  ShieldCheck,
  Sun,
  TrendingUp,
  UtilityPole,
  Zap,
} from "lucide-react";
import { useI18n } from "../i18n/I18nContext";
import { formatPower } from "../i18n/formatReason";
import type { AppSettings, LiveSnapshot, PricesResponse } from "../types/api";

export function Energyflow({
  snapshot,
  settings,
  prices,
  onOpenForecast,
  onOpenBattery,
}: {
  snapshot: LiveSnapshot;
  settings: AppSettings | null;
  prices: PricesResponse | null;
  onOpenForecast: () => void;
  onOpenBattery: () => void;
}) {
  const { lang } = useI18n();
  const [expanded, setExpanded] = useState(false);

  const { telemetry, charger, current_price } = snapshot;
  const solarW = Math.max(0, telemetry.solar_power_w);
  const houseW = Math.max(0, telemetry.house_power_w);
  const evW = Math.max(0, charger.power_w);
  const gridImportW = Math.max(0, telemetry.grid_power_w);
  const gridExportW = Math.max(0, -telemetry.grid_power_w);
  const batDischargeW = Math.max(0, telemetry.battery_power_w);
  const batChargeW = Math.max(0, -telemetry.battery_power_w);

  const totalIn = Math.max(100, solarW + batDischargeW + gridImportW);
  const totalOut = Math.max(100, houseW + evW + batChargeW + gridExportW);
  const scale = Math.max(totalIn, totalOut);

  const pct = (w: number) => Math.max(0, Math.min(100, (w / scale) * 100));
  const totalConsumption = houseW + evW + batChargeW;
  const greenShare =
    totalConsumption > 50
      ? Math.min(100, Math.round(((solarW + batDischargeW) / totalConsumption) * 100))
      : solarW > 50
        ? 100
        : 0;

  const mainFuseA = settings?.site.main_fuse_a ?? 25;
  const fuseMarginPct = Math.round((settings?.site.fuse_safety_margin ?? 0.95) * 100);
  const phases = telemetry.grid_phase_currents_a;
  const isFusePaused = snapshot.control_state === "fuse_paused";
  const batEnabled = Boolean(settings?.battery.enabled);

  const fi = lang === "fi";

  return (
    <section className="evcc-card overflow-hidden rounded-2xl transition">
      {/* Clickable Energyflow header + twin stacked proportion bars */}
      <div
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setExpanded((v) => !v);
          }
        }}
        className="cursor-pointer px-4 py-4 select-none sm:px-5 sm:py-5"
      >
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-baseline gap-2">
              <span className="text-caption font-medium tracking-wide text-[var(--evcc-muted)] uppercase">
                {fi ? "Teho" : "Flow"}
              </span>
              <span className="text-lg font-semibold tracking-tight tabular-nums">
                {formatPower(solarW + batDischargeW + gridImportW)}
              </span>
            </div>

            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/12 px-2.5 py-0.5 text-caption font-semibold text-emerald-700 tabular-nums dark:text-emerald-300">
              <Sun className="h-3 w-3 text-emerald-500" />
              {greenShare}% {fi ? "omaa" : "self"}
            </span>

            {isFusePaused && (
              <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/15 px-2.5 py-0.5 text-caption font-semibold text-rose-600 dark:text-rose-300">
                <ShieldAlert className="h-3 w-3" />
                {fi ? "Sulakesuoja" : "Fuse Guard"}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {current_price && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenForecast();
                }}
                className="evcc-inset inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-caption font-semibold text-[var(--evcc-text)] tabular-nums transition hover:border-emerald-500/45 hover:bg-emerald-500/10"
              >
                <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />
                <span>
                  {current_price.total_price_c_kwh.toFixed(1)} {fi ? "snt" : "c"}
                </span>
                {prices && prices.today_solar_kwh > 0.2 && (
                  <span className="inline-flex items-center gap-0.5 text-amber-500 dark:text-amber-400">
                    <span className="opacity-50">·</span>
                    <Sun className="h-3 w-3" />
                    {prices.today_solar_kwh.toFixed(0)} kWh
                  </span>
                )}
              </button>
            )}
            <span className="evcc-inset flex h-7 w-7 items-center justify-center rounded-full text-[var(--evcc-muted)] transition">
              <ChevronDown
                className={`h-4 w-4 transition-transform duration-200 ${expanded ? "rotate-180" : ""}`}
              />
            </span>
          </div>
        </div>

        {/* Twin stacked horizontal proportion bars with subtle directional labels */}
        <div className="space-y-2">
          {/* Bar 1: Sources (Solar -> Battery Discharge -> Grid Import) */}
          <div className="flex items-center gap-2.5">
            <span
              className="flex w-10 shrink-0 items-center gap-1 text-caption font-medium text-[var(--evcc-muted)]"
              title={fi ? "Energialähteet" : "Energy sources"}
            >
              <ArrowDownLeft className="h-3 w-3 text-emerald-500" />
              {fi ? "Tulo" : "In"}
            </span>
            <div className="flex h-3.5 flex-1 gap-0.5 overflow-hidden rounded-full bg-slate-200/80 p-0.5 dark:bg-slate-800/90">
              {solarW > 20 && (
                <div
                  style={{ width: `${pct(solarW)}%` }}
                  title={`${fi ? "Aurinko" : "Solar"}: ${formatPower(solarW)}`}
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-400 transition-all duration-500"
                />
              )}
              {batDischargeW > 20 && (
                <div
                  style={{ width: `${pct(batDischargeW)}%` }}
                  title={`${fi ? "Kotiakku" : "Battery"}: ${formatPower(batDischargeW)}`}
                  className="h-full rounded-full bg-gradient-to-r from-teal-500 to-teal-300 transition-all duration-500"
                />
              )}
              {gridImportW > 20 && (
                <div
                  style={{ width: `${pct(gridImportW)}%` }}
                  title={`${fi ? "Verkosta osto" : "Grid Import"}: ${formatPower(gridImportW)}`}
                  className="h-full rounded-full bg-slate-400/90 transition-all duration-500 dark:bg-slate-500/80"
                />
              )}
            </div>
          </div>

          {/* Bar 2: Consumers (House -> EV -> Battery Charge -> Grid Export) */}
          <div className="flex items-center gap-2.5">
            <span
              className="flex w-10 shrink-0 items-center gap-1 text-caption font-medium text-[var(--evcc-muted)]"
              title={fi ? "Kulutus ja vienti" : "Consumption and export"}
            >
              <ArrowUpRight className="h-3 w-3 text-sky-400" />
              {fi ? "Meno" : "Out"}
            </span>
            <div className="flex h-3.5 flex-1 gap-0.5 overflow-hidden rounded-full bg-slate-200/80 p-0.5 dark:bg-slate-800/90">
              {houseW > 20 && (
                <div
                  style={{ width: `${pct(houseW)}%` }}
                  title={`${fi ? "Talo" : "Home"}: ${formatPower(houseW)}`}
                  className="h-full rounded-full bg-slate-500/90 transition-all duration-500 dark:bg-slate-400/75"
                />
              )}
              {evW > 20 && (
                <div
                  style={{ width: `${pct(evW)}%` }}
                  title={`${fi ? "Autolaturi" : "EV"}: ${formatPower(evW)}`}
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-500"
                />
              )}
              {batChargeW > 20 && (
                <div
                  style={{ width: `${pct(batChargeW)}%` }}
                  title={`${fi ? "Kotiakun lataus" : "Battery Charge"}: ${formatPower(batChargeW)}`}
                  className="h-full rounded-full bg-teal-500 transition-all duration-500"
                />
              )}
              {gridExportW > 20 && (
                <div
                  style={{ width: `${pct(gridExportW)}%` }}
                  title={`${fi ? "Verkkoon myynti" : "Export"}: ${formatPower(gridExportW)}`}
                  className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-300 transition-all duration-500"
                />
              )}
            </div>
          </div>
        </div>

        {/* Compact inline legend strip with direct evcc drill-down buttons */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-caption text-[var(--evcc-muted)] tabular-nums">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenForecast();
              }}
              className="inline-flex items-center gap-1.5 rounded-md transition hover:text-[var(--evcc-text)]"
            >
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              {fi ? "Aurinko" : "Solar"}{" "}
              <strong className="font-semibold text-[var(--evcc-text)]">{formatPower(solarW)}</strong>
            </button>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-slate-500 dark:bg-slate-400" />
              {fi ? "Talo" : "Home"}{" "}
              <strong className="font-semibold text-[var(--evcc-text)]">{formatPower(houseW)}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-teal-400" />
              EV <strong className="font-semibold text-[var(--evcc-text)]">{formatPower(evW)}</strong>
            </span>
            {batEnabled && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenBattery();
                }}
                className="inline-flex items-center gap-1.5 rounded-md underline-offset-2 transition hover:text-teal-500 hover:underline"
              >
                <span className="h-2 w-2 rounded-full bg-teal-500" />
                {fi ? "Akku" : "Battery"}{" "}
                <strong className="font-semibold text-[var(--evcc-text)]">
                  {telemetry.battery_soc_pct !== null
                    ? `${Math.round(telemetry.battery_soc_pct)}%`
                    : formatPower(telemetry.battery_power_w)}
                </strong>
              </button>
            )}
          </div>

          <span className="inline-flex items-center gap-1.5">
            <span
              className={`h-2 w-2 rounded-full ${
                gridExportW > 25 ? "bg-amber-400" : "bg-slate-400 dark:bg-slate-500"
              }`}
            />
            {gridExportW > 25 ? (fi ? "Myynti" : "Export") : fi ? "Verkko" : "Grid"}{" "}
            <strong className="font-semibold text-[var(--evcc-text)]">
              {formatPower(gridExportW > 25 ? gridExportW : gridImportW)}
            </strong>
            {gridExportW > 25 && current_price?.feedin_price_c_kwh !== undefined && (
              <span className="text-amber-500">
                ({current_price.feedin_price_c_kwh.toFixed(1)} {fi ? "snt" : "c"})
              </span>
            )}
          </span>
        </div>
      </div>

      {/* Expanded Detail Rows */}
      {expanded && (
        <div className="border-t border-[var(--evcc-border)] bg-[var(--evcc-surface-alt)]/45 px-4 py-4 text-xs sm:px-5">
          <div className="grid gap-4 sm:grid-cols-2">
            {/* Live node breakdown */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[var(--evcc-muted)]">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-amber-500/15 text-amber-500">
                    <Sun className="h-3.5 w-3.5" />
                  </span>
                  {fi ? "Aurinkotuotto" : "PV Production"}
                </span>
                <span className="font-mono font-semibold tabular-nums">
                  {formatPower(solarW)}
                  {solarW > 50 && (
                    <span className="ml-1.5 text-caption font-normal text-[var(--evcc-muted)]">
                      ({Math.round((Math.max(0, solarW - gridExportW) / solarW) * 100)}%{" "}
                      {fi ? "omakäyttö" : "self-use"})
                    </span>
                  )}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[var(--evcc-muted)]">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-slate-500/15 text-slate-400">
                    <Home className="h-3.5 w-3.5" />
                  </span>
                  {fi ? "Talon kulutus" : "Home Consumption"}
                </span>
                <span className="font-mono font-semibold tabular-nums">{formatPower(houseW)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[var(--evcc-muted)]">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-500">
                    <BatteryCharging className="h-3.5 w-3.5" />
                  </span>
                  {settings?.site.loadpoint_name || "EV"}
                </span>
                <span className="font-mono font-semibold tabular-nums">
                  {formatPower(evW)} ({charger.offered_current_a} A · {charger.active_phases}P)
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[var(--evcc-muted)]">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
                    <UtilityPole className="h-3.5 w-3.5" />
                  </span>
                  {gridExportW > 25
                    ? fi
                      ? "Verkkoon syöttö"
                      : "Grid Feed-in"
                    : fi
                      ? "Verkosta osto"
                      : "Grid Import"}
                </span>
                <span className="font-mono font-semibold tabular-nums">
                  {formatPower(gridExportW > 25 ? gridExportW : gridImportW)}
                </span>
              </div>
              {batEnabled && (
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={onOpenBattery}
                    className="flex items-center gap-2 font-medium text-teal-600 underline-offset-2 hover:underline dark:text-teal-400"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-teal-500/15 text-teal-500">
                      <Battery className="h-3.5 w-3.5" />
                    </span>
                    {fi ? "Kotiakku (asetukset)" : "Home Battery (settings)"}
                  </button>
                  <span className="font-mono font-semibold tabular-nums">
                    {telemetry.battery_soc_pct !== null
                      ? `${Math.round(telemetry.battery_soc_pct)}% · `
                      : ""}
                    {formatPower(telemetry.battery_power_w)}
                  </span>
                </div>
              )}
              {current_price && (
                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={onOpenForecast}
                    className="flex items-center gap-2 font-medium text-emerald-600 underline-offset-2 hover:underline dark:text-emerald-400"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-500">
                      <Zap className="h-3.5 w-3.5" />
                    </span>
                    {fi ? "48h hinta- ja aurinkoennuste →" : "48h Price & Solar Forecast →"}
                  </button>
                  <span className="font-mono tabular-nums">
                    {current_price.total_price_c_kwh.toFixed(1)} {fi ? "snt/kWh" : "c/kWh"}
                  </span>
                </div>
              )}
            </div>

            {/* Compact per-phase fuse load guard */}
            <div className="evcc-card rounded-xl p-3.5">
              <div className="mb-3 flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold">
                  {isFusePaused ? (
                    <ShieldAlert className="h-4 w-4 text-rose-500" />
                  ) : (
                    <ShieldCheck className="h-4 w-4 text-emerald-500" />
                  )}
                  {fi ? "Pääsulakesuoja" : "Main Fuse Guard"}
                </span>
                <span className="rounded-full bg-[var(--evcc-surface-alt)] px-2 py-0.5 font-mono text-caption text-[var(--evcc-muted)] tabular-nums">
                  EV max {snapshot.fuse_limit_a} A / {mainFuseA} A
                </span>
              </div>
              <div className="space-y-2">
                {(phases
                  ? [
                      { label: "L1", amps: phases[0] },
                      { label: "L2", amps: phases[1] },
                      { label: "L3", amps: phases[2] },
                    ]
                  : [{ label: fi ? "Ka" : "Avg", amps: Math.max(0, telemetry.grid_power_w / 690) }]
                ).map((p) => {
                  const width = Math.min(100, Math.max(0, (Math.max(0, p.amps) / mainFuseA) * 100));
                  const color =
                    width >= 90
                      ? "bg-gradient-to-r from-rose-500 to-rose-400"
                      : width >= 75
                        ? "bg-gradient-to-r from-amber-500 to-amber-400"
                        : "bg-gradient-to-r from-emerald-500 to-emerald-400";
                  return (
                    <div key={p.label} className="flex items-center gap-2.5">
                      <span className="w-7 font-mono text-caption font-medium text-[var(--evcc-muted)]">
                        {p.label}
                      </span>
                      <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${color}`}
                          style={{ width: `${width}%` }}
                        />
                        <div
                          className="pointer-events-none absolute top-0 bottom-0 w-px bg-rose-500/60"
                          style={{ left: `${Math.min(99, fuseMarginPct)}%` }}
                          title={`${fuseMarginPct}%`}
                        />
                      </div>
                      <span className="w-16 text-right font-mono text-caption font-semibold tabular-nums">
                        {p.amps.toFixed(1)} A
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
