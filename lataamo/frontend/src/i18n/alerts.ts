import type { SensorHealth, SiteTelemetry } from "../types/api";
import { power } from "./format";

type Message = [title: string, action: string];

const messages: Record<string, { en: Message; fi: Message }> = {
  locked_power: {
    en: ["Power draw without approval", "Check the charger now. Verify local authentication and the pause command."],
    fi: ["Laturi antaa virtaa ilman lupaa", "Tarkista laturi heti. Varmista tunnistautuminen ja pysäytyskomennon toiminta."],
  },
  current_mismatch: {
    en: ["Current exceeds limit", "Compare measured and offered current. Check the last command in the charger log."],
    fi: ["Virta ylittää rajan", "Vertaa mitattua ja tarjottua virtaa. Tarkista viimeisin komento laturin lokista."],
  },
  meter_stale: {
    en: ["Charger meter is stale", "Check the last meter reading and the OCPP reporting interval."],
    fi: ["Laturin mittaustieto on vanhentunut", "Tarkista viimeisin mittaus ja OCPP:n raportointiväli."],
  },
  charger_fault: {
    en: ["Charger fault", "Check the fault code on the charger and review the charger log."],
    fi: ["Laturin vika", "Tarkista vikakoodi laturista ja katso laturin loki."],
  },
  command_failed: {
    en: ["Command unconfirmed", "Check the actual charging power and the last command in the charger log."],
    fi: ["Komentoa ei vahvistettu", "Tarkista todellinen latausteho ja viimeisin komento laturin lokista."],
  },
  battery_lock_failed: {
    en: ["Battery switch unconfirmed", "Verify the discharge lock switch in Home Assistant."],
    fi: ["Akun kytkimen tilaa ei vahvistettu", "Tarkista purun eston kytkin Home Assistantissa."],
  },
  ocpp_offline: {
    en: ["OCPP disconnected", "Check the charger connection, OCPP address and charge point ID."],
    fi: ["OCPP-yhteys katkesi", "Tarkista laturin verkkoyhteys, OCPP-osoite ja latauspisteen tunnus."],
  },
  charger_offline: {
    en: ["Charger offline", "Check the charger connection and its status entity in settings."],
    fi: ["Ei yhteyttä laturiin", "Tarkista laturin yhteys ja tila-anturi asetuksista."],
  },
  sensor_stale: {
    en: ["Grid reading missing or stale", "Check the grid power entity in Home Assistant and the fallback current in settings."],
    fi: ["Verkkoteho puuttuu tai on vanhentunut", "Tarkista verkkotehon anturi Home Assistantissa ja varavirta asetuksista."],
  },
  ha_offline: {
    en: ["Home Assistant disconnected", "Check the server address and access token in settings."],
    fi: ["Home Assistant -yhteys katkesi", "Tarkista palvelimen osoite ja käyttöoikeustunnus asetuksista."],
  },
  mqtt_offline: {
    en: ["MQTT disconnected", "Check the broker address and credentials in settings."],
    fi: ["MQTT-yhteys katkesi", "Tarkista välittäjän osoite ja tunnukset asetuksista."],
  },
  price_missing: {
    en: ["Current price missing", "Check the price source and coverage for the current time slot."],
    fi: ["Nykyinen hinta puuttuu", "Tarkista hintalähde ja kuluvan jakson hintatiedot."],
  },
  plan_blocked: {
    en: ["Plan blocked", "Check the vehicle charge level, target and departure time."],
    fi: ["Suunnitelma estynyt", "Tarkista auton akun varaus, tavoite ja lähtöaika."],
  },
  departure_load: {
    fi: ["Lataus voi myöhästyä", "Tarkista talon kuorma ja laturin tila. Aikaa ei ehkä jää tarpeeksi ennen lähtöä."],
    en: ["Charging may finish late", "Check the house load and charger status. There may be too little time left before departure."],
  },
  charger_waiting: {
    fi: ["Lataus odottaa virtaa", "Laturi hyväksyi virtarajan yli kolme minuuttia sitten. Tarkista laturin tila ja auton ajastus."],
    en: ["Waiting for charging power", "The charger accepted the limit over three minutes ago. Check the station and vehicle schedule."],
  },
  departure_off: {
    en: ["Charging is off", "Switch to Smart to use the saved departure plan."],
    fi: ["Lataus on pois päältä", "Ota tallennettu lähtösuunnitelma käyttöön valitsemalla Älykäs."],
  },
  departure_unplugged: {
    en: ["Departure approaching", "Plug in the car to reach the target in time."],
    fi: ["Lähtö lähestyy", "Kytke auto laturiin, jotta lataus ehtii valmistua."],
  },
  departure_limit: {
    en: ["Car limit below target", "Check the charge limit in the car or lower the plan target."],
    fi: ["Auton latausraja alittaa tavoitteen", "Tarkista auton latausraja tai laske suunnitelman tavoitetta."],
  },
  departure_power: {
    en: ["Charging may be too slow", "Allow more time based on previous sessions."],
    fi: ["Latausteho ei ehkä riitä", "Varaa lataukseen lisää aikaa aiempien latauskertojen perusteella."],
  },
  departure_soc: {
    en: ["Enter the battery level", "An empty battery cannot reach the target before departure. Enter the current level in the plan."],
    fi: ["Syötä akun varaus", "Tyhjää akkua ei ehdi ladata tavoitteeseen ennen lähtöä. Syötä nykyinen varaus suunnitelmaan."],
  },
  deadline_warning: {
    en: ["Target at risk", "Review the energy shortfall and adjust the target or departure time."],
    fi: ["Tavoite vaarassa", "Tarkista puuttuva energiamäärä ja muuta tavoitetta tai lähtöaikaa."],
  },
};

export const sensorNames: Record<string, [string, string]> = {
  grid: ["Grid power", "Verkkoteho"],
  grid_l1: ["Grid current L1", "Verkkovirta L1"],
  grid_l2: ["Grid current L2", "Verkkovirta L2"],
  grid_l3: ["Grid current L3", "Verkkovirta L3"],
  grid_import: ["Power from grid", "Teho verkosta"],
  grid_export: ["Power to grid", "Teho verkkoon"],
  solar: ["Solar power", "Aurinkoteho"],
  vehicle_soc: ["Vehicle charge", "Auton akun varaus"],
  battery_soc: ["Home battery charge", "Kotiakun varaus"],
  battery_power: ["Home battery power", "Kotiakun teho"],
  charger_power: ["Charger power", "Laturin teho"],
};

function lastReport(seconds: number, fi: boolean) {
  const [scale, unit] = seconds >= 86400 ? [86400, "day"] as const
    : seconds >= 3600 ? [3600, "hour"] as const
    : seconds >= 120 ? [60, "minute"] as const : [1, "second"] as const;
  return new Intl.RelativeTimeFormat(fi ? "fi" : "en").format(-Math.floor(seconds / scale), unit);
}

function gridIssue(sensor: SensorHealth, fi: boolean, telemetry: SiteTelemetry, singleStale: boolean): string {
  const name = sensorNames[sensor.key][fi ? 1 : 0];
  if (sensor.status === "stale" && sensor.age_s != null) {
    const exporting = sensor.key === "grid_export";
    const watts = exporting ? telemetry.grid_export_w : telemetry.grid_import_w;
    const value = watts == null ? "" : ` (${power(watts, fi)})`;
    const when = lastReport(sensor.age_s, fi);
    const prefix = singleStale ? "" : `${name} – `;
    const report = fi ? `Viimeisin lukema${value} saatiin ${when}.` : `Last reading${value} received ${when}.`;
    const quiet = exporting && watts === 0;
    const hint = quiet
      ? fi ? "Anturi voi pysyä nollassa ja päivittyä vasta, kun sähköä myydään taas verkkoon."
        : "The sensor may stay at zero until you export power again."
      : fi ? "Tarkista anturin päivitykset Home Assistantissa." : "Check sensor updates in Home Assistant.";
    return `${prefix}${report} ${hint}`;
  }
  if (sensor.issue === "unit") return fi
    ? `${name} – valitse hetkellinen teho (W tai kW). Energiankulutus (kWh) ei kelpaa.`
    : `${name} – select instantaneous power in W or kW. Energy in kWh is unsupported.`;
  if (sensor.issue === "negative") return fi
    ? `${name} – lukema on negatiivinen. Käytä anturia, jonka arvo on vähintään nolla.`
    : `${name} – negative reading. Select a sensor reporting zero or positive power.`;
  if (sensor.status === "unknown") return fi
    ? `${name} – tarkista aikaleima Home Assistantissa.`
    : `${name} – check the timestamp in Home Assistant.`;
  return fi ? `${name} – lukema puuttuu. Tarkista anturi Home Assistantissa.`
    : `${name} – reading unavailable. Check the sensor in Home Assistant.`;
}

export function alertMessage(code: string, fi: boolean, telemetry?: SiteTelemetry): Message {
  if (code === "grid_export_sensor" && telemetry) {
    const sensor = telemetry.sensor_health.find(s => s.key === "grid_export");
    if (sensor) return [
      fi ? "Myyntitehon mittaus ei ole ajan tasalla" : "Grid export reading unavailable",
      gridIssue(sensor, fi, telemetry, sensor.status === "stale") + (fi
        ? " Verkkolataus on käytettävissä. Ylijäämälataus odottaa tuoretta myyntilukemaa."
        : " Grid charging remains available. Surplus charging requires a fresh export reading."),
    ];
  }
  if (code === "sensor_stale" && telemetry) {
    const failed = telemetry.sensor_health.filter(s => (s.key === "grid_import" || s.key === "grid_export") && s.status !== "fresh");
    if (failed.length === 1 && failed[0].status === "stale") {
      const exporting = failed[0].key === "grid_export";
      const title = fi
        ? exporting ? "Myyntitehon lukema ei ole päivittynyt" : "Ostotehon lukema ei ole päivittynyt"
        : exporting ? "Grid export reading hasn’t updated" : "Grid import reading hasn’t updated";
      return [title, gridIssue(failed[0], fi, telemetry, true)];
    }
    if (failed.length) return [
      fi ? "Tarkista verkkotehon mittaus" : "Check grid power readings",
      failed.map(s => gridIssue(s, fi, telemetry, false)).join(" "),
    ];
  }
  const message = messages[code]?.[fi ? "fi" : "en"];
  if (message) return message;
  const sensor = sensorNames[code.replace(/_sensor$/, "")];
  if (sensor) return fi
    ? [sensor[1] + " vaatii huomiota", "Tarkista anturin arvo ja viimeisin päivitys Home Assistantissa."]
    : [sensor[0] + " needs attention", "Check the entity value and last update in Home Assistant."];
  return [code.replaceAll("_", " "), fi ? "Tarkista tapahtumaloki." : "Check the activity log."];
}
