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
      {plan.awaiting_tomorrow_prices && (
        <p className="mt-2 text-caption text-amber-600 dark:text-amber-400">
          {fi
            ? "Osa hinnoista on arvioita, koska huomisen hintoja ei ole vielä saatavilla. Hinta tarkentuu."
            : "Some prices are estimates because tomorrow's prices are not published yet. The cost will be refined."}
        </p>
      )}
    </div>
  );
}
