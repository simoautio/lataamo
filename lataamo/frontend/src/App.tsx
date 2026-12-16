import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bell,
  Eye,
  History,
  Moon,
  Settings,
  Sun,
  TrendingUp,
  Zap,
  WifiOff,
  X,
} from "lucide-react";
import { api } from "./api/client";
import { useLiveStatus } from "./api/useLiveStatus";
import { PlanPanel } from "./components/PlanPanel";
import { PlanAheadChart } from "./components/PlanAheadChart";
import { LoadpointCard } from "./components/LoadpointCard";
import { SessionHistory } from "./components/SessionHistory";
import { SetupWizard } from "./components/SetupWizard";
import { SettingsView } from "./components/SettingsView";
import { BatteryModal } from "./components/modals/BatteryModal";
import { ChargingPlanModal } from "./components/modals/ChargingPlanModal";
import { GuestPlanModal } from "./components/modals/GuestPlanModal";
import { EnergyModal } from "./components/modals/EnergyModal";
import { EventsModal } from "./components/modals/EventsModal";
import { ForecastModal } from "./components/modals/ForecastModal";
import { SavingsModal } from "./components/modals/SavingsModal";
import { useI18n } from "./i18n/I18nContext";
import type { Lang } from "./i18n/translations";
import type { AppSettings, PricesResponse, ThemeMode } from "./types/api";

type Page = "dashboard" | "sessions" | "settings";
type ActiveModal = "plan" | "energy" | "forecast" | "savings" | "battery" | "events" | null;

function applyTheme(mode: ThemeMode) {
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
  const isDark = mode === "dark" || (mode === "system" && prefersDark);
  document.documentElement.classList.toggle("dark", isDark);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", isDark ? "#0b0e13" : "#f3f5f8");
}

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
  const [setupOpen, setSetupOpen] = useState(false);
  const [modal, setModal] = useState<ActiveModal>(null);
  const [prices, setPrices] = useState<PricesResponse | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = window.localStorage.getItem("lataamo_theme") as ThemeMode | null;
      return saved || "dark";
    } catch {
      return "dark";
    }
  });

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const refreshAuxiliary = useCallback(() => {
    api.getPrices().then(setPrices).catch(() => {});
    api
      .getSettings()
      .then((s) => {
        setSettings(s);
        if (s.site.theme) {
          setTheme(s.site.theme);
        }
        try {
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
    refreshAuxiliary();
    const timer = window.setInterval(() => {
      api.getPrices().then(setPrices).catch(() => {});
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [refreshAuxiliary]);

  const staleAfterMs = Math.max(30, 3 * (settings?.control.tick_interval_s ?? 5)) * 1000;
  const stale = snapshot !== null && ageMs > staleAfterMs;

  const switchLang = (next: Lang) => {
    setLang(next);
    if (settings) {
      const updated: AppSettings = { ...settings, site: { ...settings.site, language: next } };
      setSettings(updated);
      api.appearance({ language: next }).then(setSettings).catch(refreshAuxiliary);
    }
  };

  const toggleTheme = () => {
    const next: ThemeMode = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      window.localStorage.setItem("lataamo_theme", next);
    } catch {
      // ignore
    }
    if (settings) {
      const updated: AppSettings = { ...settings, site: { ...settings.site, theme: next } };
      setSettings(updated);
      api.appearance({ theme: next }).then(setSettings).catch(refreshAuxiliary);
    }
  };

  const onSettingsSaved = (s: AppSettings) => {
    setSettings(s);
    if (s.site.language) setLang(s.site.language);
    if (s.site.theme) setTheme(s.site.theme);
    api.getPrices().then(setPrices).catch(() => {});
    window.setTimeout(() => {
      api.getPrices().then(setPrices).catch(() => {});
    }, 2000);
  };

  if (settings && (!settings.site.setup_complete || setupOpen)) {
    return (
      <SetupWizard
        snapshot={snapshot}
        onDone={(s) => {
          onSettingsSaved(s);
          setSetupOpen(false);
          setPage("dashboard");
        }}
      />
    );
  }

  return (
    <div className="min-h-screen pb-10">
      <header className="evcc-glass sticky top-0 z-20 border-b border-[var(--evcc-border)]">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-5">
          <button
            type="button"
            onClick={() => setPage("dashboard")}
            className="group flex min-w-0 items-center gap-2.5 text-left"
          >
            <div className="relative">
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
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight sm:text-lg">
                {settings?.site.title || "Lataamo"}
              </h1>
            </div>
          </button>

          <nav
            aria-label="Main navigation"
            className="evcc-inset order-last flex w-full gap-1 rounded-xl p-1 md:order-none md:w-auto"
          >
            {(
              [
                { id: "dashboard", label: t.app.dashboard, icon: Activity },
                { id: "sessions", label: t.app.sessions, icon: History },
                { id: "settings", label: t.app.settings, icon: Settings },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPage(item.id)}
                  aria-current={active ? "page" : undefined}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition md:flex-none ${
                    active
                      ? "bg-[var(--evcc-surface)] text-[var(--evcc-text)] shadow-sm ring-1 ring-[var(--evcc-border)]"
                      : "text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
                  }`}
                >
                  <Icon
                    className={`hidden size-3.5 min-[380px]:block ${
                      active ? "text-emerald-500" : "opacity-75"
                    }`}
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5">
            {!wsConnected && (
              <span
                title={t.app.wsReconnectingTitle}
                className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-caption font-medium text-amber-600 dark:text-amber-300"
              >
                <WifiOff className="size-3.5" />
              </span>
            )}

            {/* Activity / Alerts button */}
            {snapshot && (
              <button
                type="button"
                onClick={() => setModal("events")}
                title={lang === "fi" ? "Tapahtumat & ilmoitukset" : "Activity & Alerts"}
                className="evcc-inset relative rounded-xl p-2 text-[var(--evcc-muted)] transition hover:border-emerald-500/40 hover:text-emerald-500"
              >
                <Bell className="size-4" />
                {snapshot.control_state === "fault" && (
                  <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-[var(--evcc-surface)]" />
                )}
              </button>
            )}

            {/* Energy flow quick button */}
            {snapshot && (
              <button
                type="button"
                onClick={() => setModal("energy")}
                title={lang === "fi" ? "Energiavirta" : "Energy flow"}
                className="evcc-inset rounded-xl p-2 text-[var(--evcc-muted)] transition hover:border-emerald-500/40 hover:text-emerald-500"
              >
                <Zap className="size-4" />
              </button>
            )}

            {/* Forecast quick button */}
            {snapshot && (
              <button
                type="button"
                onClick={() => setModal("forecast")}
                title={lang === "fi" ? "Ennuste" : "Forecast"}
                className="evcc-inset rounded-xl p-2 text-[var(--evcc-muted)] transition hover:border-emerald-500/40 hover:text-emerald-500"
              >
                <TrendingUp className="size-4" />
              </button>
            )}

            {/* Theme toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === "dark" ? "Light mode" : "Dark mode"}
              className="evcc-inset rounded-xl p-2 text-[var(--evcc-muted)] transition hover:border-emerald-500/40 hover:text-[var(--evcc-text)]"
            >
              {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </button>

            {/* Language Switcher (FI / EN) */}
            <div className="evcc-inset flex items-center rounded-xl p-0.5 text-caption font-semibold">
              {(["fi", "en"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => switchLang(code)}
                  className={`rounded-lg px-2 py-1 uppercase transition ${
                    lang === code
                      ? "bg-[var(--evcc-surface)] text-emerald-600 shadow-xs ring-1 ring-[var(--evcc-border)] dark:text-emerald-400"
                      : "text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
                  }`}
                >
                  {code}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content — Clean, airy evcc single-column focal design */}
      <main className="mx-auto max-w-4xl px-3 py-4 sm:px-5 sm:py-6">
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

        {page === "dashboard" && snapshot && (
          <div className={`space-y-5 transition-opacity ${stale ? "opacity-55" : ""}`}>
            {snapshot.shadow_mode && (
              <div
                role="status"
                className="flex items-center gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs font-medium text-amber-800 dark:text-amber-200"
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
              snapshot={snapshot}
              settings={settings}
              onUpdated={(next) => {
                setSnapshot(next);
                refreshAuxiliary();
              }}
              onOpenPlanModal={() => setModal("plan")}
              onOpenSavingsModal={() => setModal("savings")}
            />
            <PlanPanel
              snapshot={snapshot}
              timeZone={settings?.site.timezone}
              onOpenPlanModal={() => setModal("plan")}
            />
            {prices && prices.slots.length > 0 && (
              <PlanAheadChart
                prices={prices}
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
          <SessionHistory vehicles={settings?.vehicles} timeZone={settings?.site.timezone} />
        )}

        {page === "settings" && (
          <SettingsView
            snapshot={snapshot}
            timeZone={settings?.site.timezone}
            onSettingsSaved={onSettingsSaved}
            onRunSetup={() => {
              try {
                window.sessionStorage.removeItem("lataamo_setup_step");
              } catch {
                /* ignore */
              }
              setSetupOpen(true);
            }}
          />
        )}
      </main>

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

      {/* Interactive evcc Modals */}
      {modal === "plan" && settings && snapshot?.active_vehicle?.id === "guest" && (
        <GuestPlanModal
          settings={settings}
          prices={prices}
          onClose={() => setModal(null)}
          onSaved={(next) => {
            setSnapshot(next);
            refreshAuxiliary();
          }}
        />
      )}
      {modal === "plan" && settings && snapshot?.active_vehicle?.id !== "guest" && (
        <ChargingPlanModal
          settings={settings}
          prices={prices}
          onClose={() => setModal(null)}
          onSaved={(next) => {
            setSnapshot(next);
            refreshAuxiliary();
          }}
        />
      )}
      {modal === "energy" && snapshot && (
        <EnergyModal
          snapshot={snapshot}
          settings={settings}
          prices={prices}
          onOpenForecast={() => setModal("forecast")}
          onOpenBattery={() => setModal("battery")}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "forecast" && snapshot && (
        <ForecastModal snapshot={snapshot} prices={prices} onClose={() => setModal(null)} />
      )}
      {modal === "savings" && snapshot && (
        <SavingsModal snapshot={snapshot} onClose={() => setModal(null)} />
      )}
      {modal === "battery" && settings && snapshot && (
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
      {modal === "events" && (
        <EventsModal timeZone={settings?.site.timezone} onClose={() => setModal(null)} />
      )}
    </div>
  );
}
