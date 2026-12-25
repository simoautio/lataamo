import { formatTime } from "../i18n/formatReason";
import { useState } from "react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { AppSettings, ChargingWindow, LiveSnapshot, PricesResponse } from "../types/api";

const weekdays = [0, 1, 2, 3, 4];
const weekend = [5, 6];
const daily = [...weekdays, ...weekend];
const newWindow = (): ChargingWindow => ({ weekdays, start: "22:00", end: "06:00" });
const action = "min-h-10 rounded-lg px-2 font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10";
const panel = "evcc-inset mt-4 space-y-2 rounded-2xl p-3 text-sm";

export function SchedulePanel({ windows, zone, onUpdated, active, transition }: {
  active?: boolean;
  transition?: string | null;
  windows: ChargingWindow[];
  zone?: string;
  onUpdated: (s: LiveSnapshot) => void;
}) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const names = (fi ? "Ma Ti Ke To Pe La Su" : "Mo Tu We Th Fr Sa Su").split(" ");
  const presets: [string, number[]][] = [
    [fi ? "Ma–pe" : "Mon–Fri", weekdays], [fi ? "La–su" : "Sat–Sun", weekend], [fi ? "Joka päivä" : "Daily", daily],
  ];
  const [original, setOriginal] = useState(windows);
  const changed = JSON.stringify(original) !== JSON.stringify(windows);
  const [draft, setDraft] = useState<ChargingWindow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const valid = draft?.every(w => w.weekdays.length && w.start && w.end && w.start !== w.end);
  function patch(index: number, change: Partial<ChargingWindow>) {
    setDraft(rows => rows && rows.map((row, i) => i === index ? { ...row, ...change } : row));
  }
  async function save() {
    if (!draft || !valid || changed) return;
    setBusy(true);
    setError(false);
    try {
      onUpdated(await api.updateSchedule(draft, original));
      setDraft(null);
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <section className={panel}>
    <div className="flex items-center justify-between">
      <strong>{fi ? "Viikkoajastus" : "Weekly schedule"}</strong>
      {!draft && <button className={action} onClick={() => {
        setError(false);
        setOriginal(windows);
        setDraft(windows.length ? windows : [newWindow()]);
      }}>{windows.length ? (fi ? "Muokkaa" : "Edit") : (fi ? "+ Lisää aika" : "+ Add time")}</button>}
    </div>
    {!draft && transition && <div className="flex flex-wrap justify-between gap-1 text-emerald-700 dark:text-emerald-300">
      <span>{active ? (fi ? "Latausaika päättyy" : "Window ends") : (fi ? "Seuraava latausaika" : "Next window")}</span>
      <strong>{formatTime(transition, locale, zone, {
        weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      })}</strong>
    </div>}
    {!draft && windows.map((w, i) => <div key={i} className="flex justify-between gap-2">
      <span>{presets.find(([, days]) => days.join() === w.weekdays.join())?.[0] ?? w.weekdays.map(d => names[d]).join(" ")}</span>
      <strong className="whitespace-nowrap tabular-nums">{w.start}–{w.end}{w.end < w.start && " (+1)"}</strong>
    </div>)}
    <p className="text-xs text-[var(--evcc-muted)]">{zone} · {fi
      ? "Lataa valittuina aikoina enimmäisvirralla hinnasta riippumatta. Valitse aloituspäivät."
      : "Charge at maximum current during these hours regardless of price. Select start days."}</p>
    {draft && <fieldset disabled={busy} className="min-w-0 space-y-2">
      {draft.map((w, i) => <div key={i} className="border-t border-slate-400/25 pt-1">
        <div className="flex justify-between text-xs">
          {presets.map(([label, days]) => <button key={label} className={action} onClick={() => patch(i, { weekdays: days })}>{label}</button>)}
          <button className="px-1 text-red-600 dark:text-red-400" onClick={() => setDraft(draft.filter((_, n) => n !== i))}>{fi ? "Poista" : "Remove"}</button>
        </div>
        <div className="grid grid-cols-7 gap-1">
          {names.map((name, d) => {
            const active = w.weekdays.includes(d);
            return <button key={d} aria-pressed={active} onClick={() => patch(i, {
              weekdays: active ? w.weekdays.filter(x => x !== d) : [...w.weekdays, d].sort(),
            })} className={"min-h-10 rounded-lg text-xs font-semibold " + (active ? "bg-emerald-400 text-slate-950" : "bg-slate-400/15")}>{name}</button>;
          })}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-3">
          {(["start", "end"] as const).map(key => <label key={key} className="min-w-0 text-xs">
            {key === "start" ? (fi ? "Alkaa" : "Start") : (fi ? "Päättyy" : "End")}
            <input type="time" value={w[key]} onChange={e => patch(i, { [key]: e.target.value })}
              className="mt-1 block min-h-11 w-full min-w-0 rounded-lg bg-[var(--evcc-surface)] px-2 text-base tabular-nums"/>
          </label>)}
        </div>
        {w.end && w.end < w.start && <p className="mt-1 text-xs">{fi ? "Päättyy seuraavana päivänä" : "Ends the next day"}</p>}
      </div>)}
      {draft.length < 28 && <button className={action} onClick={() => setDraft([...draft, newWindow()])}>{fi ? "+ Lisää aika" : "+ Add time"}</button>}
      {!valid && <p role="alert">{fi ? "Valitse päivät ja kaksi eri kellonaikaa." : "Select days and two different times."}</p>}
      {!draft.length && <p>{fi ? "Tyhjä ajastus ei lataa." : "An empty schedule pauses charging."}</p>}
      {changed && <p role="alert">{fi
        ? "Ajastus muuttui toisella laitteella. Peruuta ja avaa uudet ajat."
        : "Schedule changed on another device. Cancel and reopen to see the new hours."}</p>}
      {error && !changed && <p role="alert">{fi ? "Tallennus epäonnistui" : "Could not save schedule"}</p>}
      <div className="flex justify-end gap-3">
        <button className={action} onClick={() => setDraft(null)}>{fi ? "Peruuta" : "Cancel"}</button>
        <button disabled={!valid || changed} className="min-h-11 rounded-xl bg-emerald-400 px-5 font-semibold text-slate-950 disabled:opacity-40" onClick={save}>{fi ? "Tallenna" : "Save"}</button>
      </div>
    </fieldset>}
  </section>;
}

export function cheapestHour(now: number, slots: PricesResponse["slots"]) {
  const quarter = 900000;
  let best = Infinity;
  for (let i = 0; i + 3 < slots.length; i++) {
    const start = Date.parse(slots[i].slot_start);
    if (start <= now || start + 4 * quarter > now + 86400000) continue;
    const hour = slots.slice(i, i + 4);
    if (hour.every((s, j) => s.known === true && Number.isFinite(s.total_price_c_kwh)
      && Date.parse(s.slot_start) === start + j * quarter && Date.parse(s.slot_end) === start + (j + 1) * quarter)) {
      best = Math.min(best, hour.reduce((sum, s) => sum + s.total_price_c_kwh, 0) / 4);
    }
  }
  return best;
}

export function SolarPanel({ snapshot: s, settings, prices }: {
  snapshot: LiveSnapshot; settings: AppSettings; prices?: PricesResponse | null;
}) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const c = settings.charger;
  const auto = c.solar_phase_switch && !c.phases_configured && c.default_phases === 3 && s.charger.phase_switch_supported;
  const phases = c.phases_configured || s.charger.active_phases || c.default_phases;
  const min = Math.max(c.min_current_a, s.active_vehicle?.min_current_a ?? 0);
  const max = Math.min(c.max_current_a, s.active_vehicle?.max_current_a ?? c.max_current_a);
  const v = settings.site.nominal_voltage_v;
  const fmt = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 2 });
  const sell = s.current_price?.feedin_price_c_kwh;
  const buy = cheapestHour(Date.parse(s.timestamp), prices?.slots ?? []);
  return <section className={panel}>
    <div className="flex justify-between gap-2">
      <strong>{fi ? "Aurinkoylijäämä" : "Solar surplus"}</strong>
      <strong className="tabular-nums">{fmt((s.pv_surplus_w ?? 0) / 1000)} kW</strong>
    </div>
    <p>{min}–{max} A · {auto ? "1 ↔ 3" : phases} {fi ? (phases === 1 && !auto ? "vaihe" : "vaihetta") : (phases === 1 && !auto ? "phase" : "phases")}</p>
    <p className="text-xs text-[var(--evcc-muted)]">{fi ? "Lataus alkaa, kun ylijäämää on vähintään" : "Charging starts with surplus of at least"} {fmt(min * v * (auto ? 1 : phases) / 1000)} kW.</p>
    {c.solar_phase_switch && !auto && <p className="text-xs text-[var(--evcc-muted)]">{fi
      ? "Vaiheenvaihto ei ole käytössä. Tarkista automaattinen vaihevalinta ja laturin tuki."
      : "Phase switching is inactive. Check automatic phase selection and charger support."}</p>}
    {s.current_price?.known !== false && sell != null && sell > 0 && sell > buy &&
      <p className="rounded-lg bg-amber-400/15 p-2 text-xs">{fi
        ? `Myynti voi kannattaa. Nyt ${fmt(sell)} snt/kWh, edullisin tiedossa oleva ostotunti seuraavan 24 h aikana ${fmt(buy)} snt/kWh kuluineen. Lataus jatkuu ylijäämän mukaan.`
        : `Selling may pay off. Export now at ${fmt(sell)} c/kWh vs the cheapest known hour in the next 24 h at ${fmt(buy)} c/kWh including fees. Charging still follows surplus.`}</p>}
  </section>;
}
