import { useI18n } from "../i18n/I18nContext";
import { formatPower, formatVehicleSoc } from "../i18n/formatReason";
import type { LiveSnapshot } from "../types/api";

export function chargeHeading(s: LiveSnapshot, fi: boolean) {
  if (s.control_state === "fault") return fi ? "Tarkista laturi" : "Check charger";
  if (s.control_state === "disconnected") return fi ? "Ei yhteyttä" : "Offline";
  if (s.charger.meter_stale && s.control_state === "charging") return fi ? "Mittaus vanhentunut" : "Meter data outdated";
  if (s.shadow_mode) return fi ? "Varjotila" : "Shadow mode";
  if (s.access === "pending" || s.access === "locked") return fi ? "Lukittu" : "Locked";
  if (s.control_state === "disable_pending") return fi ? "Pysähtymässä" : "Stopping";
  if (s.control_state === "charging" && s.charger.power_w > 0) return fi ? "Lataa nyt" : "Charging now";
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
  const power = stale || charger.meter_stale || charger.connected === false ? "—" : formatPower(charger.power_w);
  const energy = active_session?.total_kwh ?? 0;
  const readings = [
    [fi ? "Latausteho" : "Charging power", power],
    [fi ? "Auton akku" : "Car battery", formatVehicleSoc(telemetry, locale) || "—"],
    [fi ? "Ladattu" : "Charged", energy.toFixed(1) + " kWh"],
  ];
  return <dl className="my-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
    {readings.map(([label, value], i) => <div key={label}
      className={`evcc-inset rounded-2xl p-4 sm:py-7 lg:p-8 ${i === 0 ? "max-sm:col-span-2" : ""}`}>
      <dt className="text-sm font-medium text-[var(--evcc-muted)] sm:text-lg">{label}</dt>
      <dd className="mt-2 text-[clamp(1.35rem,4.6vw,4rem)] leading-tight font-semibold tracking-tight tabular-nums">{value}</dd>
    </div>)}
  </dl>;
}
