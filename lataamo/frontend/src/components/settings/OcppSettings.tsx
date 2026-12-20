import { useState } from "react";
import { Check, Copy, Terminal } from "lucide-react";
import { api } from "../../api/client";
import { formatDuration, formatTime, ocppAdviceText } from "../../i18n/formatReason";
import { useI18n } from "../../i18n/I18nContext";
import { NumberField } from "../NumberField";
import { Advanced, CheckField, Field, inputCls } from "./Field";
import { validStationId } from "./chargerSetup";
import { CopyReportButton } from "./CopyReportButton";
import type { AppSettings, LiveSnapshot, OcppPauseStrategy } from "../../types/api";

type Charger = AppSettings["charger"];

/** Status pill, URL to enter in the charger, LAN hint and charge point ID. */
export function OcppConnect({ charger, diag, lanHost, onChange }: {
  charger: Charger;
  diag: LiveSnapshot["ocpp_diagnostics"] | undefined;
  lanHost?: string | null;
  onChange: (partial: Partial<Charger>) => void;
}) {
  const { t, lang } = useI18n();
  const [hostOverride, setHostOverride] = useState<string>();
  const [copied, setCopied] = useState("");
  const [copyFailed, setCopyFailed] = useState(false);
  const host = hostOverride ?? lanHost ?? (typeof window === "undefined" ? "" : window.location.hostname);
  const id = charger.ocpp_charge_point_id;
  const address = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  const base = `${diag?.secure ? "wss" : "ws"}://${address}:${diag?.port ?? 8887}`;
  const validHost = validChargerHost(address);
  const matches = diag?.charge_point_id === id;
  const fi = lang === "fi";

  const copyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopyFailed(false);
      setCopied(url);
      window.setTimeout(() => setCopied(""), 2000);
    } catch {
      setCopyFailed(true);
    }
  };

  return (
    <div className="space-y-4">
      <span role="status" className="evcc-inset inline-block rounded-full px-3 py-1 text-xs font-medium">
        {diag?.connected && matches
          ? `✓ ${t.setup.ocppConnected} · ${diag.vendor ?? "OCPP"} ${diag.model ?? ""} ${diag.protocol_version ?? ""}`
          : diag && !diag.listening ? t.setup.ocppNotListening
          : !matches ? t.setup.saveIdentity : t.setup.ocppWaiting}
      </span>
      <Field {...t.fields.chargePointId} required>
        <input value={id} onChange={(e) => onChange({ ocpp_charge_point_id: e.target.value })}
          className={inputCls} autoCapitalize="none" spellCheck={false} aria-invalid={!validStationId(id)} />
      </Field>
      <Field label={t.setup.serverHost} help={diag?.secure ? t.setup.secureHint : t.settings.lanHint}>
        <input className={inputCls} value={host} onChange={e => setHostOverride(e.target.value.trim())}
          placeholder="192.168.1.10" autoCapitalize="none" spellCheck={false} aria-invalid={!validHost} />
      </Field>
      {!validHost && <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">{t.setup.hostHelp}</p>}
      {validHost && validStationId(id) && [
        { label: t.setup.fullUrl, url: `${base}/${id}` },
        { label: t.setup.baseUrl, url: base },
      ].map(({ label, url }) => (
        <div key={url}>
          <p className="mb-1.5 text-xs font-medium">{label}</p>
          <div className="evcc-inset flex items-center justify-between gap-2 rounded-xl px-3 py-2 font-mono text-xs">
            <code className="select-all break-all">{url}</code>
            <button type="button" onClick={() => void copyUrl(url)} aria-label={`${fi ? "Kopioi" : "Copy"} ${url}`}
              className="evcc-card inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-2 font-sans font-medium">
              {copied === url ? <Check className="size-4 text-emerald-500" /> : <Copy className="size-4" />}
              {copied === url ? (fi ? "Kopioitu" : "Copied") : fi ? "Kopioi" : "Copy"}
            </button>
          </div>
        </div>
      ))}
      {copyFailed && <p role="status" className="text-xs">{t.setup.copyManually}</p>}
    </div>
  );
}

export function validChargerHost(address: string) {
  if (!address || /[\/?#@%\\\s]/.test(address)) return false;
  try {
    const { hostname, port } = new URL(`ws://${address}:8887`);
    return port === "8887" && !/^(localhost\.?$|127\.|0\.0\.0\.0$|\[::1?\]$)/.test(hostname);
  } catch {
    return false;
  }
}

export function OcppSettings({
  snapshot,
  charger,
  shadowMode,
  onChange,
  timeZone,
  lanHost,
}: {
  snapshot: LiveSnapshot | null;
  charger: Charger;
  shadowMode: boolean;
  onChange: (partial: Partial<Charger>) => void;
  timeZone?: string;
  lanHost?: string | null;
}) {
  const { t, lang, locale } = useI18n();
  const fi = lang === "fi";
  const [ocppFilter, setOcppFilter] = useState("");
  const [ocppBusy, setOcppBusy] = useState(false);
  const [ocppMsg, setOcppMsg] = useState<string | null>(null);

  const runOcppCmd = async (action: string) => {
    setOcppBusy(true);
    setOcppMsg(t.settings.charger.sendingCmd);
    try {
      const res = await api.ocppCommand(action);
      const status = !res.ok ? t.settings.charger.cmdFailed
        : action === "trigger_status" ? (fi ? "Tilapyyntö hyväksytty" : "Status request accepted")
        : (fi ? "Onnistui" : "Successful");
      const latency = res.latency_ms ?? res.result?.latency_ms;
      setOcppMsg(latency == null ? status : status + " · " + latency + " ms");
    } catch {
      setOcppMsg(t.settings.charger.cmdFailed);
    } finally {
      setOcppBusy(false);
    }
  };

  const diag = snapshot?.ocpp_diagnostics;
  const canTest = diag?.connected && !ocppBusy && charger.driver === "ocpp"
    && !shadowMode && !snapshot?.shadow_mode && charger.ocpp_charge_point_id === diag.charge_point_id;
  const caps = diag?.capabilities;
  const localTime = (value?: string | null) => value ? formatTime(value, locale, timeZone, {
    year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }) : "—";
  const amps = (value?: number | null) => value == null ? "—" : value.toLocaleString(locale) + " A";

  return (
    <section className="evcc-card rounded-2xl p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t.settings.charger.ocppTitle}</h3>
        <CopyReportButton />
      </div>
      <OcppConnect charger={charger} diag={diag} lanHost={lanHost} onChange={onChange} />

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Field {...t.fields.ocppProtocol}>
          <select className={inputCls} value={charger.ocpp_protocol}
            onChange={e => onChange({ ocpp_protocol: e.target.value as Charger["ocpp_protocol"] })}>
            <option value="auto">{t.settings.charger.protocolAuto}</option>
            <option value="ocpp1.6">OCPP 1.6J</option>
            <option value="ocpp2.0.1">OCPP 2.0.1</option>
            <option value="ocpp2.1">OCPP 2.1 ({t.settings.charger.protocolExperimental})</option>
          </select>
        </Field>
        <Field {...t.fields.pauseStrategy}>
          <select
            value={charger.ocpp_pause_strategy}
            onChange={(e) => onChange({ ocpp_pause_strategy: e.target.value as OcppPauseStrategy })}
            className={inputCls}
          >
            <option value="zero_amp">{t.settings.charger.pauseZeroAmp}</option>
            <option value="remote_stop">{t.settings.charger.pauseRemoteStop}</option>
          </select>
        </Field>
        <Field {...t.fields.meterInterval}>
          <NumberField
            min={5}
            max={120}
            value={charger.ocpp_meter_interval_s}
            onChange={(v) => onChange({ ocpp_meter_interval_s: v })}
            className={inputCls}
          />
        </Field>
      </div>
      {diag?.supported_protocols && (
        <p className="mt-2 text-xs text-slate-500">{t.settings.charger.protocolsEnabled} · {diag.supported_protocols.join(", ")}</p>
      )}
      <div className="mt-4">
        <Advanced>
          <Field {...t.fields.ocppIdTag}>
            <input value={charger.ocpp_id_tag} onChange={(e) => onChange({ ocpp_id_tag: e.target.value })} className={inputCls} />
          </Field>
          <CheckField {...t.fields.ocppAutoStart} checked={charger.ocpp_auto_start}
            onChange={(v) => onChange({ ocpp_auto_start: v })} />
          {charger.ocpp_protocol === "auto" && (
            <CheckField {...t.fields.ocppExperimental21} checked={charger.ocpp_experimental_21}
              onChange={(v) => onChange({ ocpp_experimental_21: v })} />
          )}
        </Advanced>
      </div>

      {diag?.connected && (
        <>
          {ocppAdviceText(diag.advice, fi) && (
            <p role="alert" className="mt-4 rounded-xl bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-300">
              {ocppAdviceText(diag.advice, fi)}
            </p>
          )}
          <dl className="evcc-inset mt-5 grid grid-cols-2 gap-4 rounded-xl p-4 text-xs sm:grid-cols-3">
            {[
              [fi ? "Yhteys" : "Connection", diag.protocol_version],
              [fi ? "Laite" : "Device", [diag.vendor, diag.model, diag.firmware_version].filter(Boolean).join(" ") || "—"],
              [fi ? "Laturilta saapuneet viestit" : "Messages from the charger", diag.incoming && Object.keys(diag.incoming).length ? Object.entries(diag.incoming).map(([k, v]) => `${k} ×${v}`).join(", ") : (fi ? "ei yhtään" : "none")],
              [fi ? "Laturin tila" : "Charger status", diag.last_status ? `${diag.last_status.status} · ${localTime(diag.last_status.at)}` : "—"],
              [fi ? "Tilapyynnöt" : "Status requests", diag.status_requests
                ? `${diag.last_status_request ?? "—"} ×${diag.status_requests}` : "—"],
              [fi ? "Avauskomento" : "Availability command", diag.command_results?.ChangeAvailability?.status],
              [fi ? "Aloituskomento" : "Start command", diag.command_results?.RemoteStartTransaction?.status ?? diag.command_results?.RequestStartTransaction?.status],
              [fi ? "Viimeisin katkeaminen" : "Last disconnect", diag.last_disconnect ? `${localTime(diag.last_disconnect.at)} · ${diag.last_disconnect.code ?? "?"} ${diag.last_disconnect.reason}` : "—"],
              [fi ? "Sarjanumero" : "Serial number", diag.serial_number],
              [fi ? "Yhteyden kesto" : "Uptime", formatDuration(diag.uptime_s ?? 0)],
              [fi ? "Uudelleenyhteydet" : "Reconnects", diag.reconnect_count],
              [fi ? "Viimeisin syke" : "Last heartbeat", localTime(diag.last_heartbeat_at)],
              [fi ? "Viimeisin mittaus" : "Last meter reading", localTime(diag.last_meter_at)],
              [fi ? "Pyydetty virta" : "Requested current", amps(diag.requested_current_a)],
              [fi ? "Vahvistettu virta" : "Acknowledged current", amps(diag.acknowledged_current_a)],
              [fi ? "Mitattu virta" : "Measured current", amps(diag.measured_current_a)],
              [fi ? "Lataustapahtuma" : "Transaction", diag.transaction_id],
              [fi ? "Latausprofiili" : "Charging profile", diag.profile_status],
              [fi ? "Epäonnistuneet komennot" : "Command failures", diag.command_failures],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-slate-500">{label}</dt>
                <dd className="mt-1 break-all font-medium tabular-nums">{value ?? "—"}</dd>
              </div>
            ))}
          </dl>
          {(diag.meter_stale || diag.current_mismatch) && (
            <p role="alert" className="mt-3 text-sm text-amber-600">
              {diag.meter_stale ? (fi ? "Mittaus vanhentunut" : "Meter reading stale")
                : (fi ? "Virta ylittää rajan" : "Current exceeds limit")}
              {" · "}{fi ? "Taukoa pyydetty" : "Pause requested"}
            </p>
          )}
          {diag.last_command && (
            <p className="mt-3 break-words text-xs">
              {diag.last_command.action} · {diag.last_command.status} · {diag.last_command.latency_ms} ms
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {([
              ["profile", fi ? "Profiilit" : "Profiles"],
              ["start", fi ? "Käynnistys" : "Start"],
              ["stop", fi ? "Lopetus" : "Stop"],
              ["trigger_meter", fi ? "Mittauspyyntö" : "Meter request"],
              ["configure", fi ? "Määritys" : "Configuration"],
            ] as const).map(([key, label]) => (
              <span key={key} className="evcc-inset rounded-lg px-2 py-1">
                {label} · {caps?.[key] == null ? (fi ? "ei testattu" : "untested")
                  : caps[key] ? (fi ? "tuettu" : "supported") : (fi ? "ei tuettu" : "unsupported")}
              </span>
            ))}
          </div>
        </>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {[
          { id: "ping", label: t.settings.charger.btnPing },
          { id: "trigger_status", label: fi ? "Pyydä tila" : "Request status" },
          { id: "trigger_meter", label: t.settings.charger.btnTriggerMeter, disabled: caps?.trigger_meter === false },
          { id: "test_6a", label: t.settings.charger.btnTest6a,
            disabled: caps?.profile === false || diag?.meter_stale || diag?.current_mismatch ||
              diag?.transaction_id == null || (diag.acknowledged_current_a ?? 0) < 6 ||
              (diag.requested_current_a ?? 0) < 6 || (snapshot?.target_current_a ?? 0) < 6 ||
              charger.min_current_a > 6 || (snapshot?.active_vehicle?.min_current_a ?? 0) > 6 || !diag?.vehicle_plugged },
          { id: "test_pause", label: t.settings.charger.btnTestPause,
            disabled: caps?.profile === false && (!diag?.transaction_id || caps?.stop === false) },
        ].map((btn) => (
          <button key={btn.id} type="button" disabled={!canTest || btn.disabled}
            onClick={() => runOcppCmd(btn.id)}
            className="evcc-inset rounded-xl px-3 py-1.5 text-xs font-medium hover:border-emerald-500 disabled:cursor-not-allowed disabled:opacity-40">
            {btn.label}
          </button>
        ))}
        <span role="status" className="text-xs text-sky-500">{ocppMsg}</span>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {fi ? "6 A:n testi edellyttää, että ohjaus sallii vähintään 6 A. Testi on voimassa seuraavaan ohjauspäivitykseen asti."
          : "The 6 A test requires a control limit of at least 6 A. Tests last until the next control update."}
      </p>

      {diag?.logs && diag.logs.length > 0 && (
        <div className="evcc-inset mt-4 rounded-xl p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <Terminal className="h-3.5 w-3.5" />
            {t.settings.charger.liveLog}
            <input type="search" className="ml-auto w-28 rounded-lg bg-transparent px-2 py-1 ring-1 ring-slate-500/30 sm:w-48"
              placeholder={fi ? "Suodata" : "Filter"} aria-label={fi ? "Suodata lokia" : "Filter logs"}
              value={ocppFilter} onChange={e => setOcppFilter(e.target.value)} />
          </div>
          <div className="max-h-40 space-y-1 overflow-y-auto font-mono text-caption">
            {diag.logs.filter(entry => Object.values(entry).join(" ").toLowerCase().includes(ocppFilter.toLowerCase())).map((entry, idx) => (
              <div key={idx} className="flex gap-2">
                <span className="text-slate-500">
                  {formatTime(entry.timestamp, locale, timeZone, { hour: "numeric", minute: "numeric", second: "numeric" })}
                </span>
                <span
                  className={
                    entry.direction === "in"
                      ? "text-sky-500"
                      : entry.direction === "out"
                        ? "text-emerald-500"
                        : "text-amber-500"
                  }
                >
                  [{entry.direction.toUpperCase()}]
                </span>
                <span className="font-semibold">{entry.action}</span>
                <span className="truncate text-slate-500">{entry.summary}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
