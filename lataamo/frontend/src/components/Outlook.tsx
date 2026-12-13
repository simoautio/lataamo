import { useState } from "react";
import { api, type ReplayRun } from "../api/client";
import { formatTime } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import type { LiveSnapshot, PricesResponse } from "../types/api";

export function Outlook({ prices, snapshot }: { prices: PricesResponse; snapshot: LiveSnapshot }) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const [index, select] = useState(0);
  const [runs, setRuns] = useState<ReplayRun[]>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const slots = prices.slots;
  const plan = snapshot.plan;
  if (!slots.length) return null;
  const time = (stamp?: string | null) =>
    stamp
      ? formatTime(stamp, locale, prices.timezone, { weekday: "short", hour: "2-digit", minute: "2-digit" })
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

  function plot(unit: string, series: [string, string, (number | null | undefined)[]][]) {
    const visible = series.filter(([, , values]) => values.some((v) => v != null));
    if (!visible.length) return null;
    const values = visible.flatMap(([, , v]) => v.map((x) => x ?? 0));
    const min = Math.min(0, ...values);
    const max = unit === "%" ? 100 : Math.max(1, ...values);
    const y = (v: number) => 57 - (52 * (v - min)) / (max - min);
    return (
      <div>
        <div className="flex flex-wrap items-center gap-x-4 text-xs tabular-nums">
          {visible.map(([label, color, v]) => (
            <span key={label}>
              <span style={{ color }}>●</span> {label} <b>{v[i]?.toFixed(1) ?? "—"}</b> {unit}
            </span>
          ))}
        </div>
        <svg
          viewBox="0 0 768 62"
          className="my-1 h-20 w-full"
          preserveAspectRatio="none"
          aria-hidden="true"
          onPointerMove={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            select(
              Math.max(0, Math.min(n - 1, Math.floor(((event.clientX - rect.left) * n) / rect.width))),
            );
          }}
        >
          {slots.map(
            (s, k) =>
              !s.known && (
                <rect
                  key={k}
                  x={(768 * k) / n}
                  width={768 / n}
                  height="62"
                  fill="currentColor"
                  opacity=".06"
                />
              ),
          )}
          <path d={"M0 " + y(0) + "H768"} stroke="currentColor" opacity=".25" />
          {visible.map(([label, color, v]) => (
            <path
              key={label}
              fill="none"
              stroke={color}
              strokeWidth="1.7"
              vectorEffect="non-scaling-stroke"
              d={v
                .map((a, k) =>
                  a == null
                    ? ""
                    : (k === 0 || v[k - 1] == null ? "M" : "L") +
                      (768 * k) / n +
                      " " +
                      y(a) +
                      "H" +
                      (768 * (k + 1)) / n,
                )
                .join(" ")}
            />
          ))}
          {departure >= 0 && departure <= n && (
            <path
              d={"M" + (768 * departure) / n + " 0V62"}
              stroke="#f43f5e"
              strokeWidth="2"
              strokeDasharray="4 3"
            />
          )}
          <path d={"M" + (768 * (i + 0.5)) / n + " 0V62"} stroke="currentColor" opacity=".6" />
        </svg>
      </div>
    );
  }

  return (
    <section className="evcc-card space-y-4 rounded-2xl p-5 shadow-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <h2 className="font-semibold">{fi ? "Seuraavat 48 tuntia" : "Next 48 hours"}</h2>
        {plan && (
          <strong className="text-sm">
            <span className="text-rose-500">┆</span> {time(plan.departure_at)} · {plan.target_value}
            {plan.target_type === "soc" ? "%" : " kWh"}
          </strong>
        )}
      </div>
      {plan && (
        <div className="evcc-inset space-y-2 rounded-xl p-3 text-xs">
          {snapshot.mode !== "smart" && (
            <p className="font-semibold">
              {fi ? "Esikatselu · Valitse Älykäs-tila" : "Preview only · Select Smart to use this plan"}
            </p>
          )}
          {plan.deadline_warning && (
            <p role="alert" className="font-semibold text-amber-600 dark:text-amber-400">
              {plan.shortfall_kwh > 0
                ? (fi ? "Energiaa puuttuu " : "Short by ") + plan.shortfall_kwh.toFixed(2) + " kWh"
                : plan.message}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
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
              <div key={label}>
                <span className="opacity-70">{label}</span>
                <strong className="block text-sm">{v}</strong>
              </div>
            ))}
          </div>
          <p>
            {reason}{" "}
            {plan.awaiting_tomorrow_prices && (fi ? "· Odotetaan hintoja" : "· Awaiting prices")}
          </p>
        </div>
      )}
      <div className="flex flex-wrap justify-between text-xs">
        <b>
          {time(slots[i].slot_start)} {!slots[i].known && "≈"}
        </b>
        <span>{fi ? "Varjostus kertoo arvioidut hinnat" : "Shaded periods use estimated prices"}</span>
      </div>
      {plot(fi ? "snt/kWh" : "c/kWh", [
        [fi ? "Osto" : "Buy", "#0284c7", slots.map((s) => s.total_price_c_kwh)],
        [fi ? "Myynti" : "Sell", "#a855f7", slots.map((s) => s.feedin_price_c_kwh)],
      ])}
      {plot("kW", [
        [fi ? "Aurinko" : "Solar", "#f59e0b", slots.map((s) => (s.predicted_solar_w ?? 0) / 1000)],
        [
          fi ? "Talo ja akku" : "Home and reserve",
          "#94a3b8",
          slots.map((s) => (s.house_w ?? 0) / 1000),
        ],
        [fi ? "Auto" : "EV", "#10b981", slots.map((s) => (s.planned_w ?? 0) / 1000)],
      ])}
      {plot("%", [
        [fi ? "Auto" : "EV", "#10b981", slots.map((s) => s.vehicle_soc)],
        [fi ? "Kotiakku" : "Home battery", "#a855f7", slots.map((s) => s.battery_soc)],
      ])}
      <input
        type="range"
        min={0}
        max={n - 1}
        value={i}
        className="w-full accent-emerald-500"
        aria-label={fi ? "Ennusteen aika" : "Forecast time"}
        aria-valuetext={time(slots[i].slot_start)}
        onChange={(e) => select(Number(e.target.value))}
      />
      <div className="flex justify-between text-caption opacity-70">
        {[0, Math.floor(n / 2), n - 1].map((k) => (
          <span key={k}>{time(slots[k].slot_start)}</span>
        ))}
      </div>
      <button
        className="evcc-inset rounded-xl px-4 py-2 text-sm font-medium"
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
        {loading
          ? "…"
          : fi
            ? "Vertaa toteumaa ja simulaatiota · 28 vrk"
            : "Compare observed and replayed charging · 28 days"}
      </button>
      {failed && <p role="alert">{fi ? "Vertailu epäonnistui" : "Could not load comparison"}</p>}
      {runs && (
        <div className="max-h-80 overflow-auto text-xs">
          <p className="mb-3">
            {fi
              ? "Arvio 15 minuutin näytteistä. Vaatii toteutuneita suunnitelmia ja hintoja."
              : "Estimates from 15-minute samples. Requires recorded Smart plans and known prices."}
          </p>
          {runs.map((run) => (
            <div key={run.start} className="mb-3">
              <strong>
                {formatTime(run.start, locale, prices.timezone, { year: "numeric", month: "numeric", day: "numeric" })} · {time(run.start)} →{" "}
                {time(run.departure)} {run.shadow && (fi ? "· Varjotila" : "· Shadow")}
              </strong>
              <table className="mt-1 w-full text-left tabular-nums">
                <thead>
                  <tr>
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
                      <th key={h} className="pr-3">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[run.observed, run.simulated].map((r, k) => (
                    <tr key={k}>
                      <th className="pr-3">
                        {(fi ? ["Toteuma", "Simulaatio"] : ["Observed", "Replay"])[k]}
                      </th>
                      {[r.kwh, r.solar, r.grid, r.cost, r.export, r.net].map((v, j) => (
                        <td key={j} className="pr-3">
                          {v.toFixed(2)}
                        </td>
                      ))}
                      <td>
                        {r.starts} / {r.stops}
                      </td>
                      <td>{r.met == null ? "—" : r.met ? "✓" : "×"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
