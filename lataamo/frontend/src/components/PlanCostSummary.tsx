import { Coins } from "lucide-react";
import type { ChargePlan } from "../types/api";

/**
 * Shows what the departure plan is expected to cost: total in €, energy split
 * between grid and solar, the average price per charged kWh and the saving
 * versus starting to charge immediately.
 */
export function PlanCostSummary({
  plan,
  fi,
  compact = false,
}: {
  plan: ChargePlan;
  fi: boolean;
  compact?: boolean;
}) {
  const chargedKwh = plan.grid_kwh + plan.expected_solar_kwh;
  if (plan.deadline_warning && chargedKwh <= 0) return null;
  if (chargedKwh <= 0.001) return null;

  const avgC = (plan.estimated_cost * 100) / chargedKwh;
  const rows: [string, string][] = [
    [fi ? "Verkosta" : "From grid", `${plan.grid_kwh.toFixed(1)} kWh`],
    [fi ? "Aurinko" : "Solar", `${plan.expected_solar_kwh.toFixed(1)} kWh`],
    [fi ? "Keskihinta" : "Avg. price", `${avgC.toFixed(1)} ${fi ? "snt/kWh" : "c/kWh"}`],
  ];
  if (plan.estimated_savings > 0.005) {
    rows.push([
      fi ? "Säästö heti-lataukseen" : "Saved vs. charging now",
      `€${plan.estimated_savings.toFixed(2)}`,
    ]);
  }

  return (
    <div
      className={`evcc-inset rounded-xl ${compact ? "px-3 py-2.5" : "px-4 py-3"}`}
      aria-label={fi ? "Latauksen arvioitu hinta" : "Estimated charging cost"}
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-xs text-[var(--evcc-muted)]">
          <Coins className="h-3.5 w-3.5" />
          {fi ? "Latauksen arvioitu hinta" : "Estimated charging cost"}
        </span>
        <strong className="text-2xl font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
          €{plan.estimated_cost.toFixed(2)}
        </strong>
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-caption text-[var(--evcc-muted)] sm:grid-cols-4">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="font-semibold text-[var(--evcc-text)] tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {Math.abs(plan.estimated_grid_cost - plan.estimated_cost) >= 0.005 && (
        <p className="mt-2 text-caption text-[var(--evcc-muted)]">
          {fi ? "Verkko-ostot" : "Grid purchases"} €{plan.estimated_grid_cost.toFixed(2)}.{" "}
          {fi
            ? "Kokonaishinta huomioi myös myymättä jäävän aurinkosähkön arvon."
            : "Total cost also includes the value of solar energy you could have exported."}
        </p>
      )}
      <PriceCertainty plan={plan} fi={fi} />
    </div>
  );
}

export function PriceCertainty({ plan, fi }: { plan: ChargePlan; fi: boolean }) {
  if (!plan.awaiting_tomorrow_prices) return null;
  const known = plan.known_grid_kwh;
  const estimated = plan.estimated_grid_kwh;
  const format = (kwh: number) => kwh.toLocaleString(fi ? "fi-FI" : "en-GB", {
    minimumFractionDigits: 1, maximumFractionDigits: 1,
  }) + " kWh";
  return (
    <div className="mt-2 w-full space-y-1 text-caption tabular-nums">
      <p className="text-amber-800 dark:text-amber-300">
        {fi ? "Alustava suunnitelma · päivittyy hintojen vahvistuessa." : "Some prices are estimates. The plan updates when prices arrive."}
      </p>
      {known != null && estimated != null && plan.grid_kwh > 0 && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[var(--evcc-muted)]">
          <span>{fi ? "Verkosta tunnetuilla hinnoilla" : "Known prices"} <strong>{format(known)}</strong></span>
          <span>{fi ? "Arviohinnoilla" : "Estimates"} <strong>{format(estimated)}</strong></span>
        </div>
      )}
    </div>
  );
}
