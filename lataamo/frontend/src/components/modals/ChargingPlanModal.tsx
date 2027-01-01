import { useEffect, useState } from "react";
import { AlertTriangle, Flame, Plus, PowerOff, Trash2 } from "lucide-react";
import { api } from "../../api/client";
import { formatTime } from "../../i18n/formatReason";
import { useI18n } from "../../i18n/I18nContext";
import { ModalShell } from "./ModalShell";
import { BatteryLevelInput } from "../BatteryLevelInput";
import { EfficiencyNote, StrategyComparison, strategyLabels } from "../StrategyComparison";
import { PlanCostSummary } from "../PlanCostSummary";
import { PowerPrediction } from "../Predictions";
import { DepartureMargin, ScheduleTiming } from "../ScheduleTiming";
import { PriceScheduleChart } from "../PriceScheduleChart";
import type {
  AppSettings,
  ChargePlan,
  PlanPreview,
  LiveSnapshot,
  PlannerTargetType,
  PlanStrategy,
  PricesResponse,
  RepeatingPlan,
} from "../../types/api";
import { duration, kwh, kwhUpTo, percent, shownName, chartLabel, clock, percentUpTo } from "../../i18n/format";

const WEEKDAYS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAYS_FI = ["Ma", "Ti", "Ke", "To", "Pe", "La", "Su"];
const PRECOND_OPTIONS = [0, 15, 30, 45, 60];

export function formatLocalDatetime(d: Date, timeZone: string): string {
  return formatTime(d, "sv-SE", timeZone, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).replace(" ", "T");
}

export function nextClockDatetime(hhmm: string, timeZone: string): string {
  const today = formatLocalDatetime(new Date(), timeZone);
  const date = new Date(today.slice(0, 10));
  if (hhmm <= today.slice(-5)) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10) + "T" + hhmm;
}

export function chargingMinutes(plan: ChargePlan): number {
  const end = Date.parse(plan.estimated_finish_at ?? plan.departure_at ?? "");
  if (!Number.isFinite(end)) return 0;
  // Sum only occupied quarters, clipping the first and last partial slots.
  const start = Date.parse(plan.generated_at);
  return Math.round(Object.keys(plan.energy_by_slot).reduce((minutes, key) => {
    const t = Date.parse(key);
    return minutes + Math.max(0, Math.min(end, t + 900000) - Math.max(start, t)) / 60000;
  }, 0));
}

type Tab = "next" | "once" | "repeating";

export function ChargingPlanModal({
  snapshot,
  startRoutines = false,
  settings,
  needsActivation,
  prices,
  onClose,
  onSaved,
}: {
  settings: AppSettings;
  snapshot?: LiveSnapshot | null;
  startRoutines?: boolean;
  needsActivation?: boolean;
  prices: PricesResponse | null;
  onClose: () => void;
  onSaved: (snap: LiveSnapshot) => void;
}) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const dayNames = fi ? WEEKDAYS_FI : WEEKDAYS_EN;
  const tz = settings.site.timezone;
  const [revision] = useState(settings.settings_revision);
  const conflict = fi ? "Asetukset muuttuivat. Avaa suunnitelma uudelleen." : "Settings changed. Reopen the plan.";

  const { smart } = settings;
  const [current] = useState(() => {
    const plan = snapshot?.plan;
    const routine = smart.repeating_plans?.find(rp => rp.id === plan?.source_plan_id);
    if (!plan?.departure_at || !routine) return null;
    const departure = formatLocalDatetime(new Date(plan.departure_at), tz);
    return { routine, day: departure.slice(0, 10), departure,
      targetType: plan.target_type, targetValue: plan.target_value };
  });
  const [tab, setTab] = useState<Tab>(startRoutines ? "repeating" : current ? "next" : "once");
  const occurrence = tab === "next" ? current : null;
  const [enabled, setEnabled] = useState(smart.planner_enabled);
  const noSoc = snapshot?.telemetry?.vehicle_soc_pct == null;
  const fresh = !smart.planner_enabled && smart.planner_departure_time === "07:00" &&
    smart.planner_target_type === "soc" && smart.planner_target_value === 80 &&
    !smart.planner_precondition_min && !smart.planner_departure_margin_min &&
    (!smart.planner_strategy || smart.planner_strategy === "cheapest");
  const [onceDraft, setOnceDraft] = useState(() => {
    const saved = smart.planner_departure_time;
    // A datetime-local value already refers to the installation's time zone.
    const local = /Z|[+-]\d{2}:?\d{2}$/.test(saved) ? formatLocalDatetime(new Date(saved), tz) : saved;
    const upcoming = local.includes("T") && local > formatLocalDatetime(new Date(), tz);
    return {
      departure: upcoming ? local.slice(0, 16) : nextClockDatetime(local.includes("T") ? local.slice(11, 16) : local, tz),
      targetType: smart.planner_target_type,
      targetValue: smart.planner_target_value,
    };
  });
  const [nextDraft, setNextDraft] = useState(current ?? onceDraft);
  const draft = occurrence ? nextDraft : onceDraft;
  const setDraft = occurrence ? setNextDraft : setOnceDraft;
  const { targetType, targetValue, departure } = draft;
  const setDeparture = (value: string) => setDraft({ ...draft, departure: value });
  const setTargetValue = (value: number) => setDraft({ ...draft, targetValue: value });
  const [error, setError] = useState("");
  const [onceStrategy, setStrategy] = useState<PlanStrategy>(
    settings.smart.planner_strategy || "cheapest"
  );
  const [oncePreconditionMin, setPreconditionMin] = useState(
    settings.smart.planner_precondition_min ?? 0
  );
  const [onceAuto, setAuto] = useState(fresh || !!smart.planner_auto_margin);
  const [onceMargin, setMargin] = useState(settings.smart.planner_departure_margin_min ?? 0);
  const [onceUseSolar, setUseSolar] = useState(settings.smart.solar_forecast_enabled);
  const strategy = occurrence?.routine.strategy ?? onceStrategy;
  const preconditionMin = occurrence ? occurrence.routine.precondition_min ?? 0 : oncePreconditionMin;
  const margin = occurrence ? occurrence.routine.departure_margin_min ?? 0 : onceMargin;
  const auto = occurrence ? !!occurrence.routine.auto_margin : onceAuto;
  const useSolar = occurrence ? smart.solar_forecast_enabled : onceUseSolar;
  const [repeating, setRepeating] = useState<RepeatingPlan[]>(settings.smart.repeating_plans || []);
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  const [saving, setSaving] = useState(false);

  const level = `${snapshot?.telemetry?.vehicle_soc_source}:${snapshot?.telemetry?.vehicle_soc_base_pct}`;
  // Live preview as user tweaks target / departure / strategy / preconditioning
  useEffect(() => {
    let active = true;
    setPreview(null);
    setError("");
    if (!departure || tab === "repeating") return;
    const timer = window.setTimeout(() => {
      api
        .previewPlanner({
          target_type: targetType,
          target_value: Number(targetValue),
          departure_time: departure,
          strategy,
          precondition_min: preconditionMin,
          departure_margin_min: margin,
          auto_margin: auto,
          solar_forecast_enabled: useSolar,
        })
        .then((res) => {
          if (active) setPreview(res);
        })
        .catch(() => {
          if (active) {
            setError(
              fi
                ? "Tarkista tavoite ja valitse lähtö seuraavan kahdeksan päivän aikana."
                : "Check the target and choose a departure in the next eight days."
            );
          }
        });
    }, 120);
    return () => {
      window.clearTimeout(timer);
      active = false;
    };
  }, [tab, targetType, targetValue, departure, strategy, preconditionMin, margin, auto, useSolar, fi, level]);

  // Overlay preview planned slots onto prices chart
  const previewPrices: PricesResponse | null = prices
    ? {
        ...prices,
        slots: prices.slots.map((s) => ({
          ...s,
          is_planned: preview
            ? Object.keys(preview.amps_by_slot).some(
                (p) => Math.abs(new Date(p).getTime() - new Date(s.slot_start).getTime()) < 60_000
              )
            : s.is_planned,
        })),
      }
    : null;

  const addRepeating = () => {
    setRepeating([
      ...repeating,
      {
        id: `rp-${Date.now()}`,
        active: true,
        vehicle_id: settings.smart.active_vehicle_id,
        weekdays: [0, 1, 2, 3, 4],
        departure_time: "07:00",
        target_type: "soc",
        target_value: 80,
        auto_margin: true,
        strategy: "cheapest",
        precondition_min: 0,
        departure_margin_min: 0,
      },
    ]);
  };

  const toggleDay = (planId: string, dayIdx: number) => {
    setRepeating(
      repeating.map((rp) => {
        if (rp.id !== planId) return rp;
        const has = rp.weekdays.includes(dayIdx);
        const nextDays = has
          ? rp.weekdays.filter((d) => d !== dayIdx)
          : [...rp.weekdays, dayIdx].sort();
        return { ...rp, weekdays: nextDays };
      })
    );
  };

  const applyPreset = (kind: "07:00" | "08:00" | "4h" | "8h") => {
    if (kind === "4h" || kind === "8h") {
      const hours = kind === "4h" ? 4 : 8;
      const dt = new Date(Date.now() + hours * 3600_000);
      dt.setMinutes(Math.ceil(dt.getMinutes() / 15) * 15, 0, 0);
      setDeparture(formatLocalDatetime(dt, tz));
    } else {
      setDeparture(nextClockDatetime(kind, tz));
    }
  };

  const disableOneTime = async () => {
    setSaving(true);
    try {
      const next = await api.updatePlanner({ planner_enabled: false, expected_revision: revision });
      onSaved(next);
      onClose();
    } catch {
      setError(conflict);
    } finally {
      setSaving(false);
    }
  };

  const canActivate = tab !== "repeating" || repeating.some(rp =>
    rp.active && rp.weekdays.length && (!rp.vehicle_id || rp.vehicle_id === settings.smart.active_vehicle_id));
  const showActivate = (needsActivation || (tab === "once" && !enabled)) && canActivate;
  const changed = revision !== settings.settings_revision ||
    !!(occurrence && (snapshot?.plan?.source_plan_id !== occurrence.routine.id ||
      !snapshot.plan.departure_at || formatLocalDatetime(new Date(snapshot.plan.departure_at), tz) !== occurrence.departure));
  const today = formatLocalDatetime(new Date(), tz).slice(0, 10);
  const changedDeparture = occurrence?.routine.changes?.some(c =>
    c.vehicle_id === smart.active_vehicle_id && c.day === occurrence.day);
  const save = async (activate = false, restore = false) => {
    setSaving(true);
    try {
      // Saving a tab must never apply a hidden draft from another tab.
      const options = { expected_revision: revision, activate_smart: activate };
      let payload: Parameters<typeof api.updatePlanner>[0];
      if (occurrence) {
        const changes = (occurrence.routine.changes ?? []).filter(c => c.day >= today &&
          !(c.day === occurrence.day && c.vehicle_id === smart.active_vehicle_id));
        if (!restore) changes.push({
          day: occurrence.day, vehicle_id: smart.active_vehicle_id, departure_time: departure.slice(-5),
          target_type: targetType, target_value: targetValue,
        });
        payload = { repeating_plans: smart.repeating_plans.map(rp =>
          rp.id === occurrence.routine.id ? { ...rp, changes } : rp) };
      } else if (tab === "repeating") {
        payload = { repeating_plans: repeating };
      } else {
        payload = {
          planner_enabled: enabled || activate,
          planner_target_type: targetType,
          planner_target_value: targetValue,
          planner_departure_time: departure,
          planner_strategy: strategy,
          planner_precondition_min: preconditionMin,
          planner_departure_margin_min: margin,
          planner_auto_margin: auto,
          solar_forecast_enabled: useSolar,
        };
      }
      const next = await api.updatePlanner({ ...options, ...payload });
      onSaved(next);
      onClose();
    } catch (e) {
      if (e instanceof Error && e.message === "Settings changed") return setError(conflict);
      setError(
        fi ? "Tarkista lähtöaika ja tavoite." : "Check the departure date, time and target."
      );
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    "evcc-inset min-h-11 w-full rounded-xl px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none";

  const labels = strategyLabels(fi);
  const minutes = preview ? chargingMinutes(preview) : 0;

  return (
    <ModalShell
      title={fi ? "Lataussuunnitelma" : "Charging plan"}
      subtitle={occurrence
        ? (fi ? "Muutos koskee vain tätä autoa ja päivää. Viikkorutiini jatkuu sen jälkeen."
          : "Only this car and date will change. The weekly routine resumes afterwards.")
        : tab === "repeating" ? (fi ? "Valitse auto ja lähtöpäivät. Aikaisin lähtö on aina etusijalla." : "Choose the car and departure days. The earliest departure takes priority.")
        : (fi ? "Mihin mennessä auton pitää olla valmis?" : "When do you need the car ready?")}
      onClose={onClose}
    >
      {error && (
        <p
          role="alert"
          className="mb-4 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-600 dark:text-rose-300"
        >
          {error}
        </p>
      )}

      <div className="evcc-inset mb-4 flex gap-1 rounded-xl p-1 text-xs font-semibold">
        {(["next", "once", "repeating"] as const).map(key => (current || key !== "next") && (
          <button key={key} type="button" aria-pressed={tab === key} disabled={saving}
            onClick={() => setTab(key)}
            className={`min-h-10 flex-1 rounded-lg px-1 transition ${tab === key
              ? "bg-emerald-400 text-slate-950" : "text-[var(--evcc-muted)]"}`}>
            {key === "next" ? (fi ? "Vain tämä lähtö" : "This departure only")
              : key === "once" ? (fi ? "Kertalähtö" : "One-time plan")
              : (fi ? "Viikkorutiinit" : "Weekly routines")}
          </button>
        ))}
      </div>

      {tab !== "repeating" ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 text-xs">
            <label>{fi ? "Tavoite" : "Target"}
              <select value={targetType} className={inputCls + " mt-1"}
                onChange={e => setDraft({ ...draft, targetType: e.target.value as PlannerTargetType,
                  targetValue: e.target.value === "soc" ? 80 : 20 })}>
                <option value="soc">{fi ? "Varaus (%)" : "Battery (%)"}</option>
                <option value="kwh">{fi ? "Energia (kWh)" : "Energy (kWh)"}</option>
              </select>
            </label>
            <label>{targetType === "soc" ? (fi ? "Tavoite %" : "Target %") : "kWh"}
              <input type="number" min={1} max={targetType === "soc" ? 100 : 150}
                value={targetValue || ""} onChange={e => setTargetValue(Number(e.target.value))}
                className={inputCls + " mt-1"} />
            </label>
          </div>
          {targetType === "soc" && <div className="grid grid-cols-4 gap-2">
            {[60,80,90,100].map(value =>
              <button type="button" key={value} onClick={() => setTargetValue(value)}
                aria-pressed={targetValue === value}
                className={`min-h-10 rounded-xl text-sm font-semibold ${targetValue === value
                  ? "bg-emerald-400 text-slate-950" : "evcc-inset"}`}>{percent(value, fi)}</button>)}
          </div>}
          {targetType === "soc" && snapshot?.telemetry?.vehicle_soc_source && <BatteryLevelInput snapshot={snapshot} onUpdated={onSaved} />}
          {noSoc && targetType === "kwh" && <p className="text-xs text-[var(--evcc-muted)]">
            {fi ? "Varaustieto puuttuu. Valitse autoon ladattava energiamäärä." : "Battery level unavailable. Choose how much energy to add."}
          </p>}
          <label className="block text-xs">
            {fi ? "Lähtöaika" : "Departure"}
            {occurrence && " · " + formatTime(occurrence.day + "T12:00Z", locale, "UTC", { dateStyle: "full" })}
            <input type={occurrence ? "time" : "datetime-local"} aria-label={fi ? "Lähtöaika" : "Departure"}
              value={occurrence ? departure.slice(-5) : departure}
              onChange={e => setDeparture(occurrence && e.target.value ? occurrence.day + "T" + e.target.value : e.target.value)}
              className={inputCls + " mt-1 min-w-0"} />
          </label>
          {!occurrence && (
            <div className="flex flex-wrap items-center gap-1.5 text-caption">
              <span className="mr-1 text-[var(--evcc-muted)]">{fi ? "Pikavalinta" : "Quick"}</span>
              {(
                [
                  { id: "07:00", label: fi ? "Seuraava 07.00" : "Next 07:00" },
                  { id: "08:00", label: fi ? "Seuraava 08.00" : "Next 08:00" },
                  { id: "4h", label: "+4\u00a0h" },
                  { id: "8h", label: "+8\u00a0h" },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className="evcc-inset rounded-lg px-2.5 py-1 font-medium text-[var(--evcc-text)] transition hover:border-emerald-500/45 hover:text-emerald-600 dark:hover:text-emerald-400"
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}
          {targetType === "soc" && snapshot?.telemetry?.vehicle_target_soc_pct != null &&
            targetValue > snapshot.telemetry.vehicle_target_soc_pct &&
            <p className="text-xs text-amber-700 dark:text-amber-300">{fi
              ? `Auton latausraja on ${percent(snapshot.telemetry.vehicle_target_soc_pct, fi)}. Tarkista raja autosta.`
              : `The car's charge limit is ${percent(snapshot.telemetry.vehicle_target_soc_pct, fi)}. Check the limit in the car.`}</p>}
          {preview?.power_estimate?.schedule_risk && <p className="text-xs text-amber-700 dark:text-amber-300">
            {fi ? "Aiemmissa latauksissa auto on tarvinnut enemmän aikaa." : "Past charges suggest the car may need more time."}
          </p>}
          {/* Live Preview Banner + Chart */}
          {preview && (
            <div className="space-y-3">
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                  preview.deadline_warning
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                    : "evcc-inset"
                }`}
              >
                <span className="flex items-center gap-1.5 font-medium tabular-nums">
                  {preview.deadline_warning && (
                    <AlertTriangle className="h-4 w-4 text-amber-500" />
                  )}
                  {preview.deadline_warning
                    ? fi
                      ? preview.shortfall_kwh > 0
                        ? "Energiaa puuttuu " + kwh(preview.shortfall_kwh, fi, 2)
                        : "Varaustieto puuttuu. Valitse kWh."
                      : preview.message
                    : preview.target_kwh_remaining <= 0
                      ? fi ? "Tavoite saavutettu" : "Target reached"
                      : `${fi ? "Latausaika" : "Charging time"} · ${duration(minutes * 60)}`}
                </span>
                <div className="flex items-center gap-3 text-[var(--evcc-muted)] tabular-nums">
                  {preview.expected_solar_kwh > 0.1 && (
                    <span className="text-amber-500">
                      +{kwh(preview.expected_solar_kwh, fi)} ☀
                    </span>
                  )}
                  {preview.estimated_finish_at && !preview.deadline_warning && (
                    <span>
                      {fi ? "Suunniteltu lopetus" : "Planned end"}{" "}
                      <strong className="text-[var(--evcc-text)]">
                        {formatTime(preview.estimated_finish_at, locale, tz, { weekday:"short", hour:"2-digit", minute:"2-digit" })}
                      </strong>
                    </span>
                  )}
                </div>
              </div>
              <PlanCostSummary plan={preview} fi={fi} compact />

            </div>
          )}
          <details className="space-y-3 text-sm">
            <summary className="disclosure font-semibold">
              {fi ? "Lisävalinnat" : "More options"} · {labels[strategy]}
            </summary>
            {!occurrence && <>
              <label className="evcc-inset flex cursor-pointer items-center justify-between rounded-xl px-4 py-3 text-sm font-medium">
                <span>
                  {fi ? "Kertaluonteinen suunnitelma käytössä" : "Enable one-time departure plan"}
                  {!enabled && <span className="mt-1 block text-xs font-normal text-[var(--evcc-muted)]">{fi
                    ? "Luonnoksen tallentaminen poistaa kertaluonteisen suunnitelman käytöstä."
                    : "Saving a draft disables the one-time plan."}</span>}
                </span>
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="h-4 w-4 accent-emerald-500"
                />
              </label>
              <div className="evcc-inset space-y-2 rounded-xl p-3">
                <DepartureMargin value={margin} onChange={setMargin} auto={auto}
                  onAuto={strategy === "cheapest" ? setAuto : undefined} />
                <p className="text-xs text-[var(--evcc-muted)]">
                  {fi
                    ? "Lataus pyritään päättämään etuajassa. Pelivaraa käytetään tarvittaessa tavoitteen saavuttamiseen."
                    : "Aim to finish early. Charging can use this extra time if needed to reach the target."}
                </p>
                {preview && <ScheduleTiming plan={preview} timeZone={tz} />}
              </div>
              <StrategyComparison
                fi={fi} locale={locale} timeZone={tz}
                selected={strategy} onSelect={setStrategy} comparisons={preview?.comparisons ?? []}
              />
              <EfficiencyNote estimate={preview?.efficiency ?? null} fi={fi} />
              <PowerPrediction estimate={preview?.power_estimate ?? null} fi={fi} />

              {/* Preconditioning Window + Solar Forecast */}
              <div className="evcc-inset space-y-3 rounded-xl p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Flame className="h-3.5 w-3.5 text-amber-500" />
                    {fi ? "Esilämmitys ennen lähtöä" : "Preconditioning before departure"}
                  </span>
                  <div className="flex gap-1 tabular-nums">
                    {PRECOND_OPTIONS.map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => setPreconditionMin(mins)}
                        className={`rounded-lg px-2.5 py-1 text-caption font-semibold transition ${
                          preconditionMin === mins
                            ? "bg-amber-500/20 text-amber-700 ring-1 ring-amber-500/40 dark:text-amber-300"
                            : "evcc-card text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
                        }`}
                      >
                        {mins === 0 ? (fi ? "Pois" : "Off") : `${mins}m`}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-caption text-[var(--evcc-muted)]">
                  {fi
                    ? "Pitää laturin päällä viimeiset minuutit ennen lähtöä, jotta ohjaamon esilämmitys käyttää verkkovirtaa akun sijaan."
                    : "Keeps charger power available for the final minutes before departure so cabin preheating runs off wall power."}
                </p>
                <label className="flex cursor-pointer items-center gap-2.5 border-t border-[var(--evcc-border)] pt-2.5">
                  <input
                    type="checkbox"
                    checked={useSolar}
                    onChange={(e) => setUseSolar(e.target.checked)}
                    className="h-4 w-4 accent-amber-400"
                  />
                  <span>
                    {fi ? "Huomioi aurinkotuottoennuste" : "Factor in predicted solar output"}
                  </span>
                </label>
              </div>
            </>}
            {preview && <PriceScheduleChart prices={previewPrices} compact />}
          </details>
        </div>
      ) : (
        <div className="space-y-3">
          {repeating.length === 0 && (
            <p className="py-6 text-center text-xs text-[var(--evcc-muted)]">
              {fi
                ? "Ei toistuvia viikkosuunnitelmia. Lisää esim. Ma–Pe klo 07.00 → 80 %."
                : "No repeating plans yet. Add e.g. Mon–Fri 07:00 → 80%."}
            </p>
          )}
          {repeating.map((rp) => (
            <div key={rp.id} className="evcc-inset space-y-3 rounded-xl p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex cursor-pointer items-center gap-2 font-semibold tabular-nums">
                  <input
                    type="checkbox"
                    checked={rp.active}
                    onChange={(e) =>
                      setRepeating(
                        repeating.map((x) =>
                          x.id === rp.id ? { ...x, active: e.target.checked } : x
                        )
                      )
                    }
                    className="h-4 w-4 accent-emerald-500"
                  />
                  {clock(rp.departure_time, fi)} ·{" "}
                  {rp.target_type === "soc" ? percent(rp.target_value, fi) : kwhUpTo(rp.target_value, fi)}
                  {(rp.precondition_min ?? 0) > 0 && (
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-600 dark:text-amber-300">
                      +{rp.precondition_min}m
                    </span>
                  )}
                </label>
                <button
                  type="button"
                  onClick={() => setRepeating(repeating.filter((x) => x.id !== rp.id))}
                  className="rounded-lg p-1 text-rose-500 transition hover:bg-rose-500/10"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <label className="block text-xs">
                {fi ? "Auto" : "Vehicle"}
                <select className={inputCls} value={rp.vehicle_id ?? ""} onChange={e =>
                  setRepeating(repeating.map(x => x.id === rp.id ? { ...x, vehicle_id: e.target.value || null } : x))}>
                  <option value="">{fi ? "Kaikki omat autot" : "All saved cars"}</option>
                  {settings.vehicles.filter(v => v.id !== "guest").map(v =>
                    <option key={v.id} value={v.id}>{shownName(v.name, fi)}</option>)}
                  {rp.vehicle_id && !settings.vehicles.some(v => v.id === rp.vehicle_id) &&
                    <option value={rp.vehicle_id}>{fi ? "Poistettu auto" : "Removed car"}</option>}
                </select>
              </label>
              {rp.changes?.filter(c => c.day >= today).map(c =>
                <div key={c.day + c.vehicle_id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{shownName(settings.vehicles.find(v => v.id === c.vehicle_id)?.name ?? "", fi)} · {chartLabel(c.day, fi)} · {clock(c.departure_time, fi)} · {c.target_type === "soc" ? percentUpTo(c.target_value, fi) : kwhUpTo(c.target_value, fi)}</span>
                  <button type="button" className="underline" onClick={() => setRepeating(repeating.map(x =>
                    x === rp ? { ...x, changes: x.changes?.filter(change => change !== c) } : x))}>
                    {fi ? "Poista poikkeus" : "Remove change"}
                  </button>
                </div>)}
              <div className="flex gap-2">
                {[[0,1,2,3,4], [5,6]].map((days, index) =>
                  <button type="button" key={index} className="evcc-card rounded-lg px-3 py-2"
                    onClick={() => setRepeating(repeating.map(x => x === rp ? { ...x, weekdays: days } : x))}>
                    {index === 0 ? (fi ? "Arkipäivät" : "Weekdays") : (fi ? "Viikonloput" : "Weekends")}
                  </button>)}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {dayNames.map((label, idx) => {
                  const on = rp.weekdays.includes(idx);
                  return (
                    <button
                      key={idx}
                      type="button"
                      aria-pressed={on} onClick={() => toggleDay(rp.id, idx)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                        on
                          ? "bg-emerald-500 text-slate-950"
                          : "evcc-card text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <input
                  type="time" aria-label={fi ? "Lähtöaika" : "Departure"}
                  value={rp.departure_time}
                  onChange={(e) =>
                    setRepeating(
                      repeating.map((x) =>
                        x.id === rp.id ? { ...x, departure_time: e.target.value } : x
                      )
                    )
                  }
                  className={inputCls + " col-span-2 sm:col-span-1"}
                />
                <select aria-label={fi ? "Tavoitetyyppi" : "Target type"}
                  value={rp.target_type}
                  onChange={(e) => {
                    const nextType = e.target.value as PlannerTargetType;
                    setRepeating(
                      repeating.map((x) =>
                        x.id === rp.id
                          ? {
                              ...x,
                              target_type: nextType,
                              target_value: nextType === "soc" ? Math.min(100, x.target_value) : x.target_value,
                            }
                          : x
                      )
                    );
                  }}
                  className={inputCls}
                >
                  <option value="soc">{fi ? "Varaus (%)" : "Battery (%)"}</option>
                  <option value="kwh">kWh</option>
                </select>
                <input
                  type="number" aria-label={fi ? "Tavoite" : "Target"}
                  min={rp.target_type === "soc" ? 10 : 1}
                  max={rp.target_type === "soc" ? 100 : 150}
                  value={rp.target_value}
                  onChange={(e) =>
                    setRepeating(
                      repeating.map((x) =>
                        x.id === rp.id ? { ...x, target_value: Number(e.target.value) } : x
                      )
                    )
                  }
                  className={inputCls}
                />
              </div>
              <details>
                <summary className="disclosure font-medium">
                  {fi ? "Lisävalinnat" : "More options"} · {labels[rp.strategy]}
                </summary>
                <div className="mb-2 grid grid-cols-2 gap-2">
                  <select
                    value={rp.strategy}
                    onChange={(e) =>
                      setRepeating(
                        repeating.map((x) =>
                          x.id === rp.id ? { ...x, strategy: e.target.value as PlanStrategy } : x
                        )
                      )
                    }
                    className={inputCls}
                  >
                    {Object.entries(labels).map(([id, label]) => (
                      <option key={id} value={id}>{label}</option>
                    ))}
                  </select>
                  <select
                    value={rp.precondition_min ?? 0}
                    title={fi ? "Esilämmitys" : "Preconditioning"}
                    onChange={(e) =>
                      setRepeating(
                        repeating.map((x) =>
                          x.id === rp.id ? { ...x, precondition_min: Number(e.target.value) } : x
                        )
                      )
                    }
                    className={inputCls}
                  >
                    {PRECOND_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {m === 0 ? (fi ? "Ei esil." : "No precond") : `+${m} min`}
                      </option>
                    ))}
                  </select>
                </div>
                <DepartureMargin value={rp.departure_margin_min ?? 0} auto={rp.auto_margin}
                  onAuto={rp.strategy === "cheapest" ? (selected) =>
                    setRepeating(repeating.map(x => x.id === rp.id ? { ...x, auto_margin: selected } : x))
                    : undefined}
                  onChange={(value) =>
                    setRepeating(repeating.map((x) =>
                      x.id === rp.id ? { ...x, auto_margin: false, departure_margin_min: value } : x
                    ))
                  } />
              </details>
            </div>
          ))}

          <button
            type="button"
            onClick={addRepeating}
            className="evcc-inset inline-flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold transition hover:border-emerald-500/50"
          >
            <Plus className="h-4 w-4 text-emerald-500" />
            {fi ? "Lisää toistuva suunnitelma" : "Add repeating plan"}
          </button>
        </div>
      )}

      {changed && <p role="alert" className="mt-4 text-sm text-amber-700 dark:text-amber-300">{conflict}</p>}
      {/* Footer actions */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--evcc-border)] pt-4">
        <div>
          {changedDeparture && <button type="button" className="min-h-10 text-xs font-semibold underline"
            disabled={saving || changed} onClick={() => void save(false, true)}>
            {fi ? "Palauta viikkoaika" : "Restore weekly departure"}
          </button>}
          {tab === "once" && settings.smart.planner_enabled && (
            <button
              type="button"
              disabled={saving || changed}
              onClick={() => void disableOneTime()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-600 transition hover:bg-rose-500/15 dark:text-rose-300"
            >
              <PowerOff className="h-3.5 w-3.5" />
              {fi ? "Poista suunnitelma" : "Clear plan"}
            </button>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="evcc-inset rounded-xl px-4 py-2 text-xs font-medium transition hover:border-emerald-500/40"
          >
            {fi ? "Peruuta" : "Cancel"}
          </button>
          <button
            type="button"
            disabled={changed || saving || (tab !== "repeating" && (!departure || !preview?.departure_at))}
            onClick={() => void save()}
            className={(showActivate
              ? "evcc-inset" : "bg-emerald-400 text-slate-950") +
              " min-h-10 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"}
          >
            {saving
              ? fi
                ? "Tallennetaan..."
                : "Saving..."
              : tab === "once" && !enabled
                ? fi ? "Tallenna luonnos" : "Save draft"
                : occurrence ? (fi ? "Muuta vain tämä lähtö" : "Change only this departure") : fi ? "Tallenna" : "Save"}
          </button>
          {showActivate && <button type="button"
            disabled={changed || saving || (tab !== "repeating" && (!departure || !preview?.departure_at))}
            className="min-h-10 rounded-xl bg-emerald-400 px-4 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50"
            onClick={() => void save(true)}>
            {fi ? "Tallenna ja ota käyttöön" : "Save and activate Smart"}
          </button>}
        </div>
      </div>
    </ModalShell>
  );
}
