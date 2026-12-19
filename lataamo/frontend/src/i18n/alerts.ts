type Message = [title: string, action: string];

const messages: Record<string, { en: Message; fi: Message }> = {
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
    fi: ["Suunnitelma estynyt", "Tarkista auton varaustaso, tavoite ja lähtöaika."],
  },
  deadline_warning: {
    en: ["Target at risk", "Review the energy shortfall and adjust the target or departure time."],
    fi: ["Tavoite vaarassa", "Tarkista puuttuva energiamäärä ja muuta tavoitetta tai lähtöaikaa."],
  },
};

export const sensorNames: Record<string, [string, string]> = {
  grid: ["Grid power", "Verkkoteho"],
  grid_import: ["Power from grid", "Teho verkosta"],
  grid_export: ["Power to grid", "Teho verkkoon"],
  solar: ["Solar power", "Aurinkoteho"],
  vehicle_soc: ["Vehicle charge", "Auton varaustaso"],
  battery_soc: ["Home battery charge", "Kotiakun varaustaso"],
  battery_power: ["Home battery power", "Kotiakun teho"],
  charger_power: ["Charger power", "Laturin teho"],
};

export function alertMessage(code: string, fi: boolean): Message {
  const message = messages[code]?.[fi ? "fi" : "en"];
  if (message) return message;
  const sensor = sensorNames[code.replace(/_sensor$/, "")];
  if (sensor) return fi
    ? [sensor[1] + " vaatii huomiota", "Tarkista anturin arvo ja viimeisin päivitys Home Assistantissa."]
    : [sensor[0] + " needs attention", "Check the entity value and last update in Home Assistant."];
  return [code.replaceAll("_", " "), fi ? "Tarkista tapahtumaloki." : "Check the activity log."];
}
