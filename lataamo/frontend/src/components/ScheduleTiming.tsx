import { ChevronDown } from "lucide-react";
import { formatTime } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import type { ChargePlan, CurrentEstimate } from "../types/api";

type TimingProps = { plan: ChargePlan; timeZone?: string };

type PowerProps = {
  plan?: ChargePlan;
  estimate?: CurrentEstimate | null;
  timeZone?: string;
};

export function PlanningPower({ plan, estimate, timeZone }: PowerProps) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const number = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 2 });
  const power = plan?.configured_power_kw;
  const manual = plan?.power_source === "manual";
  const learnedAmps = plan?.learned_current_a;
  const range = plan?.power_range_kw;
  const rate = (kw: number, amps: number) => (
    <strong className="whitespace-nowrap text-[var(--evcc-text)]">{number(kw)} kW · {number(amps)} A</strong>
  );
  const summary = (
    <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
      {power != null && learnedAmps == null && (
        <>
          <span>{manual ? (fi ? "Asetettu suunnitteluteho" : "Manual planning power")
            : (fi ? "Suunnitteluteho" : "Planning power")}</span>
          <strong className="text-[var(--evcc-text)]">{number(power)} kW</strong>
          {!manual && <span>({fi ? "laskennallinen" : "calculated"})</span>}
        </>
      )}
      {learnedAmps != null && power != null ? (
        <>{fi ? "Arvioitu maksimiteho" : "Estimated maximum power"} {rate(power, learnedAmps)}</>
      ) : estimate && (
        <span className="inline-flex flex-wrap items-baseline gap-x-1.5">
          {estimate.peak_kw != null && estimate.peak_a != null
            ? <>{fi ? "Arvioitu maksimiteho" : "Estimated maximum power"} {rate(estimate.peak_kw, estimate.peak_a)}</>
            : <>{fi ? "Opitaan maksimitehoa" : "Learning peak power"} · {estimate.history.length}/4</>}
        </span>
      )}
    </span>
  );
  const limits = range && (
    <span>{fi ? "Virtarajoilla" : "At configured limits"} {range.map(number).join("–")} kW</span>
  );
  if (!estimate) {
    return power == null ? null : (
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--evcc-muted)]">{summary}{limits}</p>
    );
  }
  return (
    <details className="group text-xs tabular-nums text-[var(--evcc-muted)]">
      <summary className="flex min-h-8 cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
        {summary}
        <ChevronDown className="size-4 shrink-0 transition group-open:rotate-180" />
      </summary>
      <div className="mt-1 space-y-2 border-t border-[var(--evcc-border)] pt-3">
        <div className="flex flex-wrap items-baseline justify-between gap-1">
          <strong className="text-[var(--evcc-text)]">{fi ? "Mittaushistoria" : "Measurement history"} · {estimate.phases} × {estimate.limit_a} A</strong>
          {limits}
        </div>
        <p className="leading-relaxed">{fi
          ? "Arvio perustuu vähintään kahdessa vartissa saavutettuun tasoon. Mukana on enintään 24 viimeisintä varttia 28 päivältä. Tunnistetut kuormanhallinnan rajoitukset jäävät pois."
          : "The estimate uses the highest level reached in at least two quarters, from up to 24 recent quarters in 28 days. Detected load management limits are excluded."}</p>
        {estimate.history.length > 0 ? (
          <div className="max-h-52 overflow-y-auto">
            <table className="w-full text-right">
              <thead className="sticky top-0 bg-[var(--evcc-surface-alt)]">
                <tr>
                  <th scope="col" className="py-1 text-left">{fi ? "Vartti" : "Interval"}</th>
                  <th scope="col">{fi ? "Virta" : "Current"}</th>
                  <th scope="col">{fi ? "Teho" : "Power"}</th>
                </tr>
              </thead>
              <tbody>
                {estimate.history.map((s) => (
                  <tr key={s.timestamp} className="border-t border-[var(--evcc-border)]">
                    <th scope="row" className="py-1.5 text-left font-normal">
                      {formatTime(s.timestamp, locale, timeZone, {
                        day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
                      })}
                    </th>
                    <td>{number(s.current_a)} A</td>
                    <td className="font-medium text-[var(--evcc-text)]">{number(s.power_kw)} kW</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>{fi ? "Odotetaan latausta täydellä virtapyynnöllä." : "Waiting for charging at the full current request."}</p>
        )}
      </div>
    </details>
  );
}

export function ScheduleTiming({ plan, timeZone, estimate }: TimingProps & PowerProps) {
  const { lang, locale } = useI18n();
  const recent = plan.recent_power_kw;
  return (
    <>
      <PlanningPower plan={plan} timeZone={timeZone} estimate={estimate} />
      {recent != null && (
        <p className="text-xs leading-relaxed text-sky-800 dark:text-sky-300">
          {lang === "fi" ? "Lataus on hidastunut. Suunnitteluteho on tilapäisesti " : "Charging has slowed. The plan now uses "}
          <strong className="whitespace-nowrap">{recent.toLocaleString(locale, { maximumFractionDigits: 2 })} kW</strong>
          {lang === "fi" ? ", jotta lataukselle jää enemmän aikaa." : " to allow more time before departure."}
        </p>
      )}
      <BufferTiming plan={plan} timeZone={timeZone} />
    </>
  );
}

function BufferTiming({ plan, timeZone }: TimingProps) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const margin = plan.departure_margin_min;
  if (!plan.departure_at || !plan.charge_by || (!margin && !plan.auto_margin)
    || (plan.target_kwh_remaining === 0 && !plan.shortfall_kwh)) return null;

  const minutes = Math.floor((Date.parse(plan.departure_at) - Date.parse(plan.charge_by)) / 60000);
  const by = formatTime(plan.charge_by, locale, timeZone, {
    weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  if (plan.auto_margin) {
    const cents = (plan.margin_extra_cost ?? 0) * 100;
    const cost = cents > 0
      ? "+" + cents.toLocaleString(locale, { maximumFractionDigits: 1 }) + (fi ? " snt (arvio)" : " c (est.)")
      : fi ? "Ei arvioitua lisähintaa" : "No extra cost expected";
    return (
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums">
        <span className="font-medium text-emerald-700 dark:text-emerald-300">
          {fi ? "Automaattinen pelivara" : "Automatic buffer"} · {minutes} min
        </span>
        {minutes > 0 && <span className="text-[var(--evcc-muted)]">{cost}</span>}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
      {margin > 0 && (
        <span className={plan.margin_reduced ? "font-medium text-amber-700 dark:text-amber-300" : "text-[var(--evcc-muted)]"}>
          {plan.margin_reduced
            ? fi ? `Pelivaraa lyhennetty · ${minutes} min jäljellä` : `Buffer reduced · ${minutes} min left`
            : fi ? `${margin} min pelivaraa` : `${margin} min buffer`}
          {" · "}{fi ? "Aikatavoite" : "Aim to finish by"} <strong>{by}</strong>
        </span>
      )}
    </div>
  );
}

export function DepartureMargin({ value, onChange, auto, onAuto }: {
  value: number; onChange: (minutes: number) => void;
  auto?: boolean; onAuto?: (selected: boolean) => void;
}) {
  const fi = useI18n().lang === "fi";
  const options = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120];
  if (!options.includes(value)) options.push(value);
  return (
    <label className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
      {fi ? "Pelivara ennen lähtöä" : "Departure buffer"}
      <select value={auto && onAuto ? "auto" : value} onChange={(e) => {
        if (e.target.value === "auto") onAuto?.(true);
        else { onAuto?.(false); onChange(Number(e.target.value)); }
      }}
        className="evcc-card min-h-10 rounded-xl px-3 text-sm tabular-nums">
        {onAuto && <option value="auto">{fi ? "Automaattinen" : "Automatic"}</option>}
        {options.map((m) => (
          <option value={m} key={m}>{m === 0 ? (fi ? "Pois" : "Off") : `${m} min`}</option>
        ))}
      </select>
      {auto && onAuto && <span className="w-full font-normal text-[var(--evcc-muted)]">{fi
        ? "Enintään 60 min. Lisähinta-arvio enintään 5 snt jäljellä olevalle lataukselle. Arvio päivittyy latauksen aikana."
        : "Up to 60 min. Estimated extra cost up to 5 cents for the remaining charge, recalculated as you charge."}</span>}
    </label>
  );
}
