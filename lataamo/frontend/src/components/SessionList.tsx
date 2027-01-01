import { formatDayTime } from "../i18n/formatReason";
import { kwh, money, num, percent, shownName, signedMoney } from "../i18n/format";
import { useI18n } from "../i18n/I18nContext";
import type { SessionSummary } from "../types/api";

/** The charging sessions for a narrow screen. Wider screens have a table. */
export function SessionList({ sessions, timeZone, onOpen }: {
  sessions: SessionSummary[];
  timeZone?: string;
  onOpen: (session: SessionSummary) => void;
}) {
  const { t, lang, locale } = useI18n();
  const fi = lang === "fi";
  const states: Record<string, string> = { active: t.sessions.statusActive, interrupted: t.sessions.statusInterrupted };
  return (
    <ul className="divide-y divide-[var(--evcc-border)] text-xs tabular-nums sm:hidden">
      {sessions.map((s) => (
        <li key={s.id}>
          <button type="button" onClick={() => onOpen(s)} className="w-full space-y-1 py-3 text-left">
            <span className="flex items-baseline justify-between gap-3 text-sm font-semibold">
              <span>{formatDayTime(s.started_at, locale, timeZone)}</span>
              <span className="shrink-0">{money(s.total_cost, fi)}</span>
            </span>
            <span className="flex flex-wrap gap-x-3 gap-y-0.5">
              <span className="min-w-0 [overflow-wrap:anywhere]">{shownName(s.vehicle_name || s.vehicle_id || "—", fi)}</span>
              {(s.start_soc_pct !== null || s.end_soc_pct !== null) && (
                <span>{`${num(s.start_soc_pct, fi, 0)} → ${percent(s.end_soc_pct, fi)}`}</span>
              )}
              <span>{kwh(s.total_kwh, fi, 2)}</span>
            </span>
            <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[var(--evcc-muted)]">
              <span>{`${fi ? "Säästö" : "Savings"} ${signedMoney(s.estimated_savings, fi)}`}</span>
              <span>{`${fi ? "Aurinkoa" : "Solar"} ${percent(s.solar_share_pct, fi)}`}</span>
              {states[s.status] && <span className="font-medium text-[var(--evcc-text)]">{states[s.status]}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
