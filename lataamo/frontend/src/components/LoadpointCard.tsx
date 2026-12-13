import { useEffect, useState, type ChangeEvent } from "react";
import {
  Battery,
  CalendarClock,
  Car,
  ChevronRight,
  Flame,
  Plug,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Zap,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import { formatDuration, formatPower, formatStatusReason } from "../i18n/formatReason";
import { VehicleSocBar } from "./VehicleSocBar";
import type { AppSettings, ChargeMode, LiveSnapshot } from "../types/api";

export function LoadpointCard({
  snapshot,
  settings,
  onUpdated,
  onOpenPlanModal,
  onOpenSmartCostModal,
  onOpenSavingsModal,
}: {
  snapshot: LiveSnapshot;
  settings: AppSettings | null;
  onUpdated: (s: LiveSnapshot) => void;
  onOpenPlanModal: () => void;
  onOpenSmartCostModal: () => void;
  onOpenSavingsModal: () => void;
}) {
  const { lang, locale, t } = useI18n();
  const fi = lang === "fi";
  const [busy, setBusy] = useState(false);
  const [showQuickDrawer, setShowQuickDrawer] = useState(false);

  const vehicles = settings?.vehicles ?? [];
  const activeVehicle = snapshot.active_vehicle;
  const maxCurrent = useDraft(settings?.charger.max_current_a ?? 16, async (v) =>
    onUpdated(await api.updateVehicleLimits({ max_current_a: v }))
  );
  const minSoc = useDraft(activeVehicle?.min_soc_pct ?? 0, async (v) =>
    onUpdated(await api.updateVehicleLimits({ min_soc_pct: v }))
  );
  const isMock = snapshot.charger.protocol_version === "mock";
  const batEnabled = Boolean(settings?.battery.enabled);
  const batBoost = Boolean(settings?.battery.boost_active);

  const modes: { id: ChargeMode; label: string }[] = [
    { id: "off", label: t.modes.off },
    { id: "pv", label: t.modes.pv },
    { id: "min_pv", label: t.modes.min_pv },
    { id: "smart", label: t.modes.smart },
    { id: "now", label: t.modes.now },
  ];

  const handleMode = async (mode: ChargeMode) => {
    setBusy(true);
    try {
      onUpdated(await api.setMode(mode));
    } finally {
      setBusy(false);
    }
  };

  const handleVehicleChange = async (vehicleId: string) => {
    setBusy(true);
    try {
      onUpdated(await api.selectVehicle(vehicleId));
    } finally {
      setBusy(false);
    }
  };

  const toggleBatteryBoost = async () => {
    setBusy(true);
    try {
      onUpdated(await api.updateBatterySettings({ boost_active: !batBoost }));
    } finally {
      setBusy(false);
    }
  };

  const statusText = formatStatusReason(snapshot, lang, locale);
  const isCharging = snapshot.control_state === "charging";
  const isFault =
    snapshot.control_state === "fuse_paused" || snapshot.control_state === "fault";

  const activePlan = snapshot.plan;
  const planChipText =
    activePlan && activePlan.departure_at
      ? `${new Date(activePlan.departure_at).toLocaleTimeString(locale, {
          hour: "2-digit",
          minute: "2-digit",
        })} · ${
          activePlan.target_type === "soc"
            ? `${Math.round(activePlan.target_value)}%`
            : `${activePlan.target_value} kWh`
        }`
      : fi
        ? "Ei suunnitelmaa"
        : "No plan";

  const costChipText = settings?.smart.price_threshold_enabled
    ? `≤ ${settings.smart.price_threshold_c.toFixed(1)} ${fi ? "snt" : "c"}`
    : fi
      ? "Pois"
      : "Off";

  const d30 = snapshot.savings_summary?.["30d"];

  return (
    <section className="evcc-card overflow-hidden rounded-2xl shadow-sm">
      <div className="p-3 sm:p-5">
        {/* Loadpoint Header: Name + Vehicle Selector + Quick Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                isFault
                  ? "bg-rose-500"
                  : isCharging
                    ? "bg-emerald-500 animate-pulse"
                    : snapshot.charger.vehicle_plugged
                      ? "bg-sky-400"
                      : "bg-slate-400"
              }`}
            />
            <h2 className="text-lg font-medium">
              {settings?.site.loadpoint_name || "Wallbox Pulsar Plus"}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            {/* evcc-style Vehicle Selector */}
            {vehicles.length > 0 && (
              <div className="relative flex items-center">
                <Car className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
                <select
                  value={activeVehicle?.id ?? vehicles[0].id}
                  disabled={busy}
                  onChange={(e) => handleVehicleChange(e.target.value)}
                  className="evcc-inset cursor-pointer rounded-xl py-1.5 pr-3 pl-8 text-xs font-medium focus:border-emerald-500 focus:outline-none"
                >
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowQuickDrawer((v) => !v)}
              title={fi ? "Pika-asetukset" : "Quick controls"}
              className={`evcc-inset rounded-xl p-2 text-slate-500 hover:text-emerald-500 ${
                showQuickDrawer ? "border-emerald-500 text-emerald-500" : ""
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Crisp Localized Status Line */}
        <p
          className={`mt-2 text-sm font-medium ${
            isFault
              ? "text-rose-500"
              : isCharging
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-slate-500 dark:text-slate-400"
          }`}
        >
          {statusText}
        </p>

        {/* Interactive VehicleSoC Battery Bar */}
        <div className="mt-5">
          <VehicleSocBar snapshot={snapshot} settings={settings} onUpdated={onUpdated} />
        </div>

        {/* Clean 5-Mode evcc Segmented Control */}
        <div className="evcc-inset mt-5 flex flex-wrap gap-1 rounded-xl p-1">
          {modes.map((m) => {
            const active = snapshot.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                disabled={busy}
                onClick={() => handleMode(m.id)}
                className={`flex-1 rounded-lg px-1 py-2.5 text-xs font-medium transition sm:text-sm ${
                  active
                    ? m.id === "off"
                      ? "bg-slate-700 text-white shadow-sm dark:bg-slate-600"
                      : m.id === "now"
                        ? "bg-sky-700 text-white shadow-sm"
                        : "bg-emerald-500 text-slate-950 shadow-sm"
                    : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        {/* 3-Column Live Metrics Strip (evcc classic) */}
        <div className="mt-5 grid grid-cols-3 gap-2 wrap-anywhere border-t border-slate-200 pt-4 dark:border-slate-800">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {fi ? "Teho" : "Power"}
            </div>
            <div className="mt-0.5 text-base sm:text-lg font-medium">
              {formatPower(snapshot.charger.power_w)}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {snapshot.charger.offered_current_a} A · {snapshot.charger.active_phases}P
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {fi ? "Ladattu" : "Charged"}
            </div>
            <div className="mt-0.5 text-base sm:text-lg font-medium">
              {(snapshot.active_session?.total_kwh ?? 0).toFixed(1)} kWh
            </div>
            <div className="text-xs text-emerald-600 dark:text-emerald-400">
              {(snapshot.active_session?.solar_share_pct ?? 0).toFixed(0)}% ☀ · €
              {(snapshot.active_session?.total_cost ?? 0).toFixed(2)}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {fi ? "Kesto" : "Duration"}
            </div>
            <div className="mt-0.5 text-base sm:text-lg font-medium">
              {formatDuration(snapshot.session_duration_s)}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {snapshot.estimated_remaining_s
                ? `~${formatDuration(snapshot.estimated_remaining_s)} ${fi ? "jälj." : "rem"}`
                : snapshot.charger.status.replace(/([a-z])([A-Z])/g, "$1 $2")}
            </div>
          </div>
        </div>

        {/* Clickable Action Chips: Charging Plan, Smart Cost Limit, Battery Boost */}
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onOpenPlanModal}
            className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              activePlan && activePlan.departure_at
                ? "border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-300"
                : "evcc-inset text-slate-600 hover:border-emerald-500/50 dark:text-slate-300"
            }`}
          >
            <CalendarClock className="h-3.5 w-3.5" />
            <span>{fi ? "Suunnitelma" : "Plan"}:</span>
            <strong>{planChipText}</strong>
          </button>

          <button
            type="button"
            onClick={onOpenSmartCostModal}
            className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              settings?.smart.price_threshold_enabled
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                : "evcc-inset text-slate-600 hover:border-emerald-500/50 dark:text-slate-300"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{fi ? "Hintaraja" : "Cost Limit"}:</span>
            <strong>{costChipText}</strong>
          </button>

          {batEnabled && (
            <button
              type="button"
              disabled={busy}
              onClick={toggleBatteryBoost}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                batBoost
                  ? "border-teal-500/50 bg-teal-500/15 text-teal-600 dark:text-teal-300"
                  : "evcc-inset text-slate-600 hover:border-teal-500/50 dark:text-slate-300"
              }`}
            >
              <Battery className="h-3.5 w-3.5" />
              <span>{fi ? "Akku-boost" : "Battery Boost"}</span>
              <strong>{batBoost ? (fi ? "Päällä" : "On") : fi ? "Pois" : "Off"}</strong>
            </button>
          )}
        </div>

        {/* Quick Drawer: Max/Min Current + Min SoC + Built-in Simulator buttons */}
        {showQuickDrawer && settings && (
          <div className="evcc-inset mt-4 space-y-3 rounded-xl p-3.5 text-xs">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="flex justify-between text-slate-500 dark:text-slate-400">
                  <span>{fi ? "Maksimivirta" : "Max Current"}</span>
                  <strong className="text-slate-900 dark:text-slate-100">
                    {maxCurrent.value} A
                  </strong>
                </span>
                <input
                  type="range"
                  min={6}
                  max={32}
                  step={1}
                  {...maxCurrent}
                  className="accent-emerald-500"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="flex justify-between text-slate-500 dark:text-slate-400">
                  <span>{fi ? "Vähimmäisvaraus (Min SoC)" : "Emergency Min SoC"}</span>
                  <strong className="text-slate-900 dark:text-slate-100">
                    {minSoc.value}%
                  </strong>
                </span>
                <input
                  type="range"
                  min={0}
                  max={60}
                  step={5}
                  {...minSoc}
                  className="accent-rose-500"
                />
              </label>
            </div>

            {isMock && (
              <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={async () =>
                    onUpdated(
                      await api.updateSimulator({ plugged: !snapshot.charger.vehicle_plugged })
                    )
                  }
                  className="evcc-card inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs"
                >
                  <Plug className="h-3.5 w-3.5 text-emerald-500" />
                  {snapshot.charger.vehicle_plugged ? t.modes.unplugEv : t.modes.plugInEv}
                </button>
                <button
                  type="button"
                  onClick={async () =>
                    onUpdated(
                      await api.updateSimulator({
                        solar_w: snapshot.telemetry.solar_power_w > 1000 ? 0 : 7500,
                      })
                    )
                  }
                  className="evcc-card inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs"
                >
                  <Sun className="h-3.5 w-3.5 text-amber-400" />
                  {snapshot.telemetry.solar_power_w > 1000 ? t.modes.cloudPv : t.modes.sunnyPv}
                </button>
                <button
                  type="button"
                  onClick={async () =>
                    onUpdated(
                      await api.updateSimulator({
                        sauna_spike_w:
                          (snapshot.ocpp_diagnostics.sim_sauna_spike_w ?? 0) > 100 ? 0 : 9500,
                      })
                    )
                  }
                  className="evcc-card inline-flex items-center gap-1.5 rounded-lg border-rose-500/40 px-2.5 py-1.5 text-xs text-rose-500"
                >
                  <Flame className="h-3.5 w-3.5" />
                  {(snapshot.ocpp_diagnostics.sim_sauna_spike_w ?? 0) > 100
                    ? t.modes.saunaOff
                    : t.modes.saunaOn}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Clickable evcc Savings Footer Strip */}
      <button
        type="button"
        onClick={onOpenSavingsModal}
        className="flex w-full items-center justify-between border-t border-slate-200 bg-[var(--evcc-surface-alt)] px-3 py-3 text-xs transition hover:bg-sky-500/10 sm:px-5 dark:border-[var(--evcc-border)]"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-400">
            <Zap className="h-3.5 w-3.5" />
            {(d30?.solar_share_pct ?? 0).toFixed(0)}% {fi ? "aurinkoa" : "solar"}
          </span>
          <span>
            {(d30?.avg_price_c_kwh ?? 0).toFixed(1)} {fi ? "snt/kWh ka." : "c/kWh avg"}
          </span>
          <span>
            {fi ? "Säästö (30 pv):" : "Saved (30d):"}{" "}
            <strong className="text-emerald-600 dark:text-emerald-400">
              €{(d30?.estimated_savings ?? 0).toFixed(2)}
            </strong>
          </span>
        </div>
        <ChevronRight className="h-4 w-4 text-slate-400" />
      </button>
    </section>
  );
}

/** Slider state that saves once on release instead of on every step. */
function useDraft(saved: number, save: (value: number) => Promise<unknown>) {
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => setDraft(null), [saved]);
  const commit = () => {
    if (draft === null) return;
    if (draft === saved) return setDraft(null);
    save(draft).catch((err) => {
      setDraft(null);
      throw err; // surfaces in the app-level error toast
    });
  };
  return {
    value: draft ?? saved,
    onChange: (e: ChangeEvent<HTMLInputElement>) => setDraft(Number(e.target.value)),
    onPointerUp: commit,
    onKeyUp: commit,
    onBlur: commit,
  };
}
