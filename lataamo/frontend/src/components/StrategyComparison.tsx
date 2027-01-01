import { formatTime } from "../i18n/formatReason";
import type { ChargePlan, PlanPreview, PlanStrategy } from "../types/api";
import { kwh, money, percent } from "../i18n/format";

export function strategyLabels(fi: boolean): Record<PlanStrategy, string> {
  return {
    cheapest: fi ? "Halvin" : "Cheapest",
    solar: fi ? "Aurinko ensin" : "Solar first",
    immediate: fi ? "Heti" : "Immediate",
    continuous: fi ? "Yhtenäinen" : "Continuous",
    late: fi ? "Juuri ennen" : "Just-in-time",
  };
}

export function EfficiencyNote({ estimate, fi }: { estimate: ChargePlan["efficiency"]; fi: boolean }) {
  if (!estimate) return null;
  const pct = Math.round(estimate.value * 100);
  const count = estimate.sample_count;
  return (
    <p className="text-xs text-[var(--evcc-muted)]">
      {estimate.learned
        ? fi ? `Opittu hyötysuhde ${percent(pct, fi)} · ${count} latausta` : `Learned efficiency ${percent(pct, fi)} · ${count} sessions`
        : fi ? `Asetettu hyötysuhde ${percent(pct, fi)} · ${count}/3 latausta oppimiseen`
          : `Configured efficiency ${percent(pct, fi)} · ${count} of 3 qualifying sessions`}
    </p>
  );
}

export function StrategyComparison({
  fi, locale, timeZone, comparisons, selected, onSelect,
}: {
  fi: boolean;
  locale: string;
  timeZone: string;
  comparisons: PlanPreview["comparisons"];
  selected: PlanStrategy;
  onSelect: (strategy: PlanStrategy) => void;
}) {
  const labels = strategyLabels(fi);
  const descriptions = {
    cheapest: fi ? "Suosii edullisimpia jaksoja." : "Favors the lowest-cost intervals.",
    solar: fi ? "Suosii omaa aurinkosähköä ja täydentää verkosta." : "Prioritizes surplus solar and fills any gap from the grid.",
    immediate: fi ? "Aloittaa heti suurimmalla sallitulla virralla." : "Starts as soon as possible at the allowed current limit.",
    continuous: fi ? "Valitsee edullisimman yhtenäisen jakson." : "Picks the lowest-cost uninterrupted block.",
    late: fi ? "Ajoittaa latauksen juuri ennen lähtöä." : "Schedules charging as late as possible before departure.",
  };
  const columns = "grid grid-cols-[minmax(0,1fr)_4.7em_3.4em_6.3em] items-center gap-1 px-2 text-right sm:grid-cols-[2fr_1fr_1fr_1.3fr] sm:px-3";
  return (
    <fieldset className="min-w-0 space-y-1 text-[11px] tabular-nums sm:text-xs">
      <legend className="mb-2 text-sm font-semibold">{fi ? "Vertaa suunnitelmia" : "Compare plans"}</legend>
      <div className={`${columns} text-[var(--evcc-muted)]`} aria-hidden="true">
        <span className="text-left">{fi ? "Strategia" : "Strategy"}</span>
        <span>{fi ? "Hinta" : "Cost"}</span>
        <span>{fi ? "Aurinko" : "Solar"}</span>
        <span>{fi ? "Valmis" : "Finish"}</span>
      </div>
      {(Object.keys(labels) as PlanStrategy[]).map((id) => {
        const row = comparisons.find((r) => r.strategy === id);
        const total = row ? row.grid_kwh + row.expected_solar_kwh : 0;
        const finish = row?.estimated_finish_at && !row.deadline_warning
          ? formatTime(row.estimated_finish_at, locale, timeZone, {
              weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
            })
          : "—";
        return (
          <button type="button" key={id} onClick={() => onSelect(id)} aria-pressed={id === selected}
            className={`${columns} min-h-11 w-full rounded-xl border py-2 transition ${id === selected
              ? "border-emerald-500/60 bg-emerald-500/12 font-semibold text-emerald-700 dark:text-emerald-300"
              : "evcc-inset hover:border-emerald-500/50"}`}>
            <span className="text-left font-semibold">{labels[id]}</span>
            <span>{row && total ? money(row.estimated_cost, fi) : "—"}</span>
            <span><span className="sr-only">{fi ? "Aurinko " : "Solar "}</span>
              {row && total ? percent(100 * row.expected_solar_kwh / total, fi) : "—"}
            </span>
            {row?.deadline_warning && row.shortfall_kwh > 0
              ? <span className="text-amber-700 dark:text-amber-300">−{kwh(row.shortfall_kwh, fi, 2)}</span>
              : <span><span className="sr-only">{fi ? "Valmis " : "Finish "}</span>{finish}</span>}
          </button>
        );
      })}
      <p className="pt-1 text-xs text-[var(--evcc-muted)]">{descriptions[selected]}</p>
    </fieldset>
  );
}
