import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { alertMessage, sensorNames } from "../i18n/alerts";
import { formatChargerStatus, formatPower, formatTime } from "../i18n/formatReason";
import type { AppSettings, LiveSnapshot, SensorHealth } from "../types/api";

type Props = {
  snapshot: LiveSnapshot;
  fi: boolean;
  settings?: AppSettings | null;
};

const tone = (error: boolean) => error
  ? "border-rose-500/35 bg-rose-500/10 text-rose-800 dark:text-rose-200"
  : "border-amber-500/35 bg-amber-500/10 text-amber-900 dark:text-amber-200";

export function AlertBanner({ snapshot, fi, onOpen }: Props & { onOpen?: () => void }) {
  const prominent = snapshot.alerts.filter(a =>
    a.severity === "error" || a.code === "charger_waiting" || a.code === "departure_load" || a.code === "deadline_warning" || a.code === "departure_soc" ||
    (a.code === "price_missing" && snapshot.mode === "smart")
  );
  const first = prominent[0];
  if (!first) return null;
  const [title, action] = alertMessage(first.code, fi, snapshot.telemetry);
  const error = first.severity === "error";
  return (
    <div className={"mb-4 flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3 text-xs " + tone(error)}>
      <div role={error ? "alert" : "status"} className="flex flex-1 basis-64 gap-2">
        <AlertTriangle className="size-4 shrink-0" />
        <div>
          <strong>{title}{prominent.length > 1 && " +" + (prominent.length - 1)}</strong>
          <p className="mt-1">{action}</p>
        </div>
      </div>
      {onOpen && <button type="button" className="rounded-xl border border-current/30 px-3 py-2 font-semibold" onClick={onOpen}>
        {fi ? "Avaa diagnostiikka" : "View diagnostics"}
      </button>}
    </div>
  );
}

function reading(sensor: SensorHealth, { telemetry: t, charger }: LiveSnapshot) {
  if (sensor.status !== "fresh" && sensor.status !== "stale") return null;
  if (/^grid_l[123]$/.test(sensor.key)) {
    const amps = t.grid_currents_a?.[Number(sensor.key.slice(-1)) - 1];
    return amps == null ? null : amps + " A";
  }
  const value = {
    grid: t.grid_power_w, grid_import: t.grid_import_w, grid_export: t.grid_export_w,
    solar: t.solar_power_w, vehicle_soc: t.vehicle_soc_pct,
    battery_power: t.battery_power_w, battery_soc: t.battery_soc_pct, charger_power: charger.power_w,
  }[sensor.key];
  if (value == null) return null;
  return sensor.key.endsWith("_soc") ? value + "%" : formatPower(value);
}

function age(seconds: number) {
  if (seconds < 60) return Math.floor(seconds) + " s";
  if (seconds < 3600) return Math.floor(seconds / 60) + " min";
  return (seconds / 3600).toFixed(1) + " h";
}

export function Diagnostics({ snapshot, fi, settings, timeZone, stale }: Props & {
  timeZone?: string; stale: boolean;
}) {
  const { charger: c, telemetry: t, alerts } = snapshot;
  const stamp = (value: string) => formatTime(value, fi ? "fi-FI" : "en-GB", timeZone,
    { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const amps = (value: number | null) => value == null ? "—" : value + " A";
  const statuses = fi
    ? { fresh: "Tuore", stale: "Vanhentunut", unavailable: "Ei saatavilla", unknown: "Aika puuttuu", offline: "Ei yhteyttä" }
    : { fresh: "Fresh", stale: "Stale", unavailable: "Unavailable", unknown: "Unknown age", offline: "Offline" };
  const online = (ok: boolean) => ok ? (fi ? "Yhdistetty" : "Online") : statuses.offline;
  const powerAvailable = c.connected && !c.meter_stale && (c.protocol_version !== "ha_entity" ||
    t.sensor_health.some(s => s.key === "charger_power" && s.status === "fresh"));
  const offer = c.protocol_version?.startsWith("ocpp") ? c.reported_offer_a ?? null : c.offered_current_a;
  const currents: [string, number | null][] = [
    [fi ? "Pyydetty" : "Requested", c.requested_current_a],
    [fi ? "Vahvistettu" : "Acknowledged", c.acknowledged_current_a],
    [fi ? "Tarjottu" : "Offered", c.connected ? offer : null],
    [fi ? "Mitattu" : "Measured", powerAvailable ? c.measured_current_a : null],
  ];
  const minA = settings && Math.max(settings.charger.min_current_a, snapshot.active_vehicle?.min_current_a ?? 0);
  const maxA = settings && Math.min(settings.charger.max_current_a, snapshot.active_vehicle?.max_current_a ?? Infinity);
  const configuredPower = snapshot.plan?.recent_power_kw ?? snapshot.plan?.configured_power_kw;
  const rows = [
    ...(settings ? [[fi ? "Asetettu virta-alue" : "Configured current range", `${minA}–${maxA} A`]] : []),
    ...(configuredPower != null ? [[fi ? "Suunnitteluteho" : "Planning power", formatPower(configuredPower * 1000)]] : []),
    [fi ? "Laturi" : "Charger", c.connected
      ? c.status_known === false ? (fi ? "Odotetaan tilaa" : "Awaiting status") : formatChargerStatus(c.status, fi ? "fi" : "en")
      : statuses.offline],
    [fi ? "Latausteho" : "Charging power", powerAvailable ? formatPower(c.power_w) : "—"],
    ...(c.last_meter_at ? [[fi ? "Viimeisin mittaus" : "Last meter", stamp(c.last_meter_at)]] : []),
    ...(c.last_heartbeat_at ? [[fi ? "Viimeisin yhteys" : "Last heartbeat", stamp(c.last_heartbeat_at)]] : []),
    ...(settings?.home_assistant.enabled ? [["Home Assistant", online(t.ha_connected)]] : []),
    ...(settings?.mqtt.enabled ? [["MQTT", online(snapshot.mqtt_connected)]] : []),
    [fi ? "Nykyinen hinta" : "Current price", snapshot.current_price
      ? snapshot.current_price.total_price_c_kwh.toFixed(2) + " c/kWh" : statuses.unavailable],
  ];
  return (
    <section className="space-y-3 text-xs">
      {stale && <p role="status" className="font-semibold text-amber-600">
        {fi ? "Viimeisin tunnettu tila" : "Last known status"} · {stamp(snapshot.timestamp)}
      </p>}
      {!stale && !alerts.length && <div className="flex items-center gap-2 font-semibold">
        <CheckCircle2 className="size-4 text-emerald-500" />{fi ? "Ei aktiivisia hälytyksiä" : "No active alerts"}
      </div>}
      {alerts.map(alert => {
        const [title, action] = alertMessage(alert.code, fi, t);
        return (
          <div key={alert.code} className={"rounded-xl border px-3 py-2.5 " + tone(alert.severity === "error")}>
            <div className="flex flex-wrap justify-between gap-1">
              <strong>{title}</strong>
              <time dateTime={alert.since}>{fi ? "Alkoi" : "Since"} {stamp(alert.since)}</time>
            </div>
            <p className="mt-1">{action}</p>
          </div>
        );
      })}
      <dl className="evcc-inset grid grid-cols-2 gap-3 rounded-xl p-3 sm:grid-cols-4">
        {currents.map(([label, value]) => (
          <div key={label}>
            <dt className="text-[var(--evcc-muted)]">{label}</dt>
            <dd className="mt-1 text-base font-semibold tabular-nums">{amps(value)}</dd>
          </div>
        ))}
      </dl>
      <dl className="space-y-1.5">
        {rows.map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-1">
            <dt className="text-[var(--evcc-muted)]">{label}</dt><dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {t.sensor_health.length > 0 && <div>
        <h3 className="font-semibold">{fi ? "Anturien tila" : "Sensor health"}</h3>
        <p className="my-1 text-[var(--evcc-muted)]">{fi ? "Lukeman ikä / aikaraja" : "Reading age / time limit"}</p>
        {t.sensor_health.map(sensor => (
          <div key={sensor.key} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--evcc-border)] py-2">
            <div>
              {sensorNames[sensor.key][fi ? 1 : 0]} <strong>{reading(sensor, snapshot)}</strong>
              {sensor.key === "solar" && sensor.status === "stale" && t.solar_power_w === 0 && (
                <p className="mt-1 max-w-xs text-[var(--evcc-muted)]">
                  {fi ? "Viimeisin lukema oli 0 W. Jos odotat tuotantoa, tarkista anturi Home Assistantissa."
                    : "The last reading was 0 W. If you expect production, check the sensor in Home Assistant."}
                </p>
              )}
            </div>
            <div className="text-right">
              <span className={sensor.status === "fresh" ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}>
                {statuses[sensor.status]}
              </span>
              <div className="tabular-nums text-[var(--evcc-muted)]">
                {sensor.age_s == null ? "—" : age(sensor.age_s)} / {age(sensor.limit_s)}
              </div>
            </div>
          </div>
        ))}
      </div>}
    </section>
  );
}
