import { useEffect, useState } from "react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import { formatTime } from "../i18n/formatReason";
import type { SessionSample, SessionSummary } from "../types/api";
import { kwh } from "../i18n/format";

type Props = {
  session: SessionSummary;
  timeZone?: string;
  samples?: SessionSample[];
  now?: string;
};

export function PlanProgress({ session, timeZone, samples, now }: Props) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const [history, setHistory] = useState<SessionSample[] | null>(null);
  const hasForecast = Boolean(session.forecast?.length);
  useEffect(() => {
    if (samples || !hasForecast) return;
    let active = true;
    setHistory(null);
    async function update() {
      try {
        const rows = await api.getSessionSamples(session.id);
        if (active) setHistory(rows);
      } catch {
        // Keep the last measured series until the next refresh.
      }
    }
    void update();
    const timer = window.setInterval(update, 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, [samples, session.id, hasForecast]);

  const rows = samples ?? history;
  if (!session.forecast?.length || !rows) return null;
  const planned = session.forecast.map(([t, kwh]) => [Date.parse(t), kwh]);
  const start = Date.parse(session.started_at);
  const until = Date.parse(session.ended_at ?? now ?? rows.at(-1)?.timestamp ?? session.started_at);
  const end = Math.max(planned.at(-1)![0], until, start + 1000);
  let expected = 0;
  for (let i = 1; i < planned.length; i++) {
    const [a, from] = planned[i - 1];
    const [b, to] = planned[i];
    if (until <= a) break;
    expected = until >= b ? to : from + (to - from) * (until - a) / (b - a);
  }
  const difference = session.total_kwh - expected;
  const peak = Math.max(planned.at(-1)![1], session.total_kwh, 0.1);
  let sum = 0;
  const actual = [[start, 0], ...rows.map(r => [Date.parse(r.timestamp), sum += r.ev_kwh_delta])];
  // Include unflushed energy in the live endpoint without extrapolating future delivery.
  actual.push([until, session.total_kwh]);
  const points = (values: number[][]) => values.map(([t, kwh]) =>
    [400 * (t - start) / (end - start), 100 - 100 * kwh / peak].join(",")).join(" ");
  const stamp = (ms: number) => formatTime(new Date(ms).toISOString(), locale, timeZone, {
    weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const title = fi ? "Ladattu energia ja alkuperäinen suunnitelma" : "Delivered energy and initial plan";
  return (
    <figure className="space-y-1 text-xs tabular-nums">
      <figcaption className="flex flex-wrap justify-between gap-2 font-semibold">
        <span className="text-emerald-700 dark:text-emerald-300">{fi ? "Ladattu" : "Delivered"} {kwh(session.total_kwh, fi, 2)}</span>
        <span className="text-sky-700 dark:text-sky-300">{fi ? "Alkuperäinen suunnitelma" : "Initial plan"} {kwh(planned.at(-1)![1], fi, 2)}</span>
      </figcaption>
      <p className="text-[var(--evcc-muted)]">
        {fi ? "Suunnitelman mukaan tähän mennessä" : "Planned by this time"} {kwh(expected, fi, 2)}
        {" · "}{fi ? "Ero" : "Difference"} {difference > 0.005 ? "+" : ""}{kwh(difference, fi, 2)}
      </p>
      <svg role="img" aria-label={title} viewBox="0 -3 400 106" preserveAspectRatio="none" className="h-28 w-full">
        {[0, 25, 50, 75, 100].map(y => <line key={y} x2="400" y1={y} y2={y} stroke="var(--evcc-border)" />)}
        <polyline stroke="currentColor" className="text-sky-500" strokeWidth="2" fill="none"
          strokeDasharray="5 3" points={points(planned)} vectorEffect="non-scaling-stroke" />
        <polyline stroke="currentColor" className="text-emerald-500" strokeWidth="3" fill="none"
          points={points(actual)} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex justify-between text-[var(--evcc-muted)]"><span>{stamp(start)}</span><span>{stamp(end)}</span></div>
    </figure>
  );
}
