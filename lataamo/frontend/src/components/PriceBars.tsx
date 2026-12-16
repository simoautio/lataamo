import { useMemo, useState } from "react";
import { formatTime } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import type { ChargePlan, PriceSlot, PricesResponse } from "../types/api";

const QUARTER_MS = 900_000;
const HOUR_MS = 3_600_000;

interface Bar {
  start: number;
  end: number;
  total: number;
  spot: number;
  fees: number;
  known: boolean;
  planned: boolean;
  current: boolean;
}

/** One bar per clock hour: the mean of its 15-minute slots. */
function hourlyBars(slots: PriceSlot[]): Bar[] {
  const byHour = new Map<number, PriceSlot[]>();
  for (const slot of slots) {
    const hour = Math.floor(Date.parse(slot.slot_start) / HOUR_MS) * HOUR_MS;
    byHour.set(hour, [...(byHour.get(hour) ?? []), slot]);
  }
  const mean = (items: PriceSlot[], pick: (s: PriceSlot) => number) =>
    items.reduce((sum, s) => sum + pick(s), 0) / items.length;
  return [...byHour.entries()]
    .sort(([a], [b]) => a - b)
    .map(([start, items]) => ({
      start,
      end: start + HOUR_MS,
      total: mean(items, (s) => s.total_price_c_kwh),
      spot: mean(items, (s) => s.spot_price_c_kwh),
      fees: mean(items, (s) => s.fees_c_kwh),
      known: items.every((s) => s.known !== false),
      planned: items.some((s) => s.is_planned),
      current: items.some((s) => s.is_current),
    }));
}

/** One bar per 15-minute slot for the next 24 hours (96 bars). */
function quarterBars(slots: PriceSlot[]): Bar[] {
  return slots.slice(0, 96).map((s) => {
    const start = Date.parse(s.slot_start);
    return {
      start,
      end: Date.parse(s.slot_end) || start + QUARTER_MS,
      total: s.total_price_c_kwh,
      spot: s.spot_price_c_kwh,
      fees: s.fees_c_kwh,
      known: s.known !== false,
      planned: Boolean(s.is_planned),
      current: Boolean(s.is_current),
    };
  });
}

function hasSubHourlyPrices(slots: PriceSlot[]): boolean {
  const byHour = new Map<number, number[]>();
  for (const s of slots) {
    if (s.known === false) continue;
    const hour = Math.floor(Date.parse(s.slot_start) / HOUR_MS) * HOUR_MS;
    const list = byHour.get(hour);
    if (list) list.push(s.total_price_c_kwh);
    else byHour.set(hour, [s.total_price_c_kwh]);
  }
  for (const vals of byHour.values()) {
    if (vals.length >= 2 && Math.max(...vals) - Math.min(...vals) >= 0.01) {
      return true;
    }
  }
  return false;
}

function localParts(ms: number, timeZone: string): { hour: number; minute: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
      timeZone,
    }).formatToParts(ms);
    const hour = Number.parseInt(parts.find((p) => p.type === "hour")?.value ?? "0", 10);
    const minute = Number.parseInt(parts.find((p) => p.type === "minute")?.value ?? "0", 10);
    return { hour, minute };
  } catch {
    const d = new Date(ms);
    return { hour: d.getHours(), minute: d.getMinutes() };
  }
}

/**
 * Buy price for the next 24 h (15-min bars) or 48 h (hourly bars). Planned charging slots are
 * green and the current slot blue. Slots without a real price are hatched, and a notice says
 * how far the real prices reach, so a flat estimate cannot be mistaken for a price curve.
 */
export function PriceBars({
  prices,
  plan,
}: {
  prices: PricesResponse;
  plan: ChargePlan | null;
}) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const unit = fi ? "snt/kWh" : "c/kWh";
  const tz = prices.timezone;
  const [picked, setPicked] = useState<number | null>(null);
  const [choice, setChoice] = useState<"15m" | "1h" | null>(null);

  const has15m = useMemo(() => hasSubHourlyPrices(prices.slots), [prices.slots]);
  const mode: "15m" | "1h" = choice ?? (has15m ? "15m" : "1h");
  const allHourly = useMemo(() => hourlyBars(prices.slots), [prices.slots]);
  const bars = useMemo(
    () => (mode === "15m" ? quarterBars(prices.slots) : allHourly),
    [mode, prices.slots, allHourly],
  );
  if (!bars.length) return null;

  const stamp = (ms: number, options: Intl.DateTimeFormatOptions) =>
    formatTime(ms, locale, tz, options);
  const dayTime = (ms: number) =>
    stamp(ms, { weekday: "short", hour: "2-digit", minute: "2-digit" });

  const allKnownSlots = prices.slots.filter((s) => s.known !== false);
  const lastKnownEnd = allKnownSlots.length
    ? Date.parse(allKnownSlots[allKnownSlots.length - 1].slot_end)
    : null;
  const hasEstimates = allKnownSlots.length < prices.slots.length;
  const flat =
    prices.price_source !== "fixed" &&
    allKnownSlots.length >= 24 &&
    Math.max(...allKnownSlots.map((s) => s.total_price_c_kwh)) -
      Math.min(...allKnownSlots.map((s) => s.total_price_c_kwh)) <
      0.05;

  const known = bars.filter((b) => b.known);
  const values = bars.map((b) => b.total);
  const top = Math.max(10, ...values);
  const bottom = Math.min(0, ...values);
  const span = top - bottom;
  const zero = (-bottom / span) * 100;
  const ticks = [top, ...(bottom < 0 ? [0] : [top / 2]), bottom < 0 ? bottom : 0];

  const currentIndex = Math.max(
    0,
    bars.findIndex((b) => b.current),
  );
  const index = Math.min(picked ?? currentIndex, bars.length - 1);
  const shown = bars[index];

  const cheapest = known.length
    ? known.reduce((best, b) => (b.total < best.total ? b : best))
    : null;
  const priciest = known.length
    ? known.reduce((best, b) => (b.total > best.total ? b : best))
    : null;

  const origin = bars[0].start;
  const horizonMs = bars[bars.length - 1].end - origin;
  const departureMs = plan?.departure_at ? Date.parse(plan.departure_at) : null;
  const departurePct =
    departureMs !== null && horizonMs > 0 && departureMs > origin && departureMs < origin + horizonMs
      ? ((departureMs - origin) / horizonMs) * 100
      : null;

  let notice: string | null = null;
  if (!allKnownSlots.length) {
    notice = fi
      ? `Hintatietoa ei ole saatu, joten kaikki hinnat ovat arvioita (${bars[0].total.toFixed(1)} ${unit}). Tarkista hintalähde asetuksista.`
      : `No price data received, so every price is an estimate (${bars[0].total.toFixed(1)} ${unit}). Check the price source in Settings.`;
  } else if (flat) {
    notice = fi
      ? "Kaikki tunnetut hinnat ovat samat. Hintalähde ei ehkä anna tuntikohtaisia hintoja. Tarkista hintalähde asetuksista."
      : "All known prices are identical. The price source may not provide hourly prices. Check the price source in Settings.";
  } else if (hasEstimates && lastKnownEnd !== null) {
    notice = fi
      ? `Hinnat tiedossa asti ${dayTime(lastKnownEnd)}. Sen jälkeen hinta on arvio.`
      : `Prices are known until ${dayTime(lastKnownEnd)}. After that the price is an estimate.`;
  }

  return (
    <section className="evcc-card space-y-3 rounded-2xl p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h2 className="text-base font-semibold tracking-tight">
            {mode === "15m"
              ? fi
                ? "Sähkön hinta, 24 h (15 min)"
                : "Electricity price, 24 h (15 min)"
              : fi
                ? "Sähkön hinta, 48 h"
                : "Electricity price, 48 h"}
          </h2>
          <span className="text-caption text-[var(--evcc-muted)]">
            {fi ? "Osto, sis. siirto ja verot" : "Buy, incl. transfer and tax"}
          </span>
        </div>
        <div
          role="group"
          aria-label={fi ? "Hintakaavion tarkkuus" : "Price chart resolution"}
          className="evcc-inset inline-flex rounded-lg p-0.5 text-caption font-semibold"
        >
          {(
            [
              { id: "15m", label: "15 min" },
              { id: "1h", label: "48 h" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-resolution={opt.id}
              aria-pressed={mode === opt.id}
              onClick={() => {
                setChoice(opt.id);
                setPicked(null);
              }}
              className={`rounded-md px-2 py-0.5 transition ${
                mode === opt.id
                  ? "bg-[var(--evcc-surface)] text-[var(--evcc-text)] shadow-xs ring-1 ring-[var(--evcc-border)]"
                  : "text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs tabular-nums">
        <span>
          <strong className="text-base font-semibold">{shown.total.toFixed(1)}</strong>{" "}
          <span className="text-[var(--evcc-muted)]">{unit}</span>
          {!shown.known && <span className="ml-1 text-[var(--evcc-muted)]">≈</span>}
          <span className="ml-2 text-[var(--evcc-muted)]">
            {dayTime(shown.start)}
            {shown.known && (
              <>
                {" "}
                · {fi ? "pörssi" : "spot"} {shown.spot.toFixed(1)} + {shown.fees.toFixed(1)}
              </>
            )}
          </span>
        </span>
        {cheapest && priciest && (
          <span className="text-[var(--evcc-muted)]">
            {fi ? "Halvin" : "Cheapest"}{" "}
            <strong className="text-emerald-600 dark:text-emerald-400">
              {cheapest.total.toFixed(1)}
            </strong>{" "}
            {dayTime(cheapest.start)} · {fi ? "Kallein" : "Highest"}{" "}
            <strong className="text-[var(--evcc-text)]">{priciest.total.toFixed(1)}</strong>
          </span>
        )}
      </div>

      <div className="flex gap-2">
        <div className="relative w-8 shrink-0 text-right font-mono text-caption text-[var(--evcc-muted)] tabular-nums">
          {ticks.map((tick) => (
            <span
              key={tick}
              className="absolute right-0 -translate-y-1/2"
              style={{ top: `${100 - ((tick - bottom) / span) * 100}%` }}
            >
              {tick.toFixed(0)}
            </span>
          ))}
        </div>
        <div
          className="relative h-40 flex-1 select-none"
          role="img"
          aria-label={
            mode === "15m"
              ? fi
                ? "Sähkön hinta 15 minuutin välein"
                : "15-minute electricity price"
              : fi
                ? "Sähkön hinta tunneittain"
                : "Hourly electricity price"
          }
        >
          {ticks.map((tick) => (
            <div
              key={`g${tick}`}
              className="absolute inset-x-0 border-t border-dashed border-[var(--evcc-border)]"
              style={{ top: `${100 - ((tick - bottom) / span) * 100}%` }}
            />
          ))}
          <div className={`absolute inset-0 flex ${mode === "15m" ? "gap-px" : "gap-[2px]"}`}>
            {bars.map((bar, k) => {
              const height = Math.max(1.5, (Math.abs(bar.total) / span) * 100);
              const base = bar.total >= 0 ? zero : zero - height;
              const color = bar.current
                ? "bg-sky-500"
                : bar.planned
                  ? "bg-emerald-500"
                  : "bg-slate-400/80 dark:bg-slate-600";
              return (
                <button
                  key={bar.start}
                  type="button"
                  data-bar="true"
                  aria-label={`${dayTime(bar.start)} ${bar.total.toFixed(1)} ${unit}`}
                  onMouseEnter={() => setPicked(k)}
                  onFocus={() => setPicked(k)}
                  onClick={() => setPicked(k)}
                  className="relative h-full flex-1 cursor-pointer"
                >
                  <span
                    className={`absolute inset-x-0 rounded-sm ${color} ${
                      k === index ? "ring-2 ring-[var(--evcc-text)]/50" : ""
                    }`}
                    style={{
                      bottom: `${base}%`,
                      height: `${height}%`,
                      opacity: bar.known ? 1 : 0.38,
                      backgroundImage: bar.known
                        ? undefined
                        : "repeating-linear-gradient(135deg, transparent 0 3px, rgb(255 255 255 / 0.35) 3px 5px)",
                    }}
                  />
                </button>
              );
            })}
          </div>
          {departurePct !== null && (
            <div
              className="pointer-events-none absolute inset-y-0 border-l-2 border-dashed border-rose-500"
              style={{ left: `${departurePct}%` }}
            />
          )}
        </div>
      </div>

      <div className="relative ml-10 h-4 font-mono text-caption text-[var(--evcc-muted)] tabular-nums">
        {bars.map((bar, k) => {
          const { hour, minute } = localParts(bar.start, tz);
          if (minute !== 0 || hour % 6 !== 0) return null;
          return (
            <span
              key={bar.start}
              className="absolute -translate-x-1/2 whitespace-nowrap"
              style={{ left: `${((k + 0.5) / bars.length) * 100}%` }}
            >
              {hour === 0 ? stamp(bar.start, { weekday: "short" }) : String(hour).padStart(2, "0")}
            </span>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-[var(--evcc-muted)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-emerald-500" />
          {fi ? "Suunniteltu lataus" : "Planned charging"}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-sky-500" />
          {fi ? "Nyt" : "Now"}
        </span>
        {departurePct !== null && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 border-l-2 border-dashed border-rose-500" />
            {fi ? "Lähtö" : "Departure"}
          </span>
        )}
        {hasEstimates && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm bg-slate-400/40" />
            {fi ? "Arvio" : "Estimate"}
          </span>
        )}
      </div>

      {notice && (
        <p
          role="status"
          className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-300"
        >
          {notice}
        </p>
      )}
    </section>
  );
}
