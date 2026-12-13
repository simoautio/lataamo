import { useCallback, useEffect, useState } from "react";
import { Activity, History, Moon, Settings, Sun, TrendingUp, Wifi, WifiOff } from "lucide-react";
import { api } from "./api/client";
import { useLiveStatus } from "./api/useLiveStatus";
import { Outlook } from "./components/Outlook";
import { Energyflow } from "./components/Energyflow";
import { LoadpointCard } from "./components/LoadpointCard";
import { SessionHistory } from "./components/SessionHistory";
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
  const { snapshot, setSnapshot, wsConnected, error } = useLiveStatus();
  const [page, setPage] = useState<Page>("dashboard");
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

  return (
    <div className="min-h-screen">
      {/* Minimalist evcc-inspired Top Navigation */}
      <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-[var(--evcc-bg)]/90 backdrop-blur dark:border-slate-800/80">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-4 py-3">
          <button
            type="button"
            onClick={() => setPage("dashboard")}
            className="flex items-center gap-2.5 text-left"
          >
            <img src="./favicon.png" alt="Lataamo" className="h-8 w-8 rounded-lg shadow-sm" />
            <div>
              <h1 className="text-base font-bold tracking-tight">
                {settings?.site.title || "Lataamo"}
              </h1>
            </div>
          </button>

          <nav className="evcc-card flex items-center gap-1 rounded-xl p-1">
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
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition sm:px-3 ${
                    active
                      ? "bg-emerald-500 text-slate-950 font-semibold"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            {/* Forecast quick button */}
            {snapshot && (
              <button
                type="button"
                onClick={() => setModal("forecast")}
                title={lang === "fi" ? "Ennuste" : "Forecast"}
                className="evcc-card rounded-lg p-1.5 text-slate-500 hover:text-emerald-500"
              >
                <TrendingUp className="h-4 w-4" />
              </button>
            )}

            {/* Theme toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === "dark" ? "Light mode" : "Dark mode"}
              className="evcc-card rounded-lg p-1.5 text-slate-500 hover:text-emerald-500"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {/* Language Switcher (FI / EN) */}
            <div className="evcc-card flex items-center rounded-lg p-0.5 text-[11px] font-semibold">
              {(["fi", "en"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => switchLang(code)}
                  className={`rounded-md px-2 py-0.5 uppercase transition ${
                    lang === code
                      ? "bg-emerald-500 text-slate-950"
                      : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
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
                <Wifi className="h-4 w-4 text-emerald-500" />
              ) : (
                <WifiOff className="h-4 w-4 text-amber-500" />
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content — Clean, airy evcc single-column focal design */}
      <main className="mx-auto max-w-4xl px-4 py-5">
        {error && (
          <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-500">
            {t.app.backendError}: {error}
          </div>
        )}

        {page === "dashboard" && snapshot && (
          <div className="space-y-5">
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

        {page === "sessions" && <SessionHistory vehicles={settings?.vehicles} />}

        {page === "settings" && (
          <SettingsView
            snapshot={snapshot}
            onSettingsSaved={(s) => {
              setSettings(s);
              if (s.site.language) setLang(s.site.language);
              if (s.site.theme) setTheme(s.site.theme);
              api.getPrices().then(setPrices).catch(() => {});
            }}
          />
        )}
      </main>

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
