import { useEffect, useState } from "react";
import { CheckCircle2, Sparkles, XCircle } from "lucide-react";
import { api } from "../../api/client";
import { useI18n } from "../../i18n/I18nContext";
import { NumberField } from "../NumberField";
import { Advanced, Card, CheckField, Field, inputCls } from "./Field";
import type { SectionProps } from "./useSettingsForm";
import type { HaValidationResult, LiveSnapshot } from "../../types/api";

const btnCls = "rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:opacity-50";

const phoneName = (service: string) => service.replace(/^notify\.(mobile_app_)?/, "").replace(/_/g, " ");

function PhoneField({ value, onChange }: { value: string; onChange: (service: string) => void }) {
  const fi = useI18n().lang === "fi";
  const [phones, setPhones] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    api.listPhones().then(r => active && setPhones(r.phones), () => active && setFailed(true));
    return () => { active = false; };
  }, []);

  const send = async () => {
    setSending(true);
    setResult(null);
    try {
      setResult((await api.testPhone(value)).ok);
    } catch {
      setResult(false);
    } finally {
      setSending(false);
    }
  };
  const options = [...new Set([...(value ? [value] : []), ...(phones ?? [])])];
  const help = failed
    ? fi ? "Puhelimia ei saatu haettua Home Assistantista." : "Could not load phones from Home Assistant."
    : phones && !options.length
      ? fi ? "Puhelimia ei löytynyt. Asenna Home Assistant -sovellus puhelimeen ja kirjaudu siihen."
        : "No phones found. Install the Home Assistant app on a phone and sign in."
      : fi ? "Lataamo pyytää syöttämään akun varauksen, kun auto kytketään eikä se kerro varaustaan."
        : "Lataamo asks for the battery level when a car that does not report it is plugged in.";

  return (
    <div className="space-y-2">
      <Field label={fi ? "Puhelin ilmoituksille" : "Phone for notifications"} help={help}>
        <select value={value} className={inputCls} onChange={e => { setResult(null); onChange(e.target.value); }}>
          <option value="">{fi ? "Ei puhelinilmoituksia" : "No phone notifications"}</option>
          {options.map(service => <option key={service} value={service}>{phoneName(service)}</option>)}
        </select>
      </Field>
      {value && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button type="button" disabled={sending} onClick={send}
            className={`${btnCls} border-sky-500/40 bg-sky-500/10 text-sky-600 hover:bg-sky-500/20 dark:text-sky-300`}>
            {fi ? "Lähetä testi-ilmoitus" : "Send a test notification"}
          </button>
          {result !== null && (
            <span role="status" className={result ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}>
              {result ? fi ? "Lähetetty. Tarkista puhelin." : "Sent. Check the phone."
                : fi ? "Lähetys epäonnistui. Tarkista Home Assistantin yhteys." : "Could not send. Check the Home Assistant connection."}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function HaConnection({ form, patch, entities, wizard, snapshot, onTested, onAutodetect }: SectionProps & {
  snapshot: LiveSnapshot | null;
  onTested: (ok: boolean) => void;
  /** Settings mode only; resolves with the number of sensors filled in. */
  onAutodetect?: () => Promise<number>;
}) {
  const { t, lang } = useI18n();
  const fi = lang === "fi";
  const ha = form.home_assistant;
  const [validation, setValidation] = useState<HaValidationResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [detectMsg, setDetectMsg] = useState<string | null>(null);
  const edit = (p: { url?: string; token?: string }) => {
    setValidation(null);
    patch("home_assistant", p);
  };

  const test = async () => {
    setTesting(true);
    try {
      const res = await api.validateHa(ha.url, ha.token, {
        ...(ha.grid_meter_mode === "split"
          ? { grid_import: ha.grid_import_entity, grid_export: ha.grid_export_entity }
          : { grid_power: ha.grid_power_entity }),
        solar_power: ha.solar_power_entity,
        spot_price: ha.price_entity,
        solar_forecast_today: ha.solar_forecast_entity,
        solar_forecast_tomorrow: ha.solar_forecast_tomorrow_entity,
        battery_soc: form.battery.soc_entity,
        battery_power: form.battery.power_entity,
      });
      setValidation(res);
      onTested(res.ok);
    } catch (e) {
      setValidation({ ok: false, ha_message: e instanceof Error ? e.message : String(e), entities: {} });
      onTested(false);
    } finally {
      setTesting(false);
    }
  };

  const detect = async () => {
    if (!onAutodetect) return;
    setDetecting(true);
    setDetectMsg(null);
    try {
      const n = await onAutodetect();
      setDetectMsg(n === 0 ? t.settings.detectNone : t.settings.detectFound.replace("{n}", String(n)));
    } finally {
      setDetecting(false);
    }
  };

  const managed = form.ha_supervisor_managed;
  const connected = ha.enabled && (snapshot?.telemetry.ha_connected || entities.length > 0 || validation?.ok);
  const status = (
    <p className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
      <CheckCircle2 className="h-4 w-4 text-emerald-500" />
      {managed ? t.setup.haAutoConnected : t.setup.haConnected}
    </p>
  );
  if (wizard && managed && connected) return status;
  if (wizard && !managed && !ha.enabled) {
    return <CheckField {...t.fields.haEnabled} checked={false}
      onChange={() => patch("home_assistant", { enabled: true })} />;
  }

  return (
    <div className="space-y-4">
      {(!wizard || !managed) && <CheckField {...t.fields.haEnabled} checked={ha.enabled}
        onChange={(v) => patch("home_assistant", { enabled: v })} />}
      {!wizard && ha.enabled && <>
        <PhoneField value={ha.notify_service ?? ""} onChange={v => patch("home_assistant", { notify_service: v })} />
        <CheckField
          label={fi ? "Ilmoita, jos lataustavoite on vaarassa" : "Notify if charging may miss departure"}
          help={fi ? "Ilmoitus näkyy Home Assistantissa ja valitussa puhelimessa." : "Shown in Home Assistant and on the selected phone."}
          checked={ha.notify_deadline}
          onChange={v => patch("home_assistant", { notify_deadline: v })} />
      </>}
      {managed && (connected ? status : (
        <p className="text-sm text-[var(--evcc-muted)]">{t.setup.haManaged}</p>
      ))}
      {!managed && wizard && snapshot?.telemetry.ha_connected && status}
      {!managed && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field {...t.fields.haUrl}>
            <input value={ha.url} placeholder="http://supervisor/core" className={inputCls}
              onChange={(e) => edit({ url: e.target.value })} />
          </Field>
          <Field {...t.fields.haToken}>
            <input type="password" autoComplete="new-password" value={ha.token} className={inputCls}
              placeholder={t.settings.keepSaved}
              onChange={(e) => edit({ token: e.target.value })} />
          </Field>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={testing} onClick={test}
          className={`${btnCls} border-sky-500/40 bg-sky-500/10 text-sky-600 hover:bg-sky-500/20 dark:text-sky-300`}>
          {testing ? t.settings.testing : t.settings.testBtn}
        </button>
        {!wizard && onAutodetect && (
          <button type="button" disabled={detecting} onClick={detect}
            className={`${btnCls} inline-flex items-center gap-1.5 border-emerald-500/40 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-300`}>
            <Sparkles className="h-3.5 w-3.5" />
            {detecting ? t.settings.detecting : t.settings.autodetect}
          </button>
        )}
        {entities.length > 0 && (
          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-caption font-medium text-emerald-600 dark:text-emerald-400">
            {entities.length} {t.settings.entitiesLoaded}
          </span>
        )}
      </div>
      {detectMsg && (
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-600 dark:text-sky-300">
          {detectMsg}
        </div>
      )}
      {validation && (
        <div className="evcc-inset rounded-xl p-4 text-xs">
          <div className="mb-2 flex items-center gap-2 font-medium">
            {validation.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : <XCircle className="h-4 w-4 text-rose-500" />}
            <span>{validation.ha_message}</span>
          </div>
          <div className="space-y-1">
            {Object.entries(validation.entities).map(([key, info]) => (
              <div key={key} className="flex items-center justify-between">
                <span className="font-mono text-slate-500">{info.entity_id}</span>
                {info.valid
                  ? <span className="text-emerald-600 dark:text-emerald-400">OK: {info.state} {info.unit}</span>
                  : <span className="text-rose-500">{info.error}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function MqttSection({ form, patch, snapshot }: SectionProps & { snapshot: LiveSnapshot | null }) {
  const { t } = useI18n();
  const m = form.mqtt;
  const connected = !!snapshot?.mqtt_connected;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CheckField {...t.fields.mqttEnabled} checked={m.enabled} onChange={(v) => patch("mqtt", { enabled: v })} />
        <span className={`rounded-full px-3 py-1 text-xs ${connected
          ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-300" : "evcc-inset text-slate-500"}`}>
          {connected ? t.settings.mqttConnected : t.settings.mqttDisconnected}
        </span>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field {...t.fields.mqttHost}>
          <input value={m.host} className={inputCls} onChange={(e) => patch("mqtt", { host: e.target.value })} />
        </Field>
        <Field {...t.fields.mqttPort}>
          <NumberField min={1} max={65535} value={m.port} className={inputCls}
            onChange={(v) => patch("mqtt", { port: v })} />
        </Field>
        <Field {...t.fields.mqttUser}>
          <input value={m.username} autoComplete="off" className={inputCls}
            onChange={(e) => patch("mqtt", { username: e.target.value })} />
        </Field>
        <Field {...t.fields.mqttPassword}>
          <input type="password" autoComplete="new-password" value={m.password} className={inputCls}
            placeholder={t.settings.keepSaved}
            onChange={(e) => patch("mqtt", { password: e.target.value })} />
        </Field>
      </div>
      <Advanced>
        <Field {...t.fields.mqttPrefix}>
          <input value={m.discovery_prefix} className={inputCls}
            onChange={(e) => patch("mqtt", { discovery_prefix: e.target.value })} />
        </Field>
        <Field {...t.fields.mqttBaseTopic}>
          <input value={m.base_topic} className={inputCls}
            onChange={(e) => patch("mqtt", { base_topic: e.target.value })} />
        </Field>
      </Advanced>
    </div>
  );
}

export function ConnectionsSection(props: SectionProps & {
  snapshot: LiveSnapshot | null;
  onTested: (ok: boolean) => void;
  onAutodetect?: () => Promise<number>;
}) {
  const { t } = useI18n();
  const c = t.settings.sections.connections;
  return (
    <Card title={c.title} purpose={c.purpose}>
      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t.settings.haSection}</h4>
      <HaConnection {...props} />
      <hr className="border-slate-500/20" />
      <details className="space-y-4" open={props.form.mqtt.enabled}>
        <summary className="cursor-pointer text-sm font-semibold">{t.settings.mqttSection}</summary>
        <MqttSection {...props} />
      </details>
    </Card>
  );
}
