import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { BatteryCharging, Home, Maximize2, Minimize2, Sun, Zap } from "lucide-react";
import { formatTime } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import type { ChargePlan, PriceSlot, PricesResponse } from "../types/api";

const QUARTER_MS = 900_000;
const HOUR_MS = 3_600_000;

export interface TimelineBucket {
  start: number;
  end: number;
  total: number;
  spot: number;
  fees: number;
  feedin: number | null;
  known: boolean;
  planned: boolean;
  current: boolean;
  solarKw: number;
  houseKw: number | null;
  plannedKw: number;
  plannedSolarKw: number;
  plannedGridKw: number;
  vehicleSoc: number | null;
  batterySoc: number | null;
}

export function PriceBreakdown({ prices, slot, fi }: {
  prices: Pick<PricesResponse, "tariff" | "price_source">;
  slot: Pick<TimelineBucket, "known" | "fees" | "spot" | "total" | "feedin">;
  fi: boolean;
}) {
  const tariff = prices.tariff;
  if (!tariff || !slot.known) return null;
  const fixed = prices.price_source === "fixed";
  const margin = fixed ? 0 : tariff.supplier_margin_c;
  const transfer = slot.fees - tariff.electricity_tax_c - margin;
  const buy: [string, number][] = [
    [fi ? "Energia ilman ALV:tä" : "Energy excl. VAT", slot.spot / (1 + tariff.vat_percent / 100)],
    [fi ? "Energia sis. ALV" : "Energy incl. VAT", slot.spot],
    [fi ? "Ostomarginaali" : "Buying margin", margin],
    [fi ? "Sähkönsiirto" : "Grid transfer", transfer],
    [fi ? "Sähkövero" : "Electricity tax", tariff.electricity_tax_c],
    [fi ? "Ostohinta" : "Buy price", slot.total],
  ];
  const sell: [string, number][] = [];
  if (slot.feedin != null) {
    if (tariff.feedin_mode === "spot") {
      const basis = tariff.feedin_includes_vat
        ? (fi ? "Pörssi sis. ALV" : "Spot incl. VAT") : (fi ? "Pörssi ilman ALV:tä" : "Spot excl. VAT");
      sell.push([basis, slot.feedin + tariff.feedin_deduction_c],
        [fi ? "Myyntimarginaali" : "Selling fee", -tariff.feedin_deduction_c]);
    }
    sell.push([fi ? "Myyntihinta" : "Export price", slot.feedin]);
  }
  return <div className="grid w-full gap-3 border-t border-[var(--evcc-border)] pt-2 sm:grid-cols-2">
    {[buy, sell].map((rows, i) => <dl key={i} className="space-y-1">
      {rows.map(([name, value], j) => (
        <div key={name} className={`flex justify-between gap-2 ${j === rows.length - 1 ? "font-bold" : ""}`}>
          <dt>{name}</dt><dd>{value.toFixed(2)}</dd>
        </div>
      ))}
    </dl>)}
  </div>;
}

function slotPlannedSolarKw(s: PriceSlot): number {
  const plannedW = Math.max(0, s.planned_w ?? 0);
  if (plannedW <= 0) return 0;
  if (typeof s.planned_solar_w === "number") {
    return Math.min(plannedW, Math.max(0, s.planned_solar_w)) / 1000;
  }
  const solarW = Math.max(0, s.predicted_solar_w ?? 0);
  const houseW = Math.max(0, s.house_w ?? 0);
  return Math.min(plannedW, Math.max(0, solarW - houseW)) / 1000;
}

/** Group 15-minute slots into clock-hour buckets across the full 48 h horizon. */
export function buildHourlyBuckets(slots: PriceSlot[]): TimelineBucket[] {
  const byHour = new Map<number, PriceSlot[]>();
  for (const slot of slots) {
    const hour = Math.floor(Date.parse(slot.slot_start) / HOUR_MS) * HOUR_MS;
    const list = byHour.get(hour);
    if (list) list.push(slot);
    else byHour.set(hour, [slot]);
  }
  const mean = (items: PriceSlot[], pick: (s: PriceSlot) => number) =>
    items.reduce((sum, s) => sum + pick(s), 0) / items.length;
  const meanOpt = (items: PriceSlot[], pick: (s: PriceSlot) => number | null | undefined) => {
    let sum = 0;
    let count = 0;
    for (const s of items) {
      const v = pick(s);
      if (typeof v === "number" && Number.isFinite(v)) {
        sum += v;
        count += 1;
      }
    }
    return count > 0 ? sum / count : null;
  };
  const lastOpt = (items: PriceSlot[], pick: (s: PriceSlot) => number | null | undefined) => {
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const v = pick(items[i]);
      if (typeof v === "number" && Number.isFinite(v)) return v;
    }
    return null;
  };

  return [...byHour.entries()]
    .sort(([a], [b]) => a - b)
    .map(([start, items]) => {
      const plannedKw = mean(items, (s) => Math.max(0, s.planned_w ?? 0) / 1000);
      const plannedSolarKw = Math.min(plannedKw, mean(items, slotPlannedSolarKw));
      const houseW = meanOpt(items, (s) => s.house_w);
      return {
        start,
        end: start + HOUR_MS,
        total: mean(items, (s) => s.total_price_c_kwh),
        spot: mean(items, (s) => s.spot_price_c_kwh),
        fees: mean(items, (s) => s.fees_c_kwh),
        feedin: meanOpt(items, (s) => s.feedin_price_c_kwh),
        known: items.every((s) => s.known !== false),
        planned: items.some((s) => Boolean(s.is_planned)),
        current: items.some((s) => Boolean(s.is_current)),
        solarKw: mean(items, (s) => Math.max(0, s.predicted_solar_w ?? 0) / 1000),
        houseKw: houseW !== null ? Math.max(0, houseW) / 1000 : null,
        plannedKw,
        plannedSolarKw,
        plannedGridKw: Math.max(0, plannedKw - plannedSolarKw),
        vehicleSoc: lastOpt(items, (s) => s.vehicle_soc),
        batterySoc: lastOpt(items, (s) => s.battery_soc),
      };
    });
}

/** One bucket per 15-minute slot for the next 24 hours (96 buckets). */
export function buildQuarterBuckets(slots: PriceSlot[]): TimelineBucket[] {
  return slots.slice(0, 96).map((s) => {
    const start = Date.parse(s.slot_start);
    const plannedKw = Math.max(0, s.planned_w ?? 0) / 1000;
    const plannedSolarKw = Math.min(plannedKw, slotPlannedSolarKw(s));
    return {
      start,
      end: Date.parse(s.slot_end) || start + QUARTER_MS,
      total: s.total_price_c_kwh,
      spot: s.spot_price_c_kwh,
      fees: s.fees_c_kwh,
      feedin: typeof s.feedin_price_c_kwh === "number" ? s.feedin_price_c_kwh : null,
      known: s.known !== false,
      planned: Boolean(s.is_planned),
      current: Boolean(s.is_current),
      solarKw: Math.max(0, s.predicted_solar_w ?? 0) / 1000,
      houseKw: typeof s.house_w === "number" ? Math.max(0, s.house_w) / 1000 : null,
      plannedKw,
      plannedSolarKw,
      plannedGridKw: Math.max(0, plannedKw - plannedSolarKw),
      vehicleSoc: typeof s.vehicle_soc === "number" ? s.vehicle_soc : null,
      batterySoc: typeof s.battery_soc === "number" ? s.battery_soc : null,
    };
  });
}

export function hasSubHourlyPrices(slots: PriceSlot[]): boolean {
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

function niceCeilKw(rawMax: number): number {
  const minVal = Math.max(1, rawMax);
  if (minVal <= 2) return Math.ceil(minVal * 2) / 2;
  if (minVal <= 6) return Math.ceil(minVal);
  if (minVal <= 12) return Math.ceil(minVal / 2) * 2;
  return Math.ceil(minVal / 5) * 5;
}

function polylinePath(points: Array<{ x: number; y: number } | null>): string {
  let d = "";
  let penDown = false;
  for (const p of points) {
    if (!p) {
      penDown = false;
      continue;
    }
    d += `${penDown ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    penDown = true;
  }
  return d;
}

function areaPath(points: Array<{ x: number; y: number }>, baselineY: number): string {
  if (!points.length) return "";
  const first = points[0];
  const last = points[points.length - 1];
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("");
  return `${line}L${last.x.toFixed(1)},${baselineY.toFixed(1)}L${first.x.toFixed(1)},${baselineY.toFixed(1)}Z`;
}

export interface PlanAheadChartProps {
  prices: PricesResponse;
  plan: ChargePlan | null;
  /** Render inside a modal without outer card chrome */
  embedded?: boolean;
  compact?: boolean;
  /** Optional initial resolution override */
  defaultResolution?: "15m" | "1h";
  /** Optional target SoC % to show as a reference tick on the SoC axis */
  targetSocPct?: number | null;
}

/**
 * Unified forward-looking Plan Ahead chart with two synchronized bands:
 * - Band 1: Electricity price (15-min / 24 h or hourly / 48 h) with planned charging windows,
 *   estimate hatching, optional sell price line, and departure deadline marker.
 * - Band 2: Solar production forecast, planned EV charging power (solar vs grid split),
 *   predicted house baseload, and projected EV / home battery SoC trajectories.
 */
export function PlanAheadChart({
  prices,
  plan,
  embedded = false,
  compact = false,
  defaultResolution,
  targetSocPct = null,
}: PlanAheadChartProps) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const unit = fi ? "snt/kWh" : "c/kWh";
  const tz = prices.timezone;
  const solarGradientId = useId();
  const container = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const [showFees, setShowFees] = useState(false);
  const [reservedHeight, setReservedHeight] = useState<number | null>(null);
  const expanded = reservedHeight !== null;

  const [picked, setPicked] = useState<number | null>(null);
  const [choice, setChoice] = useState<"15m" | "1h" | null>(defaultResolution ?? null);
  const [layerPrefs, setLayerPrefs] = useState<{
    solar: boolean;
    house: boolean | null;
    soc: boolean;
    feedin: boolean;
  }>({
    solar: true,
    house: null,
    soc: true,
    feedin: false,
  });

  const has15m = useMemo(() => hasSubHourlyPrices(prices.slots), [prices.slots]);
  const mode: "15m" | "1h" = choice ?? (has15m ? "15m" : "1h");

  const hourlyBuckets = useMemo(() => buildHourlyBuckets(prices.slots), [prices.slots]);
  const bars = useMemo(
    () => (mode === "15m" ? buildQuarterBuckets(prices.slots) : hourlyBuckets),
    [mode, prices.slots, hourlyBuckets],
  );

  const hasBars = bars.length > 0;
  useEffect(() => {
    if (!expanded || !hasBars) return;
    dialog.current?.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
      expandButton.current?.focus({ preventScroll: true });
    };
  }, [expanded, hasBars]);

  if (!hasBars) return null;

  const stamp = (ms: number, options: Intl.DateTimeFormatOptions) =>
    formatTime(ms, locale, tz, options);
  const dayTime = (ms: number) =>
    stamp(ms, { weekday: "short", hour: "2-digit", minute: "2-digit" });
  const shortTime = (ms: number) => stamp(ms, { hour: "2-digit", minute: "2-digit" });

  // Price diagnostics (across all 48 h slots so notices remain consistent in both modes)
  const allKnownSlots = prices.slots.filter((s) => s.known !== false);
  const lastKnownEnd = allKnownSlots.length
    ? Date.parse(allKnownSlots[allKnownSlots.length - 1].slot_end)
    : null;
  const firstEstimate = prices.slots.findIndex(slot => slot.known === false);
  const hasEstimates = firstEstimate !== -1;
  const hasGaps = hasEstimates && firstEstimate < allKnownSlots.length;
  const flat =
    prices.price_source !== "fixed" &&
    allKnownSlots.length >= 24 &&
    Math.max(...allKnownSlots.map((s) => s.total_price_c_kwh)) -
      Math.min(...allKnownSlots.map((s) => s.total_price_c_kwh)) <
      0.05;

  // Detect available forward layers
  const hasSolar = bars.some((b) => b.solarKw >= 0.05);
  const hasPlannedPower = bars.some((b) => b.plannedKw >= 0.05);
  const hasPlannedSolar = bars.some((b) => b.plannedSolarKw >= 0.05);
  const houseVals = bars.map((b) => b.houseKw).filter((v): v is number => v !== null);
  const hasHouseData = houseVals.some((v) => v >= 0.05);
  const houseVaries =
    houseVals.length >= 2 && Math.max(...houseVals) - Math.min(...houseVals) >= 0.05;
  const hasDynamicHouse = hasHouseData && (houseVaries || hasSolar);

  const vehicleSocVals = bars.map((b) => b.vehicleSoc).filter((v): v is number => v !== null);
  const vehicleSocVaries =
    vehicleSocVals.length >= 2 &&
    Math.max(...vehicleSocVals) - Math.min(...vehicleSocVals) >= 0.5;
  const hasVehicleSoc = vehicleSocVals.length > 0 && (vehicleSocVaries || hasPlannedPower || Boolean(plan));
  const hasBatterySoc = bars.some((b) => b.batterySoc !== null);
  const hasAnySoc = hasVehicleSoc || hasBatterySoc;

  const hasFeedin =
    (hasSolar || Boolean(prices.solar_forecast_enabled)) &&
    bars.some((b) => b.feedin !== null && Math.abs(b.feedin - b.total) >= 0.05);

  const showSolar = hasSolar && layerPrefs.solar;
  const showHouse = hasHouseData && (layerPrefs.house ?? hasDynamicHouse);
  const showSoc = hasAnySoc && layerPrefs.soc;
  const showFeedin = hasFeedin && layerPrefs.feedin;

  const showPowerBand =
    hasSolar || hasPlannedPower || hasVehicleSoc || hasBatterySoc || hasDynamicHouse;
  const showSocAxis = showPowerBand && showSoc;

  // Band 1 scale (Price)
  const known = bars.filter((b) => b.known);
  const priceSeries = [
    ...bars.map((b) => b.total),
    ...(showFeedin
      ? bars.map((b) => b.feedin).filter((v): v is number => v !== null)
      : []),
  ];
  const top = Math.max(10, ...priceSeries);
  const bottom = Math.min(0, ...priceSeries);
  const span = top - bottom;
  const zero = (-bottom / span) * 100;
  const ticks = [top, ...(bottom < 0 ? [0] : [top / 2]), bottom < 0 ? bottom : 0];

  // Band 2 scale (Power in kW)
  const maxPowerRaw = Math.max(
    showSolar ? Math.max(0, ...bars.map((b) => b.solarKw)) : 0,
    hasPlannedPower ? Math.max(0, ...bars.map((b) => b.plannedKw)) : 0,
    showHouse ? Math.max(0, ...houseVals) : 0,
  );
  const maxKw = niceCeilKw(maxPowerRaw);
  const kwTicks = [maxKw, maxKw / 2, 0];

  // Active inspected slot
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

  // Horizon geometry
  const origin = bars[0].start;
  const horizonMs = bars[bars.length - 1].end - origin;
  const departureMs = plan?.departure_at ? Date.parse(plan.departure_at) : null;
  const departurePct =
    departureMs !== null && horizonMs > 0 && departureMs > origin && departureMs < origin + horizonMs
      ? ((departureMs - origin) / horizonMs) * 100
      : null;

  const effectiveTargetSoc =
    targetSocPct ?? (plan?.target_type === "soc" && plan.target_value > 0 ? plan.target_value : null);

  const priceBoundaries = bars.map((bar, k) => k > 0 && bar.known !== bars[k - 1].known && (
    <span key={bar.start} aria-hidden="true" data-price-boundary="true"
      className="pointer-events-none absolute inset-y-0 z-10 border-l-2 border-dashed border-amber-600 dark:border-amber-400"
      style={{ left: `${100 * k / bars.length}%` }} />
  ));

  // Midnight dividers
  const midnightPcts: Array<{ ms: number; pct: number; label: string }> = [];
  bars.forEach((bar, k) => {
    if (k === 0) return;
    const { hour, minute } = localParts(bar.start, tz);
    if (hour === 0 && minute === 0) {
      midnightPcts.push({
        ms: bar.start,
        pct: (k / bars.length) * 100,
        label: stamp(bar.start, { weekday: "short" }),
      });
    }
  });

  // The planner accounts for partial slots and whole-amp rounding. Integrating
  // the displayed power bars would also count unused parts of the first/last hour.
  const horizonStart = Date.parse(prices.slots[0].slot_start);
  const horizonEnd = mode === "15m"
    ? bars[bars.length - 1].end
    : Date.parse(prices.slots[prices.slots.length - 1].slot_end);
  let plannedHorizonKwh = 0;
  let plannedSolarHorizonKwh = 0;
  for (const [timestamp, kwh] of Object.entries(plan?.energy_by_slot ?? {})) {
    const start = Date.parse(timestamp);
    if (start >= horizonStart && start < horizonEnd) {
      plannedHorizonKwh += kwh;
      plannedSolarHorizonKwh += plan?.solar_energy_by_slot?.[timestamp] ?? 0;
    }
  }
  const hasSolarTotals =
    Boolean(prices.solar_forecast_enabled) &&
    (prices.today_solar_kwh > 0 || prices.tomorrow_solar_kwh > 0);

  // SVG coordinates (1000 wide × 100 tall for Band 1 overlay, 1000 × 112 for Band 2)
  const SVG_W = 1000;
  const BAND1_H = 100;
  const BAND2_H = 112;
  const slotCenterX = (k: number) => ((k + 0.5) / bars.length) * SVG_W;
  const kwToY = (kw: number) => BAND2_H - (Math.min(maxKw, Math.max(0, kw)) / maxKw) * (BAND2_H - 8) - 2;
  const socToY = (soc: number) => BAND2_H - (Math.min(100, Math.max(0, soc)) / 100) * (BAND2_H - 10) - 4;
  const priceToY = (p: number) => BAND1_H - ((p - bottom) / span) * BAND1_H;

  const solarPoints = showSolar
    ? bars.map((b, k) => ({ x: slotCenterX(k), y: kwToY(b.solarKw) }))
    : [];
  const housePath = showHouse
    ? polylinePath(
        bars.map((b, k) => (b.houseKw !== null ? { x: slotCenterX(k), y: kwToY(b.houseKw) } : null)),
      )
    : "";
  const vehicleSocPath =
    showSoc && hasVehicleSoc
      ? polylinePath(
          bars.map((b, k) =>
            b.vehicleSoc !== null ? { x: slotCenterX(k), y: socToY(b.vehicleSoc) } : null,
          ),
        )
      : "";
  const batterySocPath =
    showSoc && hasBatterySoc
      ? polylinePath(
          bars.map((b, k) =>
            b.batterySoc !== null ? { x: slotCenterX(k), y: socToY(b.batterySoc) } : null,
          ),
        )
      : "";
  const feedinPath = showFeedin
    ? polylinePath(
        bars.map((b, k) => (b.feedin !== null ? { x: slotCenterX(k), y: priceToY(b.feedin) } : null)),
      )
    : "";

  const activeX = ((index + 0.5) / bars.length) * 100;

  // Pointer scrubbing handler shared across both bands
  const scrubFromPointer = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(0.9999, Math.max(0, (e.clientX - rect.left) / rect.width));
    const idx = Math.min(bars.length - 1, Math.floor(ratio * bars.length));
    setPicked(idx);
  };

  let notice: string | null = null;
  if (!allKnownSlots.length) {
    notice = fi
      ? "Vahvistettuja hintoja ei ole saatavilla. Kaikki hinnat ovat arvioita. Tarkista hintalähde asetuksista."
      : "No price data received. Every price is an estimate. Check the price source in Settings.";
  } else if (hasGaps) {
    notice = fi ? "Hintatiedoissa on aukkoja. Viivoitetut hinnat ovat arvioita."
      : "Some prices are missing. Hatched bars are estimates.";
  } else if (flat && !hasEstimates) {
    notice = fi
      ? "Kaikki tunnetut hinnat ovat samat. Hintalähde ei ehkä anna tuntikohtaisia hintoja. Tarkista hintalähde asetuksista."
      : "All known prices are identical. The price source may not provide hourly prices. Check the price source in Settings.";
  } else if (hasEstimates && lastKnownEnd !== null) {
    notice = fi
      ? `Hinnat tiedossa ${dayTime(lastKnownEnd)} asti. Viivoitetut hinnat ovat arvioita.`
      : `Prices are known until ${dayTime(lastKnownEnd)}. After that the price is an estimate.`;
  }

  const toggleChips: Array<{
    id: "solar" | "house" | "soc" | "feedin";
    active: boolean;
    label: string;
    dot: string;
    onToggle: () => void;
  }> = [];
  if (hasSolar) {
    toggleChips.push({
      id: "solar",
      active: showSolar,
      label: fi ? "Aurinko" : "Solar",
      dot: "bg-amber-400",
      onToggle: () => setLayerPrefs((p) => ({ ...p, solar: !p.solar })),
    });
  }
  if (hasHouseData && showPowerBand) {
    toggleChips.push({
      id: "house",
      active: showHouse,
      label: fi ? "Talo" : "House",
      dot: "bg-slate-400",
      onToggle: () => setLayerPrefs((p) => ({ ...p, house: !(p.house ?? hasDynamicHouse) })),
    });
  }
  if (hasAnySoc) {
    toggleChips.push({
      id: "soc",
      active: showSoc,
      label: "SoC",
      dot: "bg-sky-400",
      onToggle: () => setLayerPrefs((p) => ({ ...p, soc: !p.soc })),
    });
  }
  if (hasFeedin) {
    toggleChips.push({
      id: "feedin",
      active: showFeedin,
      label: fi ? "Myynti" : "Export",
      dot: "bg-amber-500",
      onToggle: () => setLayerPrefs((p) => ({ ...p, feedin: !p.feedin })),
    });
  }

  const priceHeight = expanded ? "h-[clamp(10rem,26dvh,23rem)]"
    : compact ? "h-28" : embedded ? "h-36" : "h-36 min-[68rem]:h-[clamp(9rem,24dvh,15rem)]";
  const powerHeight = expanded ? "h-[clamp(9rem,23dvh,20rem)]"
    : compact ? "h-24" : embedded ? "h-28" : "h-28 min-[68rem]:h-[clamp(7rem,20dvh,12rem)]";
  const wrapperClass = embedded || expanded
    ? "space-y-3"
    : compact ? "evcc-card space-y-2 rounded-2xl p-3" : "evcc-card space-y-3 rounded-2xl p-4 sm:p-6";

  const titleText = showPowerBand
    ? mode === "15m"
      ? fi
        ? "Lataus- ja hintasuunnitelma, 24 h (15 min)"
        : "Plan ahead, 24 h (15 min)"
      : fi
        ? "Lataus- ja hintasuunnitelma, 48 h"
        : "Plan ahead, 48 h"
    : mode === "15m"
      ? fi
        ? "Sähkön hinta, 24 h (15 min)"
        : "Electricity price, 24 h (15 min)"
      : fi
        ? "Sähkön hinta, 48 h"
        : "Electricity price, 48 h";

  const expandLabel = expanded
    ? (fi ? "Pienennä kaavio" : "Collapse chart")
    : (fi ? "Suurenna kaavio" : "Expand chart");
  const content = (
    <div className={wrapperClass}>
      <div className={`flex items-center justify-between gap-2 ${expanded ? "sticky top-0 z-10 bg-[var(--evcc-surface)] py-2" : ""}`}>
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h2 className="text-base font-semibold tracking-tight">{titleText}</h2>
          <span className="text-caption text-[var(--evcc-muted)]">
            {fi ? "Osto, sis. siirto ja verot" : "Buy, incl. transfer and tax"}
          </span>
        </div>
        <button
          type="button"
          ref={expanded ? undefined : expandButton}
          aria-label={expandLabel}
          title={expandLabel}
          onClick={() => expanded ? dialog.current?.close() : setReservedHeight(container.current?.offsetHeight ?? 0)}
          className="evcc-inset grid size-10 shrink-0 place-items-center rounded-xl hover:border-emerald-500"
        >
          {expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {toggleChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label={fi ? "Kaavion tasot" : "Chart layers"}>
            {toggleChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                data-layer-toggle={chip.id}
                aria-pressed={chip.active}
                onClick={chip.onToggle}
                className={`inline-flex items-center min-h-9 gap-1.5 rounded-lg border px-2 text-caption font-medium transition ${
                  chip.active
                    ? "border-[var(--evcc-border)] bg-[var(--evcc-surface)] text-[var(--evcc-text)] shadow-xs"
                    : "border-transparent bg-transparent text-[var(--evcc-muted)] opacity-60 hover:opacity-100"
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${chip.dot}`} />
                {chip.label}
              </button>
            ))}
          </div>
        )}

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
              className={`min-h-8 rounded-md px-3 transition ${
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

      {/* Unified slot inspection readout + summary strip */}
      <div className="evcc-inset flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-xl px-3 py-2 text-xs tabular-nums">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            <button type="button" disabled={!prices.tariff || !shown.known}
              aria-expanded={showFees && shown.known} onClick={() => setShowFees(v => !v)}
              className="rounded text-left enabled:cursor-pointer enabled:underline enabled:decoration-dotted enabled:underline-offset-4">
              <strong className="text-base font-semibold">{shown.total.toFixed(1)}</strong>{" "}
              {unit} {prices.tariff && shown.known && (fi ? "· Erittely" : "· Breakdown")}
            </button>
            {!shown.known && <span className="ml-1 text-[var(--evcc-muted)]">≈</span>}
            <span className="ml-2 text-[var(--evcc-muted)]">
              {dayTime(shown.start)}
              {mode === "15m" ? `–${shortTime(shown.end)}` : ""}
              {shown.known && (
                <>
                  {" "}
                  · {prices.price_source === "fixed" ? (fi ? "energia" : "energy") : (fi ? "pörssi" : "spot")} {shown.spot.toFixed(1)} + {shown.fees.toFixed(1)}
                </>
              )}
              {hasFeedin && shown.feedin !== null && (
                <>
                  {" "}
                  · {fi ? "myynti" : "sell"} {shown.feedin.toFixed(1)}
                </>
              )}
            </span>
          </span>

          {shown.plannedKw >= 0.05 && (
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
              <Zap className="size-3" />
              {shown.plannedKw.toFixed(1)} kW
              {shown.plannedSolarKw >= 0.1 && (
                <span className="font-normal text-lime-700 dark:text-lime-300">
                  ({fi ? "aur." : "sun"} {shown.plannedSolarKw.toFixed(1)})
                </span>
              )}
            </span>
          )}

          {showSolar && shown.solarKw >= 0.05 && (
            <span className="inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400">
              <Sun className="size-3" />
              {shown.solarKw.toFixed(1)} kW
            </span>
          )}

          {showHouse && shown.houseKw !== null && (
            <span className="inline-flex items-center gap-1 text-[var(--evcc-muted)]">
              <Home className="size-3" />
              {shown.houseKw.toFixed(1)} kW
            </span>
          )}

          {showSoc && shown.vehicleSoc !== null && (
            <span className="inline-flex items-center gap-1 font-semibold text-sky-600 dark:text-sky-400">
              <BatteryCharging className="size-3.5" />
              {Math.round(shown.vehicleSoc)}%
            </span>
          )}

          {showSoc && shown.batterySoc !== null && (
            <span className="inline-flex items-center gap-1 font-medium text-violet-600 dark:text-violet-400">
              {fi ? "Akku" : "Bat"} {Math.round(shown.batterySoc)}%
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[var(--evcc-muted)]">
          {cheapest && priciest && (
            <span>
              {fi ? "Halvin" : "Cheapest"}{" "}
              <strong className="text-emerald-700 dark:text-emerald-400">
                {cheapest.total.toFixed(1)}
              </strong>{" "}
              {dayTime(cheapest.start)} · {fi ? "Kallein" : "Highest"}{" "}
              <strong className="text-[var(--evcc-text)]">{priciest.total.toFixed(1)}</strong>
            </span>
          )}
          {plannedHorizonKwh >= 0.1 && (
            <span>
              {fi ? "Lataus" : "Plan"}{" "}
              <strong className="text-emerald-700 dark:text-emerald-400">
                {plannedHorizonKwh.toFixed(1)} kWh
              </strong>
              {plannedSolarHorizonKwh >= 0.1 && (
                <span className="ml-1 text-amber-600 dark:text-amber-400">
                  ({plannedSolarHorizonKwh.toFixed(1)} ☀)
                </span>
              )}
            </span>
          )}
          {!embedded && hasSolarTotals && (
            <span>
              ☀ {prices.today_solar_kwh.toFixed(1)}
              {prices.tomorrow_solar_kwh > 0 ? ` / ${prices.tomorrow_solar_kwh.toFixed(1)}` : ""} kWh
            </span>
          )}
        </div>
        {showFees && <PriceBreakdown prices={prices} slot={shown} fi={fi} />}
      </div>

      {/* BAND 1: Electricity Price & Planned Charging Windows */}
      <div className="space-y-7 pt-3">
        <div className="flex gap-2">
          <div className="relative w-9 shrink-0 text-right font-mono text-caption text-[var(--evcc-muted)] tabular-nums">
            {ticks.map((tick) => (
              <span
                key={tick}
                className="absolute right-0 -translate-y-1/2"
                style={{ top: `${100 - ((tick - bottom) / span) * 100}%` }}
              >
                {tick.toFixed(0)}
                {tick === top && <span className="block font-sans text-[11px]">{fi ? "snt" : "c"}</span>}
              </span>
            ))}
          </div>

          <div
            className={`relative flex-1 touch-pan-y select-none ${priceHeight}`}
            role="slider"
            tabIndex={0}
            aria-label={fi ? "Tarkastele hintaa" : "Inspect price"}
            aria-valuemin={0}
            aria-valuemax={bars.length - 1}
            aria-valuenow={index}
            aria-valuetext={`${dayTime(shown.start)}, ${shown.total.toFixed(1)} ${unit}`}
            onKeyDown={(e) => {
              const targets: Record<string, number> = {
                ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1,
                ArrowUp: index + 1, Home: 0, End: bars.length - 1,
              };
              if (!Object.hasOwn(targets, e.key)) return;
              e.preventDefault();
              setPicked(Math.max(0, Math.min(bars.length - 1, targets[e.key])));
            }}
            onPointerDown={scrubFromPointer}
            onPointerMove={(e) => {
              if (e.buttons > 0 || e.pointerType === "mouse") scrubFromPointer(e);
            }}
          >
            {ticks.map((tick) => (
              <div
                key={`g${tick}`}
                className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[var(--evcc-border)]"
                style={{ top: `${100 - ((tick - bottom) / span) * 100}%` }}
              />
            ))}

            {priceBoundaries}
            {/* Midnight vertical dividers */}
            {midnightPcts.map((m) => (
              <div
                key={`m1-${m.ms}`}
                className="pointer-events-none absolute inset-y-0 border-l border-dotted border-[var(--evcc-border)]"
                style={{ left: `${m.pct}%` }}
              />
            ))}

            {bars[currentIndex]?.current && (
              <span className="pointer-events-none absolute inset-y-0 z-10 border-l-2 border-sky-500"
                style={{ left: `${100 * currentIndex / bars.length}%` }}>
                <span className="absolute -top-4 rounded bg-sky-700 px-1 text-[10px] font-semibold text-white">
                  {fi ? "Nyt" : "Now"}
                </span>
              </span>
            )}
            {/* Price bars */}
            <div className={`absolute inset-0 flex ${mode === "15m" ? "gap-px" : "gap-[2px]"}`}>
              {bars.map((bar, k) => {
                const height = Math.max(1.5, (Math.abs(bar.total) / span) * 100);
                const base = bar.total >= 0 ? zero : zero - height;
                const color = bar.current
                  ? "bg-sky-500"
                  : bar.planned
                    ? "bg-emerald-500"
                    : "bg-slate-500/80 dark:bg-slate-500/75";
                return (
                  <button
                    key={bar.start}
                    type="button"
                    data-bar="true"
                    aria-label={`${dayTime(bar.start)} ${bar.total.toFixed(1)} ${unit}${bar.known ? "" : fi ? " (arvio)" : " (estimate)"}`}
                    onMouseEnter={() => setPicked(k)}
                    onFocus={() => setPicked(k)}
                    onClick={() => setPicked(k)}
                    className={`relative h-full flex-1 cursor-pointer ${
                      k === index ? "bg-[var(--evcc-text)]/[0.06]" : ""
                    }`}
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

            {/* Optional sell / export price overlay */}
            {showFeedin && feedinPath && (
              <svg
                viewBox={`0 0 ${SVG_W} ${BAND1_H}`}
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
              >
                <path
                  d={feedinPath}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
            )}

            {/* Departure vertical marker */}
            {departurePct !== null && (
              <div
                className="pointer-events-none absolute inset-y-0 border-l-2 border-dashed border-rose-500"
                style={{ left: `${departurePct}%` }}
              >
                <span
                  className={`absolute top-0.5 rounded bg-rose-500/90 px-1.5 py-0.5 text-[10px] leading-none font-semibold whitespace-nowrap text-white shadow-xs ${
                    departurePct > 78 ? "right-1" : "left-1"
                  }`}
                >
                  {shortTime(departureMs!)}
                  {effectiveTargetSoc ? ` · ${Math.round(effectiveTargetSoc)}%` : ""}
                </span>
              </div>
            )}
          </div>

          {showSocAxis && <div className="w-8 shrink-0" />}
        </div>

        {/* BAND 2: Power Forecast (Solar, Planned EV kW, House) & SoC Trajectory */}
        {showPowerBand && (
          <div className="flex gap-2 pt-1" data-power-band="true">
            {/* Left Y-axis: kW */}
            <div className="relative w-9 shrink-0 text-right font-mono text-caption text-[var(--evcc-muted)] tabular-nums">
              {kwTicks.map((tick) => (
                <span
                  key={tick}
                  className="absolute right-0 -translate-y-1/2"
                  style={{ top: `${(kwToY(tick) / BAND2_H) * 100}%` }}
                >
                  {Number.isInteger(tick) ? tick : tick.toFixed(1)}
                  {tick === maxKw && <span className="block font-sans text-[11px]">kW</span>}
                </span>
              ))}
            </div>

            {/* Power & SoC SVG plot */}
            <div
              className={`relative flex-1 touch-pan-y select-none rounded-lg ${powerHeight}`}
              role="img"
              aria-label={
                fi
                  ? "Tehoennuste: aurinkotuotto, suunniteltu lataus ja varaustaso"
                  : "Power forecast: solar prediction, planned charging, and battery state of charge"
              }
              onPointerDown={scrubFromPointer}
              onPointerMove={(e) => {
                if (e.buttons > 0 || e.pointerType === "mouse") scrubFromPointer(e);
              }}
            >
              {/* Horizontal gridlines */}
              {kwTicks.map((tick) => (
                <div
                  key={`pgrid-${tick}`}
                  className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[var(--evcc-border)]"
                  style={{ top: `${(kwToY(tick) / BAND2_H) * 100}%` }}
                />
              ))}

              {priceBoundaries}
              {/* Midnight vertical dividers */}
              {midnightPcts.map((m) => (
                <div
                  key={`m2-${m.ms}`}
                  className="pointer-events-none absolute inset-y-0 border-l border-dotted border-[var(--evcc-border)]"
                  style={{ left: `${m.pct}%` }}
                />
              ))}

              {/* Active scrub highlight */}
              <div
                className="pointer-events-none absolute inset-y-0 border-l border-[var(--evcc-text)]/35"
                style={{ left: `${activeX}%` }}
              />

              <svg
                viewBox={`0 0 ${SVG_W} ${BAND2_H}`}
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
              >
                <defs>
                  <linearGradient id={solarGradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.34" />
                    <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.03" />
                  </linearGradient>
                </defs>

                {/* Solar prediction filled area + stroke */}
                {showSolar && solarPoints.length > 0 && (
                  <g data-series="solar">
                    <path d={areaPath(solarPoints, kwToY(0))} fill={`url(#${solarGradientId})`} />
                    <path
                      d={polylinePath(solarPoints)}
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth="1.75"
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                )}

                {/* Planned EV charging power blocks (solar-covered bottom + grid-covered top) */}
                {hasPlannedPower && (
                  <g data-series="planned-power">
                    {bars.map((bar, k) => {
                      if (bar.plannedKw < 0.05) return null;
                      const slotW = SVG_W / bars.length;
                      const gap = mode === "15m" ? 1 : 2.5;
                      const x = k * slotW + gap / 2;
                      const w = Math.max(1.5, slotW - gap);
                      const baseY = kwToY(0);
                      const totalTopY = kwToY(bar.plannedKw);
                      const solarTopY = kwToY(bar.plannedSolarKw);
                      const active = k === index;
                      return (
                        <g key={`pw-${bar.start}`}>
                          {bar.plannedGridKw >= 0.05 && (
                            <rect
                              x={x}
                              y={totalTopY}
                              width={w}
                              height={Math.max(1, solarTopY - totalTopY)}
                              fill="#10b981"
                              fillOpacity={active ? 0.92 : 0.68}
                            />
                          )}
                          {bar.plannedSolarKw >= 0.05 && (
                            <rect
                              x={x}
                              y={solarTopY}
                              width={w}
                              height={Math.max(1, baseY - solarTopY)}
                              fill="#84cc16"
                              fillOpacity={active ? 0.95 : 0.78}
                            />
                          )}
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* House baseload dashed curve */}
                {showHouse && housePath && (
                  <path
                    data-series="house"
                    d={housePath}
                    fill="none"
                    stroke="#94a3b8"
                    strokeWidth="1.35"
                    strokeDasharray="4 3"
                    vectorEffect="non-scaling-stroke"
                  />
                )}

                {/* Target SoC reference line */}
                {showSoc && hasVehicleSoc && effectiveTargetSoc !== null && (
                  <line
                    x1={0}
                    x2={SVG_W}
                    y1={socToY(effectiveTargetSoc)}
                    y2={socToY(effectiveTargetSoc)}
                    stroke="#0ea5e9"
                    strokeOpacity="0.35"
                    strokeWidth="1"
                    strokeDasharray="3 4"
                    vectorEffect="non-scaling-stroke"
                  />
                )}

                {/* Home battery SoC curve */}
                {showSoc && batterySocPath && (
                  <path
                    data-series="battery-soc"
                    d={batterySocPath}
                    fill="none"
                    stroke="#a855f7"
                    strokeWidth="1.5"
                    strokeDasharray="5 3"
                    vectorEffect="non-scaling-stroke"
                  />
                )}

                {/* Vehicle SoC curve */}
                {showSoc && vehicleSocPath && (
                  <path
                    data-series="vehicle-soc"
                    d={vehicleSocPath}
                    fill="none"
                    stroke="#0ea5e9"
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </svg>

              {/* Active EV SoC dot (HTML circle so it never stretches with viewBox aspect ratio) */}
              {showSoc && shown.vehicleSoc !== null && (
                <span
                  className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--evcc-surface)] bg-sky-500 shadow-xs"
                  style={{
                    left: `${activeX}%`,
                    top: `${(socToY(shown.vehicleSoc) / BAND2_H) * 100}%`,
                  }}
                />
              )}

              {/* Departure line continues cleanly through Band 2 */}
              {departurePct !== null && (
                <div
                  className="pointer-events-none absolute inset-y-0 border-l-2 border-dashed border-rose-500"
                  style={{ left: `${departurePct}%` }}
                />
              )}
            </div>

            {/* Right Y-axis: SoC % */}
            {showSocAxis && (
              <div className="relative w-8 shrink-0 text-left font-mono text-caption text-sky-600/90 tabular-nums dark:text-sky-400/90">
                {[100, 50, 0].map((pct) => (
                  <span
                    key={pct}
                    className="absolute left-0 -translate-y-1/2"
                    style={{ top: `${(socToY(pct) / BAND2_H) * 100}%` }}
                  >
                    {pct}%
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Shared X-axis labels */}
      <div className="flex gap-2">
        <div className="w-9 shrink-0" />
        <div className="relative h-4 flex-1 font-mono text-caption text-[var(--evcc-muted)] tabular-nums">
          {bars.map((bar, k) => {
            const { hour, minute } = localParts(bar.start, tz);
            const step = mode === "15m" ? 3 : 6;
            if (minute !== 0 || hour % step !== 0) return null;
            return (
              <span
                key={bar.start}
                className={`absolute -translate-x-1/2 whitespace-nowrap ${hour % (step * 2) === 0 ? "" : "max-[480px]:hidden"}`}
                style={{ left: `${((k + 0.5) / bars.length) * 100}%` }}
              >
                {hour === 0 ? stamp(bar.start, { weekday: "short" }) : String(hour).padStart(2, "0")}
              </span>
            );
          })}
        </div>
        {showSocAxis && <div className="w-8 shrink-0" />}
      </div>

      {/* Unified Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-[var(--evcc-muted)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-emerald-500" />
          {fi ? "Suunniteltu lataus" : "Planned charging"}
        </span>
        {hasPlannedSolar && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm bg-lime-500" />
            {fi ? "Aurinkolataus" : "Solar charging"}
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-sky-500" />
          {fi ? "Nyt" : "Now"}
        </span>
        {showSolar && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            {fi ? "Aurinkoennuste" : "Solar forecast"}
          </span>
        )}
        {showHouse && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 border-t border-dashed border-slate-400" />
            {fi ? "Talon kulutus" : "House load"}
          </span>
        )}
        {showSoc && hasVehicleSoc && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 rounded bg-sky-500" />
            {fi ? "Auton SoC" : "EV SoC"}
          </span>
        )}
        {showSoc && hasBatterySoc && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 border-t-2 border-dashed border-violet-500" />
            {fi ? "Kotiakku" : "Home battery"}
          </span>
        )}
        {showFeedin && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 border-t border-dashed border-amber-500" />
            {fi ? "Myyntihinta" : "Export price"}
          </span>
        )}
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
    </div>
  );

  return (
    <section ref={container} data-plan-ahead="true" style={{ height: reservedHeight ?? undefined }}>
      {expanded ? (
        <dialog
          ref={dialog}
          aria-label={titleText}
          onClose={() => setReservedHeight(null)}
          className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto overscroll-contain bg-[var(--evcc-surface)] px-3 pb-6 text-[var(--evcc-text)] sm:px-7"
        >
          {content}
        </dialog>
      ) : content}
    </section>
  );
}
