import { useState } from "react";
import { Check, History, X } from "lucide-react";
import { api, type ReplayRun } from "../api/client";
import { formatTime } from "../i18n/formatReason";
import { useI18n } from "../i18n/I18nContext";
import { num } from "../i18n/format";

/** Compares what was charged with what the planner would have done, per recorded plan. */
export function ReplayPanel({ timeZone }: { timeZone?: string }) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const [runs, setRuns] = useState<ReplayRun[]>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const time = (stamp?: string | null) =>
    stamp
      ? formatTime(stamp, locale, timeZone, {
          weekday: "short",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "—";

  return (
    <section className="evcc-card rounded-2xl p-4 sm:p-6">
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
            ? "Vertaa toteumaa ja laskelmaa · 28 vrk"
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
                  {formatTime(run.start, locale, timeZone, {
                    year: "numeric",
                    month: "numeric",
                    day: "numeric",
                  })}{" "}
                  · {time(run.start)} → {time(run.departure)}
                </span>
                {run.shadow && (
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-caption font-medium text-amber-600 dark:text-amber-300">
                    {fi ? "Vain seuranta" : "Monitoring only"}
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
                          {(fi ? ["Toteuma", "Laskelma"] : ["Observed", "Replay"])[k]}
                        </th>
                        {[r.kwh, r.solar, r.grid, r.cost, r.export, r.net].map((v, j) => (
                          <td key={j} className="py-1.5 pr-3 font-mono">
                            {num(v, fi, 2)}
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
    </section>
  );
}
