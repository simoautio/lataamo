import { formatTime } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import type { ChargePlan } from "../types/api";

export function ScheduleTiming({ plan, timeZone }: { plan: ChargePlan; timeZone?: string }) {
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
