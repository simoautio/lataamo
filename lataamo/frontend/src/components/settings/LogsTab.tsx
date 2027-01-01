import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api } from "../../api/client";
import { formatTime } from "../../i18n/formatReason";
import { useI18n } from "../../i18n/I18nContext";
import type { LogEntry } from "../../types/api";
import { CopyReportButton } from "./CopyReportButton";

export function LogsTab({ timeZone }: { timeZone?: string }) {
  const { t, lang, locale } = useI18n();
  const fi = lang === "fi";
  const names = { all: fi ? "Kaikki" : "All", control: fi ? "Ohjaus" : "Control", ocpp: "OCPP", ha: "Home Assistant", mqtt: "MQTT" };
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logCategory, setLogCategory] = useState("all");

  const loadLogs = useCallback(async (cat: string) => {
    try {
      const res = await api.getLogs(cat);
      setLogs(res.entries || []);
    } catch {
      setLogs([]);
    }
  }, []);

  useEffect(() => {
    loadLogs(logCategory);
  }, [logCategory, loadLogs]);

  return (
    <section className="evcc-card space-y-3 rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{t.settings.sections.logs.title}</h3>
          <p className="mt-0.5 text-xs text-slate-500">{t.settings.sections.logs.purpose}</p>
        </div>
        <CopyReportButton />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(["all", "control", "ocpp", "ha", "mqtt"] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setLogCategory(cat)}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                logCategory === cat
                  ? "bg-emerald-500 text-slate-950"
                  : "evcc-inset text-slate-500"
              }`}
            >
              {names[cat]}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => loadLogs(logCategory)}
          className="evcc-inset inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {t.sessions.refresh}
        </button>
      </div>

      <div className="evcc-inset max-h-96 space-y-1 overflow-y-auto rounded-xl p-3 font-mono text-caption">
        {logs.length === 0 ? (
          <div className="py-8 text-center text-slate-500">
            {t.settings.noLogs}
          </div>
        ) : (
          logs.map((entry, idx) => (
            <div key={idx} className="flex gap-2">
              <span className="shrink-0 text-slate-500">
                {formatTime(entry.timestamp, locale, timeZone, { hour: "numeric", minute: "numeric", second: "numeric" })}
              </span>
              <span
                className={`shrink-0 font-semibold ${
                  entry.level === "ERROR"
                    ? "text-rose-500"
                    : entry.level === "WARNING"
                      ? "text-amber-500"
                      : "text-emerald-500"
                }`}
              >
                [{entry.category.toUpperCase()}]
              </span>
              <span className="break-all">{entry.message}</span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
