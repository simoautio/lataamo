import { useMemo, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useI18n } from "../i18n/I18nContext";
import { describeEvent } from "../i18n/events";
import { formatChargerStatus, formatTime } from "../i18n/formatReason";
import type { ControlEventRecord, SessionPoint, SessionSample, SessionSummary } from "../types/api";

const QUARTER_MS = 900_000;
const MARGIN_MS = 1_800_000;
const ACTIVE_W = 500; // Real charging starts above 1.3 kW. Residual energy after a pause is not charging.
const W = 1000;
const H = 100;

type Step = { from: number; to: number; value: number };

/** Sessions recorded before power history existed still have energy per interval. */
export function pointsFromSamples(samples: SessionSample[]): SessionPoint[] {
  return samples.filter((s) => s.interval_s > 0).map((s) => ({
    timestamp: s.timestamp, interval_s: s.interval_s, power_w: (s.ev_kwh_delta * 3_600_000) / s.interval_s,
    requested_w: null, target_a: s.offered_current_a, offered_a: null, measured_a: null, soc_pct: null,
    house_w: null, grid_w: null, solar_w: null, phase_peak_a: null, price_c_kwh: s.total_price_c_kwh,
    status: "", state: "", reason: "",
  }));
}

/** Split into continuous runs, so a restart shows as a gap instead of an invented line. */
function runs(steps: Step[]): Step[][] {
  const result: Step[][] = [];
  for (const step of steps) {
    const last = result.at(-1);
    if (last && step.from - last.at(-1)!.to < 2000) last.push(step);
    else result.push([step]);
  }
  return result;
}

function niceCeil(value: number): number {
  const step = value <= 4 ? 1 : value <= 12 ? 2 : value <= 30 ? 5 : 10;
  return Math.max(step, Math.ceil(value / step) * step);
}

export function SessionCharts({ session, points: recorded, samples, events, timeZone }: {
  session: SessionSummary;
  points: SessionPoint[];
  samples: SessionSample[];
  events: ControlEventRecord[];
  timeZone?: string;
}) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const [picked, setPicked] = useState<number | null>(null);
  const points = useMemo(() => (recorded.length ? recorded : pointsFromSamples(samples)), [recorded, samples]);

  if (!points.length) {
    return (
      <p className="evcc-inset rounded-xl p-3.5 py-6 text-center text-xs text-[var(--evcc-muted)]">
        {fi ? "Tästä latauksesta ei ole tallennettu tehohistoriaa." : "No power history was recorded for this session."}
      </p>
    );
  }

  const end = (p: SessionPoint) => Date.parse(p.timestamp);
  const series = (value: (p: SessionPoint) => number | null) => points.flatMap((p) => {
    const v = value(p);
    return v === null || p.interval_s <= 0 ? [] : [{ from: end(p) - p.interval_s * 1000, to: end(p), value: v }];
  });
  const power = series((p) => p.power_w / 1000);
  const requested = series((p) => (p.requested_w === null ? null : p.requested_w / 1000));
  const house = series((p) => (p.house_w === null ? null : Math.max(0, p.house_w) / 1000));
  // Use the session's own accounting for the solar share instead of the panels' total output.
  const solar = session.solar_kwh < 0.05 ? [] : samples.filter((s) => s.interval_s > 0).map((s) => ({
    from: Date.parse(s.timestamp) - s.interval_s * 1000, to: Date.parse(s.timestamp),
    value: (s.solar_kwh_delta * 3600) / s.interval_s,
  }));

  const departures = events.filter((e) => e.event_type === "departure_met" || e.event_type === "departure_missed");
  const charging = power.filter((s) => s.value * 1000 > ACTIVE_W);
  // Long idle stretches before and after charging would squeeze the curves. The events cover them.
  const marks = [...charging.flatMap((s) => [s.from, s.to]), ...departures.map((e) => Date.parse(e.timestamp))];
  const first = Math.min(end(points[0]) - points[0].interval_s * 1000, Date.parse(session.started_at));
  const last = end(points[points.length - 1]);
  const from = charging.length ? Math.max(first, Math.min(...marks) - MARGIN_MS) : first;
  const to = Math.max(from + 60_000, charging.length ? Math.min(last, Math.max(...marks) + MARGIN_MS) : last);
  const x = (ms: number) => (W * (Math.min(to, Math.max(from, ms)) - from)) / (to - from);
  const visible = (steps: Step[]) => steps.filter((s) => s.to > from && s.from < to);

  const seconds = charging.reduce((sum, s) => sum + (s.to - s.from) / 1000, 0);
  const average = charging.reduce((sum, s) => sum + (s.value * (s.to - s.from)) / 1000, 0) / (seconds || 1);
  const peak = Math.max(0, ...charging.map((s) => s.value));
  const maxKw = niceCeil(Math.max(1, ...[power, requested, house, solar].flatMap((s) => visible(s).map((v) => v.value))));

  const line = (steps: Step[], y: (v: number) => number) => runs(visible(steps)).map((run) =>
    run.map((s, i) => `${i ? "L" : "M"}${x(s.from).toFixed(1)},${y(s.value).toFixed(1)}L${x(s.to).toFixed(1)},${y(s.value).toFixed(1)}`)
      .join("")).join("");
  const area = (steps: Step[], y: (v: number) => number) => runs(visible(steps)).map((run) =>
    `M${x(run[0].from).toFixed(1)},${y(0)}${line(run, y).replace(/^M/, "L")}L${x(run.at(-1)!.to).toFixed(1)},${y(0)}Z`).join("");
  const kwY = (kw: number) => H - (H * kw) / maxKw;

  // Mark the measured slow periods. An open one continues to the last reading.
  const reduced = events.flatMap((e) => {
    if (typeof e.metadata.since !== "string") return [];
    if (e.event_type === "power_restored") return [[Date.parse(e.metadata.since), Date.parse(e.timestamp)]];
    const open = e.event_type === "power_reduced" && !events.some(
      (o) => o.event_type === "power_restored" && o.metadata.since === e.metadata.since);
    return open ? [[Date.parse(e.metadata.since), last]] : [];
  }).filter(([a, b]) => b > from && a < to);

  const soc = points.filter((p) => p.soc_pct !== null && end(p) >= from && end(p) <= to);
  const targets = events.filter((e) => e.metadata.target_type === "soc" && typeof e.metadata.target === "number");
  const target = targets.length ? Number(targets[targets.length - 1].metadata.target) : null;

  const quarters = new Map<number, { price: number; charging: boolean }>();
  for (const p of points) {
    if (p.price_c_kwh === null) continue;
    const slot = Math.floor((end(p) - (p.interval_s * 1000) / 2) / QUARTER_MS) * QUARTER_MS;
    if (slot + QUARTER_MS <= from || slot >= to) continue;
    const found = quarters.get(slot);
    quarters.set(slot, { price: p.price_c_kwh, charging: found?.charging || p.power_w > ACTIVE_W });
  }
  const prices = [...quarters];
  const topPrice = niceCeil(Math.max(1, ...prices.map(([, q]) => q.price)));
  const lowPrice = Math.min(0, ...prices.map(([, q]) => q.price));
  const priceY = (c: number) => (H * (topPrice - c)) / (topPrice - lowPrice);

  const stamp = (ms: number, options: Intl.DateTimeFormatOptions = {}) => formatTime(ms, locale, timeZone, {
    hour: "2-digit", minute: "2-digit", hourCycle: "h23", ...options,
  });
  const n = (value: number, digits = 1) =>
    value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const minutes = Math.round(seconds / 60);
  const chargeTime = minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;

  const span = (to - from) / 3_600_000;
  const every = [0.25, 0.5, 1, 2, 3, 6, 12, 24].find((h) => span / h <= 7) ?? 48;
  const ticks: number[] = [];
  for (let t = Math.ceil(from / QUARTER_MS) * QUARTER_MS; t <= to; t += QUARTER_MS) {
    const [hour, minute] = formatTime(t, "en-GB", timeZone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .split(":").map(Number);
    if ((hour + minute / 60) % Math.min(every, 24) === 0 && x(t) > 15 && x(t) < W - 15) ticks.push(t);
  }

  const inRange = points.map((p, i) => ({ p, i })).filter(({ p }) => end(p) > from && end(p) - p.interval_s * 1000 < to);
  const shown = picked === null ? null : points[Math.min(picked, points.length - 1)];
  const scrub = (e: PointerEvent<HTMLDivElement>) => {
    if (e.type === "pointermove" && e.pointerType !== "mouse" && !e.buttons) return;
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    const at = from + ((e.clientX - box.left) / box.width) * (to - from);
    setPicked((inRange.find(({ p }) => end(p) >= at) ?? inRange.at(-1))?.i ?? null);
  };
  const step = (e: KeyboardEvent) => {
    const min = inRange[0].i, max = inRange.at(-1)!.i, now = picked ?? min;
    const next = { ArrowLeft: now - 1, ArrowDown: now - 1, ArrowRight: now + 1, ArrowUp: now + 1, Home: min, End: max }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setPicked(Math.max(min, Math.min(max, next)));
  };
  const readout = shown && [
    stamp(end(shown), { weekday: "short" }),
    `${n(shown.power_w / 1000)} kW`,
    ...(shown.requested_w ? [`${fi ? "pyydetty" : "requested"} ${n(shown.requested_w / 1000)} kW (${shown.target_a} A)`] : []),
    ...(shown.offered_a !== null ? [`${fi ? "laturi tarjosi" : "charger offered"} ${n(shown.offered_a)} A`] : []),
    ...(shown.measured_a !== null ? [`${fi ? "auto otti" : "car drew"} ${n(shown.measured_a)} A`] : []),
    ...(shown.soc_pct !== null ? [`${fi ? "akku" : "battery"} ${n(shown.soc_pct, 0)} %`] : []),
    ...(shown.house_w !== null ? [`${fi ? "talon muu kulutus" : "other house load"} ${n(shown.house_w / 1000)} kW`] : []),
    ...(shown.phase_peak_a !== null ? [`${fi ? "kuormitetuin vaihe" : "busiest phase"} ${n(shown.phase_peak_a, 0)} A`] : []),
    ...(shown.price_c_kwh !== null ? [`${n(shown.price_c_kwh)} ${fi ? "snt/kWh" : "c/kWh"}`] : []),
    ...(shown.status ? [formatChargerStatus(shown.status, lang)] : []),
  ].join(" · ");

  const band = (name: string, title: string, unit: string, labels: number[], y: (v: number) => number, height: string,
    svg: ReactNode, legend: ReactNode) => (
    <figure className="space-y-1.5" data-chart={name}>
      <figcaption className="text-xs font-semibold">
        {title} <span className="font-normal text-[var(--evcc-muted)]">{unit}</span>
      </figcaption>
      <div className="flex gap-2">
        <div className="relative w-7 shrink-0 text-right font-mono text-caption text-[var(--evcc-muted)] tabular-nums">
          {labels.map((v) => (
            <span key={v} className="absolute right-0 -translate-y-1/2" style={{ top: `${y(v)}%` }}>
              {Number.isInteger(v) ? v : v.toFixed(1)}
            </span>
          ))}
        </div>
        <div
          className={`relative flex-1 cursor-crosshair touch-pan-y select-none ${height}`}
          onPointerDown={scrub} onPointerMove={scrub}
          onPointerLeave={(e) => e.pointerType === "mouse" && setPicked(null)}
          {...(name === "power" ? {
            role: "slider", tabIndex: 0, onKeyDown: step, "aria-valuemin": 0, "aria-valuemax": points.length - 1,
            "aria-valuenow": picked ?? 0, "aria-valuetext": readout ?? "",
            "aria-label": fi ? "Tarkastele latauksen kulkua" : "Inspect the charge",
          } : { role: "img", "aria-label": title })}
        >
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
            {labels.map((v) => (
              <line key={v} x2={W} y1={y(v)} y2={y(v)} stroke="var(--evcc-border)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
            ))}
            {reduced.map(([a, b]) => (
              <rect key={a} data-reduced="true" x={x(a)} width={Math.max(2, x(b) - x(a))} height={H} className="fill-amber-500/20" />
            ))}
            {svg}
            {departures.map((e) => (
              <line key={e.id} x1={x(Date.parse(e.timestamp))} x2={x(Date.parse(e.timestamp))} y2={H} data-departure="true"
                className="stroke-rose-500" strokeWidth="2" strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />
            ))}
            {shown && (
              <line x1={x(end(shown))} x2={x(end(shown))} y2={H} stroke="currentColor" strokeOpacity="0.45" vectorEffect="non-scaling-stroke" />
            )}
          </svg>
        </div>
      </div>
      <div className="flex gap-2">
        <div className="w-7 shrink-0" />
        <div className="relative h-4 flex-1 font-mono text-caption text-[var(--evcc-muted)] tabular-nums">
          {ticks.map((t) => {
            const label = stamp(t);
            return (
              <span key={t} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${x(t) / 10}%` }}>
                {/^(00|24).00$/.test(label) ? stamp(t, { weekday: "short", hour: undefined, minute: undefined }) : label}
              </span>
            );
          })}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-[var(--evcc-muted)]" data-legend={name}>{legend}</div>
    </figure>
  );
  const key = (mark: string, text: string) => (
    <span key={text} className="inline-flex items-center gap-1.5"><span className={mark} />{text}</span>
  );
  const box = "h-2 w-2 rounded-sm";
  const common = [
    ...(reduced.length ? [key(`${box} bg-amber-500/40`, fi ? "Teho rajoittunut" : "Power reduced")] : []),
    ...(departures.length ? [key("h-2.5 border-l-2 border-dashed border-rose-500", fi ? "Lähtöaika" : "Departure")] : []),
  ];

  return (
    <section className="evcc-inset space-y-4 rounded-xl p-3.5" data-session-charts="true">
      <div className="space-y-1 text-xs tabular-nums">
        {seconds > 0 && (
          <p className="flex flex-wrap gap-x-4 gap-y-0.5">
            <span>{fi ? "Keskiteho" : "Average"} <strong>{n(average)} kW</strong></span>
            <span>{fi ? "Huippu" : "Peak"} <strong>{n(peak)} kW</strong></span>
            <span>{fi ? "Latausaika" : "Charging time"} <strong>{chargeTime}</strong></span>
          </p>
        )}
        <p className="min-h-12 text-[var(--evcc-muted)] sm:min-h-8" aria-live="off">
          {readout ?? (fi ? "Näet hetken tarkat arvot, kun osoitat tai kosketat kuvaajaa." : "Point at or touch a chart to see the exact values.")}
        </p>
      </div>

      {band("power", fi ? "Latausteho" : "Charging power", "kW", [maxKw, maxKw / 2, 0], kwY, "h-36", <>
        <path d={area(power, kwY)} className="fill-emerald-500/30" />
        {solar.length > 0 && <path d={area(solar, kwY)} data-series="solar" className="fill-lime-500/70" />}
        {house.length > 0 && <path d={line(house, kwY)} data-series="house" fill="none" className="stroke-violet-500" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
        {requested.length > 0 && <path d={line(requested, kwY)} data-series="requested" fill="none" stroke="currentColor" strokeOpacity="0.6" strokeWidth="1.5" strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />}
        <path d={line(power, kwY)} data-series="power" fill="none" className="stroke-emerald-500" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </>, <>
        {key(`${box} bg-emerald-500`, fi ? "Toteutunut" : "Measured")}
        {requested.length > 0 && key("w-5 border-t-2 border-dashed border-current", fi ? "Pyydetty" : "Requested")}
        {solar.length > 0 && key(`${box} bg-lime-500`, fi ? "Aurinkosähköä" : "From solar")}
        {house.length > 0 && key("h-0.5 w-3 bg-violet-500", fi ? "Talon muu kulutus" : "Other house load")}
        {common}
      </>)}

      {soc.length > 1 && band("battery", fi ? "Auton akku" : "Car battery", "%", [100, 50, 0], (v) => H - v, "h-24", <>
        {target !== null && <line x2={W} y1={H - target} y2={H - target} data-series="target" className="stroke-emerald-600" strokeWidth="1.5" strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />}
        <polyline points={soc.map((p) => `${x(end(p)).toFixed(1)},${(H - p.soc_pct!).toFixed(1)}`).join(" ")} data-series="battery"
          fill="none" className="stroke-sky-500" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </>, <>
        {key("h-0.5 w-3 bg-sky-500", fi ? "Akun varaus" : "Battery level")}
        {target !== null && key("w-5 border-t-2 border-dashed border-emerald-600", `${fi ? "Tavoite" : "Target"} ${n(target, 0)} %`)}
        {common}
      </>)}

      {prices.length > 0 && band("price", fi ? "Sähkön hinta" : "Electricity price", fi ? "snt/kWh" : "c/kWh",
        [topPrice, topPrice / 2, ...(lowPrice < 0 ? [lowPrice] : []), 0], priceY, "h-24", <>
          {prices.map(([slot, q]) => {
            const left = x(slot), right = x(slot + QUARTER_MS);
            return <rect key={slot} data-price={q.charging ? "charging" : "idle"} x={left} width={Math.max(1, (right - left) * 0.9)}
              y={Math.min(priceY(0), priceY(q.price))} height={Math.max(1, Math.abs(priceY(0) - priceY(q.price)))}
              className={q.charging ? "fill-emerald-500" : "fill-indigo-500"} />;
          })}
        </>, <>
          {key(`${box} bg-emerald-500`, fi ? "Auto latasi" : "Car was charging")}
          {prices.some(([, q]) => !q.charging) && key(`${box} bg-indigo-500`, fi ? "Ei ladattu" : "Not charging")}
          {common}
        </>)}
    </section>
  );
}

/** What happened during the charge, in order. State changes are already visible in the curves. */
export function SessionEvents({ events, timeZone }: { events: ControlEventRecord[]; timeZone?: string }) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const rows = events.flatMap((event) => {
    // Small moves of the planned quarters are routine. The diagnostics report still lists them.
    const changed = event.metadata.changed;
    if (Array.isArray(changed) && changed.every((c) => c === "schedule")) return [];
    const text = describeEvent(event, fi, locale, timeZone);
    return text ? [{ event, ...text }] : [];
  });
  if (!rows.length) return null;
  const dot = { good: "bg-emerald-500", bad: "bg-amber-500", info: "bg-slate-400" };
  return (
    <section className="evcc-inset rounded-xl p-3.5 text-xs">
      <h3 className="mb-2 font-semibold">{fi ? "Latauksen tapahtumat" : "What happened"}</h3>
      <ol className="max-h-72 space-y-2 overflow-y-auto pr-1">
        {rows.map(({ event, label, text, tone }) => (
          <li key={event.id} className="flex gap-2.5">
            <time className="w-16 shrink-0 font-mono text-caption text-[var(--evcc-muted)] tabular-nums" dateTime={event.timestamp}>
              {formatTime(event.timestamp, locale, timeZone, { weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}
            </time>
            <span className={`mt-1 size-2 shrink-0 rounded-full ${dot[tone]}`} />
            <span className="min-w-0 break-words"><strong>{label}</strong>{text && <> · {text}</>}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
