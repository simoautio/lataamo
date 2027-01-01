import { useI18n } from "../i18n/I18nContext";
import { formatVehicleSoc } from "../i18n/formatReason";
import type { LiveSnapshot } from "../types/api";
import { amps, duration, kwh, power, upTo } from "../i18n/format";

export function chargeHeading(s: LiveSnapshot, fi: boolean) {
  if (s.control_state === "fault") return fi ? "Tarkista laturi" : "Check charger";
  if (s.control_state === "disconnected") return fi ? "Ei yhteyttä" : "Offline";
  if (s.charger.meter_stale && s.control_state === "charging") return fi ? "Mittaus vanhentunut" : "Meter data outdated";
  if (s.shadow_mode) return fi ? "Vain seuranta" : "Monitoring only";
  if (s.access === "pending" || s.access === "locked") return fi ? "Lukittu" : "Locked";
  if (s.control_state === "disable_pending") return fi ? "Pysähtymässä" : "Stopping";
  if (s.control_state === "charging" && s.charger.power_w > 0) return fi ? "Ladataan" : "Charging now";
  if (s.load_management?.waiting) return fi ? "Odottaa vapaata tehoa" : "Waiting for capacity";
  if (s.control_state === "charging" && s.charger.status === "SuspendedEVSE") {
    return fi ? "Laturi tauolla" : "Paused by charger";
  }
  if (s.control_state === "charging" && s.charger.status === "SuspendedEV") {
    return fi ? "Auto tauolla" : "Paused by car";
  }
  if (s.control_state === "charging" || s.control_state === "enable_pending") return fi ? "Käynnistyy" : "Starting";
  if (s.reason_code === "unplugged") return fi ? "Auto irti" : "Unplugged";
  if (s.temporary?.action === "pause_30") return fi ? "Tauolla" : "Paused";
  if (s.mode === "off") return fi ? "Pois päältä" : "Off";
  if (["plan_complete", "limit_soc_reached", "limit_energy_reached"].includes(s.reason_code)) {
    return fi ? "Valmis" : "Complete";
  }
  return fi ? "Odottaa" : "Waiting";
}

export function WallReadings({ snapshot, stale }: { snapshot: LiveSnapshot; stale: boolean }) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const { charger, telemetry, active_session } = snapshot;
  const charging = stale || charger.meter_stale || charger.connected === false ? "—" : power(charger.power_w, fi);
  const energy = active_session?.total_kwh ?? 0;
  const readings = [
    [fi ? "Latausteho" : "Charging power", charging],
    [fi ? "Auton akku" : "Car battery", formatVehicleSoc(telemetry, locale) || "—"],
    [fi ? "Ladattu" : "Charged", kwh(energy, fi)],
  ];
  return <dl className="my-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
    {readings.map(([label, value], i) => <div key={label}
      className={`evcc-inset rounded-2xl p-4 sm:py-7 lg:p-8 ${i === 0 ? "max-sm:col-span-2" : ""}`}>
      <dt className="text-sm font-medium text-[var(--evcc-muted)] sm:text-lg">{label}</dt>
      <dd className="mt-2 text-[clamp(1.35rem,4.6vw,4rem)] leading-tight font-semibold tracking-tight tabular-nums">{value}</dd>
    </div>)}
  </dl>;
}

export function PhaseStatus({ snapshot, fi }: { snapshot: LiveSnapshot; fi: boolean }) {
  const hint = snapshot.load_management;
  const c = snapshot.charger;
  if (!hint && !(c.status === "SuspendedEVSE" && snapshot.control_state === "charging")) return null;
  if (snapshot.shadow_mode || c.meter_stale) return null;
  const measured = c.measured_current_a;
  const offer = c.reported_offer_a;
  const phase = hint?.phase;
  const current = phase ? snapshot.telemetry.grid_currents_a?.[phase - 1] : null;
  return <div className="mt-2 space-y-1 text-xs tabular-nums text-[var(--evcc-muted)]">
    <p>{fi ? "Pyyntö" : "Requested"} {amps(snapshot.target_current_a, fi)} ·{" "}
      {offer != null && <>{fi ? "Tarjottu" : "Offered"} {amps(offer, fi)} ·{" "}</>}
      {fi ? "Toteutunut" : "Actual"}{" "}
      {amps(measured, fi)}</p>
    {hint?.reason && <p>
      OCPP · {hint.reason === "power_boost" ? "Power Boost" : "Power Sharing"}
    </p>}
    {phase && current != null && hint.limit_a != null && <p>
      L{phase} · {upTo(current, fi, 1)} / {amps(hint.limit_a, fi)} ·{" "}
      {fi ? "Kuormanhallinta saattaa rajoittaa latausta" : "Load management may be limiting charging"}
    </p>}
    {hint?.source === "offer" && <p>
      {fi ? "Laturi tarjoaa pyydettyä vähemmän virtaa. Syy ei ole tiedossa."
        : "The charger is offering less current than requested. The reason is unknown."}
    </p>}
    {hint?.remaining_s != null && <p>
      {fi ? "Nykyisellä teholla jäljellä" : "Remaining at current power"} ~{duration(hint.remaining_s)}
    </p>}
  </div>;
}
