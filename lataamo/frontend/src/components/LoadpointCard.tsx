import { useEffect, useState, type ChangeEvent } from "react";
import {
  Battery,
  CalendarClock,
  ChevronRight,
  Clock,
  CloudSun,
  Flame,
  Gauge,
  Plug,
  Power,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Zap,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import {
  formatCountdown,
  formatDuration,
  formatPower,
  ocppAdviceText,
  formatStatusReason,
  formatTime,
} from "../i18n/formatReason";
import { VehicleIcon } from "./VehicleIcon";
import { VehicleSocBar } from "./VehicleSocBar";
import type { AppSettings, ChargeMode, LiveSnapshot } from "../types/api";

export function LoadpointCard({
  snapshot,
  settings,
  onUpdated,
  onOpenPlanModal,
  onOpenSavingsModal,
}: {
  snapshot: LiveSnapshot;
  settings: AppSettings | null;
  onUpdated: (s: LiveSnapshot) => void;
  onOpenPlanModal: () => void;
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
  const minCurrent = useDraft(settings?.charger.min_current_a ?? 6, async (v) =>
    onUpdated(await api.updateVehicleLimits({ min_current_a: v }))
  );
  const minSoc = useDraft(activeVehicle?.min_soc_pct ?? 0, async (v) =>
    onUpdated(await api.updateVehicleLimits({ min_soc_pct: v }))
  );
  const limitEnergy = useDraft(settings?.smart.limit_energy_kwh ?? 0, async (v) =>
    onUpdated(await api.updateVehicleLimits({ limit_energy_kwh: v }))
  );
  const isMock = snapshot.charger.protocol_version === "mock";
  const batEnabled = Boolean(settings?.battery.enabled);
  const batBoost = Boolean(settings?.battery.boost_active);
  const phasesConfigured = settings?.charger.phases_configured ?? 0;

  const modes: { id: ChargeMode; label: string; icon: typeof Power }[] = [
    { id: "off", label: t.modes.off, icon: Power },
    { id: "pv", label: t.modes.pv, icon: Sun },
    { id: "min_pv", label: t.modes.min_pv, icon: CloudSun },
    { id: "smart", label: t.modes.smart, icon: Sparkles },
    { id: "now", label: t.modes.now, icon: Zap },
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

  const handlePhases = async (phases: 0 | 1 | 3) => {
    setBusy(true);
    try {
      onUpdated(await api.updateVehicleLimits({ phases_configured: phases }));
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

  const timeZone = settings?.site.timezone;
  const statusText = formatStatusReason(snapshot, lang, locale, timeZone);
  const isCharging = snapshot.control_state === "charging";
  const isFault = snapshot.control_state === "fault";

  // Countdown progress bar for enable/disable timers
  const totalDelayS =
    snapshot.control_state === "enable_pending"
      ? settings?.control.enable_delay_s ?? 60
      : snapshot.control_state === "disable_pending"
        ? settings?.control.disable_delay_s ?? 180
        : 0;
  const showCountdown = snapshot.countdown_s > 0 && totalDelayS > 0;
  const countdownPct = showCountdown
    ? Math.max(0, Math.min(100, ((totalDelayS - snapshot.countdown_s) / totalDelayS) * 100))
    : 0;

  const activePlan = snapshot.plan;
  const precondTag =
    activePlan?.precondition_min && activePlan.precondition_min > 0
      ? ` · +${activePlan.precondition_min}m`
      : "";
  const planChipText =
    activePlan && activePlan.departure_at
      ? `${formatTime(activePlan.departure_at, locale, timeZone)} · ${
          activePlan.target_type === "soc"
            ? `${Math.round(activePlan.target_value)}%`
            : activePlan.target_type === "hours"
              ? `${activePlan.target_value} h`
              : `${activePlan.target_value} kWh`
        }${precondTag}${
          !snapshot.charger.vehicle_plugged && activePlan.estimated_cost > 0
            ? ` · ~€${activePlan.estimated_cost.toFixed(2)}`
            : ""
        }`
      : snapshot.charger.vehicle_plugged
        ? fi
          ? "Aseta latausajat ja katso hinta"
          : "Set schedule and see cost"
        : fi
          ? "Ei suunnitelmaa"
          : "No plan";

  const d30 = snapshot.savings_summary?.["30d"];

  return (
    <section
      className={`evcc-card overflow-hidden rounded-2xl transition duration-300 ${
        isFault ? "evcc-card-fault" : isCharging ? "evcc-card-charging" : ""
      }`}
    >
      <div className="p-4 sm:p-6">
        {/* Loadpoint Header: Name + Vehicle Selector + Quick Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="relative flex h-3 w-3 shrink-0 items-center justify-center">
              {isCharging && (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              )}
              <span
                className={`relative h-2.5 w-2.5 rounded-full ${
                  isFault
                    ? "bg-rose-500"
                    : isCharging
                      ? "bg-emerald-500"
                      : snapshot.charger.vehicle_plugged
                        ? "bg-sky-400"
                        : "bg-slate-400"
                }`}
              />
            </span>
            <div>
              <h2 className="text-lg leading-tight font-semibold tracking-tight">
                {settings?.site.loadpoint_name || "Wallbox Pulsar Plus"}
              </h2>
              <p
                className={`mt-0.5 text-xs font-medium ${
                  isFault
                    ? "text-rose-500"
                    : isCharging
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-[var(--evcc-muted)]"
                }`}
              >
                {statusText}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Vehicle Selector with custom icon */}
            {vehicles.length > 0 && (
              <div className="relative flex items-center">
                <VehicleIcon
                  icon={activeVehicle?.icon}
                  className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[var(--evcc-muted)]"
                />
                <select
                  value={activeVehicle?.id ?? vehicles[0].id}
                  disabled={busy}
                  onChange={(e) => handleVehicleChange(e.target.value)}
                  className="evcc-inset cursor-pointer rounded-xl py-2 pr-3 pl-8 text-xs font-medium transition hover:border-emerald-500/45 focus:border-emerald-500 focus:outline-none"
                >
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.id === "guest" ? (fi ? "Vieras" : "Guest") : v.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowQuickDrawer((v) => !v)}
              title={fi ? "Pika-asetukset" : "Quick controls"}
              aria-expanded={showQuickDrawer}
              className={`evcc-inset rounded-xl p-2 transition hover:border-emerald-500/45 hover:text-emerald-500 ${
                showQuickDrawer
                  ? "border-emerald-500/50 bg-emerald-500/12 text-emerald-500"
                  : "text-[var(--evcc-muted)]"
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>
          </div>
        </div>

        {ocppAdviceText(snapshot.ocpp_diagnostics?.advice, fi) && (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-700 dark:text-amber-300"
          >
            {ocppAdviceText(snapshot.ocpp_diagnostics?.advice, fi)}
          </p>
        )}

        {/* Animated Countdown Progress Bar for PV hysteresis */}
        {showCountdown && (
          <div className="mt-3 flex items-center gap-2.5">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  snapshot.control_state === "enable_pending"
                    ? "bg-emerald-500"
                    : "bg-amber-400"
                }`}
                style={{ width: `${countdownPct}%` }}
              />
            </div>
            <span className="font-mono text-caption font-semibold text-[var(--evcc-muted)] tabular-nums">
              {formatCountdown(snapshot.countdown_s)}
            </span>
          </div>
        )}

        {/* Interactive VehicleSoC Battery Bar */}
        <div className="mt-6">
          <VehicleSocBar snapshot={snapshot} settings={settings} onUpdated={onUpdated} />
        </div>

        {/* 5-Mode Tactile Segmented Control */}
        <div className={`evcc-inset mt-6 grid gap-1 rounded-2xl p-1 grid-cols-5`}>
          {modes.map((m) => {
            const Icon = m.icon;
            const active = snapshot.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                disabled={busy}
                aria-pressed={active}
                onClick={() => handleMode(m.id)}
                className={`flex items-center justify-center gap-1.5 rounded-xl px-1.5 py-2.5 text-xs font-semibold transition sm:px-2 sm:text-sm ${
                  active
                    ? m.id === "off"
                      ? "bg-slate-700 text-white shadow-sm dark:bg-slate-600"
                      : m.id === "now"
                        ? "bg-gradient-to-b from-sky-500 to-sky-600 text-white shadow-sm"
                        : "bg-gradient-to-b from-emerald-400 to-emerald-500 text-slate-950 shadow-sm"
                    : "text-[var(--evcc-muted)] hover:bg-[var(--evcc-surface)]/60 hover:text-[var(--evcc-text)]"
                }`}
              >
                <Icon className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
                <span className="truncate">{m.label}</span>
              </button>
            );
          })}
        </div>

        {/* Live charging indicator: power now and the price per kWh right now */}
        {isCharging && snapshot.charger.power_w > 0 && (
          <div
            className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 tabular-nums"
            aria-label={fi ? "Latausteho ja hinta nyt" : "Charging power and price now"}
          >
            <span className="inline-flex items-baseline gap-2">
              <Zap className="h-4 w-4 self-center text-emerald-500" />
              <strong className="text-xl font-bold">{formatPower(snapshot.charger.power_w)}</strong>
              {snapshot.current_price && (
                <>
                  <span className="text-[var(--evcc-muted)]">×</span>
                  <strong className="text-xl font-bold">
                    {snapshot.current_price.total_price_c_kwh.toFixed(1)}
                  </strong>
                  <span className="text-xs text-[var(--evcc-muted)]">
                    {fi ? "snt/kWh" : "c/kWh"}
                  </span>
                </>
              )}
            </span>
            {snapshot.current_price && (
              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                ≈ €
                {(
                  (snapshot.charger.power_w / 1000) *
                  ((snapshot.current_price.effective_price_c_kwh ??
                    snapshot.current_price.total_price_c_kwh) /
                    100)
                ).toFixed(2)}
                /h
                {snapshot.current_price.effective_price_c_kwh !== undefined &&
                  snapshot.current_price.effective_price_c_kwh <
                    snapshot.current_price.total_price_c_kwh - 0.1 &&
                  (fi ? " (aurinko huomioitu)" : " (solar included)")}
              </span>
            )}
          </div>
        )}

        {/* 3-Column Live Metrics Strip */}
        <div className="mt-5 grid grid-cols-3 gap-2.5 sm:gap-3">
          <div className="evcc-inset rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-caption font-medium text-[var(--evcc-muted)]">
              <Gauge className="h-3.5 w-3.5 text-sky-400" />
              <span>{fi ? "Teho" : "Power"}</span>
            </div>
            <div className="mt-1.5 text-base font-semibold tracking-tight tabular-nums sm:text-lg">
              {formatPower(snapshot.charger.power_w)}
            </div>
            <div className="mt-0.5 text-caption text-[var(--evcc-muted)] tabular-nums">
              {snapshot.charger.offered_current_a} A ·{" "}
              {phasesConfigured || snapshot.charger.active_phases}P
              {phasesConfigured ? "" : " (auto)"}
            </div>
          </div>

          <div className="evcc-inset rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-caption font-medium text-[var(--evcc-muted)]">
              <Zap className="h-3.5 w-3.5 text-emerald-500" />
              <span>{fi ? "Ladattu" : "Charged"}</span>
            </div>
            <div className="mt-1.5 text-base font-semibold tracking-tight tabular-nums sm:text-lg">
              {(snapshot.active_session?.total_kwh ?? 0).toFixed(1)} kWh
            </div>
            <div className="mt-0.5 text-caption font-medium text-emerald-600 tabular-nums dark:text-emerald-400">
              {(snapshot.active_session?.solar_share_pct ?? 0).toFixed(0)}% ☀ · €
              {(snapshot.active_session?.total_cost ?? 0).toFixed(2)}
            </div>
          </div>

          <div className="evcc-inset rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-caption font-medium text-[var(--evcc-muted)]">
              <Clock className="h-3.5 w-3.5 text-amber-400" />
              <span>{fi ? "Kesto" : "Duration"}</span>
            </div>
            <div className="mt-1.5 text-base font-semibold tracking-tight tabular-nums sm:text-lg">
              {formatDuration(snapshot.session_duration_s)}
            </div>
            <div className="mt-0.5 truncate text-caption text-[var(--evcc-muted)] tabular-nums">
              {snapshot.estimated_remaining_s
                ? `~${formatDuration(snapshot.estimated_remaining_s)} ${fi ? "jälj." : "rem"}`
                : snapshot.charger.status_known === false
                  ? fi ? "Ei tilatietoa" : "No status yet"
                  : snapshot.charger.status.replace(/([a-z])([A-Z])/g, "$1 $2")}
            </div>
          </div>
        </div>

        {/* Clickable Action Chips: Charging Plan, Battery Boost */}
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onOpenPlanModal}
            className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition ${
              activePlan && activePlan.departure_at
                ? "border-sky-500/35 bg-sky-500/12 text-sky-700 hover:bg-sky-500/18 dark:text-sky-300"
                : "evcc-inset text-[var(--evcc-muted)] hover:border-emerald-500/45 hover:text-[var(--evcc-text)]"
            }`}
          >
            <CalendarClock className="h-3.5 w-3.5" />
            <span>{fi ? "Suunnitelma" : "Plan"}:</span>
            <strong className="font-semibold tabular-nums">{planChipText}</strong>
          </button>

          {batEnabled && (
            <button
              type="button"
              disabled={busy}
              onClick={toggleBatteryBoost}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition ${
                batBoost
                  ? "border-teal-500/40 bg-teal-500/15 text-teal-700 hover:bg-teal-500/20 dark:text-teal-300"
                  : "evcc-inset text-[var(--evcc-muted)] hover:border-teal-500/45 hover:text-[var(--evcc-text)]"
              }`}
            >
              <Battery className="h-3.5 w-3.5" />
              <span>{fi ? "Akku-boost" : "Battery Boost"}</span>
              <strong className="font-semibold">
                {batBoost ? (fi ? "Päällä" : "On") : fi ? "Pois" : "Off"}
              </strong>
            </button>
          )}
        </div>

        {/* Quick Drawer: Phases + Max/Min Current + Min SoC + Energy Limit + Simulator */}
        {showQuickDrawer && settings && (
          <div className="evcc-inset mt-4 space-y-4 rounded-xl p-4 text-xs">
            {/* Phase Switcher (Auto / 1P / 3P) */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-[var(--evcc-muted)]">
                {fi ? "Vaiheet" : "Phases"}
              </span>
              <div className="evcc-card flex gap-1 rounded-xl p-1">
                {(
                  [
                    { id: 0, label: fi ? "Automaattinen" : "Auto" },
                    { id: 1, label: fi ? "1-vaihe" : "1-phase" },
                    { id: 3, label: fi ? "3-vaihe" : "3-phase" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void handlePhases(opt.id)}
                    className={`rounded-lg px-2.5 py-1 text-caption font-semibold transition ${
                      phasesConfigured === opt.id
                        ? "bg-emerald-500/18 text-emerald-700 ring-1 ring-emerald-500/35 dark:text-emerald-300"
                        : "text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-2">
                <span className="flex justify-between text-[var(--evcc-muted)]">
                  <span>{fi ? "Maksimivirta" : "Max Current"}</span>
                  <strong className="font-semibold text-[var(--evcc-text)] tabular-nums">
                    {maxCurrent.value} A
                  </strong>
                </span>
                <input type="range" min={6} max={32} step={1} {...maxCurrent} className="w-full" />
              </label>

              <label className="flex flex-col gap-2">
                <span className="flex justify-between text-[var(--evcc-muted)]">
                  <span>{fi ? "Minimivirta" : "Min Current"}</span>
                  <strong className="font-semibold text-[var(--evcc-text)] tabular-nums">
                    {minCurrent.value} A
                  </strong>
                </span>
                <input
                  type="range"
                  min={6}
                  max={Math.min(16, maxCurrent.value)}
                  step={1}
                  {...minCurrent}
                  className="w-full"
                />
              </label>

              <label className="flex flex-col gap-2">
                <span className="flex justify-between text-[var(--evcc-muted)]">
                  <span>{fi ? "Vähimmäisvaraus (Min SoC)" : "Emergency Min SoC"}</span>
                  <strong className="font-semibold text-[var(--evcc-text)] tabular-nums">
                    {minSoc.value}%
                  </strong>
                </span>
                <input type="range" min={0} max={60} step={5} {...minSoc} className="w-full" />
              </label>

              <label className="flex flex-col gap-2">
                <span className="flex justify-between text-[var(--evcc-muted)]">
                  <span>{fi ? "Istunnon energiaraja" : "Session Energy Limit"}</span>
                  <strong className="font-semibold text-[var(--evcc-text)] tabular-nums">
                    {limitEnergy.value > 0 ? `${limitEnergy.value} kWh` : fi ? "Ei rajaa" : "Off"}
                  </strong>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  {...limitEnergy}
                  className="w-full"
                />
              </label>
            </div>

            {isMock && (
              <div className="flex flex-wrap gap-2 border-t border-[var(--evcc-border)] pt-3.5">
                <button
                  type="button"
                  onClick={async () =>
                    onUpdated(
                      await api.updateSimulator({ plugged: !snapshot.charger.vehicle_plugged })
                    )
                  }
                  className="evcc-card inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition hover:border-emerald-500/45"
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
                  className="evcc-card inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition hover:border-amber-500/45"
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
                  className="evcc-card inline-flex items-center gap-1.5 rounded-xl border-rose-500/35 px-3 py-1.5 text-xs font-medium text-rose-500 transition hover:bg-rose-500/10"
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

      {/* Clickable Savings Footer Strip */}
      <button
        type="button"
        onClick={onOpenSavingsModal}
        className="group flex w-full items-center justify-between border-t border-[var(--evcc-border)] bg-[var(--evcc-surface-alt)]/60 px-4 py-3.5 text-xs transition hover:bg-emerald-500/8 sm:px-6"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[var(--evcc-muted)] tabular-nums">
          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-400">
            <Zap className="h-3.5 w-3.5" />
            {(d30?.solar_share_pct ?? 0).toFixed(0)}% {fi ? "aurinkoa" : "solar"}
          </span>
          <span>
            {(d30?.avg_price_c_kwh ?? 0).toFixed(1)} {fi ? "snt/kWh ka." : "c/kWh avg"}
          </span>
          <span>
            {fi ? "Säästö (30 pv):" : "Saved (30d):"}{" "}
            <strong className="font-semibold text-emerald-600 dark:text-emerald-400">
              €{(d30?.estimated_savings ?? 0).toFixed(2)}
            </strong>
          </span>
        </div>
        <ChevronRight className="h-4 w-4 text-[var(--evcc-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-emerald-500" />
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
