import { useEffect, useState } from "react";
import { AlertTriangle, CalendarClock, Sparkles } from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { AppSettings, LiveSnapshot, PlannerTargetType } from "../types/api";

export function PlannerCard({
  snapshot,
  settings,
  onUpdated,
}: {
  snapshot: LiveSnapshot;
  settings: AppSettings | null;
  onUpdated: (s: LiveSnapshot) => void;
}) {
  const { t, locale } = useI18n();
  const [thresholdEnabled, setThresholdEnabled] = useState(
    settings?.smart.price_threshold_enabled ?? true
  );
  const [thresholdC, setThresholdC] = useState(settings?.smart.price_threshold_c ?? 8.0);
  const [plannerEnabled, setPlannerEnabled] = useState(
    settings?.smart.planner_enabled ?? false
  );
  const [targetType, setTargetType] = useState<PlannerTargetType>(
    settings?.smart.planner_target_type ?? "kwh"
  );
  const [targetValue, setTargetValue] = useState(settings?.smart.planner_target_value ?? 25);
  const [departure, setDeparture] = useState(
    settings?.smart.planner_departure_time ?? "07:00"
  );
  const [useSolarForecast, setUseSolarForecast] = useState(
    settings?.smart.solar_forecast_enabled ?? true
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setThresholdEnabled(settings.smart.price_threshold_enabled);
    setThresholdC(settings.smart.price_threshold_c);
    setPlannerEnabled(settings.smart.planner_enabled);
    setTargetType(settings.smart.planner_target_type);
    setTargetValue(settings.smart.planner_target_value);
    setDeparture(settings.smart.planner_departure_time);
    setUseSolarForecast(settings.smart.solar_forecast_enabled);
  }, [settings]);

  const apply = async () => {
    setSaving(true);
    try {
      const next = await api.updatePlanner({
        price_threshold_enabled: thresholdEnabled,
        price_threshold_c: Number(thresholdC),
        planner_enabled: plannerEnabled,
        planner_target_type: targetType,
        planner_target_value: Number(targetValue),
        planner_departure_time: departure,
        solar_forecast_enabled: useSolarForecast,
      });
      onUpdated(next);
    } finally {
      setSaving(false);
    }
  };

  const plan = snapshot.plan;

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-lg">
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-medium uppercase tracking-wider text-slate-400">
            {t.planner.title}
          </h2>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={apply}
          className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {saving ? t.planner.applying : t.planner.apply}
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {/* Strategy 1: Price Threshold */}
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
          <label className="flex items-center justify-between text-xs font-medium text-slate-200">
            <span>{t.planner.autoChargeBelow}</span>
            <input
              type="checkbox"
              checked={thresholdEnabled}
              onChange={(e) => setThresholdEnabled(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
          </label>
          <div className="mt-3 flex items-center gap-2">
            <input
              type="number"
              step="0.5"
              value={thresholdC}
              disabled={!thresholdEnabled}
              onChange={(e) => setThresholdC(Number(e.target.value))}
              className="w-24 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-slate-100 disabled:opacity-40"
            />
            <span className="text-xs text-slate-400">{t.planner.priceUnitNote}</span>
          </div>
          <p className="mt-2 text-xs text-slate-500">{t.planner.priceHint}</p>
        </div>

        {/* Strategy 2: Target Departure Planner */}
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
          <label className="flex items-center justify-between text-xs font-medium text-slate-200">
            <span className="flex items-center gap-1.5">
              <CalendarClock className="h-3.5 w-3.5 text-sky-400" />
              {t.planner.departureSchedule}
            </span>
            <input
              type="checkbox"
              checked={plannerEnabled}
              onChange={(e) => setPlannerEnabled(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
          </label>

          <div className="mt-3 grid grid-cols-3 gap-2">
            <select
              value={targetType}
              disabled={!plannerEnabled}
              onChange={(e) => setTargetType(e.target.value as PlannerTargetType)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 disabled:opacity-40"
            >
              <option value="kwh">{t.planner.targetKwh}</option>
              <option value="soc">{t.planner.targetSoc}</option>
            </select>
            <input
              type="number"
              min={1}
              max={150}
              value={targetValue}
              disabled={!plannerEnabled}
              onChange={(e) => setTargetValue(Number(e.target.value))}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 disabled:opacity-40"
            />
            <input
              type="time"
              value={departure.length === 5 ? departure : "07:00"}
              disabled={!plannerEnabled}
              onChange={(e) => setDeparture(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 disabled:opacity-40"
            />
          </div>
          <label className="mt-2.5 flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={useSolarForecast}
              disabled={!plannerEnabled}
              onChange={(e) => setUseSolarForecast(e.target.checked)}
              className="h-3.5 w-3.5 accent-amber-400"
            />
            <span>{t.planner.useSolarForecast}</span>
          </label>
          <p className="mt-1.5 text-xs text-slate-500">{t.planner.departureHint}</p>
        </div>
      </div>

      {/* Live Plan Summary Banner */}
      {plan && plannerEnabled && (
        <div
          className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            plan.deadline_warning
              ? "border-amber-500/40 bg-amber-950/30 text-amber-200"
              : "border-slate-800 bg-slate-950/70 text-slate-300"
          }`}
        >
          <div className="flex items-center gap-2">
            {plan.deadline_warning && <AlertTriangle className="h-4 w-4 text-amber-400" />}
            <span>{plan.message}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-slate-400">
            {plan.expected_solar_kwh > 0.1 && (
              <span>
                {t.planner.expectedSolar}:{" "}
                <strong className="text-amber-300">+{plan.expected_solar_kwh.toFixed(1)} kWh</strong>
              </span>
            )}
            {plan.next_planned_start && (
              <span>
                {t.planner.next}:{" "}
                <strong className="text-sky-300">
                  {new Date(plan.next_planned_start).toLocaleTimeString(locale, {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </strong>
              </span>
            )}
            <span>
              {t.planner.estCost}:{" "}
              <strong className="text-slate-100">€{plan.estimated_cost.toFixed(2)}</strong>
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
