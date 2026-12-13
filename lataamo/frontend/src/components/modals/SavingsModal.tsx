import { useState } from "react";
import { useI18n } from "../../i18n/I18nContext";
import { ModalShell } from "./ModalShell";
import type { LiveSnapshot } from "../../types/api";

type PeriodKey = "today" | "30d" | "365d" | "total";

export function SavingsModal({
  snapshot,
  onClose,
}: {
  snapshot: LiveSnapshot;
  onClose: () => void;
}) {
  const { lang } = useI18n();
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
                  ? "bg-emerald-500 text-slate-950"
                  : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="grid items-center gap-6 sm:grid-cols-2">
          {/* Solar Share Donut */}
          <div className="flex flex-col items-center justify-center">
            <svg viewBox="0 0 110 110" className="h-36 w-36 -rotate-90">
              <circle
                cx="55"
                cy="55"
                r={r}
                fill="none"
                stroke="currentColor"
                strokeWidth="12"
                className="text-slate-200 dark:text-slate-800"
              />
              <circle
                cx="55"
                cy="55"
                r={r}
                fill="none"
                stroke="#10b981"
                strokeWidth="12"
                strokeDasharray={`${dash} ${circ}`}
                strokeLinecap="round"
              />
            </svg>
            <div className="-mt-24 text-center">
              <div className="text-2xl font-bold text-emerald-500">{pct.toFixed(0)}%</div>
              <div className="text-caption text-slate-500">{fi ? "aurinkosähköä" : "solar"}</div>
            </div>
            <div className="mt-10 text-xs text-slate-500">
              {stats.solar_kwh.toFixed(1)} kWh ☀ · {stats.grid_kwh.toFixed(1)} kWh{" "}
              {fi ? "verkko" : "grid"}
            </div>
          </div>

          {/* Numeric Breakdown */}
          <div className="space-y-3 text-sm">
            <div className="evcc-inset flex items-center justify-between rounded-xl px-4 py-3">
              <span className="text-slate-500">{fi ? "Arvioitu säästö" : "Estimated Savings"}</span>
              <strong className="text-lg text-emerald-500">
                €{stats.estimated_savings.toFixed(2)}
              </strong>
            </div>
            <div className="evcc-inset flex items-center justify-between rounded-xl px-4 py-2.5 text-xs">
              <span className="text-slate-500">{fi ? "Ladattu yhteensä" : "Total Energy"}</span>
              <strong>
                {stats.total_kwh.toFixed(1)} kWh ({stats.session_count})
              </strong>
            </div>
            <div className="evcc-inset flex items-center justify-between rounded-xl px-4 py-2.5 text-xs">
              <span className="text-slate-500">{fi ? "Keskihinta" : "Effective Avg Price"}</span>
              <strong>
                {stats.avg_price_c_kwh.toFixed(1)} {fi ? "snt/kWh" : "c/kWh"}
              </strong>
            </div>
            <div className="evcc-inset flex items-center justify-between rounded-xl px-4 py-2.5 text-xs">
              <span className="text-slate-500">{fi ? "Toteutunut / Välitön" : "Actual / Immediate"}</span>
              <strong>
                €{stats.total_cost.toFixed(2)} / €{stats.baseline_immediate_cost.toFixed(2)}
              </strong>
            </div>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
