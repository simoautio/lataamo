import { useCallback, useEffect, useState } from "react";
import { Activity, History, Moon, Settings, Sun, TrendingUp, Wifi, WifiOff } from "lucide-react";
import { api } from "./api/client";
import { useLiveStatus } from "./api/useLiveStatus";
import { Outlook } from "./components/Outlook";
import { Energyflow } from "./components/Energyflow";
import { LoadpointCard } from "./components/LoadpointCard";
import { SessionHistory } from "./components/SessionHistory";
import { SetupWizard } from "./components/SetupWizard";
import { SettingsView } from "./components/SettingsView";
import { BatteryModal } from "./components/modals/BatteryModal";
import { ChargingPlanModal } from "./components/modals/ChargingPlanModal";
import { ForecastModal } from "./components/modals/ForecastModal";
import { SavingsModal } from "./components/modals/SavingsModal";
import { SmartCostModal } from "./components/modals/SmartCostModal";
import { useI18n } from "./i18n/I18nContext";
import type { Lang } from "./i18n/translations";
import type { AppSettings, PricesResponse, ThemeMode } from "./types/api";

type Page = "dashboard" | "sessions" | "settings";
type ActiveModal = "plan" | "cost" | "forecast" | "savings" | "battery" | null;

function applyTheme(mode: ThemeMode) {
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
  const isDark = mode === "dark" || (mode === "system" && prefersDark);
  document.documentElement.classList.toggle("dark", isDark);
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
      api.appearance({language:next}).then(setSettings).catch(refreshAuxiliary);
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
      api.appearance({theme:next}).then(setSettings).catch(refreshAuxiliary);
    }
  };

  const onSettingsSaved = (s: AppSettings) => {
    setSettings(s);
    if (s.site.language) setLang(s.site.language);
    if (s.site.theme) setTheme(s.site.theme);
    api.getPrices().then(setPrices).catch(() => {});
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
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-[var(--evcc-border)] bg-[var(--evcc-surface)]">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-x-2 px-3 sm:px-4">
          <button
            type="button"
            onClick={() => setPage("dashboard")}
            className="flex h-14 min-w-0 flex-1 items-center gap-2.5 text-left"
          >
            <img src="./favicon.png" alt="" className="h-8 w-8 rounded-lg shadow-sm" />
            <div className="min-w-0">
              <h1 className="truncate text-lg font-medium">
                {settings?.site.title || "Lataamo"}
              </h1>
            </div>
          </button>

          <nav className="order-last flex w-full md:order-none md:w-auto">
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
                  className={`flex h-11 flex-1 items-center justify-center gap-2 border-b-2 text-xs font-medium transition md:h-14 md:px-3 ${
                    active
                      ? "border-sky-500 text-sky-700 dark:text-sky-400"
                      : "border-transparent text-[var(--evcc-muted)] hover:bg-sky-500/10"
                  }`}
                >
                  <Icon className="hidden size-5 min-[380px]:block" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-1 sm:gap-2">
            {/* Forecast quick button */}
            {snapshot && (
              <button
                type="button"
                onClick={() => setModal("forecast")}
                title={lang === "fi" ? "Ennuste" : "Forecast"}
                className="rounded-full p-2 text-[var(--evcc-muted)] hover:bg-sky-500/10"
              >
                <TrendingUp className="size-5" />
              </button>
            )}

            {/* Theme toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === "dark" ? "Light mode" : "Dark mode"}
              className="rounded-full p-2 text-[var(--evcc-muted)] hover:bg-sky-500/10"
            >
              {theme === "dark" ? <Sun className="size-5" /> : <Moon className="size-5" />}
            </button>

            {/* Language Switcher (FI / EN) */}
            <div className="evcc-inset flex items-center rounded-full p-0.5 text-caption font-medium">
              {(["fi", "en"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => switchLang(code)}
                  className={`rounded-full px-2 py-1.5 uppercase transition ${
                    lang === code
                      ? "bg-sky-500/15 text-sky-800 dark:text-sky-300"
                      : "text-[var(--evcc-muted)]"
                  }`}
                >
                  {code}
                </button>
              ))}
            </div>

            <div
              className="flex items-center"
              title={wsConnected ? t.app.wsConnectedTitle : t.app.wsReconnectingTitle}
            >
              {wsConnected ? (
                <Wifi className="size-5 text-emerald-500" />
              ) : (
                <WifiOff className="size-5 text-amber-500" />
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content — Clean, airy evcc single-column focal design */}
      <main className="mx-auto max-w-4xl px-2 py-3 sm:px-4 sm:py-5">
        {error && (
          <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-500">
            {t.app.backendError}: {error}
          </div>
        )}

        {stale && (
          <div role="status" className="mb-4 rounded-xl border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
            {t.app.staleData}
          </div>
        )}

        {page === "dashboard" && snapshot && (
          <div className={`space-y-5 transition-opacity ${stale ? "opacity-50" : ""}`}>
            {snapshot.shadow_mode && <div role="status" className="evcc-card rounded-xl border border-amber-400 px-4 py-3 text-sm">
              {lang==="fi" ? "Varjotila · Lataamo ei ohjaa laitteita" : "Shadow mode · All control decisions are simulated"}
            </div>}
            <Energyflow
              snapshot={snapshot}
              settings={settings}
              prices={prices}
              onOpenForecast={() => setModal("forecast")}
              onOpenBattery={() => setModal("battery")}
            />
            <LoadpointCard
              snapshot={snapshot}
              settings={settings}
              onUpdated={(next) => {
                setSnapshot(next);
                refreshAuxiliary();
              }}
              onOpenPlanModal={() => setModal("plan")}
              onOpenSmartCostModal={() => setModal("cost")}
              onOpenSavingsModal={() => setModal("savings")}
            />
            {prices && <Outlook prices={prices} snapshot={snapshot} />}
          </div>
        )}

        {page === "dashboard" && !snapshot && (
          <div className="py-20 text-center text-sm text-slate-500">{t.app.connecting}</div>
        )}

        {page === "sessions" && (
          <SessionHistory vehicles={settings?.vehicles} timeZone={settings?.site.timezone} />
        )}

        {page === "settings" && (
          <SettingsView
            snapshot={snapshot}
            timeZone={settings?.site.timezone}
            onSettingsSaved={onSettingsSaved}
            onRunSetup={() => { try { window.sessionStorage.removeItem("lataamo_setup_step"); } catch { /* ignore */ } setSetupOpen(true); }}
          />
        )}
      </main>

      {toast && (
        <div
          role="alert"
          className="fixed inset-x-3 bottom-4 z-50 mx-auto max-w-md rounded-xl border border-rose-500/50 bg-[var(--evcc-surface)] px-4 py-3 text-sm text-rose-600 shadow-lg dark:text-rose-300"
        >
          <button type="button" onClick={() => setToast(null)} aria-label="Close" className="float-right ml-3 opacity-70">
            ×
          </button>
          {t.app.actionFailed}: {toast}
        </div>
      )}

      {/* Interactive evcc Modals */}
      {modal === "plan" && settings && (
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
      {modal === "cost" && settings && (
        <SmartCostModal
          settings={settings}
          prices={prices}
          onClose={() => setModal(null)}
          onSaved={(next) => {
            setSnapshot(next);
            refreshAuxiliary();
          }}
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
    </div>
  );
}
