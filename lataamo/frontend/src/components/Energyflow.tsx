import { useState } from "react";
import {
  Battery,
  BatteryCharging,
  ChevronDown,
  ChevronUp,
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
  const phases = telemetry.grid_phase_currents_a;
  const isFusePaused = snapshot.control_state === "fuse_paused";
  const batEnabled = Boolean(settings?.battery.enabled);

  const fi = lang === "fi";

  return (
    <section className="evcc-card overflow-hidden rounded-2xl shadow-sm transition">
      {/* Clickable evcc Energyflow header + twin stacked proportion bars */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => setExpanded((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") setExpanded((v) => !v);
        }}
        className="cursor-pointer px-5 py-4 select-none"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold tracking-tight">
              {fi ? "In" : "In"} {formatPower(solarW + batDischargeW + gridImportW)}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              <Sun className="h-3 w-3" />
              {greenShare}% {fi ? "vihreää" : "self"}
            </span>
            {isFusePaused && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-semibold text-rose-500">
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
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-emerald-500/50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
              >
                <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />
                <span>
                  {current_price.total_price_c_kwh.toFixed(1)} {fi ? "snt" : "c"}
                </span>
                {prices && prices.today_solar_kwh > 0.2 && (
                  <span className="text-amber-500">· {prices.today_solar_kwh.toFixed(0)} kWh ☀</span>
                )}
              </button>
            )}
            <span className="text-slate-400">
              {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </span>
          </div>
        </div>

        {/* Twin evcc stacked horizontal proportion bars */}
        <div className="space-y-1.5">
          {/* Bar 1: Sources (Solar -> Battery Discharge -> Grid Import) */}
          <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800/80">
            {solarW > 20 && (
              <div
                style={{ width: `${pct(solarW)}%` }}
                title={`${fi ? "Aurinko" : "Solar"}: ${formatPower(solarW)}`}
                className="h-full bg-emerald-500 transition-all duration-500"
              />
            )}
            {batDischargeW > 20 && (
              <div
                style={{ width: `${pct(batDischargeW)}%` }}
                title={`${fi ? "Kotiakku" : "Battery"}: ${formatPower(batDischargeW)}`}
                className="h-full bg-teal-400 transition-all duration-500"
              />
            )}
            {gridImportW > 20 && (
              <div
                style={{ width: `${pct(gridImportW)}%` }}
                title={`${fi ? "Verkosta osto" : "Grid Import"}: ${formatPower(gridImportW)}`}
                className="h-full bg-slate-400 dark:bg-slate-600 transition-all duration-500"
              />
            )}
          </div>

          {/* Bar 2: Consumers (House -> EV -> Battery Charge -> Grid Export) */}
          <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800/80">
            {houseW > 20 && (
              <div
                style={{ width: `${pct(houseW)}%` }}
                title={`${fi ? "Talo" : "Home"}: ${formatPower(houseW)}`}
                className="h-full bg-slate-500 dark:bg-slate-500 transition-all duration-500"
              />
            )}
            {evW > 20 && (
              <div
                style={{ width: `${pct(evW)}%` }}
                title={`${fi ? "Autolaturi" : "EV"}: ${formatPower(evW)}`}
                className="h-full bg-emerald-400 transition-all duration-500"
              />
            )}
            {batChargeW > 20 && (
              <div
                style={{ width: `${pct(batChargeW)}%` }}
                title={`${fi ? "Kotiakun lataus" : "Battery Charge"}: ${formatPower(batChargeW)}`}
                className="h-full bg-teal-500 transition-all duration-500"
              />
            )}
            {gridExportW > 20 && (
              <div
                style={{ width: `${pct(gridExportW)}%` }}
                title={`${fi ? "Verkkoon myynti" : "Export"}: ${formatPower(gridExportW)}`}
                className="h-full bg-amber-400 transition-all duration-500"
              />
            )}
          </div>
        </div>

        {/* Compact inline legend strip */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              {fi ? "Aurinko" : "Solar"} <strong className="text-slate-900 dark:text-slate-100">{formatPower(solarW)}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-slate-500" />
              {fi ? "Talo" : "Home"} <strong className="text-slate-900 dark:text-slate-100">{formatPower(houseW)}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              EV <strong className="text-slate-900 dark:text-slate-100">{formatPower(evW)}</strong>
            </span>
            {batEnabled && (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-teal-400" />
                {fi ? "Akku" : "Battery"}{" "}
                <strong className="text-slate-900 dark:text-slate-100">
                  {telemetry.battery_soc_pct !== null ? `${Math.round(telemetry.battery_soc_pct)}%` : formatPower(telemetry.battery_power_w)}
                </strong>
              </span>
            )}
          </div>

          <span className="inline-flex items-center gap-1.5">
            <span
              className={`h-2 w-2 rounded-full ${
                gridExportW > 25 ? "bg-amber-400" : "bg-slate-400 dark:bg-slate-600"
              }`}
            />
            {gridExportW > 25 ? (fi ? "Myynti" : "Export") : fi ? "Verkko" : "Grid"}{" "}
            <strong className="text-slate-900 dark:text-slate-100">
              {formatPower(gridExportW > 25 ? gridExportW : gridImportW)}
            </strong>
          </span>
        </div>
      </div>

      {/* Expanded evcc-style Detail Rows */}
      {expanded && (
        <div className="border-t border-slate-200 px-5 py-4 text-xs dark:border-slate-800">
          <div className="grid gap-4 sm:grid-cols-2">
            {/* Live node breakdown */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                  <Sun className="h-4 w-4 text-amber-400" /> {fi ? "Aurinkotuotto" : "PV Production"}
                </span>
                <span className="font-mono font-semibold">{formatPower(solarW)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                  <Home className="h-4 w-4 text-slate-400" /> {fi ? "Talon kulutus" : "Home Consumption"}
                </span>
                <span className="font-mono font-semibold">{formatPower(houseW)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                  <BatteryCharging className="h-4 w-4 text-emerald-500" />{" "}
                  {settings?.site.loadpoint_name || "EV"}
                </span>
                <span className="font-mono font-semibold">
                  {formatPower(evW)} ({charger.offered_current_a} A · {charger.active_phases}P)
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                  <UtilityPole className="h-4 w-4 text-sky-400" />{" "}
                  {gridExportW > 25 ? (fi ? "Verkkoon syöttö" : "Grid Feed-in") : fi ? "Verkosta osto" : "Grid Import"}
                </span>
                <span className="font-mono font-semibold">
                  {formatPower(gridExportW > 25 ? gridExportW : gridImportW)}
                </span>
              </div>
              {batEnabled && (
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={onOpenBattery}
                    className="flex items-center gap-2 text-teal-500 underline-offset-2 hover:underline"
                  >
                    <Battery className="h-4 w-4" /> {fi ? "Kotiakku (asetukset)" : "Home Battery (settings)"}
                  </button>
                  <span className="font-mono font-semibold">
                    {telemetry.battery_soc_pct !== null ? `${Math.round(telemetry.battery_soc_pct)}% · ` : ""}
                    {formatPower(telemetry.battery_power_w)}
                  </span>
                </div>
              )}
              {current_price && (
                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={onOpenForecast}
                    className="flex items-center gap-2 text-emerald-600 underline-offset-2 hover:underline dark:text-emerald-400"
                  >
                    <Zap className="h-4 w-4" /> {fi ? "48h hinta- ja aurinkoennuste →" : "48h Price & Solar Forecast →"}
                  </button>
                  <span className="font-mono">
                    {current_price.total_price_c_kwh.toFixed(1)} {fi ? "snt/kWh" : "c/kWh"}
                  </span>
                </div>
              )}
            </div>

            {/* Compact per-phase fuse load guard */}
            <div className="evcc-inset rounded-xl p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-medium">
                  {isFusePaused ? (
                    <ShieldAlert className="h-3.5 w-3.5 text-rose-500" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                  )}
                  {fi ? "Pääsulakesuoja" : "Main Fuse Guard"}
                </span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  EV max {snapshot.fuse_limit_a} A / {mainFuseA} A
                </span>
              </div>
              <div className="space-y-1.5">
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
                    width >= 90 ? "bg-rose-500" : width >= 75 ? "bg-amber-400" : "bg-emerald-500";
                  return (
                    <div key={p.label} className="flex items-center gap-2">
                      <span className="w-7 font-mono text-[11px] text-slate-500">{p.label}</span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                        <div className={`h-full rounded-full ${color}`} style={{ width: `${width}%` }} />
                      </div>
                      <span className="w-12 text-right font-mono text-[11px]">{p.amps.toFixed(1)} A</span>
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
