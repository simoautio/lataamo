import { useEffect, useState, type ChangeEvent } from "react";
import {
  Battery,
  FlaskConical,
  ChevronRight,
  Clock,
  CalendarClock,
  Flame,
  Gauge,
  Plug,
  Power,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Zap,
} from "lucide-react";
import { defaults, type DashboardView } from "../dashboardView";
import { chargeHeading, PhaseStatus, WallReadings } from "./ChargeOverview";
import { api } from "../api/client";
import { hasGridMeter } from "../gridMeter";
import { useI18n } from "../i18n/I18nContext";
import {
  formatChargerStatus,
  formatCountdown,
  formatDuration,
  formatPower,
  ocppAdviceText,
  formatStatusReason,
  formatVehicleSoc,
  chargingAmps,
} from "../i18n/formatReason";
import { PriceBreakdown } from "./PlanAheadChart";
import { PlanPanel } from "./PlanPanel";
import { PlanningPower } from "./ScheduleTiming";
import { VehicleIcon } from "./VehicleIcon";
import { VehicleSocBar } from "./VehicleSocBar";
import { ChargingAccess } from "./ChargingAccess";
import { SchedulePanel, SolarPanel } from "./ModePanels";
import type { AppSettings, ChargeMode, LiveSnapshot, PricesResponse, TemporaryAction } from "../types/api";

export function LoadpointCard({
  view = defaults,
  stale = false,
  snapshot,
  prices,
  settings,
  onUpdated,
  onOpenPlanModal,
  onOpenSavingsModal,
}: {
  view?: DashboardView;
  stale?: boolean;
  snapshot: LiveSnapshot;
  prices?: PricesResponse | null;
  settings: AppSettings | null;
  onUpdated: (s: LiveSnapshot) => void;
  onOpenPlanModal: () => void;
  onOpenSavingsModal: () => void;
}) {
  const { lang, locale, t } = useI18n();
  const fi = lang === "fi";
  const [showCost, setShowCost] = useState(false);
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
  const amps = stale ? null : chargingAmps(snapshot.charger);
  const phasesConfigured = settings?.charger.phases_configured ?? 0;

  const [quickError, setQuickError] = useState(false);
  const quick = async (action: TemporaryAction) => {
    setBusy(true);
    setQuickError(false);
    try { onUpdated(await api.setTemporary(action)); }
    catch { setQuickError(true); }
    finally { setBusy(false); }
  };
  const temporary = snapshot.temporary;
  const savedMode = temporary?.return_mode ?? snapshot.mode;
  const minutes = temporary ? Math.ceil(Math.max(0,
    Date.parse(temporary.until) - Date.parse(snapshot.timestamp)) / 60000) : 0;
  const quickActions: [TemporaryAction, string][] = [
    ["charge_30", fi ? "Lataa 30 min" : "Charge 30 min"],
    ["charge_60", fi ? "Lataa 1 h" : "Charge 1 h"],
    ["pause_30", fi ? "Tauko 30 min" : "Pause 30 min"],
  ];
  const quickClass = "evcc-inset min-h-10 rounded-xl px-2 text-xs font-medium hover:text-emerald-700 dark:hover:text-emerald-300 disabled:opacity-50";

  const handleMode = async (mode: ChargeMode) => {
    setBusy(true);
    setQuickError(false);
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
  const meterOutdated = snapshot.control_state === "charging" && snapshot.charger.meter_stale;
  const isCharging = snapshot.control_state === "charging" && snapshot.charger.power_w > 0 && !meterOutdated && !stale;
  const waitingForPower = snapshot.control_state === "charging" && !isCharging && !snapshot.shadow_mode;
  const noMeter = settings && !isMock && !(settings.has_grid_meter ?? hasGridMeter(settings.home_assistant));
  const wait = snapshot.charger.waiting_for_power_s;
  const statusText = stale || meterOutdated
    ? (fi ? "Nykyistä lataustehoa ei voi vahvistaa." : "Current charging power is unknown.")
    : waitingForPower && snapshot.charger.status === "SuspendedEVSE"
    ? (wait != null ? (fi ? "Odotettu " : "Waiting ") + (wait < 60 ? wait + " s" : formatDuration(wait)) :
      fi ? "Laturi keskeytti virransyötön" : "Charger paused power delivery")
    : waitingForPower && wait != null && snapshot.charger.acknowledged_current_a != null
    ? (fi ? `Laturi hyväksyi ${snapshot.charger.acknowledged_current_a} A · odotettu ${wait} s`
      : `Charger accepted ${snapshot.charger.acknowledged_current_a} A · waiting ${wait} s`)
    : waitingForPower
    ? (fi ? "Odotetaan latauksen alkamista" : "Waiting for charging to start")
    : noMeter && snapshot.reason_code === "standby_smart_waiting"
      ? (fi ? "Aseta lähtöaika älylatausta varten" : "Set a departure time for Smart charging")
      : noMeter && snapshot.reason_code === "standby_pv"
        ? (fi ? "Aurinkolataus vaatii verkkomittarin" : "Solar charging needs a grid meter")
        : formatStatusReason(snapshot, lang, locale, timeZone);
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

  const wall = view.layout === "wall";
  const compact = view.layout === "compact";
  const heading = stale ? (fi ? "Vanhat tiedot" : "Stale data") : chargeHeading(snapshot, fi);
  const metricClass = `evcc-inset min-w-0 rounded-xl px-2 ${compact ? "py-1.5" : "py-2.5 sm:p-3"}`;
  const d30 = snapshot.savings_summary?.["30d"];

  return (
    <section
      className={`evcc-card isolate overflow-hidden rounded-2xl transition duration-300 ${
        isFault ? "evcc-card-fault" : isCharging ? "evcc-card-charging" : ""
      }`}
    >
      <div className={compact ? "p-3" : wall ? "p-4 sm:p-7" : "p-4 sm:p-6"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className={`flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 ${compact ? "flex-1" : ""}`}>
            <h2 className="text-xs font-medium text-[var(--evcc-muted)] [overflow-wrap:anywhere]">
              {settings?.site.loadpoint_name || t.settings.sections.charger.title}
            </h2>
            {isMock && (
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-1 text-caption font-semibold text-amber-800 dark:text-amber-300">
                <FlaskConical className="size-3.5" />
                {fi ? "Simulaatiotila" : "Simulation mode"}
              </span>
            )}
          </div>
          <div className={`flex items-center gap-2 ${compact ? "max-w-[57%]" : "max-w-full"}`}>
            {/* Vehicle Selector with custom icon */}
            {wall && snapshot.access === "open" && !snapshot.shadow_mode && (
              <span className="text-xs text-[var(--evcc-muted)]">{fi ? "Lukitus pois" : "Access open"}</span>
            )}
            {wall && <strong className="text-lg [overflow-wrap:anywhere]">{activeVehicle?.name}</strong>}
            {!wall && vehicles.length > 0 && (
              <label className="evcc-inset flex min-w-0 items-center gap-1.5 rounded-xl pr-1 pl-2.5 hover:border-emerald-500/45 focus-within:ring-2 focus-within:ring-[var(--ui-accent)]">
                <VehicleIcon
                  icon={activeVehicle?.icon}
                  className="size-4 shrink-0 text-[var(--evcc-muted)]"
                />
                <select
                  aria-label={fi ? "Ajoneuvo" : "Vehicle"}
                  value={activeVehicle?.id ?? vehicles[0].id}
                  disabled={busy}
                  onChange={(e) => handleVehicleChange(e.target.value)}
                  className="min-h-10 min-w-0 cursor-pointer truncate bg-transparent py-2 pr-1 text-base font-semibold text-[var(--evcc-text)] focus:outline-none disabled:opacity-60"
                >
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.id === "guest" ? (fi ? "Vieras" : "Guest") : v.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {!wall && settings?.can_admin && <button
              type="button"
              onClick={() => setShowQuickDrawer((v) => !v)}
              title={fi ? "Pika-asetukset" : "Quick controls"}
              aria-expanded={showQuickDrawer}
              className={`evcc-inset rounded-xl p-2.5 transition hover:border-emerald-500/45 hover:text-emerald-500 ${
                showQuickDrawer
                  ? "border-emerald-500/50 bg-emerald-500/12 text-emerald-500"
                  : "text-[var(--evcc-muted)]"
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>}
          </div>
        </div>

        {!snapshot.shadow_mode && <ChargingAccess snapshot={snapshot}
          admin={!wall && settings?.can_admin === true} onUpdated={onUpdated} />}

        <div role="status" className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${compact ? "mt-1" : wall ? "mt-3 sm:mt-6" : "mt-3"}`}>
          <strong className={`inline-flex items-center gap-2 tracking-tight ${wall ? "text-3xl sm:text-5xl" : compact ? "text-base" : "text-lg sm:text-xl"}
            ${isFault ? "text-rose-700 dark:text-rose-300" : ""}`}>
            <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${stale ? "bg-slate-400" :
              isFault ? "bg-rose-500" : isCharging ? "bg-emerald-500" :
              snapshot.charger.vehicle_plugged ? "bg-sky-500" : "bg-slate-400"}`} />
            {heading}
          </strong>
          {!wall && isCharging && <strong className="ml-auto text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
            {formatPower(snapshot.charger.power_w)}
          </strong>}
          <p className={`w-full min-w-0 text-[var(--evcc-muted)] [overflow-wrap:anywhere] ${wall ? "w-full text-lg sm:mt-2 sm:text-2xl" : compact ? "text-xs" : "text-sm"}`}>
            {statusText}
            {waitingForPower && snapshot.charger.profile_retried && (
              <span className="block text-xs">{fi ? "Virtaraja lähetettiin uudelleen" : "Current limit sent again"}</span>
            )}
          </p>
        </div>

        {!stale && <PhaseStatus snapshot={snapshot} fi={fi} />}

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

        {wall && <WallReadings snapshot={snapshot} stale={stale} />}
        {!wall && (savedMode === "schedule" ? (
          settings && <SchedulePanel windows={snapshot.schedule ?? settings.smart.schedule ?? []}
            active={snapshot.schedule_active} transition={snapshot.schedule_transition_at}
            zone={timeZone} onUpdated={onUpdated} />
        ) : savedMode === "pv" ? (
          settings && <SolarPanel settings={settings} snapshot={snapshot} prices={prices} />
        ) : <PlanPanel stale={stale} snapshot={snapshot} timeZone={timeZone} onOpenPlanModal={onOpenPlanModal} />)}
        {!wall && snapshot.current_estimate && !snapshot.plan?.departure_at && (
          <div className="evcc-inset mt-3 rounded-xl px-3 py-1">
            <PlanningPower estimate={snapshot.current_estimate} timeZone={timeZone} />
          </div>
        )}

        {!wall && (savedMode === "schedule" || savedMode === "pv" || !snapshot.plan?.departure_at || snapshot.plan.target_type !== "soc") && snapshot.telemetry.vehicle_soc_pct != null && (
          <div className="mt-3 flex items-center justify-between gap-3 text-sm">
            <span>{fi ? "Auton akku" : "Car battery"}</span>
            <strong className="text-xl tabular-nums">{formatVehicleSoc(snapshot.telemetry, locale)}</strong>
          </div>
        )}
        <ChargingModes mode={snapshot.mode} busy={busy} wall={wall} noMeter={!!noMeter} onChange={handleMode} />
        {temporary ? (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-sky-500/10 p-2 text-sm" role="status">
            <div className="px-1">
              <strong>{temporary.action === "pause_30" ? (fi ? "Tauko" : "Paused") : (fi ? "Tilapäinen lataus" : "Temporary charge")} · {minutes} min</strong>
              <p className="text-xs">{fi ? "Sen jälkeen" : "Then"} · {t.modes[temporary.return_mode]}</p>
            </div>
            <button type="button" className={quickClass} disabled={busy} onClick={() => quick("cancel")}>
              {fi ? "Peruuta" : "Cancel"}
            </button>
          </div>
        ) : !wall && view.quick && !snapshot.shadow_mode && snapshot.access !== "locked" && snapshot.access !== "pending" &&
          snapshot.charger.connected && snapshot.charger.vehicle_plugged &&
          snapshot.charger.status_known !== false && !isFault &&
          !["Available", "Faulted", "Unavailable"].includes(snapshot.charger.status) && (
          <div className="mt-2 grid auto-cols-fr grid-flow-col gap-1.5">
            {quickActions.filter(([action]) => action === "pause_30" ? snapshot.mode !== "off" : snapshot.mode !== "now")
              .map(([action, label]) => (
                <button key={action} type="button" disabled={busy} className={quickClass}
                  onClick={() => quick(action)}>{label}</button>
              ))}
          </div>
        )}
        {quickError && <p role="alert" className="mt-2 text-xs">{fi
          ? "Komento epäonnistui. Tarkista auton ja laturin yhteys."
          : "Command failed. Check the car and charger connection."}</p>}

        {!wall && <details className="group/readings mt-3 border-t border-[var(--evcc-border)]" key={activeVehicle?.id}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
            {fi ? "Latauksen lisätiedot" : "Charging details"}
            <span className="ml-auto text-xs text-[var(--evcc-muted)]">
              {fi ? "Latausraja" : "Charge limit"} {snapshot.telemetry.vehicle_soc_pct != null
                ? (activeVehicle?.limit_soc_pct ?? 80) + "%"
                : settings?.smart.limit_energy_kwh ? settings.smart.limit_energy_kwh + " kWh" : fi ? "Ei rajaa" : "No limit"}
            </span>
            <ChevronRight className="size-4 transition group-open/readings:rotate-90" />
          </summary>
          <VehicleSocBar snapshot={snapshot} settings={settings} onUpdated={onUpdated} />
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-[var(--evcc-muted)] sm:grid-cols-3">
            <span>{fi ? "Virtapyyntö" : "Requested"} {stale ? "—" : snapshot.target_current_a != null ? snapshot.target_current_a + " A" : "—"}</span>
            <span>{fi ? "Toteutunut" : "Measured"} {stale || snapshot.charger.meter_stale || snapshot.charger.measured_current_a == null ? "—" : snapshot.charger.measured_current_a.toLocaleString(locale, {maximumFractionDigits: 1}) + " A"}</span>
            {!stale && !snapshot.charger.meter_stale && snapshot.charger.phase_currents_a?.map((value, i) =>
              <span key={i}>L{i + 1} · {value == null ? "—" : value.toLocaleString(locale, {maximumFractionDigits: 1}) + " A"}</span>)}
          </div>
          {/* Live charging indicator: power now and the price per kWh right now */}
          {isCharging && (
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
                    <button type="button" className="text-xl font-bold enabled:underline enabled:decoration-dotted enabled:underline-offset-4"
                      aria-label={fi ? "Näytä nykyhinnan erittely" : "Show current price breakdown"}
                      aria-expanded={showCost} disabled={!settings} onClick={() => setShowCost(!showCost)}>
                      {snapshot.current_price.total_price_c_kwh.toFixed(1)}
                    </button>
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
              {showCost && settings && snapshot.current_price && (
                <div className="w-full text-xs">
                  <PriceBreakdown fi={fi} prices={{ tariff: settings.tariff, price_source: settings.tariff.price_source }}
                    slot={{ known: true, spot: snapshot.current_price.spot_price_c_kwh,
                      fees: snapshot.current_price.fees_c_kwh, total: snapshot.current_price.total_price_c_kwh,
                      feedin: snapshot.current_price.feedin_price_c_kwh ?? null }} />
                </div>
              )}
            </div>
          )}

          {/* 3-Column Live Metrics Strip */}
          {view.metrics && <div className={`grid grid-cols-3 gap-1.5 sm:gap-3 ${compact ? "mt-1" : "mt-4"}`}>
            <div className={metricClass}>
              <div className="flex items-center gap-1.5 text-caption font-medium text-[var(--evcc-muted)]">
                <Gauge className="h-3.5 w-3.5 text-sky-400" />
                <span>{fi ? "Teho" : "Power"}</span>
              </div>
              <div className="mt-1.5 text-sm font-semibold tracking-tight tabular-nums sm:text-lg">
                {stale || snapshot.charger.meter_stale ? "—" : formatPower(snapshot.charger.power_w)}
              </div>
              <div className="mt-0.5 text-caption text-[var(--evcc-muted)] tabular-nums">
                {amps == null ? "—" : amps.toLocaleString(locale, { maximumFractionDigits: 1 }) + " A"} ·{" "}
                {phasesConfigured || snapshot.charger.active_phases}P
                {phasesConfigured ? "" : " (auto)"}
              </div>
            </div>

            <div className={metricClass}>
              <div className="flex items-center gap-1.5 text-caption font-medium text-[var(--evcc-muted)]">
                <Zap className="h-3.5 w-3.5 text-emerald-500" />
                <span>{fi ? "Ladattu" : "Charged"}</span>
              </div>
              <div className="mt-1.5 text-sm font-semibold tracking-tight tabular-nums sm:text-lg">
                {(snapshot.active_session?.total_kwh ?? 0).toFixed(1)} kWh
              </div>
              <div className="mt-0.5 text-caption font-medium text-emerald-700 tabular-nums dark:text-emerald-400">
                {(snapshot.active_session?.solar_share_pct ?? 0).toFixed(0)}% ☀ · €
                {(snapshot.active_session?.total_cost ?? 0).toFixed(2)}
              </div>
            </div>

            <div className={metricClass}>
              <div className="flex items-center gap-1.5 text-caption font-medium text-[var(--evcc-muted)]">
                <Clock className="h-3.5 w-3.5 text-amber-400" />
                <span>{fi ? "Kesto" : "Duration"}</span>
              </div>
              <div className="mt-1.5 text-sm font-semibold tracking-tight tabular-nums sm:text-lg">
                {formatDuration(snapshot.session_duration_s)}
              </div>
              <div className="mt-0.5 text-caption [overflow-wrap:anywhere] text-[var(--evcc-muted)] tabular-nums">
                {snapshot.estimated_remaining_s && !(snapshot.mode === "smart" && snapshot.plan?.departure_at)
                  ? `~${formatDuration(snapshot.estimated_remaining_s)} ${fi ? "jälj." : "rem"}`
                  : snapshot.charger.status_known === false
                    ? fi ? "Ei tilatietoa" : "No status yet"
                    : formatChargerStatus(snapshot.charger.status, lang)}
              </div>
            </div>
          </div>}

        </details>}

        {!wall && settings?.can_admin && batEnabled && (
          <div className="mt-3">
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
          </div>
        )}

        {/* Quick Drawer: Phases + Max/Min Current + Min SoC + Energy Limit + Simulator */}
        {!wall && showQuickDrawer && settings?.can_admin && (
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

      {!wall && view.savings && <button
        type="button"
        onClick={onOpenSavingsModal}
        className={`group flex w-full items-center justify-between border-t border-[var(--evcc-border)] bg-[var(--evcc-surface-alt)]/60 text-xs transition hover:bg-emerald-500/8 ${compact ? "px-3 py-2" : "px-4 py-3.5 sm:px-6"}`}
      >
        <div className={`flex flex-wrap items-center gap-y-1 text-[var(--evcc-muted)] tabular-nums ${compact ? "gap-x-2" : "gap-x-4"}`}>
          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
            <Zap className="h-3.5 w-3.5" />
            {(d30?.solar_share_pct ?? 0).toFixed(0)}% {fi ? "aurinkoa" : "solar"}
          </span>
          <span>
            {(d30?.avg_price_c_kwh ?? 0).toFixed(1)} {fi ? "snt/kWh ka." : "c/kWh avg"}
          </span>
          <span>
            {fi ? "Säästö (30 pv):" : "Saved (30d):"}{" "}
            <strong className="font-semibold text-emerald-700 dark:text-emerald-400">
              €{(d30?.estimated_savings ?? 0).toFixed(2)}
            </strong>
          </span>
        </div>
        <ChevronRight className="h-4 w-4 text-[var(--evcc-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-emerald-500" />
      </button>}
    </section>
  );
}

function ChargingModes({ mode, busy, wall, noMeter, onChange }: {
  mode: ChargeMode; busy: boolean; wall: boolean; noMeter: boolean;
  onChange: (mode: ChargeMode) => void;
}) {
  const { lang, t } = useI18n();
  const fi = lang === "fi";
  const icons = { off: Power, smart: Sparkles, now: Zap, schedule: CalendarClock, pv: Sun };
  const button = (id: ChargeMode) => {
    const Icon = icons[id];
    const active = mode === id;
    return (
      <button
        key={id}
        type="button"
        disabled={busy}
        aria-pressed={active}
        onClick={() => onChange(id)}
        className={`flex items-center justify-center gap-1.5 rounded-xl text-caption font-semibold transition max-[359px]:text-[11px] sm:px-1 ${wall ? "min-h-16 flex-col sm:min-h-20 sm:text-lg" : "min-h-11 sm:text-[13px]"} ${
          active
            ? id === "off"
              ? "bg-slate-700 text-white shadow-sm dark:bg-slate-600"
              : id === "now"
                ? "bg-gradient-to-b from-sky-500 to-sky-600 text-white shadow-sm"
                : "bg-gradient-to-b from-emerald-400 to-emerald-500 text-slate-950 shadow-sm"
            : "text-[var(--evcc-muted)] hover:bg-[var(--evcc-surface)]/60 hover:text-[var(--evcc-text)]"
        }`}
      >
        <Icon className={wall ? "size-5 sm:size-6" : "size-4 shrink-0"} />
        <span>{t.modes[id]}</span>
      </button>
    );
  };
  return <div className="charge-modes mt-3">
    <div role="group" aria-label={fi ? "Lataustila" : "Charging mode"}
      className="evcc-inset grid grid-cols-3 gap-1 rounded-2xl p-1">
      {button("off")}{button("smart")}{button("now")}
    </div>
    <details className="group mt-1 text-xs">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-center gap-2 font-medium text-[var(--evcc-muted)] [&::-webkit-details-marker]:hidden">
        {fi ? "Muut lataustavat" : "More charging modes"}
        {(mode === "pv" || mode === "schedule") && <strong className="rounded-full bg-emerald-500/15 px-2 py-1 text-emerald-700 dark:text-emerald-300">{t.modes[mode]}</strong>}
        <ChevronRight className="size-4 transition group-open:rotate-90" />
      </summary>
      <div className="evcc-inset grid grid-cols-2 gap-1 rounded-2xl p-1">
        {button("schedule")}{button("pv")}
      </div>
      {noMeter && <p className="my-2 text-center text-[var(--evcc-muted)]">{fi ? "Aurinkolataus vaatii verkkomittarin." : "Solar charging needs a grid meter."}</p>}
    </details>
  </div>;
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
