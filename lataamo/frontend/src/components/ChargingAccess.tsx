import { useState } from "react";
import { LockKeyhole, LockKeyholeOpen, Settings2 } from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { LiveSnapshot } from "../types/api";
import { ModalShell } from "./modals/ModalShell";

export function ChargingAccess({ snapshot, admin, onUpdated }: {
  snapshot: LiveSnapshot; admin: boolean; onUpdated: (s: LiveSnapshot) => void;
}) {
  const { lang, t } = useI18n();
  const fi = lang === "fi";
  const [dialog, setDialog] = useState<"enable" | "disable" | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = snapshot.access === "pending";
  const approved = snapshot.access === "approved";
  const open = !snapshot.access || snapshot.access === "open";
  const title = fi ? "Latauslukitus" : "Charging access";
  const mode = t.modes[snapshot.mode];
  const enable = dialog === "enable";
  const Icon = approved || open ? LockKeyholeOpen : LockKeyhole;

  async function apply(action: "allow" | "lock" | "enable" | "disable") {
    setError("");
    setBusy(true);
    try {
      const updated = action === "allow" || action === "lock"
        ? await api.setAccess(action, snapshot.connection_id)
        : await api.setAccessPolicy(action === "enable");
      onUpdated(updated);
      setDialog(null);
    } catch (e) {
      setError(e instanceof Error && e.message.includes("binary sensor")
        ? fi ? "Määritä ensin kaapelin binäärianturi ja laturin kytkin tai valikko asetuksissa."
          : "Configure a binary cable sensor and a charger switch or selector in settings first."
        : fi ? "Tarkista laturin yhteys ja kaapelin tila. Päivitä näkymä ennen uutta yritystä."
          : "Check the connection and cable status. Refresh before trying again.");
    } finally { setBusy(false); }
  }

  if (open && !admin) return null;
  const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-3 text-xs font-semibold disabled:opacity-50";
  const message = error && <p role="alert" className="mt-2 text-sm text-rose-600 dark:text-rose-300">{error}</p>;
  return <section aria-label={title} className="mt-2">
    {open ? (
      <button type="button" className={button + " text-[var(--evcc-muted)] hover:bg-slate-400/10"}
        onClick={() => { setError(""); setDialog("enable"); }}>
        <Icon className="size-4" />{fi ? "Lukitus pois · Ota käyttöön" : "Access open · Enable lock"}
      </button>
    ) : (
      <div className={"flex flex-wrap items-center gap-2 rounded-2xl p-2 " +
        (pending ? "bg-amber-400/10" : "evcc-inset")}>
        <div className="flex min-w-36 flex-1 items-center gap-2 px-1">
          <Icon className={"size-5 shrink-0 " + (pending ? "text-amber-600 dark:text-amber-300" : "")}/>
          <div className="text-sm">
            <strong>{approved ? (fi ? "Lataus sallittu" : "Charging approved")
              : (fi ? "Lataus lukittu" : "Charging locked")}</strong>
            <p className="text-xs text-[var(--evcc-muted)]">
              {pending ? snapshot.mode === "off"
                ? (fi ? "Tila pysyy pois päältä" : "Mode stays Off")
                : (fi ? "Yksi kytkentä" : "One connection") + " · " + mode
                : approved ? (fi ? "Lukittuu, kun irrotat kaapelin" : "Locks on unplug")
                : fi ? "Odotetaan vahvistettua kytkentää" : "Waiting for a confirmed connection"}
            </p>
          </div>
        </div>
        {pending && <button key={snapshot.connection_id} type="button" disabled={busy || !snapshot.connection_id}
          className={button + " bg-emerald-400 text-slate-950"} onClick={() => apply("allow")}>
          {fi ? "Salli lataus" : "Allow charging"}
        </button>}
        {approved && <button type="button" disabled={busy} className={button + " evcc-card"}
          onClick={() => apply("lock")}>{fi ? "Lukitse nyt" : "Lock now"}</button>}
        {admin && <button type="button" aria-label={title} title={title} disabled={busy}
          className={button} onClick={() => { setError(""); setDialog("disable"); }}>
          <Settings2 className="size-4"/>
        </button>}
      </div>
    )}
    {!dialog && message}
    {dialog && admin && <ModalShell title={title} onClose={() => setDialog(null)}>
      <div className="space-y-3 text-sm">
        <p>{enable ? (fi
          ? "Lataamo pyytää latausluvan aina, kun kytket auton. Käynnissä oleva lataus keskeytyy. Annat luvan painikkeella Salli lataus. Sen jälkeen valittu lataustila jatkaa normaalisti. Halutessasi voit antaa luvan myös RFID-tagilla. Tagit lisätään kohdassa Asetukset → Laturi."
          : "Require approval each time a car connects. Charging pauses immediately. Select Allow charging to approve. The selected mode then resumes. You can also use RFID tags if you like. Add them under Settings → Charger.")
          : (fi ? "Poistetaanko lukitus kaikilta tulevilta kytkennöiltä? Mikä tahansa auto voi silloin ladata valitun tilan mukaan."
            : "Disable approval for all future connections? Any car can then charge according to the selected mode.")}</p>
        <p className="evcc-inset rounded-xl p-3">{fi
          ? "Lupa päättyy myös yhteyden katketessa tai Lataamon käynnistyessä uudelleen. Estä laturin asetuksista luvaton lataus myös ilman verkkoyhteyttä."
          : "Approval also expires on connection loss or controller restart. Configure the station to deny unauthorized charging while offline."}</p>
        {message}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={busy} className={button + " evcc-inset"} onClick={() => setDialog(null)}>
            {fi ? "Peruuta" : "Cancel"}
          </button>
          <button type="button" disabled={busy || enable !== open}
            className={button + (enable ? " bg-emerald-400 text-slate-950" : " bg-rose-600 text-white")}
            onClick={() => apply(dialog)}>{enable ? (fi ? "Ota lukitus käyttöön" : "Enable lock")
              : (fi ? "Poista lukitus käytöstä" : "Disable lock")}</button>
        </div>
      </div>
    </ModalShell>}
  </section>;
}
