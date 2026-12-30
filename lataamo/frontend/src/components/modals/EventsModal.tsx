import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, Zap } from "lucide-react";
import { api } from "../../api/client";
import { formatTime } from "../../i18n/formatReason";
import { useI18n } from "../../i18n/I18nContext";
import { ModalShell } from "./ModalShell";
import { Diagnostics } from "../Diagnostics";
import { CopyReportButton } from "../settings/CopyReportButton";
import { alertMessage } from "../../i18n/alerts";
import { describeEvent } from "../../i18n/events";
import type { useFaultNotifications } from "../../api/useFaultNotifications";
import type { AppSettings, LiveSnapshot, ControlEventRecord } from "../../types/api";

export function EventsModal({
  snapshot,
  settings,
  stale,
  notifications,
  onClose,
}: {
  snapshot: LiveSnapshot;
  settings: AppSettings | null;
  stale: boolean;
  notifications: ReturnType<typeof useFaultNotifications> | null;
  onClose: () => void;
}) {
  const timeZone = settings?.site.timezone;
  const [failed, setFailed] = useState(false);
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const [events, setEvents] = useState<ControlEventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "alerts">("all");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setEvents(await api.getEvents(200));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const alertKeys = snapshot.alerts.map(a => a.code + a.since).join(",");
  useEffect(() => {
    void load();
  }, [load, alertKeys, snapshot.access, snapshot.connection_id]);

  const isAlert = (e: ControlEventRecord) =>
    e.event_type.startsWith("alert_") || (e.to_state === "fault" && !events.some(
      other => other.timestamp === e.timestamp && other.event_type === "alert_opened"
    ));

  const visible = filter === "alerts" ? events.filter(isAlert) : events;

  const badge = (state: string) => {
    switch (state) {
      case "charging":
        return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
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
    if (state === "fault") return <AlertTriangle className="h-3.5 w-3.5 text-rose-500" />;
    if (state === "charging") return <Zap className="h-3.5 w-3.5 text-emerald-500" />;
    if (state === "vehicle_full") return <CheckCircle2 className="h-3.5 w-3.5 text-sky-500" />;
    return <Clock className="h-3.5 w-3.5 text-[var(--evcc-muted)]" />;
  };

  return (
    <ModalShell
      title={fi ? "Tapahtumat & ilmoitukset" : "Activity & Alerts"}
      subtitle={snapshot.shadow_mode ? (fi ? "Varjotila" : "Shadow mode")
        : settings?.charger.driver === "mock" ? (fi ? "Simulaatio" : "Simulation")
        : (fi ? "Latauksen diagnostiikka" : "Charging diagnostics")}
      onClose={onClose}
    >
      <div className="space-y-4">
        <Diagnostics snapshot={snapshot} settings={settings} fi={fi} timeZone={timeZone} stale={stale} />
        {notifications?.supported && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex-1 basis-48">
              <strong>{fi ? "Selaimen vikailmoitukset" : "Browser fault notifications"}</strong>
              <p className="text-[var(--evcc-muted)]">
                {notifications.blocked
                  ? fi ? "Selain estää ilmoitukset." : "Notifications are blocked by this browser."
                  : fi ? "Toimii, kun välilehti on auki." : "Works while this tab is open."}
              </p>
            </div>
            <button type="button" className="evcc-inset rounded-xl px-3 py-2 font-semibold"
              onClick={notifications.toggle} aria-pressed={notifications.enabled} disabled={notifications.blocked}>
              {notifications.enabled ? (fi ? "Poista käytöstä" : "Disable") : (fi ? "Ota käyttöön" : "Enable")}
            </button>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-[var(--evcc-muted)]">{fi ? "Raportti ja lokit" : "Diagnostic report and logs"}</span>
          <CopyReportButton />
        </div>
        <h3 className="border-t border-[var(--evcc-border)] pt-4 text-sm font-semibold">
          {fi ? "Tapahtumahistoria" : "Activity history"}
        </h3>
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

        {failed && <p role="alert" className="text-xs text-rose-500">
          {fi ? "Historian lataus epäonnistui. Yritä päivittää." : "Could not load history. Try refreshing."}
        </p>}
        {failed && !events.length ? null : loading && events.length === 0 ? (
          <p className="py-10 text-center text-xs text-[var(--evcc-muted)]">
            {fi ? "Ladataan..." : "Loading..."}
          </p>
        ) : visible.length === 0 ? (
          <p className="py-10 text-center text-xs text-[var(--evcc-muted)]">
            {fi ? "Ei tapahtumia." : "No events recorded yet."}
          </p>
        ) : (
          <div className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
            {visible.map((ev) => {
              const access = ev.event_type === "charging_access";
              const labels: Record<string, string> = {
                open: "Luvan vaatiminen poistettu", locked: "Lataus lukittu",
                pending: "Odotetaan latauslupaa", approved: "Lataus sallittu tälle kytkennälle",
              };
              const resolved = ev.event_type === "alert_resolved";
              const code = ev.metadata.alert_code;
              const described = code || access ? null : describeEvent(ev, fi, locale, timeZone);
              const state = resolved ? "vehicle_full" : code ? "fault"
                : described ? { good: "charging", bad: "enable_pending", info: "" }[described.tone] : ev.to_state;
              return (
                <div
                  key={ev.id}
                  className="evcc-inset flex items-start gap-3 rounded-xl px-3.5 py-2.5 text-xs"
                >
                  <span className="mt-0.5 shrink-0">{stateIcon(state)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${badge(state)}`}>
                        {access ? (fi ? "Lukitus" : "Charging access") : resolved ? (fi ? "Poistunut" : "Resolved")
                          : code ? (fi ? "Hälytys" : "Alert") : described ? described.label : ev.to_state.replace(/_/g, " ")}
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
                    <p className="mt-1 text-xs text-[var(--evcc-text)]">
                      {access && fi ? labels[ev.to_state] : typeof code === "string" ? alertMessage(code, fi)[0] : described ? described.text : ev.reason}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
