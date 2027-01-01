import { formatTime } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import type { ChargePlan } from "../types/api";
import { kwh } from "../i18n/format";

type NoticeProps = { plan: ChargePlan; smart: boolean; shadow: boolean };

export function PlanNotices({ plan, smart, shadow }: NoticeProps) {
  const fi = useI18n().lang === "fi";
  return (
    <>
      {(shadow || !smart) && (
        <p className="text-sky-700 dark:text-sky-300">
          {shadow
            ? fi ? "Vain seuranta · laitteita ei ohjata" : "Monitoring only · nothing is controlled"
            : fi ? "Esikatselu · Valitse Älykäs-tila" : "Preview only · Select Smart to use this plan"}
        </p>
      )}
      {plan.deadline_warning && (
        <p className="font-medium text-amber-700 dark:text-amber-300">
          {plan.shortfall_kwh > 0
            ? (fi ? "Tavoitteesta puuttuu " : "Short of target by ") + kwh(plan.shortfall_kwh, fi, 2)
            : fi && plan.departure_at ? "Varaustieto puuttuu. Valitse kWh." : plan.message}
        </p>
      )}
    </>
  );
}

export function ChargingTimeline({ plan, timeZone, smart, shadow, showNotices = true }: NoticeProps & {
  timeZone?: string;
  showNotices?: boolean;
}) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const now = Date.parse(plan.generated_at);
  const departure = Date.parse(plan.departure_at ?? "");
  const finish = plan.estimated_finish_at ? Date.parse(plan.estimated_finish_at) : departure;
  const stamp = (ms: number) => formatTime(ms, locale, timeZone, {
    weekday: "short", hour: "2-digit", minute: "2-digit",
  });
  const windows: { start: number; end: number; kwh: number }[] = [];
  const slots = Object.entries(plan.energy_by_slot).sort(([a], [b]) => Date.parse(a) - Date.parse(b));
  for (const [timestamp, kwh] of slots) {
    const start = Date.parse(timestamp);
    const end = Math.min(start + 15 * 60_000, departure, finish);
    const last = windows.at(-1);
    if (last?.end === start) {
      last.end = end;
      last.kwh += kwh;
    } else {
      windows.push({ start: Math.max(now, start), end, kwh });
    }
  }

  return (
    <section className="space-y-3 text-xs tabular-nums">
      <h3 className="text-sm font-semibold">{fi ? "Latausajat" : "Charging schedule"}</h3>
      {showNotices && <PlanNotices plan={plan} smart={smart} shadow={shadow} />}
      {windows.length > 0 ? (
        <>
          <div>
            <div aria-hidden="true" className="relative h-3 overflow-hidden rounded-full bg-slate-400/25">
              {windows.map(({ start, end }) => (
                <div key={start} className="absolute h-full min-w-px bg-emerald-500" style={{
                  left: ((start - now) / (departure - now)) * 100 + "%",
                  width: ((end - start) / (departure - now)) * 100 + "%",
                }} />
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[var(--evcc-muted)]">
              <span>{fi ? "Nyt" : "Now"}</span>
              <span>{fi ? "Lähtö" : "Departure"} · {stamp(departure)}</span>
            </div>
          </div>
          <ul className="max-h-40 space-y-2 overflow-auto">
            {windows.map(({ start, end, kwh: energy }) => (
              <li key={start} className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-medium">
                  <span className="mr-2 inline-block size-2 rounded-full bg-emerald-500" />
                  {start === now ? fi ? "Nyt" : "Now" : stamp(start)} – {stamp(end)}
                </span>
                <span>{kwh(energy, fi)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : !plan.deadline_warning && (
        <p>{fi ? "Tavoite saavutettu" : "Target reached"}</p>
      )}
    </section>
  );
}
