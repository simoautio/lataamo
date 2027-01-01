import { useState } from "react";
import { PriceCertainty } from "./PlanCostSummary";
import { PlanProgress } from "./PlanProgress";
import { CalendarClock, CircleCheck, Pencil } from "lucide-react";
import { BatteryLevelInput } from "./BatteryLevelInput";
import { formatTime, formatVehicleSoc } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import type { LiveSnapshot } from "../types/api";
import { ChargingTimeline, PlanNotices } from "./ChargingTimeline";
import { EfficiencyNote, strategyLabels } from "./StrategyComparison";
import { ScheduleTiming } from "./ScheduleTiming";
import { cents, duration, kwh, kwhUpTo, money, percent, upTo } from "../i18n/format";

export function PlanPanel({
  snapshot,
  stale = false,
  timeZone,
  onOpenPlanModal,
  onUpdated,
}: {
  snapshot: LiveSnapshot;
  stale?: boolean;
  timeZone?: string;
  onOpenPlanModal: () => void;
  onUpdated: (next: LiveSnapshot) => void;
}) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const [detailsOpen, setDetailsOpen] = useState(false);
  const plan = snapshot.plan;
  const plugged = snapshot.charger.vehicle_plugged;
  const smart = snapshot.mode === "smart";
  const edit = Boolean(plan?.departure_at);
  const action = (
    <button
      type="button"
      onClick={onOpenPlanModal}
      className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[var(--evcc-border-strong)] bg-[var(--evcc-surface)] px-3 text-xs font-semibold shadow-xs transition hover:border-emerald-500"
    >
      {edit ? <Pencil className="size-3.5" /> : <CalendarClock className="size-4 text-[var(--evcc-accent)]" />}
      {plan?.source_plan_id ? (fi ? "Muuta seuraavaa lähtöä" : "Edit next departure")
        : edit ? (fi ? "Muuta tavoitetta" : "Edit target") : fi ? "Aseta tavoite" : "Set schedule"}
    </button>
  );

  if (!plan?.departure_at) {
    return (
      <section className="mt-4 flex flex-wrap items-center justify-between gap-2 border-y border-[var(--evcc-border)] py-3">
        <p className="text-sm font-medium text-[var(--evcc-muted)]">{fi ? "Ei suunnitelmaa" : "No plan"}</p>
        {action}
      </section>
    );
  }

  const time = (stamp?: string | null) => stamp
    ? formatTime(stamp, locale, timeZone, { weekday: "short", hour: "2-digit", minute: "2-digit" })
    : "—";
  const soc = formatVehicleSoc(snapshot.telemetry, locale);
  const target = plan.target_type === "soc"
    ? `${soc ? soc + " → " : ""}${percent(plan.target_value, fi)}`
    : plan.target_type === "hours" ? `${upTo(plan.target_value, fi)}\u00a0h` : kwhUpTo(plan.target_value, fi);
  const total = plan.grid_kwh + plan.expected_solar_kwh;
  const level = snapshot.telemetry?.vehicle_soc_estimated_pct ?? snapshot.telemetry?.vehicle_soc_pct;
  const carLimit = snapshot.telemetry?.vehicle_target_soc_pct;
  const limitConflict = plan.target_type === "soc" && carLimit != null && carLimit < plan.target_value;
  const onTrack = snapshot.plan_on_track && !stale && !limitConflict && !plan.deadline_warning &&
    snapshot.access !== "locked" && snapshot.access !== "pending" && smart && plugged &&
    (snapshot.control_state === "connected_standby" ||
      (snapshot.control_state === "charging" && snapshot.charger.power_w > 0));
  const slack = plan.latest_start
    ? Math.max(0, Math.floor((Date.parse(plan.latest_start) - Date.parse(plan.generated_at)) / 60000))
    : null;
  const explanation = {
    cheapest: fi ? "Suunnitelma suosii edullisimpia vartteja ennen lähtöä." : "The plan prioritizes the cheapest quarters before departure.",
    solar: fi ? "Ennustettu aurinkoylijäämä on etusijalla." : "Forecast solar surplus takes priority.",
    late: fi ? "Lataus ajoitetaan mahdollisimman lähelle lähtöä." : "Charging is scheduled as late as possible.",
    continuous: fi ? "Tavoitteena on edullinen yhtenäinen latausjakso." : "The plan favors a low-cost continuous window.",
    immediate: fi ? "Lataus alkaa heti käytettävissä olevalla teholla." : "Charging starts immediately at available power.",
  }[plan.strategy];
  const change = {
    target: fi ? "Lataustavoite muuttui" : "Charging target changed",
    strategy: fi ? "Ajoitustapa vaihtui" : "Strategy changed",
    power: fi ? "Suunnitteluteho muuttui" : "Planning power changed",
    later: fi ? "Valmistumisaika siirtyi myöhemmäksi" : "Expected finish moved later",
    recovered: fi ? "Aika riittää taas tavoitteeseen" : "The target is feasible again",
    departure: fi ? "Aikataulu perustuu valittuun lähtöaikaan" : "Schedule based on selected departure",
    prices: fi ? "Hinnat vahvistettu" : "Prices confirmed",
    capacity: fi ? "Latausaika ei riitä" : "Insufficient charging time",
    energy: fi ? "Energiantarve tai latausteho muuttui" : "Energy needed or available power changed",
  }[snapshot.schedule_change];

  return (
    <section aria-label={fi ? "Lataussuunnitelma" : "Charging plan"} className="evcc-inset mt-4 space-y-3 rounded-xl px-3.5 py-3 text-xs tabular-nums sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--evcc-muted)]">
            <CalendarClock className="size-4" />
            {fi ? "Tavoite" : "Target"}
          </span>
          <strong className="text-xl font-bold tracking-tight tabular-nums">{target}</strong>
          {Boolean(plan.precondition_min) && (
            <span>{fi ? "Esilämmitys" : "Preheat"} {plan.precondition_min} min</span>
          )}
        </div>
        {action}
      </div>
      {level != null && plan.target_type === "soc" && (
        <div aria-hidden="true" className="relative h-2.5 rounded-full bg-slate-400/20">
          <div className="absolute inset-y-0 rounded-full bg-emerald-500/20" style={{ width: plan.target_value + "%" }} />
          <div className="absolute inset-y-0 rounded-full bg-emerald-500" style={{ width: Math.min(100, Math.max(0, level)) + "%" }} />
          <div className="absolute -inset-y-0.5 w-0.5 rounded-full bg-[var(--evcc-text)]" style={{ left: plan.target_value + "%" }} />
        </div>
      )}
      {plan.target_type === "soc" && snapshot.telemetry?.vehicle_soc_source && <BatteryLevelInput snapshot={snapshot} onUpdated={onUpdated} />}
      <ScheduleTiming plan={plan} timeZone={timeZone} estimate={snapshot.current_estimate} />
      {plan.routine_changed && <p>{fi ? "Vain tätä lähtöä on muutettu. Viikkorutiini jatkuu normaalisti." : "This departure was changed. The weekly routine resumes afterwards."}</p>}
      <PlanNotices plan={plan} smart={smart} shadow={snapshot.shadow_mode} />
      {limitConflict && <p className="font-medium text-amber-700 dark:text-amber-300">
        {fi ? `Auton latausraja on ${percent(carLimit, fi)}. Tarkista raja autosta.` : `The car's charge limit is ${percent(carLimit, fi)}. Check the limit in the car.`}
      </p>}
      {snapshot.power_estimate?.schedule_risk && !plan.deadline_warning && <p className="text-amber-700 dark:text-amber-300">
        {fi ? "Aiemmissa latauksissa auto on tarvinnut enemmän aikaa." : "Past charges suggest the car may need more time."}
      </p>}
      {onTrack && <p className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-300">
        <CircleCheck className="size-4" />{fi ? "Lataus ehtii valmistua ennen lähtöä" : "On track to finish before departure"}
      </p>}
      <dl className="grid grid-cols-3 gap-2">
        {[
          [fi ? "Aloitus" : "Start", plan.is_current_slot_planned ? (fi ? "Nyt" : "Now") : time(plan.next_planned_start)],
          [onTrack ? (fi ? "Valmis" : "Ready by") : (fi ? "Lopetus" : "End"), time(plan.estimated_finish_at)],
          [fi ? "Lähtö" : "Departure", time(plan.departure_at)],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-caption text-[var(--evcc-muted)]">{label}</dt>
            <dd className="mt-0.5 font-semibold sm:text-base">{value}</dd>
          </div>
        ))}
      </dl>
      {total > 0 && (
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <button type="button" className="underline decoration-dotted underline-offset-4"
            aria-expanded={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)}>
            {fi ? "Hinta-arvio" : "Est. cost"} <strong className="text-base">{money(plan.estimated_cost, fi)}</strong>
          </button>
          {plan.estimated_savings > 0.005 && (
            <span className="font-medium text-emerald-700 dark:text-emerald-300">
              {fi ? "Säästöarvio" : "Save vs. charging now"} <strong>{money(plan.estimated_savings, fi)}</strong>
            </span>
          )}
          <PriceCertainty plan={plan} fi={fi} />
        </div>
      )}
      {!plugged && (
        <p className="text-caption text-[var(--evcc-muted)]">
          {fi ? "Latausajat näkyvät, kun auto on kytketty." : "Plug in to see the charging windows."}
        </p>
      )}
      {total > 0 && (
        <details open={detailsOpen} onToggle={e => setDetailsOpen(e.currentTarget.open)} className="group border-t border-[var(--evcc-border)]">
          <summary className="disclosure pt-1 font-semibold">
            {fi ? "Suunnitelman tiedot" : "Plan details"}
          </summary>
          <div className="space-y-3 pt-2">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[var(--evcc-muted)]">
              <strong>{strategyLabels(fi)[plan.strategy]}</strong>
              <span>{fi ? "Verkosta" : "From grid"} {kwh(plan.grid_kwh, fi)}</span>
              <span>{fi ? "Auringosta" : "Solar"} {kwh(plan.expected_solar_kwh, fi)}</span>
              <span>{fi ? "Keskihinta" : "Avg. price"} {cents(plan.estimated_cost * 100 / total, fi)}</span>
            </div>
            <p>{explanation} {smart && plugged && !plan.is_current_slot_planned && plan.next_planned_start &&
              plan.estimated_savings > 0.005 && !plan.deadline_warning && (
                fi ? `Odottamalla säästät arviolta ${money(plan.estimated_savings, fi)} verrattuna heti lataamiseen.`
                  : `Waiting saves an estimated ${money(plan.estimated_savings, fi)} compared with charging now.`
              )}</p>
            {snapshot.current_price && plan.next_three_hours_c_kwh != null && (
              <p>{fi ? "Ostohinta nyt" : "Buy price now"} {cents(snapshot.current_price.total_price_c_kwh, fi)}
                {" · "}{fi ? "Seuraavat 12 varttia keskimäärin" : "Next 12 quarters on average"} {cents(plan.next_three_hours_c_kwh, fi)}</p>
            )}
            {slack != null && !plan.deadline_warning && (
              <p>{fi ? "Viimeinen aloitus täydellä teholla" : "Latest start at full power"} {time(plan.latest_start)}
                {" · "}{fi ? "Pelivaraa" : "Time to spare"} {duration(slack * 60)}</p>
            )}
            <p>{fi ? "Verkkosähkö" : "Grid energy"} {money(plan.estimated_grid_cost, fi)}
              {plan.expected_solar_kwh > 0 && <> · {fi ? "Menetetty myyntitulo" : "Foregone export"} {money(plan.estimated_cost - plan.estimated_grid_cost, fi)}</>}
              {" · "}{fi ? "Heti ladattuna" : "Immediate charge"} {money(plan.estimated_cost + plan.estimated_savings, fi)}</p>
            {detailsOpen && snapshot.active_session && (
              <PlanProgress session={snapshot.active_session} timeZone={timeZone} now={snapshot.timestamp} />
            )}
            <EfficiencyNote estimate={plan.efficiency} fi={fi} />
            {plugged && <ChargingTimeline plan={plan} timeZone={timeZone} smart={smart} shadow={snapshot.shadow_mode} showNotices={false} />}
            {change && <p className="text-caption text-[var(--evcc-muted)]">{change}</p>}
          </div>
        </details>
      )}
    </section>
  );
}
