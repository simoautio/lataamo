import { useEffect, useState } from "react";
import { AlertTriangle, Flame, Plus, PowerOff, Trash2 } from "lucide-react";
import { api } from "../../api/client";
import { formatTime } from "../../i18n/formatReason";
import { useI18n } from "../../i18n/I18nContext";
import { ModalShell } from "./ModalShell";
import { EfficiencyNote, StrategyComparison, strategyLabels } from "../StrategyComparison";
import { PlanCostSummary } from "../PlanCostSummary";
import { PowerPrediction } from "../Predictions";
import { DepartureMargin, ScheduleTiming } from "../ScheduleTiming";
import { PriceScheduleChart } from "../PriceScheduleChart";
import type {
  AppSettings,
  PlanPreview,
  LiveSnapshot,
  PlannerTargetType,
  PlanStrategy,
  PricesResponse,
  RepeatingPlan,
} from "../../types/api";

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

export function ChargingPlanModal({
  settings,
  needsActivation,
  prices,
  onClose,
  onSaved,
}: {
  settings: AppSettings;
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

  const [tab, setTab] = useState<"once" | "repeating">("once");
  const [enabled, setEnabled] = useState(settings.smart.planner_enabled);
  const [targetType, setTargetType] = useState<PlannerTargetType>(
    settings.smart.planner_target_type
  );
  const [targetValue, setTargetValue] = useState(settings.smart.planner_target_value);
  const [departure, setDeparture] = useState(() => {
    const saved = settings.smart.planner_departure_time;
    if (saved.includes("T") && Date.parse(saved) > Date.now()) {
      return formatLocalDatetime(new Date(saved), tz);
    }
    const hhmm = saved.includes("T") ? formatLocalDatetime(new Date(saved), tz).slice(-5) : saved;
    return nextClockDatetime(hhmm, tz);
  });
  const [error, setError] = useState("");
  const [strategy, setStrategy] = useState<PlanStrategy>(
    settings.smart.planner_strategy || "cheapest"
  );
  const [preconditionMin, setPreconditionMin] = useState(
    settings.smart.planner_precondition_min ?? 0
  );
  const [auto, setAuto] = useState(settings.smart.planner_auto_margin ?? false);
  const [margin, setMargin] = useState(settings.smart.planner_departure_margin_min ?? 0);
  const [useSolar, setUseSolar] = useState(settings.smart.solar_forecast_enabled);
  const [repeating, setRepeating] = useState<RepeatingPlan[]>(settings.smart.repeating_plans || []);
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  const [saving, setSaving] = useState(false);

  // Live preview as user tweaks target / departure / strategy / preconditioning
  useEffect(() => {
    let active = true;
    setPreview(null);
    setError("");
    if (!departure) return;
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
  }, [targetType, targetValue, departure, strategy, preconditionMin, margin, auto, useSolar, fi]);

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
    setEnabled(true);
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

  const canActivate = tab === "once" || repeating.some(rp =>
    rp.active && rp.weekdays.length && (!rp.vehicle_id || rp.vehicle_id === settings.smart.active_vehicle_id));
  const showActivate = (needsActivation || (tab === "once" && !enabled)) && canActivate;
  const changed = revision !== settings.settings_revision;
  const save = async (activate = false) => {
    setSaving(true);
    try {
      const next = await api.updatePlanner({
        expected_revision: revision,
        activate_smart: activate,
        planner_enabled: enabled || (activate && tab === "once"),
        planner_target_type: targetType,
        planner_target_value: Number(targetValue),
        planner_departure_time: departure,
        planner_strategy: strategy,
        planner_precondition_min: preconditionMin,
        planner_departure_margin_min: margin,
        planner_auto_margin: auto,
        repeating_plans: repeating,
        solar_forecast_enabled: useSolar,
      });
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
    "evcc-inset w-full rounded-xl px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none";

  const labels = strategyLabels(fi);

  return (
    <ModalShell
      title={fi ? "Lataussuunnitelma" : "Charging Plan"}
      subtitle={
        fi
          ? "Vertaa latauksen hintaa, aurinkosähkön osuutta ja valmistumisaikaa."
          : "Compare cost, solar share and finish time for your departure."
      }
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

      {/* Tabs: One-Time vs Repeating Weekly */}
      <div className="evcc-inset mb-4 grid grid-cols-2 gap-1 rounded-xl p-1 text-xs font-semibold">
        <button
          type="button"
          onClick={() => setTab("once")}
          className={`rounded-lg py-2 transition ${
            tab === "once"
              ? "bg-gradient-to-b from-emerald-400 to-emerald-500 text-slate-950 shadow-xs"
              : "text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
          }`}
        >
          {fi ? "Kertaluonteinen lähtö" : "One-Time Departure"}
        </button>
        <button
          type="button"
          onClick={() => setTab("repeating")}
          className={`rounded-lg py-2 transition ${
            tab === "repeating"
              ? "bg-gradient-to-b from-emerald-400 to-emerald-500 text-slate-950 shadow-xs"
              : "text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
          }`}
        >
          {fi
            ? `Toistuvat viikkoajat (${repeating.length})`
            : `Repeating Plans (${repeating.length})`}
        </button>
      </div>

      {tab === "once" ? (
        <div className="space-y-4">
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

          {/* Quick departure presets */}
          <div className="flex flex-wrap items-center gap-1.5 text-caption">
            <span className="mr-1 text-[var(--evcc-muted)]">{fi ? "Pikavalinta:" : "Quick:"}</span>
            {(
              [
                { id: "07:00", label: fi ? "Huomenna 07:00" : "Next 07:00" },
                { id: "08:00", label: fi ? "Huomenna 08:00" : "Next 08:00" },
                { id: "4h", label: "+4h" },
                { id: "8h", label: "+8h" },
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

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs text-[var(--evcc-muted)]">
                {fi ? "Tavoitetyyppi" : "Target Type"}
              </label>
              <select
                value={targetType}
                onChange={(e) => setTargetType(e.target.value as PlannerTargetType)}
                className={inputCls}
              >
                <option value="soc">{fi ? "Varaustaso (SoC %)" : "Battery SoC (%)"}</option>
                <option value="kwh">{fi ? "Energia (kWh)" : "Energy (kWh)"}</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--evcc-muted)]">
                {targetType === "soc" ? (fi ? "Tavoite %" : "Target %") : "kWh"}
              </label>
              <input
                type="number"
                min={targetType === "soc" ? 20 : 1}
                max={targetType === "soc" ? 100 : 150}
                value={targetValue}
                onChange={(e) => setTargetValue(Number(e.target.value))}
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--evcc-muted)]">
                {fi ? "Lähtöaika" : "Departure Time"}
              </label>
              <input
                type="datetime-local"
                aria-label={fi ? "Lähtöaika" : "Departure"}
                value={departure}
                onChange={(e) => setDeparture(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>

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
          {preview?.awaiting_tomorrow_prices && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              {fi ? "Osa hinnoista on arvioita." : "Some prices are estimates."}
            </p>
          )}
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
                        ? "Energiaa puuttuu " + preview.shortfall_kwh.toFixed(2) + " kWh"
                        : "Varaustieto puuttuu. Valitse kWh."
                      : preview.message
                    : preview.target_kwh_remaining <= 0
                      ? fi ? "Tavoite saavutettu" : "Target reached"
                      : `${labels[preview.strategy]} · ${Object.keys(preview.amps_by_slot).length} ${fi ? "latausjaksoa" : "charging intervals"}`}
                </span>
                <div className="flex items-center gap-3 text-[var(--evcc-muted)] tabular-nums">
                  {preview.expected_solar_kwh > 0.1 && (
                    <span className="text-amber-500">
                      +{preview.expected_solar_kwh.toFixed(1)} kWh ☀
                    </span>
                  )}
                  {preview.estimated_finish_at && !preview.deadline_warning && (
                    <span>
                      {preview.power_estimate?.schedule_risk
                        ? fi ? "Lopetus" : "End"
                        : fi ? "Valmis" : "Done"}{" "}
                      <strong className="text-[var(--evcc-text)]">
                        {formatTime(preview.estimated_finish_at, locale, tz)}
                      </strong>
                    </span>
                  )}
                </div>
              </div>
              <PlanCostSummary plan={preview} fi={fi} compact />
              <PriceScheduleChart prices={previewPrices} compact />
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {repeating.length === 0 && (
            <p className="py-6 text-center text-xs text-[var(--evcc-muted)]">
              {fi
                ? "Ei toistuvia viikkosuunnitelmia. Lisää esim. Ma–Pe klo 07:00 → 80%."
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
                  {rp.departure_time} ·{" "}
                  {rp.target_type === "soc" ? `${rp.target_value}%` : `${rp.target_value} kWh`}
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
                    <option key={v.id} value={v.id}>{v.name}</option>)}
                  {rp.vehicle_id && !settings.vehicles.some(v => v.id === rp.vehicle_id) &&
                    <option value={rp.vehicle_id}>{fi ? "Poistettu auto" : "Removed car"}</option>}
                </select>
              </label>
              {/* Weekday toggles */}
              <div className="flex flex-wrap gap-1.5">
                {dayNames.map((label, idx) => {
                  const on = rp.weekdays.includes(idx);
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => toggleDay(rp.id, idx)}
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

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <input
                  type="time"
                  value={rp.departure_time}
                  onChange={(e) =>
                    setRepeating(
                      repeating.map((x) =>
                        x.id === rp.id ? { ...x, departure_time: e.target.value } : x
                      )
                    )
                  }
                  className={inputCls}
                />
                <select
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
                  <option value="soc">SoC %</option>
                  <option value="kwh">kWh</option>
                </select>
                <input
                  type="number"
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
            disabled={changed || saving || (enabled && (!departure || !preview?.departure_at))}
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
                : fi ? "Tallenna suunnitelma" : "Save Plan"}
          </button>
          {showActivate && <button type="button"
            disabled={changed || saving || ((enabled || tab === "once") && (!departure || !preview?.departure_at))}
            className="min-h-10 rounded-xl bg-emerald-400 px-4 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50"
            onClick={() => void save(true)}>
            {fi ? "Tallenna ja ota käyttöön" : "Save and activate Smart"}
          </button>}
        </div>
      </div>
    </ModalShell>
  );
}
