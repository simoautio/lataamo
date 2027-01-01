import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bell,
  Eye,
  History,
  LayoutDashboard,
  Menu,
  MonitorCog,
  Moon,
  Settings,
  Sun,
  TrendingUp,
  Zap,
  WifiOff,
  X,
} from "lucide-react";
import { applyTheme, readTheme, storeTheme, watchAccent, watchTheme } from "./theme";
import { readView, storeView } from "./dashboardView";
import { DashboardOptions } from "./components/DashboardOptions";
import { api } from "./api/client";
import { useLiveStatus } from "./api/useLiveStatus";
import { PlanAheadChart } from "./components/PlanAheadChart";
import { LoadpointCard } from "./components/LoadpointCard";
import { AlertBanner } from "./components/Diagnostics";
import { useFaultNotifications } from "./api/useFaultNotifications";
import { BatteryModal } from "./components/modals/BatteryModal";
import { EnergyModal } from "./components/modals/EnergyModal";
import { ForecastModal } from "./components/modals/ForecastModal";
import { ModalShell } from "./components/modals/ModalShell";
import { SavingsModal } from "./components/modals/SavingsModal";
import { useI18n } from "./i18n/I18nContext";
import type { Lang } from "./i18n/translations";
import type { AppSettings, PricesResponse, ThemeMode } from "./types/api";

const SessionHistory = lazy(() => import("./components/SessionHistory").then(m => ({ default: m.SessionHistory })));
const ChargingPlanModal = lazy(() => import("./components/modals/ChargingPlanModal").then(m => ({ default: m.ChargingPlanModal })));
const GuestPlanModal = lazy(() => import("./components/modals/GuestPlanModal").then(m => ({ default: m.GuestPlanModal })));
const EventsModal = lazy(() => import("./components/modals/EventsModal").then(m => ({ default: m.EventsModal })));
const SetupWizard = lazy(() => import("./components/SetupWizard").then(m => ({ default: m.SetupWizard })));
const SettingsView = lazy(() => import("./components/SettingsView").then(m => ({ default: m.SettingsView })));

type Page = "dashboard" | "sessions" | "settings";
type ActiveModal = "view" | "more" | "routines" | "plan" | "energy" | "forecast" | "savings" | "battery" | "events" | null;

export default function App() {
  const { lang, setLang, t } = useI18n();
  const { snapshot, setSnapshot, wsConnected, error, ageMs } = useLiveStatus();
  const [toast, setToast] = useState<string | null>(null);

  // Dashboard actions don't catch their own failures; surface them here instead of failing silently.
  useEffect(() => {
    const onReject = (e: PromiseRejectionEvent) =>
      setToast(e.reason instanceof Error ? e.reason.message : String(e.reason));
    window.addEventListener("unhandledrejection", onReject);
    return () => window.removeEventListener("unhandledrejection", onReject);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 8000);
    return () => window.clearTimeout(timer);
  }, [toast]);
  const [page, setPage] = useState<Page>("dashboard");
  const [setupOpen, setSetupOpen] = useState(() => {
    try {
      return sessionStorage.getItem("lataamo_setup_open") === "yes";
    } catch {
      return false;
    }
  });
  const [settingsReload, setSettingsReload] = useState(0);
  const [modal, setModal] = useState<ActiveModal>(null);
  const [prices, setPrices] = useState<PricesResponse | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [browserTheme, setBrowserTheme] = useState(() => readTheme());
  const defaultTheme = settings?.site.theme ?? "system";
  const theme = browserTheme ?? defaultTheme;
  useLayoutEffect(() => watchTheme(theme, applyTheme), [theme]);

  const [view, setView] = useState(readView);
  const [viewSaved, setViewSaved] = useState(true);
  const [accent, setAccent] = useState("");
  useLayoutEffect(() => watchAccent(setAccent), []);
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (view.accent && accent) root.style.setProperty("--host-accent", accent);
    return () => { root.style.removeProperty("--host-accent"); };
  }, [view.accent, accent]);

  const chooseTheme = (next: ThemeMode) => {
    const override = next === defaultTheme ? null : next;
    setBrowserTheme(override);
    storeTheme(override);
  };

  const dashboardRequest = useRef(0);
  const refreshAuxiliary = useCallback(() => {
    const request = ++dashboardRequest.current;
    api.getPrices().then(setPrices).catch(() => {});
    api
      .getDashboard()
      .then((s) => {
        if (request !== dashboardRequest.current) return;
        setSettings(s);
        try {
          // Before browser overrides, only non-admins had a local preference.
          if (!s.can_admin) setBrowserTheme(current => current ?? readTheme("lataamo_theme"));
          if (!window.localStorage.getItem("lataamo_lang") && s.site.language) {
            setLang(s.site.language);
          }
        } catch {
          if (s.site.language) setLang(s.site.language);
        }
      })
      .catch(() => {});
  }, [setLang]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      api.getPrices().then(setPrices).catch(() => {});
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const revision = snapshot?.settings_revision;
  useEffect(() => {
    refreshAuxiliary();
  }, [revision, refreshAuxiliary]);

  const staleAfterMs = Math.max(30, 3 * (settings?.control.tick_interval_s ?? 5)) * 1000;
  const stale = snapshot !== null && ageMs > staleAfterMs;

  const admin = settings?.can_admin === true;
  const switchLang = (next: Lang) => {
    setLang(next);
    if (admin && settings) {
      const updated: AppSettings = { ...settings, site: { ...settings.site, language: next } };
      setSettings(updated);
      api.appearance({ language: next }).then(setSettings).catch(refreshAuxiliary);
    }
  };

  const onSettingsSaved = (s: AppSettings) => {
    setSettings(s);
    if (s.site.language) setLang(s.site.language);
    if (s.site.theme !== defaultTheme) {
      setBrowserTheme(null);
      storeTheme(null);
    }
    api.getPrices().then(setPrices).catch(() => {});
    window.setTimeout(() => {
      api.getPrices().then(setPrices).catch(() => {});
    }, 2000);
  };

  const fi = lang === "fi";
  const [editState, setEditState] = useState<"saved" | "dirty" | "saving">("saved");
  const [leaving, setLeaving] = useState<Page | "setup" | null>(null);
  const navigate = (to: Page | "setup", discard = false) => {
    if (to === page) return;
    if (page === "settings" && editState === "saving") return;
    if (page === "settings" && editState === "dirty" && !discard) {
      setLeaving(to);
      return;
    }
    if (discard && settings) setLang(settings.site.language);
    setEditState("saved");
    setLeaving(null);
    window.scrollTo(0, 0);
    if (to === "setup") {
      try {
        sessionStorage.removeItem("lataamo_setup_step");
        sessionStorage.setItem("lataamo_setup_open", "yes");
      } catch {
        // Embedded browsers can disable storage.
      }
      setSetupOpen(true);
    } else setPage(to);
  };
  const openEvents = useCallback(() => setModal("events"), []);
  const live = admin && !!settings?.site.setup_complete && settings.charger.driver !== "mock" && !snapshot?.shadow_mode;
  const notifications = useFaultNotifications(snapshot, live, stale, fi, openEvents);
  const hasAlerts = !stale && !!snapshot?.alerts.length;
  const alertDot = snapshot?.alerts.some(a => a.severity === "error") ? "bg-rose-500" : "bg-amber-500";

  if (admin && settings && (!settings.site.setup_complete || setupOpen)) {
    return (
      <Suspense fallback={<p role="status">{fi ? "Ladataan…" : "Loading…"}</p>}>
        <SetupWizard
          snapshot={stale ? null : snapshot}
          onDone={(s) => {
            onSettingsSaved(s);
            setSetupOpen(false);
            setPage("dashboard");
          }}
        />
      </Suspense>
    );
  }

  const moreLabel = fi ? "Lisää" : "More";
  const ThemeIcon = theme === "system" ? MonitorCog : theme === "dark" ? Moon : Sun;
  const themeNames = { system: t.settings.themeSystem, light: t.settings.themeLight, dark: t.settings.themeDark };
  const shortcuts = [
    { id: "events", label: fi ? "Tapahtumat ja ilmoitukset" : "Activity & Alerts", icon: Bell },
    { id: "energy", label: fi ? "Energiavirta" : "Energy flow", icon: Zap },
    { id: "forecast", label: fi ? "Ennuste" : "Forecast", icon: TrendingUp },
  ] as const;
  const viewLabel = fi ? "Kojelaudan näkymä" : "Dashboard view";
  const themeLabel = fi ? "Teema tässä selaimessa" : "Theme in this browser";
  const toolClass = "evcc-inset relative flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium hover:border-emerald-500/45 md:min-h-0 md:p-2 md:text-[var(--evcc-muted)]";
  const actions = (
    <>
      {!wsConnected && (
        <span title={t.app.wsReconnectingTitle} className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-300">
          <WifiOff className="size-4" />
          <span className="md:sr-only">{t.app.wsReconnectingTitle}</span>
        </span>
      )}
      {snapshot && shortcuts.filter(s => admin || s.id !== "events").map(({ id, label, icon: Icon }) => (
        <button key={id} type="button" onClick={() => setModal(id)} title={label} className={toolClass}>
          <Icon className="size-4" />
          <span className="md:sr-only">{label}</span>
          {id === "events" && hasAlerts && (
            <span className={`absolute top-1.5 right-1.5 size-2 rounded-full ${alertDot}`} />
          )}
        </button>
      ))}
      <button type="button" className={toolClass} title={viewLabel} aria-haspopup="dialog" onClick={() => setModal("view")}>
        <LayoutDashboard className="size-4" />
        <span className="md:sr-only">{viewLabel}</span>
      </button>
      <label title={themeLabel + " · " + themeNames[theme]}
        className={toolClass + " focus-within:ring-2 focus-within:ring-emerald-500"}>
        <ThemeIcon aria-hidden="true" className="size-4" />
        <span className="md:hidden">{fi ? "Teema" : "Theme"}</span>
        <span className="ml-auto text-[var(--evcc-muted)] md:hidden">{themeNames[theme]}</span>
        <select aria-label={themeLabel} value={theme} disabled={!settings}
          onChange={event => chooseTheme(event.target.value as ThemeMode)}
          className="absolute inset-0 size-full cursor-pointer opacity-0">
          {(["system", "light", "dark"] as const).map(mode => (
            <option key={mode} value={mode}>
              {themeNames[mode]}{mode === defaultTheme ? (fi ? " (oletus)" : " (default)") : ""}
            </option>
          ))}
        </select>
      </label>
      <div className="evcc-inset flex items-center rounded-xl p-0.5 text-caption font-semibold">
        {(["fi", "en"] as const).map((code) => (
          <button
            key={code}
            type="button"
            aria-pressed={lang === code}
            onClick={() => switchLang(code)}
            className={`min-h-10 flex-1 rounded-lg px-2 py-1 uppercase transition md:min-h-0 ${
              lang === code
                ? "bg-[var(--evcc-surface)] text-emerald-700 shadow-xs ring-1 ring-[var(--evcc-border)] dark:text-emerald-400"
                : "text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
            }`}
          >
            {code}
          </button>
        ))}
      </div>
    </>
  );

  const chartPrices = view.chart && view.layout !== "wall" && prices?.slots.length ? prices : null;
  const wideDashboard = page === "dashboard" && chartPrices !== null;
  const pageWidth = wideDashboard ? "max-w-4xl lg:max-w-[100rem]" : "max-w-4xl lg:max-w-6xl";

  return (
    <div className={`min-h-screen ${page === "dashboard" && view.layout === "wall" ? "" : "pb-10"} ${view.accent && accent ? "host-accent" : ""}`}>
      <header className="evcc-glass sticky top-0 z-20 border-b border-[var(--evcc-border)]">
        <div className={`mx-auto flex ${pageWidth} items-center justify-between gap-1.5 px-2 py-1.5 sm:px-5 md:gap-2 md:py-2.5`}>
          <button
            type="button"
            onClick={() => navigate("dashboard")}
            className="group flex min-w-0 items-center gap-2.5 text-left max-md:shrink-0"
          >
            <div className="relative shrink-0">
              <img
                src="./favicon.png"
                alt=""
                className="h-8 w-8 rounded-xl shadow-sm ring-1 ring-black/10 transition group-hover:scale-105 dark:ring-white/10"
              />
              <span
                title={wsConnected ? t.app.wsConnectedTitle : t.app.wsReconnectingTitle}
                className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--evcc-surface)] ${
                  wsConnected ? "bg-emerald-500" : "bg-amber-500 animate-pulse"
                }`}
              />
            </div>
            <div className="min-w-0 max-md:sr-only">
              <h1 className="truncate text-base font-semibold tracking-tight sm:text-lg">
                {settings?.site.title || "Lataamo"}
              </h1>
            </div>
          </button>

          <nav
            aria-label={fi ? "Päänavigointi" : "Main navigation"}
            className="evcc-inset flex flex-1 gap-0.5 rounded-xl p-0.5 md:flex-none md:gap-1 md:p-1"
          >
            {(
              [
                { id: "dashboard", label: t.app.dashboard, icon: Activity },
                { id: "sessions", label: t.app.sessions, icon: History },
                { id: "settings", label: t.app.settings, icon: Settings },
              ] as const
            ).filter(item => admin || item.id !== "settings").map((item) => {
              const Icon = item.icon;
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-10 flex-1 items-center justify-center gap-1 rounded-lg px-1 text-caption font-medium transition max-[359px]:text-[11px] md:min-h-8 md:flex-none md:px-2 md:text-xs lg:px-3 ${
                    active
                      ? "bg-[var(--evcc-surface)] text-[var(--evcc-text)] shadow-sm ring-1 ring-[var(--evcc-border)]"
                      : "text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
                  }`}
                >
                  <Icon
                    className={`hidden size-3.5 sm:block ${
                      active ? "text-[var(--ui-accent)]" : "opacity-75"
                    }`}
                  />
                  {item.id === "dashboard" && <span aria-hidden="true" className="sm:hidden">{fi ? "Koti" : "Home"}</span>}
                  <span className={item.id === "dashboard" ? "max-sm:sr-only" : ""}>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="hidden shrink-0 items-center gap-1.5 md:flex">{actions}</div>
          <button
            type="button"
            className="evcc-inset relative grid size-10 shrink-0 place-items-center rounded-xl md:hidden"
            aria-label={moreLabel}
            aria-haspopup="dialog"
            onClick={() => setModal("more")}
          >
            <Menu className="size-5" />
            {hasAlerts && <span className={`absolute top-1 right-1 size-2 rounded-full ${alertDot}`} />}
          </button>
        </div>
      </header>

      <main className={`mx-auto ${pageWidth} px-2.5 py-3 sm:px-5 ${page === "dashboard" && view.layout !== "standard" ? "" : "sm:py-6"}`}>
        {error && (
          <div className="mb-4 flex items-center gap-2.5 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-600 dark:text-rose-300">
            <AlertTriangle className="size-4 shrink-0 text-rose-500" />
            <span>
              {t.app.backendError}: {error}
            </span>
          </div>
        )}

        {stale && (
          <div
            role="status"
            className="mb-4 flex items-center gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs font-medium text-amber-700 dark:text-amber-300"
          >
            <AlertTriangle className="size-4 shrink-0 text-amber-500" />
            <span>{t.app.staleData}</span>
          </div>
        )}

        {hasAlerts && snapshot && (
          <AlertBanner snapshot={snapshot} fi={fi} onOpen={admin ? openEvents : undefined} />
        )}

        {page === "dashboard" && snapshot && (
          <div data-layout={view.layout} className={`space-y-5 transition-opacity ${stale ? "opacity-55" : ""} ${chartPrices
            ? "min-[68rem]:grid min-[68rem]:grid-cols-[minmax(0,9fr)_minmax(0,11fr)] min-[68rem]:items-start min-[68rem]:gap-5 min-[68rem]:space-y-0"
            : ""}`}>
            {snapshot.shadow_mode && (
              <div
                role="status"
                className="col-span-full flex items-center gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs font-medium text-amber-800 dark:text-amber-200"
              >
                <Eye className="size-4 shrink-0 text-amber-500" />
                <span>
                  {lang === "fi"
                    ? "Varjotila · Lataamo ei ohjaa laitteita"
                    : "Shadow mode · All control decisions are simulated"}
                </span>
              </div>
            )}
            <LoadpointCard
              view={view}
              stale={stale}
              prices={prices}
              snapshot={snapshot}
              settings={settings}
              onUpdated={setSnapshot}
              onOpenPlanModal={() => setModal("plan")}
              onOpenSavingsModal={() => setModal("savings")}
            />
            {chartPrices && (
              <PlanAheadChart
                compact={view.layout === "compact"}
                prices={chartPrices}
                plan={snapshot.plan}
                targetSocPct={
                  snapshot.plan?.target_type === "soc"
                    ? snapshot.plan.target_value
                    : (snapshot.active_vehicle?.limit_soc_pct ??
                      snapshot.telemetry.vehicle_target_soc_pct)
                }
              />
            )}
          </div>
        )}

        {page === "dashboard" && !snapshot && (
          <div className="evcc-card flex flex-col items-center justify-center gap-3 rounded-2xl py-20 text-center text-sm text-[var(--evcc-muted)]">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-emerald-500/25 border-t-emerald-500" />
            <span>{t.app.connecting}</span>
          </div>
        )}

        {page === "sessions" && (
          <Suspense fallback={<p role="status">{fi ? "Ladataan…" : "Loading…"}</p>}>
            <SessionHistory canEdit={admin} vehicles={settings?.vehicles} timeZone={settings?.site.timezone}
              consumptionEffect={settings?.tariff.price_source === "consumption_effect"} />
          </Suspense>
        )}

        {admin && page === "settings" && (
          <Suspense fallback={<p role="status">{fi ? "Ladataan…" : "Loading…"}</p>}>
            <SettingsView
              key={settingsReload}
              onRoutines={() => setModal("routines")}
              snapshot={stale ? null : snapshot}
              timeZone={settings?.site.timezone}
              onSettingsSaved={onSettingsSaved}
              onEditState={setEditState}
              onRunSetup={() => navigate("setup")}
            />
          </Suspense>
        )}
      </main>
      {leaving && (
        <ModalShell title={t.setup.discardTitle} onClose={() => setLeaving(null)}>
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" onClick={() => setLeaving(null)}
              className="evcc-inset min-h-11 rounded-xl px-4 text-sm font-medium">{t.setup.stay}</button>
            <button type="button" onClick={() => navigate(leaving, true)}
              className="min-h-11 rounded-xl bg-rose-500/15 px-4 text-sm font-semibold text-rose-700 dark:text-rose-300">
              {t.setup.discard}
            </button>
          </div>
        </ModalShell>
      )}

      {toast && (
        <div
          role="alert"
          className="evcc-glass modal-animate fixed inset-x-3 bottom-4 z-50 mx-auto flex max-w-md items-start gap-3 rounded-2xl border border-rose-500/40 px-4 py-3 text-xs font-medium text-rose-600 shadow-xl dark:text-rose-300"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-500" />
          <span className="flex-1">
            {t.app.actionFailed}: {toast}
          </span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Close"
            className="rounded-lg p-0.5 opacity-70 transition hover:opacity-100"
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      {modal === "view" && (
        <DashboardOptions view={view} saved={viewSaved} accent={accent} onClose={() => setModal(null)}
          change={next => {
            setView(next);
            setViewSaved(storeView(next));
          }} />
      )}
      {modal === "more" && (
        <ModalShell title={moreLabel} onClose={() => setModal(null)}>
          <div className="grid gap-2">{actions}</div>
        </ModalShell>
      )}
      {(modal === "plan" || modal === "routines") && settings && (
        <Suspense fallback={<p role="status">{fi ? "Ladataan…" : "Loading…"}</p>}>
          {snapshot?.active_vehicle?.id === "guest" ? (
            <GuestPlanModal
              settings={settings}
              needsActivation={snapshot.mode !== "smart"}
              prices={prices}
              onClose={() => setModal(null)}
              onSaved={setSnapshot}
            />
          ) : (
            <ChargingPlanModal
              startRoutines={modal === "routines"}
              snapshot={snapshot}
              settings={settings}
              needsActivation={snapshot?.mode !== "smart"}
              prices={prices}
              onClose={() => setModal(null)}
              onSaved={next => {
                setSnapshot(next);
                if (modal === "routines") setSettingsReload(version => version + 1);
              }}
            />
          )}
        </Suspense>
      )}
      {modal === "energy" && snapshot && (
        <EnergyModal
          snapshot={snapshot}
          settings={settings}
          prices={prices}
          onOpenForecast={() => setModal("forecast")}
          onOpenBattery={admin ? () => setModal("battery") : undefined}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "forecast" && snapshot && (
        <ForecastModal snapshot={snapshot} prices={prices} onClose={() => setModal(null)} />
      )}
      {modal === "savings" && snapshot && (
        <SavingsModal snapshot={snapshot} onClose={() => setModal(null)} />
      )}
      {admin && modal === "battery" && settings && snapshot && (
        <BatteryModal
          settings={settings}
          snapshot={snapshot}
          onClose={() => setModal(null)}
          onSaved={(next) => {
            setSnapshot(next);
            refreshAuxiliary();
          }}
        />
      )}
      {admin && modal === "events" && snapshot && (
        <Suspense fallback={null}>
          <EventsModal
            snapshot={snapshot}
            settings={settings}
            stale={stale}
            notifications={live ? notifications : null}
            onClose={() => setModal(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
