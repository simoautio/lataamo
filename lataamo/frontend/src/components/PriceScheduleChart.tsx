import { useId, useMemo, useState } from "react";
import { formatTime } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import type { PriceSlot, PricesResponse } from "../types/api";

export function PriceScheduleChart({
  prices,
  compact = false,
}: {
  prices: PricesResponse | null;
  compact?: boolean;
}) {
  const { t, locale } = useI18n();
  const uid = useId().replace(/:/g, "");
  const [hovered, setHovered] = useState<PriceSlot | null>(null);

  const bars = useMemo(() => {
    if (!prices || prices.slots.length === 0) return [];
    const raw = prices.slots;
    if (raw.length <= 48) return raw;

    const grouped: PriceSlot[] = [];
    for (let i = 0; i < raw.length; i += 4) {
      const chunk = raw.slice(i, i + 4);
      const avgSpot = chunk.reduce((a, c) => a + c.spot_price_c_kwh, 0) / chunk.length;
      const avgFees = chunk.reduce((a, c) => a + c.fees_c_kwh, 0) / chunk.length;
      const avgTot = chunk.reduce((a, c) => a + c.total_price_c_kwh, 0) / chunk.length;
      const avgEff =
        chunk.reduce((a, c) => a + (c.effective_price_c_kwh ?? c.total_price_c_kwh), 0) /
        chunk.length;
      const avgSolar =
        chunk.reduce((a, c) => a + (c.predicted_solar_w ?? 0), 0) / chunk.length;
      grouped.push({
        known: chunk.every((s) => s.known),
        slot_start: chunk[0].slot_start,
        slot_end: chunk[chunk.length - 1].slot_end,
        spot_price_c_kwh: Number(avgSpot.toFixed(2)),
        fees_c_kwh: Number(avgFees.toFixed(2)),
        total_price_c_kwh: Number(avgTot.toFixed(2)),
        effective_price_c_kwh: Number(avgEff.toFixed(2)),
        predicted_solar_w: Number(avgSolar.toFixed(0)),
        is_planned: chunk.some((c) => c.is_planned),
        below_threshold: chunk.some((c) => c.below_threshold),
        is_current: chunk.some((c) => c.is_current),
      });
    }
    return grouped;
  }, [prices]);

  if (!prices || bars.length === 0) {
    return (
      <section className={compact ? "evcc-inset rounded-xl p-4" : "evcc-card rounded-2xl p-5"}>
        <p className="text-xs text-[var(--evcc-muted)]">{t.chart.emptyHint}</p>
      </section>
    );
  }

  const maxVal = Math.max(
    10,
    prices.price_threshold_c * 1.15,
    ...bars.map((b) => b.total_price_c_kwh)
  );
  const minVal = Math.min(0, ...bars.map((b) => b.total_price_c_kwh));
  const span = Math.max(1, maxVal - minVal);
  const thresholdPct = ((prices.price_threshold_c - minVal) / span) * 100;

  const maxSolarW = Math.max(...bars.map((b) => b.predicted_solar_w ?? 0));
  const hasSolarForecast = maxSolarW > 100;

  const solarPoints = hasSolarForecast
    ? bars
        .map((b, idx) => {
          const x = bars.length > 1 ? (idx / (bars.length - 1)) * 100 : 50;
          const y = 100 - ((b.predicted_solar_w ?? 0) / (maxSolarW * 1.15)) * 90;
          return `${x.toFixed(2)},${y.toFixed(2)}`;
        })
        .join(" ")
    : "";
  const solarAreaPath = hasSolarForecast ? `0,100 ${solarPoints} 100,100` : "";

  return (
    <section
      className={compact ? "evcc-inset rounded-xl p-4" : "evcc-card rounded-2xl p-5"}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="min-h-[1.25rem] text-xs text-[var(--evcc-muted)] tabular-nums">
          {hovered ? (
            <>
              <strong className="font-semibold text-[var(--evcc-text)]">
                {formatTime(hovered.slot_start, locale, prices.timezone, {
                  weekday: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </strong>{" "}
              — {t.chart.total}{" "}
              <strong className="font-semibold text-[var(--evcc-text)]">
                {hovered.total_price_c_kwh.toFixed(2)} {t.energy.priceUnit}
              </strong>{" "}
              {hovered.known ? (
                <>
                  ({t.chart.spot} {hovered.spot_price_c_kwh.toFixed(2)} + {t.chart.fees}{" "}
                  {hovered.fees_c_kwh.toFixed(2)})
                </>
              ) : (
                "≈"
              )}
              {(hovered.predicted_solar_w ?? 0) > 50 && (
                <>
                  {" "}
                  •{" "}
                  <span className="text-amber-500">
                    {t.chart.solarPred} {((hovered.predicted_solar_w ?? 0) / 1000).toFixed(1)} kW
                  </span>
                  {hovered.effective_price_c_kwh !== undefined &&
                    hovered.effective_price_c_kwh < hovered.total_price_c_kwh - 0.1 && (
                      <span className="text-emerald-600 dark:text-emerald-400">
                        {" "}
                        ({t.chart.effective} {hovered.effective_price_c_kwh.toFixed(1)}{" "}
                        {t.energy.priceUnit})
                      </span>
                    )}
                </>
              )}
              {hovered.is_planned ? ` • ${t.chart.plannedTag}` : ""}
            </>
          ) : (
            t.chart.hoverHint
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-caption text-[var(--evcc-muted)]">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-500" /> {t.chart.legendPlanned}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-sky-500" /> {t.chart.legendNow}
          </span>
          {hasSolarForecast && (
            <span className="flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 rounded-full bg-amber-400" /> {t.chart.legendSolar}
            </span>
          )}
        </div>
      </div>

      <div className={`relative mt-2 ${compact ? "h-36" : "h-44"} w-full pt-2 select-none`}>
        {hasSolarForecast && (
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 z-10 h-full w-full"
          >
            <defs>
              <linearGradient id={`solar-fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.24" />
                <stop offset="100%" stopColor="#fbbf24" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            <polygon points={solarAreaPath} fill={`url(#solar-fill-${uid})`} />
            <polyline
              points={solarPoints}
              fill="none"
              stroke="#fbbf24"
              strokeWidth="1.6"
              vectorEffect="non-scaling-stroke"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}

        {prices.price_threshold_enabled && (
          <div
            className="pointer-events-none absolute right-0 left-0 z-20 border-t border-dashed border-amber-500/80"
            style={{ bottom: `${Math.min(98, Math.max(2, thresholdPct))}%` }}
          >
            <span className="evcc-card absolute -top-5 right-0 rounded-full px-2 py-0.5 text-caption font-semibold text-amber-600 tabular-nums dark:text-amber-300">
              {t.chart.threshold} {prices.price_threshold_c.toFixed(1)} {t.chart.centShort}
            </span>
          </div>
        )}

        <div className="relative z-10 flex h-full items-end gap-[2px]">
          {bars.map((bar) => {
            const heightPct = Math.max(4, ((bar.total_price_c_kwh - minVal) / span) * 100);
            const isHovered = hovered?.slot_start === bar.slot_start;
            const barColor = bar.is_current
              ? "bg-gradient-to-t from-sky-600 to-sky-400"
              : bar.is_planned
                ? "bg-gradient-to-t from-emerald-600 to-emerald-400"
                : bar.below_threshold
                  ? "bg-emerald-500/55"
                  : "bg-slate-300/90 hover:bg-slate-400 dark:bg-slate-700/80 dark:hover:bg-slate-600";

            return (
              <div
                key={bar.slot_start}
                onMouseEnter={() => setHovered(bar)}
                onMouseLeave={() => setHovered(null)}
                className="relative flex h-full flex-1 flex-col justify-end"
              >
                <div
                  className={`w-full rounded-t transition-all duration-150 ${barColor} ${
                    isHovered ? "brightness-115 ring-1 ring-white/40" : ""
                  }`}
                  style={{ height: `${heightPct}%`, opacity: bar.known ? 1 : 0.35 }}
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="mt-2 flex justify-between font-mono text-caption text-[var(--evcc-muted)] tabular-nums">
        {[0, Math.floor(bars.length / 3), Math.floor((bars.length * 2) / 3), bars.length - 1].map(
          (idx) => {
            const item = bars[idx];
            if (!item) return null;
            return (
              <span key={idx}>
                {formatTime(item.slot_start, locale, prices.timezone)}
              </span>
            );
          }
        )}
      </div>
    </section>
  );
}
