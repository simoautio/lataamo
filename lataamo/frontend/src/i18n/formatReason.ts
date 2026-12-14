import type { Lang } from "./translations";
import type { LiveSnapshot } from "../types/api";

export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, "0")}`;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function formatPower(watts: number): string {
  const abs = Math.abs(watts);
  if (abs >= 1000) return `${(watts / 1000).toFixed(1)} kW`;
  return `${Math.round(watts)} W`;
}

/** Wall-clock time in the site timezone, not the browser's. Defaults to HH:MM. */
export function formatTime(
  date: string | number | Date,
  locale: string,
  timeZone: string | undefined,
  options: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" },
): string {
  const d = new Date(date);
  try {
    return d.toLocaleString(locale, { ...options, timeZone });
  } catch {
    return d.toLocaleString(locale, options); // unknown IANA name: fall back to the browser timezone
  }
}

/**
 * Render structured backend `reason_code` + `reason_params` in 100% native Finnish or English.
 */
export function formatStatusReason(
  snapshot: LiveSnapshot,
  lang: Lang,
  locale: string,
  timeZone: string | undefined,
): string {
  const code = snapshot.reason_code;
  const p = snapshot.reason_params || {};
  const cd = snapshot.countdown_s > 0 ? formatCountdown(snapshot.countdown_s) : "";

  if (code === "unknown_vehicle") return lang === "fi" ? "Valitse auto tai käynnistä lataus käsin tälle kytkentäkerralle." : snapshot.reason;
  if (code === "command_failed") return lang === "fi" ? "Laturi ei vahvistanut komentoa" : snapshot.reason;
  if (code === "battery_lock_failed") return lang === "fi" ? "Akun purun estoa ei vahvistettu" : snapshot.reason;
  if (code === "plan_complete") return lang === "fi" ? "Tavoite saavutettu" : snapshot.reason;
  if (code === "plan_blocked") return lang === "fi" ? "Suunnitelmaa ei voi toteuttaa" : snapshot.reason;
  if (lang === "fi") {
    switch (code) {
      case "ocpp_offline":
        return "Laturiin ei ole yhteyttä. Latausta ei voi ohjata.";
      case "meter_stale":
        return "Laturin mittaustiedot ovat vanhentuneet. Taukoa pyydetty.";
      case "current_mismatch":
        return "Mitattu virta ylittää rajan. Taukoa pyydetty.";
      case "charger_offline":
        return "Laturi ei ole yhdistetty";
      case "charger_fault":
        return "Laturi ilmoitti vikatilasta";
      case "unplugged":
        return "Irrotettu — kytke auto aloittaaksesi";
      case "mode_off":
        return "Lataus estetty (Pois-tila)";
      case "limit_soc_reached":
        return `Tavoitevaraus ${p.limit_soc ?? 80}% saavutettu`;
      case "limit_energy_reached":
        return `Energiaraja ${p.limit_kwh ?? 0} kWh saavutettu`;
      case "sensor_stale":
        return `Verkkomittarin tieto vanhentunut (${p.age_s ?? 0}s) — turvavirta ${p.failsafe_a ?? 0} A`;
      case "charging_min_soc":
        return `Vähimmäisvaraus (${p.soc ?? 0}% < ${p.min_soc ?? 0}%) • ladataan ${p.amps ?? 0} A`;
      case "charging_battery_boost":
        return `Akku-boost aktiivinen (kotiakku ${p.battery_soc ?? 0}%) • ${p.amps ?? 0} A`;
      case "charging_battery_buffer":
        return `Kotiakun puskurilataus (${p.battery_soc ?? 0}% → ${p.buffer_soc ?? 80}%) • ${p.amps ?? 0} A`;
      case "charging_precondition":
        return `Esilämmitys ennen lähtöä (${p.minutes ?? 0} min) • ${p.amps ?? 0} A`;
      case "charging_co2_limit":
        return `Vähäpäästöinen sähkö (${p.co2 ?? 0} ≤ ${p.limit ?? 0} g/kWh) • ${p.amps ?? 0} A`;
      case "charging_now":
        return `Pikalataus käynnissä • ${p.amps ?? 0} A`;
      case "charging_min_pv":
        return `Min+PV-lataus • ${p.amps ?? 0} A (aurinko ${p.pv_a ?? 0} A)`;
      case "charging_plan_slot":
        return `Lataa suunnitellulla halvalla jaksolla • ${p.amps ?? 0} A`;
      case "charging_negative_feedin":
        return `Negatiivinen myyntihinta (${p.feedin ?? 0} snt) • ladataan autoon`;
      case "charging_price_limit":
        return `Halpa pörssihinta (${p.price ?? 0} ≤ ${p.limit ?? 0} snt/kWh) • ${p.amps ?? 0} A`;
      case "charging_pv":
        return `Aurinkoylijäämälataus • ${p.amps ?? 0} A`;
      case "pv_enable_pending":
        return `Aurinkoa riittävästi (${p.pv_a ?? 0} A) — käynnistyy ${cd}`;
      case "pv_disable_pending":
        return `Pilvitauko (${p.pv_a ?? 0} A) — pidetään ${p.min_a ?? 6} A vielä ${cd}`;
      case "pv_paused_deficit":
        return "Aurinkoylijäämä päättyi — odottaa aurinkoa";
      case "price_slot_ended":
        return "Halpa jakso päättyi — odottaa aurinkoa tai seuraavaa jaksoa";
      case "fuse_paused":
        return `Pääsulakesuoja — sulakevara vain ${p.headroom_a ?? 0} A (< ${p.min_a ?? 6} A)`;
      case "fuse_recovering":
        return `Sulakevara palautui (${p.headroom_a ?? 0} A) — jatkuu ${cd}`;
      case "vehicle_full":
        return "Auto täynnä tai pysäytti latauksen";
      case "standby_smart_plan": {
        const nextStr = p.next_start ? formatTime(String(p.next_start), locale, timeZone) : "";
        return `Odotetaan aurinkoa tai suunniteltua jaksoa klo ${nextStr}`;
      }
      case "standby_smart_price":
        return `Odottaa halvempaa hintaa (${p.price ?? 0} > ${p.limit ?? 0} snt/kWh) tai aurinkoa`;
      case "standby_smart_co2":
        return `Odottaa puhtaampaa sähköä (${p.co2 ?? 0} > ${p.limit ?? 0} g/kWh) tai aurinkoa`;
      case "standby_smart_waiting":
        return "Älykäs valmiustila — odottaa aurinkoa tai pörssihintoja";
      case "standby_pv":
        return `Odottaa aurinkoylijäämää (${p.pv_a ?? 0} A / ${p.min_a ?? 6} A)`;
      default:
        return "Valmiustila";
    }
  }

  switch (code) {
    case "charger_offline":
      return "Charger offline";
    case "charger_fault":
      return "Charger reported hardware fault";
    case "unplugged":
      return "Disconnected — plug in vehicle to start";
    case "mode_off":
      return "Charging disabled (Off)";
    case "limit_soc_reached":
      return `Target SoC limit reached (${p.limit_soc ?? 80}%)`;
    case "limit_energy_reached":
      return `Session energy limit reached (${p.limit_kwh ?? 0} kWh)`;
    case "sensor_stale":
      return `Grid meter stale (${p.age_s ?? 0}s) — failsafe ${p.failsafe_a ?? 0} A`;
    case "charging_min_soc":
      return `Min SoC priority (${p.soc ?? 0}% < ${p.min_soc ?? 0}%) • ${p.amps ?? 0} A`;
    case "charging_battery_boost":
      return `Battery Boost active (home battery ${p.battery_soc ?? 0}%) • ${p.amps ?? 0} A`;
    case "charging_battery_buffer":
      return `Home battery buffer (${p.battery_soc ?? 0}% → ${p.buffer_soc ?? 80}%) • ${p.amps ?? 0} A`;
    case "charging_precondition":
      return `Preconditioning before departure (${p.minutes ?? 0} min) • ${p.amps ?? 0} A`;
    case "charging_co2_limit":
      return `Low CO₂ grid (${p.co2 ?? 0} ≤ ${p.limit ?? 0} g/kWh) • ${p.amps ?? 0} A`;
    case "charging_now":
      return `Fast charging • ${p.amps ?? 0} A`;
    case "charging_min_pv":
      return `Min+PV charging • ${p.amps ?? 0} A (solar ${p.pv_a ?? 0} A)`;
    case "charging_plan_slot":
      return `Charging in planned cheap slot • ${p.amps ?? 0} A`;
    case "charging_negative_feedin":
      return `Negative export price (${p.feedin ?? 0} c) — absorbing into EV`;
    case "charging_price_limit":
      return `Cheap price (${p.price ?? 0} ≤ ${p.limit ?? 0} c/kWh) • ${p.amps ?? 0} A`;
    case "charging_pv":
      return `Solar surplus charging • ${p.amps ?? 0} A`;
    case "pv_enable_pending":
      return `Solar surplus ready (${p.pv_a ?? 0} A) — starting in ${cd}`;
    case "pv_disable_pending":
      return `Passing cloud (${p.pv_a ?? 0} A) — holding ${p.min_a ?? 6} A for ${cd}`;
    case "pv_paused_deficit":
      return "Solar surplus ended — waiting for sun";
    case "price_slot_ended":
      return "Cheap slot ended — waiting for solar or next slot";
    case "fuse_paused":
      return `House fuse guard — only ${p.headroom_a ?? 0} A headroom (< ${p.min_a ?? 6} A)`;
    case "fuse_recovering":
      return `Fuse headroom restored (${p.headroom_a ?? 0} A) — resuming in ${cd}`;
    case "vehicle_full":
      return "Vehicle full or paused by car";
    case "standby_smart_plan": {
      const nextStr = p.next_start ? formatTime(String(p.next_start), locale, timeZone) : "";
      return `Waiting for solar or planned slot at ${nextStr}`;
    }
    case "standby_smart_price":
      return `Waiting for cheaper price (${p.price ?? 0} > ${p.limit ?? 0} c/kWh) or solar`;
    case "standby_smart_co2":
      return `Waiting for cleaner grid (${p.co2 ?? 0} > ${p.limit ?? 0} g/kWh) or solar`;
    case "standby_smart_waiting":
      return "Smart standby — waiting for solar or spot prices";
    case "standby_pv":
      return `Waiting for solar surplus (${p.pv_a ?? 0} A / ${p.min_a ?? 6} A)`;
    default:
      return snapshot.reason || "Standby";
  }
}
