import { useState } from "react";
import { useI18n } from "../../i18n/I18nContext";
import { ModalShell } from "./ModalShell";
import type { LiveSnapshot } from "../../types/api";
import { cents, kwh, money, percent } from "../../i18n/format";

type PeriodKey = "today" | "30d" | "365d" | "total";

export function SavingsModal({
  snapshot,
  onClose,
}: {
  snapshot: LiveSnapshot;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const fi = lang === "fi";
  const [period, setPeriod] = useState<PeriodKey>("30d");

  const stats = snapshot.savings_summary?.[period] ?? {
    session_count: 0,
    total_kwh: 0,
    solar_kwh: 0,
    grid_kwh: 0,
    solar_share_pct: 0,
    total_cost: 0,
    avg_price_c_kwh: 0,
    baseline_immediate_cost: 0,
    estimated_savings: 0,
  };

  const tabs: { id: PeriodKey; label: string }[] = [
    { id: "today", label: fi ? "Tänään" : "Today" },
    { id: "30d", label: fi ? "30 pv" : "30 days" },
    { id: "365d", label: fi ? "365 pv" : "365 days" },
    { id: "total", label: fi ? "Yhteensä" : "Total" },
  ];

  // SVG Solar Share Donut ring
  const pct = Math.max(0, Math.min(100, stats.solar_share_pct));
  const r = 42;
  const circ = 2 * Math.PI * r;
  const dash = (pct / 100) * circ;

  return (
    <ModalShell
      title={fi ? "Säästöt & aurinko-osuus" : "Savings & Solar Share"}
      subtitle={
        fi
          ? "Verrattuna välittömään verkkolataukseen auton kytkemishetkellä."
          : "Compared against charging immediately from the grid on plug-in."
      }
      onClose={onClose}
    >
      <div className="space-y-5">
        <div className="evcc-inset grid grid-cols-4 gap-1 rounded-xl p-1 text-xs font-semibold">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPeriod(item.id)}
              className={`rounded-lg py-2 transition ${
                period === item.id
                  ? "bg-gradient-to-b from-emerald-400 to-emerald-500 text-slate-950 shadow-xs"
                  : "text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="grid items-center gap-6 sm:grid-cols-2">
          {/* Solar Share Donut */}
          <div className="evcc-inset flex flex-col items-center justify-center rounded-2xl py-5">
            <div className="relative flex items-center justify-center">
              <svg viewBox="0 0 110 110" className="h-36 w-36 -rotate-90">
                <defs>
                  <linearGradient id="savings-donut-grad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#10b981" />
                    <stop offset="100%" stopColor="#2dd4bf" />
                  </linearGradient>
                </defs>
                <circle
                  cx="55"
                  cy="55"
                  r={r}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="11"
                  className="text-slate-200 dark:text-slate-800"
                />
                <circle
                  cx="55"
                  cy="55"
                  r={r}
                  fill="none"
                  stroke="url(#savings-donut-grad)"
                  strokeWidth="11"
                  strokeDasharray={`${dash} ${circ}`}
                  strokeLinecap="round"
                  className="transition-all duration-500"
                />
              </svg>
              <div className="absolute text-center tabular-nums">
                <div className="text-2xl font-bold text-emerald-500">{percent(pct, fi)}</div>
                <div className="text-caption text-[var(--evcc-muted)]">
                  {fi ? "aurinkosähköä" : "solar"}
                </div>
              </div>
            </div>
            <div className="mt-3 text-xs text-[var(--evcc-muted)] tabular-nums">
              {kwh(stats.solar_kwh, fi)} ☀ · {kwh(stats.grid_kwh, fi)}{" "}
              {fi ? "verkko" : "grid"}
            </div>
          </div>

          {/* Numeric Breakdown */}
          <div className="space-y-2.5 text-sm tabular-nums">
            <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                {fi ? "Arvioitu säästö" : "Estimated savings"}
              </span>
              <strong className="text-xl font-bold text-emerald-600 dark:text-emerald-400">
                {money(stats.estimated_savings, fi)}
              </strong>
            </div>
            <div className="evcc-inset flex items-center justify-between rounded-xl px-4 py-2.5 text-xs">
              <span className="text-[var(--evcc-muted)]">{fi ? "Ladattu yhteensä" : "Total energy"}</span>
              <strong className="font-semibold">
                {kwh(stats.total_kwh, fi)} ({stats.session_count})
              </strong>
            </div>
            <div className="evcc-inset flex items-center justify-between rounded-xl px-4 py-2.5 text-xs">
              <span className="text-[var(--evcc-muted)]">
                {fi ? "Keskihinta" : "Average price"}
              </span>
              <strong className="font-semibold">
                {cents(stats.avg_price_c_kwh, fi)}
              </strong>
            </div>
            <div className="evcc-inset flex items-center justify-between rounded-xl px-4 py-2.5 text-xs">
              <span className="text-[var(--evcc-muted)]">
                {fi ? "Toteutunut / Välitön" : "Actual / Immediate"}
              </span>
              <strong className="font-semibold">
                {money(stats.total_cost, fi)} / {money(stats.baseline_immediate_cost, fi)}
              </strong>
            </div>
          </div>
        </div>
        {snapshot.current_price?.month_average_c_kwh != null && (
          <p className="text-caption text-[var(--evcc-muted)]">{t.sessions.monthEstimate}</p>
        )}
      </div>
    </ModalShell>
  );
}
