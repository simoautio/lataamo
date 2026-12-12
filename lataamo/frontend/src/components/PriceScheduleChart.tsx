import { useMemo, useState } from "react";
import { useI18n } from "../i18n/I18nContext";
import type { PriceSlot, PricesResponse } from "../types/api";

export function PriceScheduleChart({ prices }: { prices: PricesResponse | null }) {
  const { t, locale } = useI18n();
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
      grouped.push({
        slot_start: chunk[0].slot_start,
        slot_end: chunk[chunk.length - 1].slot_end,
        spot_price_c_kwh: Number(avgSpot.toFixed(2)),
        fees_c_kwh: Number(avgFees.toFixed(2)),
        total_price_c_kwh: Number(avgTot.toFixed(2)),
        is_planned: chunk.some((c) => c.is_planned),
        below_threshold: chunk.some((c) => c.below_threshold),
        is_current: chunk.some((c) => c.is_current),
      });
    }
    return grouped;
  }, [prices]);

  if (!prices || bars.length === 0) {
    return (
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-lg">
        <h2 className="text-sm font-medium uppercase tracking-wider text-slate-400">
          {t.chart.emptyTitle}
        </h2>
        <p className="mt-4 text-xs text-slate-500">{t.chart.emptyHint}</p>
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

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-lg">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-medium uppercase tracking-wider text-slate-400">
            {t.chart.title}
          </h2>
          <p className="text-xs text-slate-500">
            {hovered ? (
              <>
                <strong className="text-slate-200">
                  {new Date(hovered.slot_start).toLocaleString(locale, {
                    weekday: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </strong>{" "}
                — {t.chart.total}{" "}
                <strong className="text-slate-100">
                  {hovered.total_price_c_kwh.toFixed(2)} {t.energy.priceUnit}
                </strong>{" "}
                ({t.chart.spot} {hovered.spot_price_c_kwh.toFixed(2)} + {t.chart.fees}{" "}
                {hovered.fees_c_kwh.toFixed(2)})
                {hovered.is_planned ? ` • ${t.chart.plannedTag}` : ""}
              </>
            ) : (
              t.chart.hoverHint
            )}
          </p>
        </div>

        <div className="flex items-center gap-3 text-[11px] text-slate-400">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400" /> {t.chart.legendPlanned}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-sky-400" /> {t.chart.legendNow}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-slate-600" /> {t.chart.legendWait}
          </span>
        </div>
      </div>

      {/* Bar chart area */}
      <div className="relative mt-2 h-44 w-full select-none pt-2">
        {prices.price_threshold_enabled && (
          <div
            className="pointer-events-none absolute right-0 left-0 z-10 border-t border-dashed border-amber-400/70"
            style={{ bottom: `${Math.min(98, Math.max(2, thresholdPct))}%` }}
          >
            <span className="absolute -top-4 right-0 rounded bg-slate-950/90 px-1.5 text-[10px] text-amber-300">
              {t.chart.threshold} {prices.price_threshold_c.toFixed(1)} {t.chart.centShort}
            </span>
          </div>
        )}

        <div className="flex h-full items-end gap-[2px]">
          {bars.map((bar) => {
            const heightPct = Math.max(4, ((bar.total_price_c_kwh - minVal) / span) * 100);
            const barColor = bar.is_current
              ? "bg-sky-400"
              : bar.is_planned
                ? "bg-emerald-400"
                : bar.below_threshold
                  ? "bg-emerald-500/60"
                  : "bg-slate-700 hover:bg-slate-600";

            return (
              <div
                key={bar.slot_start}
                onMouseEnter={() => setHovered(bar)}
                onMouseLeave={() => setHovered(null)}
                className="group relative flex h-full flex-1 flex-col justify-end"
              >
                <div
                  className={`w-full rounded-t-sm transition-all ${barColor}`}
                  style={{ height: `${heightPct}%` }}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* X-axis labels */}
      <div className="mt-1.5 flex justify-between text-[10px] font-mono text-slate-500">
        {[0, Math.floor(bars.length / 3), Math.floor((bars.length * 2) / 3), bars.length - 1].map(
          (idx) => {
            const item = bars[idx];
            if (!item) return null;
            return (
              <span key={idx}>
                {new Date(item.slot_start).toLocaleTimeString(locale, {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            );
          }
        )}
      </div>
    </section>
  );
}
