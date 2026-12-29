import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { formatDuration } from "../i18n/formatReason";
import type { PowerEstimate, PricesResponse } from "../types/api";

export function PowerPrediction({ estimate, fi }: { estimate: PowerEstimate | null; fi: boolean }) {
  if (!estimate) return null;
  const minutes = estimate.charge_minutes;
  return (
    <section className="evcc-inset space-y-2 rounded-xl p-3 text-xs tabular-nums">
      <details className="group">
        <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 font-semibold [&::-webkit-details-marker]:hidden">
          <span className="flex flex-1 flex-wrap items-baseline justify-between gap-1">
            <span>{fi ? "Teho varaustason mukaan" : "Power by battery level"}</span>
            {minutes != null && (
              <span className="text-emerald-700 dark:text-emerald-300">
                ~{formatDuration(minutes * 60)} → {estimate.target_soc_pct}%
              </span>
            )}
          </span>
          <ChevronDown className="size-4 shrink-0 transition group-open:rotate-180" />
        </summary>
        <dl className="my-2 grid grid-cols-3 gap-1 text-center">
          {estimate.bands.map((band) => (
            <div key={band.start_pct} className="rounded-lg bg-slate-400/10 px-1 py-2">
              <dt className="text-[var(--evcc-muted)]">
                {band.start_pct}–{band.end_pct === 100 ? 100 : band.end_pct - 1}%
              </dt>
              <dd className="my-1 font-semibold">
                {band.power_kw == null ? "—" : `${band.power_kw.toFixed(1)} kW`}
              </dd>
              <dd className="text-caption text-[var(--evcc-muted)]">
                {band.samples}{band.power_kw == null ? "/4" : ""} {fi ? "mitt." : "samples"}
              </dd>
            </div>
          ))}
        </dl>
        <p className="leading-relaxed text-[var(--evcc-muted)]">
          {fi
            ? "Mediaaniteho, kun laturi tarjoaa suurimman sallitun virran. Arvio vaatii neljä mittausta 28 päivän ajalta kullakin varaustasoalueella."
            : "Median power when the charger offered the full current limit. Each range needs four samples in 28 days."}
        </p>
      </details>
      {minutes != null && (
        <p className="text-[var(--evcc-muted)]">
          {fi ? "Arvio yhtäjaksoiselle lataukselle." : "Estimated time with uninterrupted charging."}{" "}
          {estimate.uses_rated_power && (fi
            ? "Jos mittauksia on liian vähän, arvio käyttää suunnittelutehoa."
            : "Ranges with too few samples use planning power.")}
        </p>
      )}
      {estimate.schedule_risk && (
        <p className="font-medium text-amber-700 dark:text-amber-300">
          {fi
            ? "Auto voi tarvita enemmän latausaikaa kuin suunnitelmassa on varattu."
            : "This car may need more time than the scheduled charging windows allow."}
        </p>
      )}
    </section>
  );
}

export function SolarAccuracy({ reports, fi }: { reports: PricesResponse["solar_accuracy"]; fi: boolean }) {
  const [horizon, setHorizon] = useState<"current" | "ahead">("current");
  if (!reports) return null;
  const report = reports[horizon];
  const bias = report.bias_w;
  const direction = bias == null || bias === 0 ? "" : bias > 0
    ? fi ? "yläkanttiin" : "high"
    : fi ? "alakanttiin" : "low";
  return (
    <section className="evcc-inset space-y-3 rounded-xl p-3 text-xs tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{fi ? "Aurinkoennusteen tarkkuus" : "Solar forecast accuracy"}</h3>
        <div className="flex rounded-lg bg-slate-400/10 p-1">
          {(["current", "ahead"] as const).map((id) => (
            <button type="button" key={id} onClick={() => setHorizon(id)} aria-pressed={id === horizon}
              className={`min-h-9 rounded-md px-2 font-medium ${id === horizon
                ? "evcc-card text-emerald-700 dark:text-emerald-300" : "text-[var(--evcc-muted)]"}`}>
              {id === "current" ? (fi ? "Sama jakso" : "Same interval") : (fi ? "1 h aiemmin" : "1 hour ahead")}
            </button>
          ))}
        </div>
      </div>
      {report.mae_w != null && bias != null ? (
        <>
          <dl className="grid grid-cols-2 gap-3">
            <div>
              <dt className="text-[var(--evcc-muted)]">{fi ? "Keskimääräinen virhe" : "Mean absolute error"}</dt>
              <dd className="mt-1 text-base font-semibold">{report.mae_w} W</dd>
            </div>
            <div>
              <dt className="text-[var(--evcc-muted)]">{fi ? "Ennusteen poikkeama" : "Forecast bias"}</dt>
              <dd className="mt-1 text-base font-semibold">{Math.abs(bias)} W {direction}</dd>
            </div>
          </dl>
          <p className="text-[var(--evcc-muted)]">
            {report.samples} {fi ? "mittausta" : "samples"} · {report.days} {fi ? "pv" : "days"} · {fi ? "viimeiset 28 päivää" : "last 28 days"}
          </p>
          <details>
            <summary className="cursor-pointer py-1 font-medium">{fi ? "Tunneittain" : "By local hour"}</summary>
            <table className="mt-1 w-full text-right">
              <thead className="text-caption text-[var(--evcc-muted)]">
                <tr>
                  <th className="text-left">{fi ? "Klo" : "Hour"}</th>
                  <th>{fi ? "Mitt." : "Samples"}</th>
                  <th>{fi ? "Virhe" : "Error"}</th>
                  <th>{fi ? "Poikkeama" : "Bias"}</th>
                </tr>
              </thead>
              <tbody>
                {report.hours.map((row) => (
                  <tr key={row.hour} className="border-t border-[var(--evcc-border)]">
                    <th scope="row" className="py-2 text-left font-medium">{String(row.hour).padStart(2, "0")}:00</th>
                    <td>{row.samples}</td>
                    <td>{row.mae_w} W</td>
                    <td>{(row.bias_w ?? 0) > 0 ? "+" : ""}{row.bias_w} W</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          <p className="leading-relaxed text-[var(--evcc-muted)]">
            {fi
              ? "Verrataan alkuperäistä ennustetta mittaukseen, kun vähintään toinen on 200 W tai enemmän. Positiivinen poikkeama tarkoittaa liian suurta ennustetta."
              : "Compares the raw forecast with measured power when either reaches 200 W. Positive bias means the forecast was too high."}
          </p>
        </>
      ) : (
        <p className="text-[var(--evcc-muted)]">
          {fi
            ? "Odotetaan aurinkoennustetta ja saman jakson tuotantomittausta. Vähintään toisen on oltava 200 W tai enemmän."
            : "Waiting for a forecast and a production reading for the same interval. At least one must reach 200 W."}
        </p>
      )}
    </section>
  );
}
