import { Sun, TrendingDown, Zap } from "lucide-react";
import { useI18n } from "../../i18n/I18nContext";
import { ModalShell } from "./ModalShell";
import { PlanAheadChart } from "../PlanAheadChart";
import { SolarAccuracy } from "../Predictions";
import type { LiveSnapshot, PricesResponse } from "../../types/api";
import { cents, kwh, num, perKwh } from "../../i18n/format";

export function ForecastModal({
  snapshot,
  prices,
  onClose,
}: {
  snapshot: LiveSnapshot;
  prices: PricesResponse | null;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const fi = lang === "fi";
  const slots = prices?.slots ?? [];
  const upcoming = slots.filter((s) => s.known && new Date(s.slot_end) >= new Date());
  const minSlot = upcoming.length
    ? upcoming.reduce((best, s) => (s.total_price_c_kwh < best.total_price_c_kwh ? s : best))
    : null;
  const maxSlot = upcoming.length
    ? upcoming.reduce((best, s) => (s.total_price_c_kwh > best.total_price_c_kwh ? s : best))
    : null;

  return (
    <ModalShell
      title={fi ? "Ennuste" : "Forecast"}
      subtitle={
        fi
          ? "Sähkön hinta siirtoineen ja veroineen, myyntihinta ja aurinkotuotto seuraavien 48 tunnin ajalta."
          : "Electricity price with fees, export price and solar output for the next 48 hours."
      }
      onClose={onClose}
    >
      <div className="space-y-4">
        {/* Top forecast KPI strip */}
        <div className="grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-4">
          <div className="evcc-inset rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-caption text-[var(--evcc-muted)]">
              <Zap className="h-3.5 w-3.5 text-sky-400" />
              {fi ? "Nyt (osto)" : "Now (grid)"}
            </div>
            <div className="mt-1.5 text-lg font-bold">
              {snapshot.current_price
                ? cents(snapshot.current_price.total_price_c_kwh, fi)
                : "—"}
            </div>
            {snapshot.current_price?.feedin_price_c_kwh !== undefined && (
              <div className="text-caption text-[var(--evcc-muted)]">
                {fi ? "Myynti" : "Feed-in"}: {cents(snapshot.current_price.feedin_price_c_kwh, fi)}
              </div>
            )}
          </div>

          <div className="evcc-inset rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-caption text-[var(--evcc-muted)]">
              <TrendingDown className="h-3.5 w-3.5 text-emerald-500" />
              {fi ? "Halvin / Kallein" : "Min / Max"}
            </div>
            <div className="mt-1.5 text-lg font-bold">
              {minSlot ? num(minSlot.total_price_c_kwh, fi) : "—"} /{" "}
              {maxSlot ? num(maxSlot.total_price_c_kwh, fi) : "—"}
            </div>
            <div className="text-caption text-[var(--evcc-muted)]">{perKwh(fi)}</div>
          </div>

          <div className="evcc-inset rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-caption text-[var(--evcc-muted)]">
              <Sun className="h-3.5 w-3.5 text-amber-400" />
              {fi ? "Aurinko tänään" : "Solar today"}
            </div>
            <div className="mt-1.5 text-lg font-bold text-amber-500">
              {kwh(prices?.today_solar_kwh ?? 0, fi)}
            </div>
            <div className="text-caption text-[var(--evcc-muted)]">
              {fi ? "ennuste" : "predicted"}
            </div>
          </div>

          <div className="evcc-inset rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-caption text-[var(--evcc-muted)]">
              <Sun className="h-3.5 w-3.5 text-amber-300" />
              {fi ? "Aurinko huomenna" : "Solar tomorrow"}
            </div>
            <div className="mt-1.5 text-lg font-bold text-amber-500">
              {kwh(prices?.tomorrow_solar_kwh ?? 0, fi)}
            </div>
            {snapshot.telemetry.co2_g_kwh !== null && (
              <div className="text-caption text-[var(--evcc-muted)]">
                CO₂: {Math.round(snapshot.telemetry.co2_g_kwh)} g/kWh
              </div>
            )}
          </div>
        </div>

        <SolarAccuracy reports={prices?.solar_accuracy} fi={fi} />

        {prices && prices.slots.length > 0 ? (
          <PlanAheadChart
            prices={prices}
            plan={snapshot.plan}
            embedded
            defaultResolution="1h"
            targetSocPct={
              snapshot.plan?.target_type === "soc"
                ? snapshot.plan.target_value
                : (snapshot.active_vehicle?.limit_soc_pct ??
                  snapshot.telemetry.vehicle_target_soc_pct)
            }
          />
        ) : (
          <div className="evcc-inset flex h-44 items-center justify-center rounded-xl text-xs text-[var(--evcc-muted)]">
            {fi ? "Hinta- tai ennustetietoja ei ole vielä saatavilla." : "No price or forecast data available yet."}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
