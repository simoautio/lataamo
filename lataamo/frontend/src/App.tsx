import { useCallback, useEffect, useState } from "react";
import { Activity, History, Settings, Wifi, WifiOff } from "lucide-react";
import { api } from "./api/client";
import { useLiveStatus } from "./api/useLiveStatus";
import { EnergyFlowCard } from "./components/EnergyFlowCard";
import { FuseLoadBar } from "./components/FuseLoadBar";
import { ModeSwitcher } from "./components/ModeSwitcher";
import { PlannerCard } from "./components/PlannerCard";
import { PriceScheduleChart } from "./components/PriceScheduleChart";
import { SessionHistory } from "./components/SessionHistory";
import { SettingsView } from "./components/SettingsView";
import { useI18n } from "./i18n/I18nContext";
import type { Lang } from "./i18n/translations";
import type { AppSettings, PricesResponse } from "./types/api";

type Page = "dashboard" | "sessions" | "settings";

export default function App() {
  const { lang, setLang, t } = useI18n();
  const { snapshot, setSnapshot, wsConnected, error } = useLiveStatus();
  const [page, setPage] = useState<Page>("dashboard");
  const [prices, setPrices] = useState<PricesResponse | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);

  const refreshAuxiliary = useCallback(() => {
    api.getPrices().then(setPrices).catch(() => {});
    api
      .getSettings()
      .then((s) => {
        setSettings(s);
        // If user hasn't explicitly overridden localStorage, respect saved backend language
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
      const updated: AppSettings = {
        ...settings,
        site: { ...settings.site, language: next },
      };
      setSettings(updated);
      api.saveSettings(updated).catch(() => {});
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <img
              src="./favicon.png"
              alt="Lataamo"
              className="h-8 w-8 rounded-lg shadow-sm"
            />
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-50">Lataamo</h1>
              <p className="hidden text-[11px] text-slate-500 sm:block">{t.app.subtitle}</p>
            </div>
          </div>

          <nav className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/70 p-1">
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
                      ? "bg-slate-800 text-emerald-400"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden xs:inline sm:inline">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2.5">
            {/* Language Switcher (FI / EN) */}
            <div
              className="flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-[11px] font-semibold"
              role="group"
              aria-label="Language"
            >
              {(["fi", "en"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => switchLang(code)}
                  className={`rounded-md px-2 py-0.5 uppercase transition ${
                    lang === code
                      ? "bg-emerald-500 text-slate-950"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {code}
                </button>
              ))}
            </div>

            <div
              className="flex items-center gap-1.5 text-xs"
              title={wsConnected ? t.app.wsConnectedTitle : t.app.wsReconnectingTitle}
            >
              {wsConnected ? (
                <Wifi className="h-4 w-4 text-emerald-400" />
              ) : (
                <WifiOff className="h-4 w-4 text-amber-400" />
              )}
              <span className="hidden text-slate-400 md:inline">
                {wsConnected ? t.app.live : t.app.offline}
              </span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-5xl px-4 py-5">
        {error && (
          <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
            {t.app.backendError}: {error}
          </div>
        )}

        {page === "dashboard" && snapshot && (
          <div className="space-y-5">
            <EnergyFlowCard snapshot={snapshot} />
            <ModeSwitcher
              snapshot={snapshot}
              onUpdated={(next) => {
                setSnapshot(next);
                api.getPrices().then(setPrices).catch(() => {});
              }}
            />
            <div className="grid gap-5 lg:grid-cols-2">
              <PlannerCard
                snapshot={snapshot}
                settings={settings}
                onUpdated={(next) => {
                  setSnapshot(next);
                  refreshAuxiliary();
                }}
              />
              <FuseLoadBar
                snapshot={snapshot}
                mainFuseA={settings?.site.main_fuse_a ?? 25}
              />
            </div>
            <PriceScheduleChart prices={prices} />
          </div>
        )}

        {page === "dashboard" && !snapshot && (
          <div className="py-20 text-center text-sm text-slate-400">{t.app.connecting}</div>
        )}

        {page === "sessions" && <SessionHistory />}

        {page === "settings" && (
          <SettingsView
            snapshot={snapshot}
            onSettingsSaved={(s) => {
              setSettings(s);
              if (s.site.language) setLang(s.site.language);
              api.getPrices().then(setPrices).catch(() => {});
            }}
          />
        )}
      </main>
    </div>
  );
}
