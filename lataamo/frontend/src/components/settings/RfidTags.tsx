import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { api } from "../../api/client";
import { formatTime } from "../../i18n/formatReason";
import { useI18n } from "../../i18n/I18nContext";
import { Card, Field, inputCls } from "./Field";
import type { LiveSnapshot, RfidTags as Tags } from "../../types/api";

const quiet = "evcc-inset min-h-10 rounded-xl px-3 text-xs font-semibold disabled:opacity-50";
const primary = "inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-400 px-3 text-xs font-semibold text-slate-950 disabled:opacity-50";

export function TagsCard({ state, access, timeZone, busy, message, onLearn, onStop, onSave, onRemove }: {
  state: Tags | null;
  access?: LiveSnapshot["access"];
  timeZone?: string;
  busy: boolean;
  message: string;
  onLearn: () => void;
  onStop: () => void;
  onSave: (name: string) => void;
  onRemove: (id: number) => void;
}) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const [name, setName] = useState("");
  const [removing, setRemoving] = useState<number | null>(null);
  const cancel = fi ? "Peruuta" : "Cancel";
  const learning = state?.learning;
  const notice = `text-xs ${state?.tags.length ? "text-amber-700 dark:text-amber-300" : "text-[var(--evcc-muted)]"}`;
  const used = (at: string | null) => at
    ? `${fi ? "viimeksi" : "last used"} ${formatTime(at, locale, timeZone, {
      day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}`
    : fi ? "ei vielä käytetty" : "never used";

  return (
    <Card title={fi ? "RFID-tagit" : "RFID tags"} purpose={fi
      ? "Valinnainen. Jos sinulla on RFID-lukija, tagi sallii latauksen yhdelle kytkennälle. Näytä sitä lukijalle, kun kaapeli on kytketty, tai enintään kaksi minuuttia ennen kytkemistä."
      : "Optional. If you have an RFID reader, a tag allows charging for one connection. Show it to the reader after plugging in, or up to two minutes before you plug in."}>
      {access === "open" && !!state?.tags.length && <p className="rounded-xl bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">{fi
        ? "Latauslukitus on pois päältä, joten lataus alkaa ilman tagia. Ota lukitus käyttöön etusivulta."
        : "Charging access is open, so charging starts without a tag. Enable the lock on the dashboard."}</p>}
      {state && !state.tags.length && !learning && <p className="text-sm text-[var(--evcc-muted)]">
        {fi ? "Ei vielä tageja." : "No tags yet."}</p>}
      {!!state?.tags.length && <ul className="space-y-2">
        {state.tags.map(tag => (
          <li key={tag.id} className="evcc-inset flex flex-wrap items-center justify-between gap-2 rounded-xl p-3">
            <div className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">
              <strong className="text-sm">{tag.name}</strong>
              <p className="text-xs text-[var(--evcc-muted)]">{`…${tag.hint} · ${used(tag.last_used_at)}`}</p>
            </div>
            {removing === tag.id ? <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={() => { setRemoving(null); onRemove(tag.id); }}
                className="min-h-10 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white disabled:opacity-50">
                {fi ? "Vahvista poisto" : "Confirm removal"}</button>
              <button type="button" onClick={() => setRemoving(null)} className={quiet}>{cancel}</button>
            </div> : <button type="button" aria-label={`${fi ? "Poista" : "Remove"} ${tag.name}`}
              onClick={() => setRemoving(tag.id)} className={quiet}>{fi ? "Poista" : "Remove"}</button>}
          </li>
        ))}
      </ul>}

      {!learning ? state && <button type="button" disabled={busy || state.reader !== "ready"}
        onClick={() => { setName(""); onLearn(); }} className={primary}>
        <Plus className="size-4" />{fi ? "Lisää tagi" : "Add a tag"}</button>
      : !learning.hint ? <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sky-500/10 p-3 text-sm">
        <span className="animate-pulse">{fi ? "Näytä tagia lukijalle." : "Show the tag to the reader."}</span>
        <button type="button" disabled={busy} onClick={onStop} className={quiet}>{cancel}</button>
      </div>
      : learning.known ? <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-500/10 p-3 text-sm">
        <span>{fi ? `Tämä tagi on jo lisätty nimellä ${learning.known}.` : `This tag is already saved as ${learning.known}.`}</span>
        <button type="button" disabled={busy} onClick={onStop} className={quiet}>{fi ? "Selvä" : "OK"}</button>
      </div>
      : <form className="space-y-3 rounded-xl bg-sky-500/10 p-3" onSubmit={e => { e.preventDefault(); if (name.trim()) onSave(name); }}>
        <p role="status" className="text-sm">{fi ? `Tagi …${learning.hint} luettu.` : `Tag …${learning.hint} read.`}</p>
        <Field label={fi ? "Nimi" : "Name"} help={fi ? "Esimerkiksi tagin käyttäjä. Nimi näkyy lataushistoriassa."
          : "For example the person who uses it. The name appears in the charging history."}>
          <input autoFocus value={name} maxLength={40} className={inputCls} onChange={e => setName(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy || !name.trim()} className={primary}>{fi ? "Tallenna tagi" : "Save the tag"}</button>
          <button type="button" disabled={busy} onClick={onStop} className={quiet}>{cancel}</button>
        </div>
      </form>}

      {state?.reader === "disconnected" && <p className={notice}>{fi
        ? "Lataamo saa tagit Home Assistantin kautta. Tarkista Home Assistantin yhteys kohdassa Yhteydet."
        : "Lataamo receives tags through Home Assistant. Check the connection under Connections."}</p>}
      {state?.reader === "denied" && <p className={notice}>{fi
        ? "Home Assistant lähettää tagit vain ylläpitäjän tunnukselle. Luo uusi käyttöoikeustunnus ylläpitäjänä ja vaihda se kohdassa Yhteydet."
        : "Home Assistant sends tags only to administrators. Create a new access token as an administrator and replace it under Connections."}</p>}
      {message && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{message}</p>}
    </Card>
  );
}

export function RfidTags({ snapshot, timeZone }: { snapshot: LiveSnapshot | null; timeZone?: string }) {
  const fi = useI18n().lang === "fi";
  const [state, setState] = useState<Tags | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const offline = fi ? "Lataamoon ei saatu yhteyttä. Yritä uudelleen." : "Could not reach Lataamo. Try again.";
  const connected = snapshot?.telemetry.ha_connected;
  const access = snapshot?.access;
  const waiting = !!state?.learning && !state.learning.hint;

  useEffect(() => {
    let active = true;
    api.getTags().then(next => active && setState(next), () => active && setMessage(offline));
    return () => { active = false; };
  }, [connected, access, offline]);

  useEffect(() => {
    if (!waiting) return;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const next = await api.getTags();
        if (!active) return; // Cancelled meanwhile
        setState(next);
        if (!next.learning) setMessage(fi
          ? "Tagia ei luettu. Tarkista, että lukija on yhteydessä Home Assistantiin, ja yritä uudelleen."
          : "No tag was read. Check that the reader is connected to Home Assistant and try again.");
      } catch { /* The next round tries again. */ }
    }, 1000);
    return () => { active = false; clearInterval(timer); };
  }, [waiting, fi]);

  const run = useCallback(async (request: () => Promise<Tags>) => {
    setBusy(true);
    setMessage("");
    try {
      setState(await request());
    } catch {
      setMessage(fi ? "Toiminto ei onnistunut. Yritä uudelleen." : "That did not work. Try again.");
      api.getTags().then(setState, () => {});
    } finally { setBusy(false); }
  }, [fi]);

  return <TagsCard state={state} access={access} timeZone={timeZone} busy={busy} message={message}
    onLearn={() => void run(api.learnTag)} onStop={() => void run(api.stopLearning)}
    onSave={name => void run(() => api.saveTag(name))} onRemove={id => void run(() => api.removeTag(id))} />;
}
