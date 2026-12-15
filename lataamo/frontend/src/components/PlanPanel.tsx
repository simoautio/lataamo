import { CalendarClock } from "lucide-react";
import { formatTime } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import type { LiveSnapshot } from "../types/api";
import { ChargingTimeline } from "./ChargingTimeline";
import { PlanCostSummary } from "./PlanCostSummary";

/** The departure plan: when it charges, what it costs, and the way to change it. */
export function PlanPanel({
  snapshot,
  timeZone,
  onOpenPlanModal,
}: {
  snapshot: LiveSnapshot;
  timeZone?: string;
  onOpenPlanModal: () => void;
}) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const plan = snapshot.plan;
  const plugged = snapshot.charger.vehicle_plugged;
  const hasPlan = Boolean(plan?.departure_at);
  const time = (stamp?: string | null) =>
    stamp
      ? formatTime(stamp, locale, timeZone, {
          weekday: "short",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "—";

  const change = (
    {
      departure: fi ? "Lähtötavoite" : "Departure goal",
      prices: fi ? "Hinnat vahvistettu" : "Prices confirmed",
      capacity: fi ? "Latausaika ei riitä" : "Insufficient capacity",
      energy: fi
        ? "Energiantarve tai saatavilla oleva teho muuttui"
        : "Remaining energy or available power changed",
    } as Record<string, string>
  )[snapshot.schedule_change];

  return (
    <section className="evcc-card space-y-4 rounded-2xl p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight">
          {fi ? "Latausaikataulu" : "Charging plan"}
        </h2>
        <button
          type="button"
          onClick={onOpenPlanModal}
          className="evcc-inset inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-[var(--evcc-text)] transition hover:border-emerald-500/45 hover:text-emerald-600 dark:hover:text-emerald-400"
        >
          <CalendarClock className="h-3.5 w-3.5 text-emerald-500" />
          {hasPlan ? (fi ? "Muokkaa" : "Edit") : fi ? "Aseta latausajat" : "Set schedule"}
        </button>
      </div>

      {!plan || !hasPlan ? (
        <p className="text-xs text-[var(--evcc-muted)]">
          {fi
            ? "Ei suunnitelmaa. Valitse lähtöaika ja tavoite, niin Lataamo lataa halvimmilla tunneilla ja näyttää arvioidun hinnan."
            : "No plan. Pick a departure time and target and Lataamo charges in the cheapest hours and shows the estimated cost."}
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-3 gap-2.5 text-xs tabular-nums">
            {[
              [fi ? "Aloitus" : "Start", time(plan.next_planned_start)],
              [fi ? "Valmis" : "Finish", time(plan.estimated_finish_at)],
              [fi ? "Lähtö" : "Departure", time(plan.departure_at)],
            ].map(([label, value]) => (
              <div key={label} className="evcc-inset rounded-xl px-3 py-2">
                <dt className="text-caption text-[var(--evcc-muted)]">{label}</dt>
                <dd className="mt-0.5 font-semibold">{value}</dd>
              </div>
            ))}
          </dl>

          <PlanCostSummary plan={plan} fi={fi} />

          {plugged ? (
            <ChargingTimeline
              plan={plan}
              timeZone={timeZone}
              smart={snapshot.mode === "smart"}
              shadow={snapshot.shadow_mode}
            />
          ) : (
            <p className="text-caption text-[var(--evcc-muted)]">
              {fi
                ? "Latausajat näkyvät, kun auto on kytketty."
                : "The charging windows appear when the car is plugged in."}
            </p>
          )}

          {change && <p className="text-caption text-[var(--evcc-muted)]">{change}</p>}
        </>
      )}
    </section>
  );
}
