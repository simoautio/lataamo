import { useCallback, useEffect, useState } from "react";
import { Activity, History, Settings, Wifi, WifiOff, Zap } from "lucide-react";
import { api } from "./api/client";
import { useLiveStatus } from "./api/useLiveStatus";
import { EnergyFlowCard } from "./components/EnergyFlowCard";
import { FuseLoadBar } from "./components/FuseLoadBar";
import { ModeSwitcher } from "./components/ModeSwitcher";
import { PlannerCard } from "./components/PlannerCard";
import { PriceScheduleChart } from "./components/PriceScheduleChart";
import { SessionHistory } from "./components/SessionHistory";
import { SettingsView } from "./components/SettingsView";
import type { AppSettings, PricesResponse } from "./types/api";

type Page = "dashboard" | "sessions" | "settings";

export default function App() {
  const { snapshot, setSnapshot, wsConnected, error } = useLiveStatus();
  const [page, setPage] = useState<Page>("dashboard");
  const [prices, setPrices] = useState<PricesResponse | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);

  const refreshAuxiliary = useCallback(() => {
    api.getPrices().then(setPrices).catch(() => {});
    api.getSettings().then(setSettings).catch(() => {});
  }, []);

  useEffect(() => {
    refreshAuxiliary();
    const timer = window.setInterval(() => {
      api.getPrices().then(setPrices).catch(() => {});
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [refreshAuxiliary]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Zap className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-50">Lataamo</h1>
              <p className="hidden text-[11px] text-slate-500 sm:block">
                Smart EV Charging Controller
              </p>
            </div>
          </div>

          <nav className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/70 p-1">
            {(
              [
                { id: "dashboard", label: "Dashboard", icon: Activity },
                { id: "sessions", label: "Sessions", icon: History },
                { id: "settings", label: "Settings", icon: Settings },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPage(item.id)}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? "bg-slate-800 text-emerald-400"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div
            className="flex items-center gap-1.5 text-xs"
            title={wsConnected ? "Live WebSocket connected" : "Reconnecting..."}
          >
            {wsConnected ? (
              <Wifi className="h-4 w-4 text-emerald-400" />
            ) : (
              <WifiOff className="h-4 w-4 text-amber-400" />
            )}
            <span className="hidden text-slate-400 sm:inline">
              {wsConnected ? "Live" : "Offline"}
            </span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-5xl px-4 py-5">
        {error && (
          <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
            Backend connection issue: {error}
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
          <div className="py-20 text-center text-sm text-slate-400">
            Connecting to Lataamo controller...
          </div>
        )}

        {page === "sessions" && <SessionHistory />}

        {page === "settings" && (
          <SettingsView
            snapshot={snapshot}
            onSettingsSaved={(s) => {
              setSettings(s);
              api.getPrices().then(setPrices).catch(() => {});
            }}
          />
        )}
      </main>
    </div>
  );
}
