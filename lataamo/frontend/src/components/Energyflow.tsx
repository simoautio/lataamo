import { useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Battery,
  BatteryCharging,
  ChevronDown,
  Home,
  Sun,
  TrendingUp,
  UtilityPole,
  Zap,
} from "lucide-react";
import { useI18n } from "../i18n/I18nContext";
import { chargingAmps } from "../i18n/formatReason";
import type { AppSettings, LiveSnapshot, PricesResponse } from "../types/api";
import { amps, cents, kwh, percent, power, shownName } from "../i18n/format";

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
  onOpenBattery?: () => void;
}) {
  const { lang } = useI18n();
  const fi = lang === "fi";
  const [expanded, setExpanded] = useState(false);

  const { telemetry, charger, current_price } = snapshot;
  const solarW = Math.max(0, telemetry.solar_power_w);
  const houseW = Math.max(0, telemetry.house_power_w);
  const current = chargingAmps(charger);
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

  const batEnabled = Boolean(settings?.battery.enabled);

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--evcc-border)]">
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
              <span className="text-caption font-medium text-[var(--evcc-muted)]">
                {fi ? "Teho" : "Flow"}
              </span>
              <span className="text-lg font-semibold tracking-tight tabular-nums">
                {power(solarW + batDischargeW + gridImportW, fi)}
              </span>
            </div>

            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/12 px-2.5 py-0.5 text-caption font-semibold text-emerald-700 tabular-nums dark:text-emerald-300">
              <Sun className="h-3 w-3 text-emerald-500" />
              {percent(greenShare, fi)} {fi ? "omaa" : "self"}
            </span>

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
                  {cents(current_price.total_price_c_kwh, fi)}
                </span>
                {prices && prices.today_solar_kwh > 0.2 && (
                  <span className="inline-flex items-center gap-0.5 text-amber-500 dark:text-amber-400">
                    <span className="opacity-50">·</span>
                    <Sun className="h-3 w-3" />
                    {kwh(prices.today_solar_kwh, fi, 0)}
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
          {/* Bar 1: Sources (Solar -> Battery Discharge -> Grid import) */}
          <div className="flex items-center gap-2.5">
            <span
              className="flex w-12 shrink-0 items-center gap-1 text-caption font-medium text-[var(--evcc-muted)]"
              title={fi ? "Energialähteet" : "Energy sources"}
            >
              <ArrowDownLeft className="h-3 w-3 shrink-0 text-emerald-500" />
              {fi ? "Tulo" : "In"}
            </span>
            <div className="flex h-3.5 flex-1 gap-0.5 overflow-hidden rounded-full bg-slate-200/80 p-0.5 dark:bg-slate-800/90">
              {solarW > 20 && (
                <div
                  style={{ width: `${pct(solarW)}%` }}
                  title={`${fi ? "Aurinko" : "Solar"}: ${power(solarW, fi)}`}
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-400 transition-all duration-500"
                />
              )}
              {batDischargeW > 20 && (
                <div
                  style={{ width: `${pct(batDischargeW)}%` }}
                  title={`${fi ? "Kotiakku" : "Battery"}: ${power(batDischargeW, fi)}`}
                  className="h-full rounded-full bg-gradient-to-r from-teal-500 to-teal-300 transition-all duration-500"
                />
              )}
              {gridImportW > 20 && (
                <div
                  style={{ width: `${pct(gridImportW)}%` }}
                  title={`${fi ? "Verkosta osto" : "Grid import"}: ${power(gridImportW, fi)}`}
                  className="h-full rounded-full bg-slate-400/90 transition-all duration-500 dark:bg-slate-500/80"
                />
              )}
            </div>
          </div>

          {/* Bar 2: Consumers (House -> EV -> Battery charge -> Grid Export) */}
          <div className="flex items-center gap-2.5">
            <span
              className="flex w-12 shrink-0 items-center gap-1 text-caption font-medium text-[var(--evcc-muted)]"
              title={fi ? "Kulutus ja vienti" : "Consumption and export"}
            >
              <ArrowUpRight className="h-3 w-3 shrink-0 text-sky-400" />
              {fi ? "Meno" : "Out"}
            </span>
            <div className="flex h-3.5 flex-1 gap-0.5 overflow-hidden rounded-full bg-slate-200/80 p-0.5 dark:bg-slate-800/90">
              {houseW > 20 && (
                <div
                  style={{ width: `${pct(houseW)}%` }}
                  title={`${fi ? "Talo" : "Home"}: ${power(houseW, fi)}`}
                  className="h-full rounded-full bg-slate-500/90 transition-all duration-500 dark:bg-slate-400/75"
                />
              )}
              {evW > 20 && (
                <div
                  style={{ width: `${pct(evW)}%` }}
                  title={`${fi ? "Auto" : "EV"}: ${power(evW, fi)}`}
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-500"
                />
              )}
              {batChargeW > 20 && (
                <div
                  style={{ width: `${pct(batChargeW)}%` }}
                  title={`${fi ? "Kotiakun lataus" : "Battery charge"}: ${power(batChargeW, fi)}`}
                  className="h-full rounded-full bg-teal-500 transition-all duration-500"
                />
              )}
              {gridExportW > 20 && (
                <div
                  style={{ width: `${pct(gridExportW)}%` }}
                  title={`${fi ? "Verkkoon myynti" : "Export"}: ${power(gridExportW, fi)}`}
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
              <strong className="font-semibold text-[var(--evcc-text)]">{power(solarW, fi)}</strong>
            </button>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-slate-500 dark:bg-slate-400" />
              {fi ? "Talo" : "Home"}{" "}
              <strong className="font-semibold text-[var(--evcc-text)]">{power(houseW, fi)}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-teal-400" />
              {fi ? "Auto" : "EV"} <strong className="font-semibold text-[var(--evcc-text)]">{power(evW, fi)}</strong>
            </span>
            {batEnabled && (
              <button
                type="button"
                disabled={!onOpenBattery}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenBattery?.();
                }}
                className="inline-flex items-center gap-1.5 rounded-md underline-offset-2 transition hover:text-teal-500 hover:underline"
              >
                <span className="h-2 w-2 rounded-full bg-teal-500" />
                {fi ? "Akku" : "Battery"}{" "}
                <strong className="font-semibold text-[var(--evcc-text)]">
                  {telemetry.battery_soc_pct !== null
                    ? percent(telemetry.battery_soc_pct, fi)
                    : power(telemetry.battery_power_w, fi)}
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
              {power(gridExportW > 25 ? gridExportW : gridImportW, fi)}
            </strong>
            {gridExportW > 25 && current_price?.feedin_price_c_kwh !== undefined && (
              <span className="text-amber-500">
                ({cents(current_price.feedin_price_c_kwh, fi)})
              </span>
            )}
          </span>
        </div>
      </div>

      {/* Expanded Detail Rows */}
      {expanded && (
        <div className="border-t border-[var(--evcc-border)] bg-[var(--evcc-surface-alt)]/45 px-4 py-4 text-xs sm:px-5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-[var(--evcc-muted)]">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-amber-500/15 text-amber-500">
                  <Sun className="h-3.5 w-3.5" />
                </span>
                {fi ? "Aurinkotuotto" : "Solar production"}
              </span>
              <span className="font-mono font-semibold tabular-nums">
                {power(solarW, fi)}
                {solarW > 50 && (
                  <span className="ml-1.5 text-caption font-normal text-[var(--evcc-muted)]">
                    ({percent((Math.max(0, solarW - gridExportW) / solarW) * 100, fi)}{" "}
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
                {fi ? "Talon kulutus" : "Home consumption"}
              </span>
              <span className="font-mono font-semibold tabular-nums">{power(houseW, fi)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-[var(--evcc-muted)]">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-500">
                  <BatteryCharging className="h-3.5 w-3.5" />
                </span>
                {shownName(settings?.site.loadpoint_name || "EV charger", fi)}
              </span>
              <span className="font-mono font-semibold tabular-nums">
                {power(evW, fi)} ({current == null ? "" : amps(current, fi) + " · "}{charger.active_phases} {fi ? (charger.active_phases === 1 ? "vaihe" : "vaihetta") : (charger.active_phases === 1 ? "phase" : "phases")})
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
                    : "Grid import"}
              </span>
              <span className="font-mono font-semibold tabular-nums">
                {power(gridExportW > 25 ? gridExportW : gridImportW, fi)}
              </span>
            </div>
            {batEnabled && (
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  disabled={!onOpenBattery}
                  onClick={onOpenBattery}
                  className="flex items-center gap-2 font-medium text-teal-600 underline-offset-2 hover:underline dark:text-teal-400"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-teal-500/15 text-teal-500">
                    <Battery className="h-3.5 w-3.5" />
                  </span>
                  {onOpenBattery ? (fi ? "Kotiakku (asetukset)" : "Home battery (settings)") : (fi ? "Kotiakku" : "Home battery")}
                </button>
                <span className="font-mono font-semibold tabular-nums">
                  {telemetry.battery_soc_pct !== null
                    ? `${percent(telemetry.battery_soc_pct, fi)} · `
                    : ""}
                  {power(telemetry.battery_power_w, fi)}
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
                  {fi ? "Ennuste, 48\u00a0h →" : "Forecast, 48\u00a0h →"}
                </button>
                <span className="font-mono tabular-nums">
                  {cents(current_price.total_price_c_kwh, fi)}
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
