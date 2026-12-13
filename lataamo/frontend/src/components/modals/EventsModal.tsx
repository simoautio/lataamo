import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, ShieldAlert, Zap } from "lucide-react";
import { api } from "../../api/client";
import { formatTime } from "../../i18n/formatReason";
import { useI18n } from "../../i18n/I18nContext";
import { ModalShell } from "./ModalShell";
import type { ControlEventRecord } from "../../types/api";

export function EventsModal({
  timeZone,
  onClose,
}: {
  timeZone?: string;
  onClose: () => void;
}) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const [events, setEvents] = useState<ControlEventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "alerts">("all");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setEvents(await api.getEvents(80));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const isAlert = (e: ControlEventRecord) =>
    e.to_state === "fault" || e.to_state === "fuse_paused";

  const visible = filter === "alerts" ? events.filter(isAlert) : events;

  const badge = (state: string) => {
    switch (state) {
      case "charging":
        return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
      case "fuse_paused":
      case "fault":
        return "bg-rose-500/15 text-rose-600 dark:text-rose-300";
      case "enable_pending":
      case "disable_pending":
        return "bg-amber-500/15 text-amber-700 dark:text-amber-300";
      case "vehicle_full":
        return "bg-sky-500/15 text-sky-700 dark:text-sky-300";
      default:
        return "bg-[var(--evcc-surface-alt)] text-[var(--evcc-muted)]";
    }
  };

  const stateIcon = (state: string) => {
    if (state === "fuse_paused") return <ShieldAlert className="h-3.5 w-3.5 text-rose-500" />;
    if (state === "fault") return <AlertTriangle className="h-3.5 w-3.5 text-rose-500" />;
    if (state === "charging") return <Zap className="h-3.5 w-3.5 text-emerald-500" />;
    if (state === "vehicle_full") return <CheckCircle2 className="h-3.5 w-3.5 text-sky-500" />;
    return <Clock className="h-3.5 w-3.5 text-[var(--evcc-muted)]" />;
  };

  return (
    <ModalShell
      title={fi ? "Tapahtumat & ilmoitukset" : "Activity & Alerts"}
      subtitle={
        fi
          ? "Viimeisimmät ohjaustilan muutokset, sulakesuojatapahtumat ja virheet."
          : "Recent controller state transitions, fuse guard pauses, and alerts."
      }
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="evcc-inset flex gap-1 rounded-xl p-1 text-xs font-semibold">
            {(
              [
                { id: "all", label: fi ? `Kaikki (${events.length})` : `All (${events.length})` },
                {
                  id: "alerts",
                  label: fi
                    ? `Hälytykset (${events.filter(isAlert).length})`
                    : `Alerts (${events.filter(isAlert).length})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-lg px-3 py-1.5 transition ${
                  filter === tab.id
                    ? "bg-gradient-to-b from-emerald-400 to-emerald-500 text-slate-950 shadow-xs"
                    : "text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="evcc-inset inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition hover:border-emerald-500/45"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {fi ? "Päivitä" : "Refresh"}
          </button>
        </div>

        {loading && events.length === 0 ? (
          <p className="py-10 text-center text-xs text-[var(--evcc-muted)]">
            {fi ? "Ladataan..." : "Loading..."}
          </p>
        ) : visible.length === 0 ? (
          <p className="py-10 text-center text-xs text-[var(--evcc-muted)]">
            {fi ? "Ei tapahtumia." : "No events recorded yet."}
          </p>
        ) : (
          <div className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
            {visible.map((ev) => (
              <div
                key={ev.id}
                className="evcc-inset flex items-start gap-3 rounded-xl px-3.5 py-2.5 text-xs"
              >
                <span className="mt-0.5 shrink-0">{stateIcon(ev.to_state)}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${badge(ev.to_state)}`}>
                      {ev.to_state.replace(/_/g, " ")}
                    </span>
                    <span className="font-mono text-caption text-[var(--evcc-muted)] tabular-nums">
                      {formatTime(ev.timestamp, locale, timeZone, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--evcc-text)]">{ev.reason}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
