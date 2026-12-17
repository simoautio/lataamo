import { formatTime } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import type { ChargePlan } from "../types/api";

export function ScheduleTiming({ plan, timeZone }: { plan: ChargePlan; timeZone?: string }) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const margin = plan.departure_margin_min;
  if (!plan.departure_at || !plan.charge_by || (!margin && !plan.learned_power_used)
    || (plan.target_kwh_remaining === 0 && !plan.shortfall_kwh)) return null;

  const minutes = Math.floor((Date.parse(plan.departure_at) - Date.parse(plan.charge_by)) / 60000);
  const by = formatTime(plan.charge_by, locale, timeZone, {
    weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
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
      {plan.learned_power_used && (
        <span className="font-medium text-emerald-700 dark:text-emerald-300">
          {fi ? "Ajoituksessa käytetään opittua lataustehoa" : "Uses learned charging power"}
        </span>
      )}
    </div>
  );
}

export function DepartureMargin({ value, onChange }: { value: number; onChange: (minutes: number) => void }) {
  const fi = useI18n().lang === "fi";
  const options = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120];
  if (!options.includes(value)) options.push(value);
  return (
    <label className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
      {fi ? "Pelivara ennen lähtöä" : "Departure buffer"}
      <select value={value} onChange={(e) => onChange(Number(e.target.value))}
        className="evcc-card min-h-10 rounded-xl px-3 text-sm tabular-nums">
        {options.map((m) => (
          <option value={m} key={m}>{m === 0 ? (fi ? "Pois" : "Off") : `${m} min`}</option>
        ))}
      </select>
    </label>
  );
}
