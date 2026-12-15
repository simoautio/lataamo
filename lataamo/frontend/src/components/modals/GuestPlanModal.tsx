import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { api } from "../../api/client";
import { formatTime } from "../../i18n/formatReason";
import { useI18n } from "../../i18n/I18nContext";
import { PlanCostSummary } from "../PlanCostSummary";
import { PriceScheduleChart } from "../PriceScheduleChart";
import { formatLocalDatetime, nextClockDatetime } from "./ChargingPlanModal";
import { ModalShell } from "./ModalShell";
import type { AppSettings, ChargePlan, LiveSnapshot, PricesResponse } from "../../types/api";

const HOUR_PRESETS = [1, 2, 4, 6, 8];

/**
 * Plan for a guest car. Lataamo knows nothing about its battery, so the user
 * chooses how many hours to charge and when the car must be done. The hours are
 * placed in the cheapest quarter-hours before that time.
 */
export function GuestPlanModal({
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
  const tz = settings.site.timezone;

  const [hours, setHours] = useState(settings.smart.guest_hours);
  const [departure, setDeparture] = useState(() => {
    const saved = settings.smart.guest_departure_time;
    if (saved.includes("T") && Date.parse(saved) > Date.now()) {
      return formatLocalDatetime(new Date(saved), tz);
    }
    const hhmm = saved.includes("T") ? formatLocalDatetime(new Date(saved), tz).slice(-5) : saved;
    return nextClockDatetime(hhmm, tz);
  });
  const [preview, setPreview] = useState<ChargePlan | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    setPreview(null);
    setError("");
    if (!departure || !(hours >= 0.5)) return;
    api
      .previewPlanner({
        target_type: "hours",
        target_value: hours,
        departure_time: departure,
        strategy: "cheapest",
        solar_forecast_enabled: settings.smart.solar_forecast_enabled,
      })
      .then((res) => {
        if (active) setPreview(res);
      })
      .catch(() => {
        if (active) {
          setError(
            fi
              ? "Valitse 0,5–24 tuntia ja lähtö seuraavan kahdeksan päivän aikana."
              : "Choose 0.5–24 hours and a departure within the next eight days."
          );
        }
      });
    return () => {
      active = false;
    };
  }, [hours, departure, settings.smart.solar_forecast_enabled, fi]);

  const previewPrices: PricesResponse | null = prices
    ? {
        ...prices,
        slots: prices.slots.map((s) => ({
          ...s,
          is_planned: preview
            ? Object.keys(preview.amps_by_slot).some(
                (p) => Math.abs(new Date(p).getTime() - new Date(s.slot_start).getTime()) < 60_000
              )
            : false,
        })),
      }
    : null;

  const save = async (enabled: boolean) => {
    setSaving(true);
    try {
      const next = await api.updatePlanner({
        guest_plan_enabled: enabled,
        guest_hours: hours,
        guest_departure_time: departure,
      });
      onSaved(next);
      onClose();
    } catch {
      setError(fi ? "Tarkista tuntimäärä ja lähtöaika." : "Check the hours and departure time.");
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    "evcc-inset w-full rounded-xl px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none";

  return (
    <ModalShell
      title={fi ? "Vieraan lataus" : "Guest charging"}
      subtitle={
        fi
          ? "Valitse kuinka monta tuntia ladataan ja mihin mennessä. Lataus ajoitetaan halvimmille tunneille."
          : "Choose how many hours to charge and by when. Charging is placed in the cheapest hours."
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

      <div className="space-y-4">
        <div className="evcc-inset space-y-3 rounded-xl p-4">
          <span className="text-xs text-[var(--evcc-muted)]">
            {fi ? "Latausaika (tuntia)" : "Charging time (hours)"}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {HOUR_PRESETS.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setHours(h)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  hours === h
                    ? "bg-emerald-500 text-slate-950"
                    : "evcc-card text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
                }`}
              >
                {h} h
              </button>
            ))}
          </div>
          <input
            type="number"
            min={0.5}
            max={24}
            step={0.5}
            value={hours}
            onChange={(e) => setHours(Number(e.target.value))}
            className={inputCls}
            aria-label={fi ? "Latausaika tunteina" : "Charging time in hours"}
          />
          <p className="text-caption text-[var(--evcc-muted)]">
            {fi
              ? "Tunti tarkoittaa tunnin latausta täydellä teholla. Aurinko ja sulakkeet otetaan huomioon."
              : "One hour means an hour of charging at full power. Solar and fuse limits are taken into account."}
          </p>
        </div>

        <label className="evcc-inset block rounded-xl p-4 text-xs">
          <span className="text-[var(--evcc-muted)]">
            {fi ? "Valmis viimeistään" : "Done by"}
          </span>
          <input
            type="datetime-local"
            value={departure}
            onChange={(e) => setDeparture(e.target.value)}
            className={`${inputCls} mt-2`}
          />
        </label>

        {preview && (
          <div className="space-y-3">
            {preview.deadline_warning ? (
              <p className="flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-600 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4 text-amber-500" />
                {preview.shortfall_kwh > 0
                  ? (fi ? "Aika ei riitä, energiaa puuttuu " : "Not enough time, short by ") +
                    preview.shortfall_kwh.toFixed(2) +
                    " kWh"
                  : preview.message}
              </p>
            ) : (
              preview.estimated_finish_at && (
                <p className="text-xs text-[var(--evcc-muted)]">
                  {fi ? "Arvioitu valmis" : "Estimated done"}{" "}
                  <strong className="text-[var(--evcc-text)]">
                    {formatTime(preview.estimated_finish_at, locale, tz)}
                  </strong>
                </p>
              )
            )}
            <PlanCostSummary plan={preview} fi={fi} compact />
            <PriceScheduleChart prices={previewPrices} compact />
          </div>
        )}
      </div>

      <div className="mt-5 flex justify-between gap-2 border-t border-[var(--evcc-border)] pt-4">
        <button
          type="button"
          disabled={saving || !settings.smart.guest_plan_enabled}
          onClick={() => save(false)}
          className="evcc-inset rounded-xl px-4 py-2 text-xs font-medium transition hover:border-rose-500/40 disabled:opacity-40"
        >
          {fi ? "Poista suunnitelma" : "Remove plan"}
        </button>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="evcc-inset rounded-xl px-4 py-2 text-xs font-medium transition hover:border-emerald-500/40"
          >
            {fi ? "Peruuta" : "Cancel"}
          </button>
          <button
            type="button"
            disabled={saving || !preview}
            onClick={() => save(true)}
            className="rounded-xl bg-gradient-to-b from-emerald-400 to-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 shadow-xs transition disabled:opacity-50"
          >
            {fi ? "Tallenna" : "Save"}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
