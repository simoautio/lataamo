import { useState } from "react";
import { Coins, Leaf } from "lucide-react";
import { api } from "../../api/client";
import { useI18n } from "../../i18n/I18nContext";
import { ModalShell } from "./ModalShell";
import { PriceScheduleChart } from "../PriceScheduleChart";
import type { AppSettings, LiveSnapshot, PricesResponse } from "../../types/api";

export function SmartCostModal({
  settings,
  snapshot,
  prices,
  onClose,
  onSaved,
}: {
  settings: AppSettings;
  snapshot?: LiveSnapshot | null;
  prices: PricesResponse | null;
  onClose: () => void;
  onSaved: (snap: LiveSnapshot) => void;
}) {
  const { lang } = useI18n();
  const fi = lang === "fi";
  const [enabled, setEnabled] = useState(settings.smart.price_threshold_enabled);
  const [costType, setCostType] = useState<"price" | "co2">(
    settings.smart.smart_cost_type ?? "price"
  );
  const [limitC, setLimitC] = useState(settings.smart.price_threshold_c);
  const [co2Limit, setCo2Limit] = useState(settings.smart.co2_threshold_g_kwh ?? 150);
  const [saving, setSaving] = useState(false);

  const hasCo2Sensor = Boolean(settings.home_assistant.co2_entity);

  // Live preview: highlight bars below `limitC` immediately as user drags slider!
  const previewPrices: PricesResponse | null = prices
    ? {
        ...prices,
        price_threshold_enabled: enabled && costType === "price",
        price_threshold_c: limitC,
        slots: prices.slots.map((s) => ({
          ...s,
          below_threshold:
            enabled && costType === "price" && s.known !== false && s.total_price_c_kwh <= limitC,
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
        smart_cost_type: costType,
        co2_threshold_g_kwh: co2Limit,
      });
      onSaved(next);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title={fi ? "Älykäs latausraja" : "Smart Cost Limit"}
      subtitle={
        fi
          ? "Ilman lähtösuunnitelmaa Älykäs-tila lataa, kun sähkön hinta tai CO₂-päästöt alittavat rajan."
          : "Without a departure plan, Smart mode charges automatically when price or CO₂ intensity is at or below this limit."
      }
      onClose={onClose}
    >
      <div className="space-y-4">
        {/* Price vs CO2 Mode Switcher */}
        <div className="evcc-inset grid grid-cols-2 gap-1 rounded-xl p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setCostType("price")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
              costType === "price"
                ? "bg-gradient-to-b from-emerald-400 to-emerald-500 text-slate-950 shadow-xs"
                : "text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
            }`}
          >
            <Coins className="h-3.5 w-3.5" />
            {fi ? "Hinta (snt/kWh)" : "Price (c/kWh)"}
          </button>
          <button
            type="button"
            onClick={() => setCostType("co2")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
              costType === "co2"
                ? "bg-gradient-to-b from-emerald-400 to-emerald-500 text-slate-950 shadow-xs"
                : "text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
            }`}
          >
            <Leaf className="h-3.5 w-3.5" />
            {fi ? "CO₂ (g/kWh)" : "CO₂ (g/kWh)"}
          </button>
        </div>

        <label className="evcc-inset flex cursor-pointer items-center justify-between rounded-xl px-4 py-3 text-sm font-medium">
          <span>
            {costType === "co2"
              ? fi
                ? "Automaattinen lataus alle CO₂-rajan"
                : "Auto-charge below CO₂ limit"
              : fi
                ? "Automaattinen lataus alle hintarajan"
                : "Auto-charge below price limit"}
          </span>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-4 w-4 accent-emerald-500"
          />
        </label>

        {costType === "price" ? (
          <>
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
          </>
        ) : (
          <div className="evcc-inset space-y-3 rounded-xl p-4">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-[var(--evcc-muted)]">
                {fi ? "CO₂-intensiteettiraja" : "Grid CO₂ intensity limit"}
              </span>
              <span className="text-2xl font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                {Math.round(co2Limit)} g/kWh
              </span>
            </div>

            <input
              type="range"
              min={0}
              max={600}
              step={10}
              disabled={!enabled}
              value={co2Limit}
              onChange={(e) => setCo2Limit(Number(e.target.value))}
              className="w-full"
            />

            <div className="flex justify-between text-caption text-[var(--evcc-muted)] tabular-nums">
              <span>0 g/kWh</span>
              <span className="font-medium text-[var(--evcc-text)]">
                {snapshot?.telemetry.co2_g_kwh != null
                  ? `${fi ? "Nyt" : "Now"}: ${Math.round(snapshot.telemetry.co2_g_kwh)} g/kWh`
                  : "300 g/kWh"}
              </span>
              <span>600 g/kWh</span>
            </div>

            {!hasCo2Sensor && (
              <p className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-caption text-amber-700 dark:text-amber-300">
                {fi
                  ? "Määritä CO₂-anturi kohdassa Asetukset → Sähkön hinta → Lisäasetukset."
                  : "Configure a CO₂ intensity sensor in Settings → Electricity price → Advanced."}
              </p>
            )}
          </div>
        )}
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
