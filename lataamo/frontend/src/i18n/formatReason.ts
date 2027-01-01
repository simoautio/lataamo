import type { Lang } from "./translations";
import type { ChargerState, LiveSnapshot, SiteTelemetry } from "../types/api";
import { amps, kwhUpTo, num, percent } from "./format";

export function chargingAmps(charger: ChargerState): number | null {
  if (charger.meter_stale || !charger.connected) return null;
  return charger.protocol_version?.startsWith("ocpp") ? charger.measured_current_a : charger.offered_current_a;
}

export function formatVehicleSoc(telemetry: SiteTelemetry | undefined, locale: string): string {
  const fi = locale.startsWith("fi");
  const estimate = telemetry?.vehicle_soc_estimated_pct;
  if (estimate != null) return "≈" + percent(estimate, fi, 1);
  return telemetry?.vehicle_soc_pct == null ? "" : percent(telemetry.vehicle_soc_pct, fi);
}

export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, "0")}`;
}

/** Plain-language hint for a charger problem the OCPP driver detected. */
export function ocppAdviceText(advice: string | null | undefined, fi: boolean): string | null {
  switch (advice) {
    case "status_missing":
      return fi
        ? "Laturiin on yhteys, mutta latausliittimen tila puuttuu. Valitse Asetukset → Laturi → OCPP → Pyydä tila."
        : "The charger is online, but the connector status is missing. Choose Settings → Charger → OCPP → Request status.";
    case "locked":
      return fi
        ? "Laturi on pois käytöstä eikä ota vastaan avauskomentoa. Avaa lukitus laturin omassa sovelluksessa (myWallbox) ja kytke auto uudelleen."
        : "The charger is out of service and refuses to be switched on. Unlock it in the charger's own app (myWallbox) and plug the car in again.";
    case "no_reply":
      return fi
        ? "Laturi ei vastaa virtarajakomentoihin. Tarkista, että vain Lataamo on yhdistetty laturiin (poista osoite evcc:stä) ja että laturi on verkossa."
        : "The charger does not answer current limit commands. Make sure only Lataamo is connected to the charger (remove the address from evcc) and that the charger is online.";
    case "replug":
      return fi
        ? "Aloituskomento hyväksyttiin, mutta lataus ei alkanut. Irrota kaapeli autosta ja kytke se takaisin."
        : "The start command was accepted but charging did not begin. Unplug the cable from the car and plug it in again.";
    default:
      return null;
  }
}

const chargerStatuses: Record<string, Record<Lang, string>> = {
  Available: { en: "Available", fi: "Vapaa" },
  Preparing: { en: "Preparing", fi: "Valmistellaan" },
  Charging: { en: "Charging", fi: "Ladataan" },
  SuspendedEV: { en: "Paused by car", fi: "Auto keskeytti" },
  SuspendedEVSE: { en: "Paused by charger", fi: "Laturi keskeytti" },
  Finishing: { en: "Finishing", fi: "Viimeistellään" },
  Reserved: { en: "Reserved", fi: "Varattu" },
  Unavailable: { en: "Unavailable", fi: "Ei käytössä" },
  Faulted: { en: "Fault", fi: "Vikatila" },
};

export function formatChargerStatus(status: string, lang: Lang): string {
  return chargerStatuses[status]?.[lang] ?? status.replace(/([a-z])([A-Z])/g, "$1 $2");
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

/** "29.12. klo 11.15" or "29 Dec, 11:15". */
export function formatDayTime(
  date: string | number | Date, locale: string, timeZone?: string, extra: Intl.DateTimeFormatOptions = {},
): string {
  return formatTime(date, locale, timeZone, {
    day: "numeric", month: locale.startsWith("fi") ? "numeric" : "short", hour: "2-digit", minute: "2-digit", ...extra,
  });
}

function currentText(snapshot: LiveSnapshot, lang: Lang, locale: string): string {
  const request = snapshot.target_current_a ?? snapshot.reason_params?.amps;
  if (request == null) return "—";
  const fi = lang === "fi";
  const label = snapshot.shadow_mode ? (fi ? "tavoite" : "target") : (fi ? "pyyntö" : "requested");
  const requested = `${label} ${amps(Number(request), fi)}`;
  const c = snapshot.charger;
  if (!c?.connected || c.meter_stale || c.measured_current_a == null || snapshot.shadow_mode || snapshot.load_management) return requested;
  const parts = [requested];
  if (c.reported_offer_a != null && Math.abs(Number(request) - c.measured_current_a) >= 1) {
    parts.push((fi ? "tarjottu " : "offered ") + amps(c.reported_offer_a, fi));
  }
  parts.push((fi ? "toteutunut " : "actual ") + amps(c.measured_current_a, fi));
  return parts.join(" · ");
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
  const fi = lang === "fi";
  const code = snapshot.reason_code;
  const current = currentText(snapshot, lang, locale);
  const p = snapshot.reason_params || {};
  const cd = snapshot.countdown_s > 0 ? formatCountdown(snapshot.countdown_s) : "";

  if (code === "standby_smart_plan") {
    const next = p.next_start || snapshot.plan?.next_planned_start;
    if (!next) return lang === "fi" ? "Odotetaan latausjaksoa" : "Waiting for a charging slot";
    const start = formatTime(String(next), locale, timeZone, { weekday: "short", hour: "2-digit", minute: "2-digit" });
    const plan = snapshot.plan;
    if (plan?.strategy === "cheapest" && plan.estimated_savings > 0.005 &&
        !plan.deadline_warning && !plan.is_current_slot_planned) {
      return lang === "fi" ? `Odotetaan edullisempaa latausaikaa. Lataus alkaa ${start}`
        : `Waiting for a cheaper slot. Charging starts ${start}`;
    }
    return lang === "fi" ? `Seuraava latausjakso alkaa ${start}` : `Next charging slot starts ${start}`;
  }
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
      case "charger_status_unknown":
        return "Odotetaan laturin tilatietoa";
      case "unplugged":
        return "Irrotettu — kytke auto aloittaaksesi";
      case "approval_required": return "Lataus odottaa lupaasi";
      case "mode_off":
        return "Lataus estetty (Pois-tila)";
      case "limit_soc_reached":
        return `Tavoitevaraus ${percent(Number(p.limit_soc ?? 80), fi)} saavutettu`;
      case "limit_energy_reached":
        return `Energiaraja ${kwhUpTo(Number(p.limit_kwh ?? 0), fi)} saavutettu`;
      case "sensor_stale":
        return `Verkkomittarin tieto vanhentunut (${p.age_s ?? 0} s) — turvavirta ${amps(Number(p.failsafe_a ?? 0), fi)}`;
      case "charging_min_soc":
        return `Vähimmäisvaraus (${formatVehicleSoc(snapshot.telemetry, locale) || percent(Number(p.soc ?? 0), fi)} → ${percent(Number(p.min_soc ?? 0), fi)}) · ${current}`;
      case "charging_battery_boost":
        return `Lataus kotiakusta (${percent(Number(p.battery_soc ?? 0), fi)}) · ${current}`;
      case "charging_battery_buffer":
        return `Kotiakun puskurilataus (${percent(Number(p.battery_soc ?? 0), fi)} → ${percent(Number(p.buffer_soc ?? 80), fi)}) · ${current}`;
      case "charging_precondition":
        return `Esilämmitys ennen lähtöä (${p.minutes ?? 0} min) · ${current}`;
      case "charging_now":
        return `Heti-tila · ${current}`;
      case "charging_schedule": return `Ajastettu lataus · ${current}`;
      case "standby_schedule": return `Odotetaan seuraavaa latausaikaa`;
      case "schedule_empty": return `Lisää latausaika aloittaaksesi`;
      case "phase_pause": return `Lataus tauolla vaiheenvaihtoa varten`;
      case "charging_plan_slot":
        return `Suunnitelman mukainen lataus · ${current}`;
      case "charging_negative_feedin":
        return `Negatiivinen myyntihinta (${num(Number(p.feedin ?? 0), fi)}\u00a0snt) • ladataan autoon`;
      case "charging_pv": {
        const total = Number(p.amps ?? 0);
        const pvA = Number(p.pv_a ?? total);
        if (pvA > 0 && pvA + 0.2 < total) {
          return `Ladataan auringosta ja verkosta · ${current}`;
        }
        return `Ladataan aurinkosähköllä · ${current}`;
      }
      case "pv_enable_pending":
        return `Aurinkoa riittävästi (${amps(Number(p.pv_a ?? 0), fi)}) — käynnistyy ${cd}`;
      case "pv_disable_pending":
        return `Pilvitauko (${amps(Number(p.pv_a ?? 0), fi)}) — pidetään ${amps(Number(p.min_a ?? 6), fi)} vielä ${cd}`;
      case "pv_paused_deficit":
        return "Aurinkoylijäämä päättyi — odottaa aurinkoa";
      case "price_slot_ended":
        return "Halpa jakso päättyi — odottaa aurinkoa tai seuraavaa jaksoa";
      case "vehicle_full":
        return "Auto täynnä tai pysäytti latauksen";
      case "standby_smart_waiting":
        return "Aurinkoylijäämää ei ole riittävästi. Aseta lähtöaika, jos haluat ajastaa latauksen.";
      case "standby_pv":
        return `Aurinkoylijäämä ${amps(Number(p.pv_a ?? 0), fi)} · tarvitaan ${amps(Number(p.min_a ?? 6), fi)}`;
      default:
        return "Valmiustila";
    }
  }

  switch (code) {
    case "charger_offline":
      return "Charger offline";
    case "charger_fault":
      return "Charger reported hardware fault";
    case "charger_status_unknown":
      return "Waiting for the charger to report its status";
    case "unplugged":
      return "Disconnected — plug in vehicle to start";
    case "approval_required": return "Waiting for charging approval";
    case "mode_off":
      return "Charging disabled (Off)";
    case "limit_soc_reached":
      return `Target battery level reached (${percent(Number(p.limit_soc ?? 80), fi)})`;
    case "limit_energy_reached":
      return `Session energy limit reached (${kwhUpTo(Number(p.limit_kwh ?? 0), fi)})`;
    case "sensor_stale":
      return `Grid meter stale (${p.age_s ?? 0} s) — failsafe ${amps(Number(p.failsafe_a ?? 0), fi)}`;
    case "charging_min_soc":
      return `Minimum charge (${formatVehicleSoc(snapshot.telemetry, locale) || percent(Number(p.soc ?? 0), fi)} → ${percent(Number(p.min_soc ?? 0), fi)}) · ${current}`;
    case "charging_battery_boost":
      return `Battery Boost active (home battery ${percent(Number(p.battery_soc ?? 0), fi)}) · ${current}`;
    case "charging_battery_buffer":
      return `Home battery buffer (${percent(Number(p.battery_soc ?? 0), fi)} → ${percent(Number(p.buffer_soc ?? 80), fi)}) · ${current}`;
    case "charging_precondition":
      return `Preconditioning before departure (${p.minutes ?? 0} min) · ${current}`;
    case "charging_now":
      return `Now mode · ${current}`;
    case "charging_schedule": return `Scheduled charging · ${current}`;
    case "standby_schedule": return `Waiting for next charging window`;
    case "schedule_empty": return `Add a charging window to start`;
    case "phase_pause": return `Paused for phase switching`;
    case "charging_plan_slot":
      return `Charging as scheduled · ${current}`;
    case "charging_negative_feedin":
      return `Negative export price (${num(Number(p.feedin ?? 0), fi)}\u00a0c) — absorbing into EV`;
    case "charging_pv": {
      const total = Number(p.amps ?? 0);
      const pvA = Number(p.pv_a ?? total);
      if (pvA > 0 && pvA + 0.2 < total) {
        return `Charging from solar and grid · ${current}`;
      }
      return `Charging from solar · ${current}`;
    }
    case "pv_enable_pending":
      return `Solar surplus ready (${amps(Number(p.pv_a ?? 0), fi)}) — starting in ${cd}`;
    case "pv_disable_pending":
      return `Passing cloud (${amps(Number(p.pv_a ?? 0), fi)}) — holding ${amps(Number(p.min_a ?? 6), fi)} for ${cd}`;
    case "pv_paused_deficit":
      return "Solar surplus ended — waiting for sun";
    case "price_slot_ended":
      return "Cheap slot ended — waiting for solar or next slot";
    case "vehicle_full":
      return "Vehicle full or paused by car";
    case "standby_smart_waiting":
      return "Not enough solar surplus. Set a departure time to schedule charging.";
    case "standby_pv":
      return `Solar surplus ${amps(Number(p.pv_a ?? 0), fi)} · ${amps(Number(p.min_a ?? 6), fi)} needed`;
    default:
      return snapshot.reason || "Standby";
  }
}
