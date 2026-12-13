import { useEffect, useState } from "react";
import { AlertTriangle, Plus, Trash2 } from "lucide-react";
import { api } from "../../api/client";
import { formatTime } from "../../i18n/formatReason";
import { useI18n } from "../../i18n/I18nContext";
import { ModalShell } from "./ModalShell";
import { PriceScheduleChart } from "../PriceScheduleChart";
import type {
  AppSettings,
  ChargePlan,
  LiveSnapshot,
  PlannerTargetType,
  PlanStrategy,
  PricesResponse,
  RepeatingPlan,
} from "../../types/api";

const WEEKDAYS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAYS_FI = ["Ma", "Ti", "Ke", "To", "Pe", "La", "Su"];

export function ChargingPlanModal({
  settings,
  prices,
  onClose,
  onSaved,
}: {
  settings: AppSettings;
  prices: PricesResponse | null;
  onClose: () => void;
  onSaved: (snap: LiveSnapshot) => void;
}) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const dayNames = fi ? WEEKDAYS_FI : WEEKDAYS_EN;

  const [tab, setTab] = useState<"once" | "repeating">("once");
  const [enabled, setEnabled] = useState(settings.smart.planner_enabled);
  const [targetType, setTargetType] = useState<PlannerTargetType>(
    settings.smart.planner_target_type
  );
  const [targetValue, setTargetValue] = useState(settings.smart.planner_target_value);
  const [departure, setDeparture] = useState(() => {
    const local = (d: Date) => formatTime(d, "sv-SE", settings.site.timezone, {
      year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit",minute:"2-digit",hourCycle:"h23"
    }).replace(" ", "T");
    const saved = settings.smart.planner_departure_time;
    if (saved.includes("T") && Date.parse(saved) > Date.now()) return local(new Date(saved));
    const time = saved.includes("T") ? local(new Date(saved)).slice(-5) : saved;
    const today = local(new Date());
    const date = new Date(today.slice(0,10));
    if (time <= today.slice(-5)) date.setUTCDate(date.getUTCDate()+1);
    return date.toISOString().slice(0,10)+"T"+time;
  });
  const [error,setError] = useState("");
  const [strategy, setStrategy] = useState<PlanStrategy>(
    settings.smart.planner_strategy || "cheapest"
  );
  const [useSolar, setUseSolar] = useState(settings.smart.solar_forecast_enabled);
  const [repeating, setRepeating] = useState<RepeatingPlan[]>(settings.smart.repeating_plans || []);
  const [preview, setPreview] = useState<ChargePlan | null>(null);
  const [saving, setSaving] = useState(false);

  // Live preview as user tweaks target / departure / strategy
  useEffect(() => {
    let active = true;
    setPreview(null);
    setError("");
    if (!departure) return;
    api
      .previewPlanner({
        target_type: targetType,
        target_value: Number(targetValue),
        departure_time: departure,
        strategy,
        solar_forecast_enabled: useSolar,
      })
      .then((res) => {
        if (active) setPreview(res);
      })
      .catch(() => { if (active) setError(fi ? "Tarkista tavoite ja valitse lähtö seuraavan kahdeksan päivän aikana." : "Check the target and choose a departure in the next eight days."); });
    return () => {
      active = false;
    };
  }, [targetType, targetValue, departure, strategy, useSolar]);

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
        weekdays: [0, 1, 2, 3, 4],
        departure_time: "07:00",
        target_type: "soc",
        target_value: 80,
        strategy: "cheapest",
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

  const save = async () => {
    setSaving(true);
    try {
      const next = await api.updatePlanner({
        planner_enabled: enabled,
        planner_target_type: targetType,
        planner_target_value: Number(targetValue),
        planner_departure_time: departure,
        planner_strategy: strategy,
        repeating_plans: repeating,
        solar_forecast_enabled: useSolar,
      });
      onSaved(next);
      onClose();
    } catch {
      setError(fi ? "Tarkista lähtöaika ja tavoite." : "Check the departure date, time and target.");
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    "evcc-inset w-full rounded-xl px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none";

  return (
    <ModalShell
      title={fi ? "Lataussuunnitelma" : "Charging Plan"}
      subtitle={
        fi
          ? "Valitsee halvimmat pörssitunnit ja huomioi aurinkoennusteen ennen lähtöaikaa."
          : "Schedules charging in the lowest-cost slots & solar windows before departure."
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
          {fi ? `Toistuvat viikkoajat (${repeating.length})` : `Repeating Plans (${repeating.length})`}
        </button>
      </div>

      {tab === "once" ? (
        <div className="space-y-4">
          <label className="evcc-inset flex cursor-pointer items-center justify-between rounded-xl px-4 py-3 text-sm font-medium">
            <span>{fi ? "Kertaluonteinen suunnitelma käytössä" : "Enable one-time departure plan"}</span>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs text-slate-500">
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
              <label className="mb-1 block text-xs text-slate-500">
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
              <label className="mb-1 block text-xs text-slate-500">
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

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-slate-500">
                {fi ? "Optimointistrategia" : "Optimization Strategy"}
              </label>
              <select
                value={strategy}
                onChange={(e) => setStrategy(e.target.value as PlanStrategy)}
                className={inputCls}
              >
                <option value="cheapest">
                  {fi ? "Halvimmat jaksot (hajautettu)" : "Cheapest slots (split)"}
                </option>
                <option value="continuous">
                  {fi ? "Halvin yhtenäinen jakso" : "Cheapest continuous block"}
                </option>
                <option value="late">
                  {fi ? "Valmis juuri ennen lähtöä (lämmin akku)" : "Finish just-in-time (warm battery)"}
                </option>
              </select>
            </div>
            <label className="flex items-center gap-2.5 self-end pb-2 text-xs">
              <input
                type="checkbox"
                checked={useSolar}
                onChange={(e) => setUseSolar(e.target.checked)}
                className="h-4 w-4 accent-amber-400"
              />
              <span>{fi ? "Huomioi aurinkotuottoennuste" : "Factor in predicted solar output"}</span>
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
                <span className="flex items-center gap-1.5 font-medium">
                  {preview.deadline_warning && <AlertTriangle className="h-4 w-4 text-amber-500" />}
                  {preview.deadline_warning ? (fi ? (preview.shortfall_kwh > 0 ? "Energiaa puuttuu " + preview.shortfall_kwh.toFixed(2) + " kWh" : "Varaustieto puuttuu. Valitse kWh.") : preview.message) : preview.slots_required === 0 && preview.expected_solar_kwh > 0
                    ? fi
                      ? `Aurinkoennuste (+${preview.expected_solar_kwh.toFixed(1)} kWh) kattaa tavoitteen`
                      : preview.message
                    : fi
                      ? `Arvioitu kustannus €${preview.estimated_cost.toFixed(2)} • ${Object.keys(preview.amps_by_slot).length} × 15 min jaksoa`
                      : `Est. cost €${preview.estimated_cost.toFixed(2)} • ${Object.keys(preview.amps_by_slot).length} × 15-min slots`}
                </span>
                <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400">
                  {preview.expected_solar_kwh > 0.1 && (
                    <span className="text-amber-500">+{preview.expected_solar_kwh.toFixed(1)} kWh ☀</span>
                  )}
                  {preview.estimated_finish_at && (
                    <span>
                      {fi ? "Valmis" : "Done"}{" "}
                      <strong>
                        {formatTime(preview.estimated_finish_at, locale, settings.site.timezone)}
                      </strong>
                    </span>
                  )}
                </div>
              </div>
              <PriceScheduleChart prices={previewPrices} compact />
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {repeating.length === 0 && (
            <p className="py-6 text-center text-xs text-slate-500">
              {fi
                ? "Ei toistuvia viikkosuunnitelmia. Lisää esim. Ma–Pe klo 07:00 → 80%."
                : "No repeating plans yet. Add e.g. Mon–Fri 07:00 → 80%."}
            </p>
          )}
          {repeating.map((rp) => (
            <div key={rp.id} className="evcc-inset space-y-3 rounded-xl p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={rp.active}
                    onChange={(e) =>
                      setRepeating(
                        repeating.map((x) => (x.id === rp.id ? { ...x, active: e.target.checked } : x))
                      )
                    }
                    className="h-4 w-4 accent-emerald-500"
                  />
                  {rp.departure_time} ·{" "}
                  {rp.target_type === "soc" ? `${rp.target_value}%` : `${rp.target_value} kWh`}
                </label>
                <button
                  type="button"
                  onClick={() => setRepeating(repeating.filter((x) => x.id !== rp.id))}
                  className="text-rose-500 hover:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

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
                          : "evcc-card text-slate-500 hover:text-slate-900 dark:hover:text-white"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-3 gap-2">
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
                <input
                  type="number"
                  min={10}
                  max={100}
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
                  <option value="cheapest">{fi ? "Halvin" : "Cheapest"}</option>
                  <option value="continuous">{fi ? "Yhtenäinen" : "Continuous"}</option>
                  <option value="late">{fi ? "Juuri ennen" : "Just-in-time"}</option>
                </select>
              </div>
            </div>
          ))}

          <button
            type="button"
            onClick={addRepeating}
            className="evcc-inset inline-flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold hover:border-emerald-500"
          >
            <Plus className="h-4 w-4 text-emerald-500" />
            {fi ? "Lisää toistuva suunnitelma" : "Add repeating plan"}
          </button>
        </div>
      )}

      {/* Footer actions */}
      <div className="mt-5 flex justify-end gap-2 border-t border-[var(--evcc-border)] pt-4">
        <button
          type="button"
          onClick={onClose}
          className="evcc-inset rounded-xl px-4 py-2 text-xs font-medium transition hover:border-emerald-500/40"
        >
          {fi ? "Peruuta" : "Cancel"}
        </button>
        <button
          type="button"
          disabled={saving || (enabled && (!departure || !preview?.departure_at))}
          onClick={save}
          className="rounded-xl bg-gradient-to-b from-emerald-400 to-emerald-500 px-5 py-2 text-xs font-semibold text-slate-950 shadow-sm transition hover:brightness-105 disabled:opacity-50"
        >
          {saving ? (fi ? "Tallennetaan..." : "Saving...") : fi ? "Tallenna suunnitelma" : "Save Plan"}
        </button>
      </div>
    </ModalShell>
  );
}
