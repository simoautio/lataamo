import { useState } from "react";
import { api } from "../../api/client";
import { useI18n } from "../../i18n/I18nContext";
import { ModalShell } from "./ModalShell";
import { PriceScheduleChart } from "../PriceScheduleChart";
import type { AppSettings, LiveSnapshot, PricesResponse } from "../../types/api";

export function SmartCostModal({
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
  const { lang } = useI18n();
  const fi = lang === "fi";
  const [enabled, setEnabled] = useState(settings.smart.price_threshold_enabled);
  const [limitC, setLimitC] = useState(settings.smart.price_threshold_c);
  const [saving, setSaving] = useState(false);

  // Live preview: highlight bars below `limitC` immediately as user drags slider!
  const previewPrices: PricesResponse | null = prices
    ? {
        ...prices,
        price_threshold_enabled: enabled,
        price_threshold_c: limitC,
        slots: prices.slots.map((s) => ({
          ...s,
          below_threshold: enabled && s.known !== false && s.total_price_c_kwh <= limitC,
        })),
      }
    : null;

  const matchingSlots =
    previewPrices?.slots.filter((s) => s.below_threshold && new Date(s.slot_end) >= new Date())
      .length ?? 0;
  const matchingHours = (matchingSlots * 0.25).toFixed(1);

  const save = async () => {
    setSaving(true);
    try {
      const next = await api.updatePlanner({
        price_threshold_enabled: enabled,
        price_threshold_c: limitC,
      });
      onSaved(next);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title={fi ? "Älykäs hintaraja" : "Smart Cost Limit"}
      subtitle={
        fi
          ? "Ilman lähtösuunnitelmaa Älykäs-tila lataa, kun kokonaishinta on enintään tämä raja."
          : "Without a departure plan, Smart mode charges at or below this price."
      }
      onClose={onClose}
    >
      <div className="space-y-4">
        <label className="evcc-inset flex cursor-pointer items-center justify-between rounded-xl px-4 py-3 text-sm font-medium">
          <span>{fi ? "Automaattinen lataus alle hintarajan" : "Auto-charge below price limit"}</span>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-4 w-4 accent-emerald-500"
          />
        </label>

        <div className="evcc-inset space-y-3 rounded-xl p-4">
          <div className="flex items-baseline justify-between">
            <span className="text-xs text-[var(--evcc-muted)]">
              {fi ? "Hintaraja (sis. siirto & vero)" : "Price limit (incl. fees)"}
            </span>
            <span className="text-2xl font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
              {limitC.toFixed(1)} {fi ? "snt/kWh" : "c/kWh"}
            </span>
          </div>

          <input
            type="range"
            min={-5}
            max={35}
            step={0.5}
            disabled={!enabled}
            value={limitC}
            onChange={(e) => setLimitC(Number(e.target.value))}
            className="w-full"
          />

          <div className="flex justify-between text-caption text-[var(--evcc-muted)] tabular-nums">
            <span>-5 {fi ? "snt" : "c"}</span>
            <span className="font-medium text-[var(--evcc-text)]">
              {enabled
                ? fi
                  ? `${matchingHours} h alittaa rajan tulevina tunteina`
                  : `${matchingHours} h below limit in upcoming slots`
                : fi
                  ? "Pois käytöstä"
                  : "Disabled"}
            </span>
            <span>35 {fi ? "snt" : "c"}</span>
          </div>
        </div>

        <PriceScheduleChart prices={previewPrices} compact />
      </div>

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
          disabled={saving}
          onClick={save}
          className="rounded-xl bg-gradient-to-b from-emerald-400 to-emerald-500 px-5 py-2 text-xs font-semibold text-slate-950 shadow-sm transition hover:brightness-105 disabled:opacity-50"
        >
          {saving ? (fi ? "Tallennetaan..." : "Saving...") : fi ? "Tallenna raja" : "Save Limit"}
        </button>
      </div>
    </ModalShell>
  );
}
