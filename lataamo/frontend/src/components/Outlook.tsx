import { useId, useState } from "react";
import { AlertTriangle, CalendarClock, Check, Clock, History, X } from "lucide-react";
import { api, type ReplayRun } from "../api/client";
import { formatTime } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import type { LiveSnapshot, PricesResponse } from "../types/api";

export function Outlook({ prices, snapshot }: { prices: PricesResponse; snapshot: LiveSnapshot }) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const uid = useId().replace(/:/g, "");
  const [index, select] = useState(0);
  const [runs, setRuns] = useState<ReplayRun[]>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const slots = prices.slots;
  const plan = snapshot.plan;
  if (!slots.length) return null;

  const time = (stamp?: string | null) =>
    stamp
      ? formatTime(stamp, locale, prices.timezone, {
          weekday: "short",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "—";

  const n = slots.length;
  const i = Math.min(index, n - 1);
  const departure = plan?.departure_at
    ? (Date.parse(plan.departure_at) - Date.parse(slots[0].slot_start)) / 900000
    : -1;

  const reason = (
    {
      departure: fi ? "Lähtötavoite" : "Departure goal",
      prices: fi ? "Hinnat vahvistettu" : "Prices confirmed",
      capacity: fi ? "Latausaika ei riitä" : "Insufficient capacity",
      energy: fi
        ? "Energiantarve tai saatavilla oleva teho muuttui"
        : "Remaining energy or available power changed",
    } as Record<string, string>
  )[snapshot.schedule_change];

  function plot(
    plotId: string,
    unit: string,
    series: [string, string, (number | null | undefined)[]][],
  ) {
    const visible = series.filter(([, , values]) => values.some((v) => v != null));
    if (!visible.length) return null;
    const values = visible.flatMap(([, , v]) => v.map((x) => x ?? 0));
    const min = Math.min(0, ...values);
    const max = unit === "%" ? 100 : Math.max(1, ...values);
    const span = max - min || 1;
    const y = (v: number) => 60 - (52 * (v - min)) / span;
    const zeroY = y(0);
    const cursorX = (768 * (i + 0.5)) / n;

    const buildStepPath = (v: (number | null | undefined)[]) =>
      v
        .map((a, k) =>
          a == null
            ? ""
            : (k === 0 || v[k - 1] == null ? "M" : "L") +
              ((768 * k) / n).toFixed(2) +
              " " +
              y(a).toFixed(2) +
              "H" +
              ((768 * (k + 1)) / n).toFixed(2),
        )
        .join(" ");

    const buildAreaPath = (v: (number | null | undefined)[]) => {
      const segments: string[] = [];
      let segStart = -1;
      for (let k = 0; k <= v.length; k++) {
        const val = k < v.length ? v[k] : null;
        if (val != null && segStart === -1) {
          segStart = k;
        } else if (val == null && segStart !== -1) {
          const slice = v.slice(segStart, k) as number[];
          const x0 = ((768 * segStart) / n).toFixed(2);
          const x1 = ((768 * k) / n).toFixed(2);
          const top = slice
            .map(
              (a, idx) =>
                (idx === 0 ? "L" : "L") +
                ((768 * (segStart + idx)) / n).toFixed(2) +
                " " +
                y(a).toFixed(2) +
                "H" +
                ((768 * (segStart + idx + 1)) / n).toFixed(2),
            )
            .join(" ");
          segments.push(`M${x0} ${zeroY.toFixed(2)} ${top} L${x1} ${zeroY.toFixed(2)} Z`);
          segStart = -1;
        }
      }
      return segments.join(" ");
    };

    return (
      <div className="evcc-inset rounded-xl p-3">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-caption tabular-nums">
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
            {visible.map(([label, color, v]) => (
              <span key={label} className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                <span className="text-[var(--evcc-muted)]">{label}</span>
                <strong className="font-semibold text-[var(--evcc-text)]">
                  {v[i]?.toFixed(1) ?? "—"}
                </strong>
                <span className="text-[var(--evcc-muted)]">{unit}</span>
              </span>
            ))}
          </div>
          <span className="font-mono text-[11px] text-[var(--evcc-muted)] opacity-75">
            {min < 0 ? `${min.toFixed(0)}…` : ""}
            {max.toFixed(unit === "kW" ? 1 : 0)} {unit}
          </span>
        </div>

        <svg
          viewBox="0 0 768 68"
          className="h-20 w-full cursor-crosshair select-none"
          preserveAspectRatio="none"
          aria-hidden="true"
          onPointerMove={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            select(
              Math.max(
                0,
                Math.min(n - 1, Math.floor(((event.clientX - rect.left) * n) / rect.width)),
              ),
            );
          }}
        >
          <defs>
            {visible.map(([label, color], sIdx) => (
              <linearGradient
                key={label}
                id={`grad-${uid}-${plotId}-${sIdx}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={color} stopOpacity="0.22" />
                <stop offset="100%" stopColor={color} stopOpacity="0.01" />
              </linearGradient>
            ))}
          </defs>

          {/* Horizontal reference gridlines */}
          {[0.25, 0.5, 0.75].map((frac) => {
            const gy = 8 + 52 * frac;
            return (
              <line
                key={frac}
                x1="0"
                y1={gy}
                x2="768"
                y2={gy}
                stroke="currentColor"
                strokeDasharray="3 4"
                opacity="0.09"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}

          {/* Shaded provisional price periods */}
          {slots.map(
            (s, k) =>
              !s.known && (
                <rect
                  key={k}
                  x={(768 * k) / n}
                  width={768 / n + 0.5}
                  height="68"
                  fill="currentColor"
                  opacity="0.055"
                />
              ),
          )}

          {/* Baseline zero axis */}
          <path
            d={`M0 ${zeroY}H768`}
            stroke="currentColor"
            opacity="0.2"
            vectorEffect="non-scaling-stroke"
          />

          {/* Subtle gradient area fills */}
          {visible.map(([label, , v], sIdx) => (
            <path
              key={`${label}-area`}
              d={buildAreaPath(v)}
              fill={`url(#grad-${uid}-${plotId}-${sIdx})`}
            />
          ))}

          {/* Crisp series lines */}
          {visible.map(([label, color, v]) => (
            <path
              key={label}
              fill="none"
              stroke={color}
              strokeWidth="1.9"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              d={buildStepPath(v)}
            />
          ))}

          {/* Departure marker */}
          {departure >= 0 && departure <= n && (
            <path
              d={`M${(768 * departure) / n} 0V68`}
              stroke="#f43f5e"
              strokeWidth="1.8"
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
          )}

          {/* Active time crosshair */}
          <path
            d={`M${cursorX} 0V68`}
            stroke="currentColor"
            strokeWidth="1.25"
            opacity="0.5"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
    );
  }

  return (
    <section className="evcc-card space-y-4 rounded-2xl p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight">
            {fi ? "Seuraavat 48 tuntia" : "Next 48 hours"}
          </h2>
        </div>
        {plan && (
          <div className="flex flex-wrap items-center gap-2">
            {(plan.precondition_min ?? 0) > 0 && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-caption font-semibold tabular-nums ${
                  plan.preconditioning_active
                    ? "border-amber-500/45 bg-amber-500/18 text-amber-700 dark:text-amber-300"
                    : "border-amber-500/25 bg-amber-500/8 text-amber-600 dark:text-amber-400"
                }`}
              >
                {fi ? "Esilämmitys" : "Precond"} +{plan.precondition_min}m
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-caption font-semibold text-rose-600 tabular-nums dark:text-rose-300">
              <CalendarClock className="h-3.5 w-3.5" />
              {time(plan.departure_at)} · {plan.target_value}
              {plan.target_type === "soc" ? "%" : plan.target_type === "hours" ? " h" : " kWh"}
            </span>
          </div>
        )}
      </div>

      {plan && (
        <div className="evcc-inset space-y-3 rounded-xl p-3.5 text-xs">
          {snapshot.mode !== "smart" && (
            <p className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/12 px-2.5 py-1 text-caption font-semibold text-sky-700 dark:text-sky-300">
              {fi
                ? "Esikatselu · Valitse Älykäs-tila"
                : "Preview only · Select Smart to use this plan"}
            </p>
          )}
          {plan.deadline_warning && (
            <p
              role="alert"
              className="flex items-center gap-1.5 font-semibold text-amber-600 dark:text-amber-400"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {plan.shortfall_kwh > 0
                ? (fi ? "Energiaa puuttuu " : "Short by ") + plan.shortfall_kwh.toFixed(2) + " kWh"
                : plan.message}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {[
              [fi ? "Aloitus" : "Start", time(plan.next_planned_start)],
              [fi ? "Valmis" : "Finish", time(plan.estimated_finish_at)],
              [fi ? "Viimeinen aloitus" : "Latest start", time(plan.latest_start)],
              [fi ? "Arvioitu kustannus" : "Estimated cost", "€" + plan.estimated_cost.toFixed(2)],
              [fi ? "Verkosta" : "Grid", plan.grid_kwh.toFixed(1) + " kWh"],
              [fi ? "Aurinko" : "Solar", plan.expected_solar_kwh.toFixed(1) + " kWh"],
              [fi ? "Tarve akkuun" : "Battery need", plan.target_kwh_remaining.toFixed(1) + " kWh"],
              [fi ? "Arvioitu säästö" : "Est. savings", "€" + plan.estimated_savings.toFixed(2)],
            ].map(([label, v]) => (
              <div key={label} className="rounded-lg bg-[var(--evcc-surface)]/70 px-2.5 py-2">
                <span className="text-caption text-[var(--evcc-muted)]">{label}</span>
                <strong className="mt-0.5 block text-xs font-semibold tabular-nums">{v}</strong>
              </div>
            ))}
          </div>
          {(reason || plan.awaiting_tomorrow_prices) && (
            <p className="text-caption text-[var(--evcc-muted)]">
              {reason}{" "}
              {plan.awaiting_tomorrow_prices && (fi ? "· Odotetaan hintoja" : "· Awaiting prices")}
            </p>
          )}
        </div>
      )}

      {/* Active cursor timestamp bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-caption">
        <span className="evcc-inset inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-semibold tabular-nums">
          <Clock className="h-3 w-3 text-emerald-500" />
          {time(slots[i].slot_start)} {!slots[i].known && <span className="opacity-70">≈</span>}
        </span>
        <span className="text-[var(--evcc-muted)]">
          {fi ? "Varjostus kertoo arvioidut hinnat" : "Shaded periods use estimated prices"}
        </span>
      </div>

      <div className="space-y-3">
        {plot("price", fi ? "snt/kWh" : "c/kWh", [
          [fi ? "Osto" : "Buy", "#0ea5e9", slots.map((s) => s.total_price_c_kwh)],
          [fi ? "Myynti" : "Sell", "#a855f7", slots.map((s) => s.feedin_price_c_kwh)],
        ])}
        {plot("power", "kW", [
          [fi ? "Aurinko" : "Solar", "#f59e0b", slots.map((s) => (s.predicted_solar_w ?? 0) / 1000)],
          [
            fi ? "Talo ja akku" : "Home and reserve",
            "#94a3b8",
            slots.map((s) => (s.house_w ?? 0) / 1000),
          ],
          [fi ? "Auto" : "EV", "#10b981", slots.map((s) => (s.planned_w ?? 0) / 1000)],
        ])}
        {plot("soc", "%", [
          [fi ? "Auto" : "EV", "#10b981", slots.map((s) => s.vehicle_soc)],
          [fi ? "Kotiakku" : "Home battery", "#14b8a6", slots.map((s) => s.battery_soc)],
        ])}
      </div>

      <div className="space-y-1.5 pt-1">
        <input
          type="range"
          min={0}
          max={n - 1}
          value={i}
          className="w-full"
          aria-label={fi ? "Ennusteen aika" : "Forecast time"}
          aria-valuetext={time(slots[i].slot_start)}
          onChange={(e) => select(Number(e.target.value))}
        />
        <div className="flex justify-between font-mono text-caption text-[var(--evcc-muted)] tabular-nums">
          {[0, Math.floor(n / 2), n - 1].map((k) => (
            <span key={k}>{time(slots[k].slot_start)}</span>
          ))}
        </div>
      </div>

      <div className="border-t border-[var(--evcc-border)] pt-3">
        <button
          type="button"
          className="evcc-inset inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium text-[var(--evcc-text)] transition hover:border-emerald-500/45 hover:text-emerald-600 disabled:opacity-50 dark:hover:text-emerald-400"
          disabled={loading}
          onClick={async () => {
            if (runs) {
              setRuns(undefined);
              return;
            }
            setLoading(true);
            setFailed(false);
            try {
              setRuns((await api.replay()).runs.reverse());
            } catch {
              setFailed(true);
            } finally {
              setLoading(false);
            }
          }}
        >
          <History className="h-3.5 w-3.5 text-emerald-500" />
          {loading
            ? "…"
            : fi
              ? "Vertaa toteumaa ja simulaatiota · 28 vrk"
              : "Compare observed and replayed charging · 28 days"}
        </button>

        {failed && (
          <p role="alert" className="mt-2 text-xs font-medium text-rose-500">
            {fi ? "Vertailu epäonnistui" : "Could not load comparison"}
          </p>
        )}

        {runs && (
          <div className="mt-3 max-h-80 space-y-3 overflow-auto text-xs">
            <p className="text-caption text-[var(--evcc-muted)]">
              {fi
                ? "Arvio 15 minuutin näytteistä. Vaatii toteutuneita suunnitelmia ja hintoja."
                : "Estimates from 15-minute samples. Requires recorded Smart plans and known prices."}
            </p>
            {runs.map((run) => (
              <div key={run.start} className="evcc-inset rounded-xl p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2 font-semibold tabular-nums">
                  <span>
                    {formatTime(run.start, locale, prices.timezone, {
                      year: "numeric",
                      month: "numeric",
                      day: "numeric",
                    })}{" "}
                    · {time(run.start)} → {time(run.departure)}
                  </span>
                  {run.shadow && (
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-caption font-medium text-amber-600 dark:text-amber-300">
                      {fi ? "Varjotila" : "Shadow"}
                    </span>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left tabular-nums">
                    <thead>
                      <tr className="border-b border-[var(--evcc-border)] text-caption text-[var(--evcc-muted)]">
                        {[
                          "",
                          "kWh",
                          fi ? "Aurinko" : "PV",
                          fi ? "Verkko" : "Grid",
                          fi ? "Osto €" : "Buy €",
                          fi ? "Myynti €" : "Sell €",
                          fi ? "Netto €" : "Net €",
                          "▶ / ■",
                          "✓",
                        ].map((h) => (
                          <th key={h} className="pb-1.5 pr-3 font-medium">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--evcc-border)]/60">
                      {[run.observed, run.simulated].map((r, k) => (
                        <tr key={k}>
                          <th className="py-1.5 pr-3 font-medium text-[var(--evcc-muted)]">
                            {(fi ? ["Toteuma", "Simulaatio"] : ["Observed", "Replay"])[k]}
                          </th>
                          {[r.kwh, r.solar, r.grid, r.cost, r.export, r.net].map((v, j) => (
                            <td key={j} className="py-1.5 pr-3 font-mono">
                              {v.toFixed(2)}
                            </td>
                          ))}
                          <td className="py-1.5 pr-3 font-mono">
                            {r.starts} / {r.stops}
                          </td>
                          <td className="py-1.5">
                            {r.met == null ? (
                              <span className="text-[var(--evcc-muted)]">—</span>
                            ) : r.met ? (
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                            ) : (
                              <X className="h-3.5 w-3.5 text-rose-500" />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
