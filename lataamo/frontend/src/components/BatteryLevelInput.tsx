import { useId, useState } from "react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { LiveSnapshot } from "../types/api";

/** Ask for the battery level. Show only when vehicle_soc_source is set, so the car has no recent reading. An empty field means the car's old reading, or an empty battery without one. */
export function BatteryLevelInput({ snapshot, onUpdated }: {
  snapshot: LiveSnapshot;
  onUpdated: (next: LiveSnapshot) => void;
}) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const { vehicle_soc_source: source, vehicle_soc_base_pct: base, vehicle_soc_estimated_pct: estimate,
    vehicle_soc_overridden_pct: overridden, vehicle_soc_updated_at: updated } = snapshot.telemetry;
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [correcting, setCorrecting] = useState(false);

  const saved = source === "entered" && base != null ? base.toLocaleString(locale, { useGrouping: false }) : "";
  const value = draft ?? saved;
  const plugged = snapshot.charger.vehicle_plugged;
  const number = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 1 });
  const now = estimate == null ? "—" : number(estimate);
  const known = base == null ? "—" : number(base);
  const capacity = number(snapshot.active_vehicle?.capacity_kwh ?? 0);
  const age = updated ? Math.max(0, Math.round((Date.parse(snapshot.timestamp) - Date.parse(updated)) / 60000)) : 0;
  const old = age < 60 ? `${age} min` : age < 48 * 60 ? `${Math.round(age / 60)} h` : `${Math.round(age / 1440)} ${fi ? "päivää" : "days"}`;
  const late = source === "assumed" && snapshot.plan?.target_type === "soc" && snapshot.plan.deadline_warning;

  const save = async () => {
    if (busy) return;
    if (value.trim() === saved) {
      setDraft(null);
      return;
    }
    const level = value.trim() === "" ? null : Number(value.replace(",", "."));
    if (level !== null && !(level >= 0 && level <= 100)) {
      setError(fi ? "Anna luku väliltä 0–100." : "Enter a number from 0 to 100.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      onUpdated(await api.setVehicleSoc(level));
      setDraft(null);
      setCorrecting(false);
    } catch {
      setError(fi ? "Tallennus epäonnistui. Tarkista, että auto on kytketty." : "Could not save. Check that the car is plugged in.");
    } finally {
      setBusy(false);
    }
  };

  const help = source === "entered"
    ? (fi ? `Syötetty ${known} %, arvio nyt ${now} %.` : `Entered ${known}%, now an estimated ${now}%.`)
      + (overridden == null ? "" : fi ? ` Auton vanha lukema oli ${number(overridden)} %. Se palaa käyttöön, jos tyhjennät kentän.`
        : ` The car's old reading was ${number(overridden)}%. Clear the field to use it again.`)
    : source === "last"
      ? fi ? `Yhteys auton varaustietoon katkesi. Viimeisin lukema oli ${known} %, arvio nyt ${now} %.`
        : `The car stopped reporting its level. The last reading was ${known}%, now an estimated ${now}%.`
      : source === "outdated"
        ? fi ? `Auton lukema ${known} % on ${old} vanha. Korjaa se, jos varaus on muuttunut.`
          : `The car's reading of ${known}% is ${old} old. Correct it if the level has changed.`
      : fi ? `Autolta ei saada varaustietoa. Jos kenttä on tyhjä, aika varataan tyhjän ${capacity} kWh:n akun lataamiseen.`
        : `The car does not report its level. If left empty, the plan allows time for an empty ${capacity} kWh battery.`;

  // The car's reading is often still right while parked, so keep the field out of the way.
  if (source === "outdated" && !correcting) {
    return plugged && (
      <div className="flex items-center justify-between gap-3 text-xs text-[var(--evcc-muted)]">
        <p>{help}</p>
        <button type="button" onClick={() => setCorrecting(true)}
          className="min-h-10 shrink-0 rounded-lg border border-[var(--evcc-border-strong)] px-3 font-semibold text-[var(--evcc-text)]">
          {fi ? "Korjaa" : "Correct"}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-1.5 rounded-xl border border-[var(--evcc-border-strong)] bg-[var(--evcc-surface)] px-3 py-2.5 text-xs">
      {plugged && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={id} className="text-sm font-semibold">{fi ? "Akun varaus nyt" : "Battery level now"}</label>
          <div className="flex items-center gap-2">
            <input id={id} type="text" inputMode="decimal" autoComplete="off" value={value} disabled={busy} autoFocus={correcting}
              aria-describedby={id + "-help"} aria-invalid={Boolean(error)}
              onChange={e => { setDraft(e.target.value); setError(""); }}
              onClick={e => { if (draft === null) e.currentTarget.select(); }}
              onBlur={() => void save()}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void save(); } }}
              className="min-h-10 w-16 rounded-lg border border-[var(--evcc-border-strong)] bg-transparent px-2 text-right text-base font-semibold tabular-nums outline-none focus:border-emerald-500" />
            <span aria-hidden="true">%</span>
            {/* Keep focus in the field, so one press does not save twice. */}
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => void save()}
              disabled={busy || value.trim() === saved}
              className="min-h-10 rounded-lg bg-emerald-400 px-3 font-semibold text-slate-950 disabled:opacity-40">
              {fi ? "Käytä" : "Use"}
            </button>
          </div>
        </div>
      )}
      <p id={id + "-help"} className="text-[var(--evcc-muted)]">
        {help}{!plugged && (fi ? " Voit syöttää varauksen, kun auto on kytketty." : " You can enter the level once the car is plugged in.")}
      </p>
      {late && <p className="font-medium text-amber-700 dark:text-amber-300">
        {fi ? "Tyhjää akkua ei ehdi ladata tavoitteeseen ennen lähtöä. Syötä varaus, niin suunnitelma tarkentuu."
          : "An empty battery cannot reach the target before departure. Enter the level for a more accurate plan."}
      </p>}
      {error && <p role="alert" className="font-medium text-rose-700 dark:text-rose-300">{error}</p>}
    </div>
  );
}
