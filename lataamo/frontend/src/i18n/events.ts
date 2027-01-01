import type { ControlEventRecord } from "../types/api";
import { alertMessage } from "./alerts";
import { formatTime } from "./formatReason";

export type EventText = { label: string; text: string; tone: "good" | "bad" | "info" };

/** Plain-language text for recorded charging events. Null means the event has no translation here. */
export function describeEvent(
  event: ControlEventRecord, fi: boolean, locale: string, timeZone?: string,
): EventText | null {
  const m = event.metadata;
  const num = (value: unknown, digits = 1) => typeof value === "number"
    ? value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "—";
  const has = (value: unknown): value is number => typeof value === "number" && value > 0.05;
  const time = (value: unknown, weekday = true) => typeof value !== "string" ? "—"
    : formatTime(value, locale, timeZone, {
      ...(weekday ? { weekday: "short" as const } : {}), hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
  const duration = (value: unknown) => {
    const minutes = Math.round(Number(value ?? 0) / 60);
    return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
  };
  const goal = `${num(m.target, 0)} ${m.target_type === "kwh" ? "kWh" : m.target_type === "hours" ? "h" : "%"}`;
  const reduced = has(m.reduced_s)
    ? fi ? ` Teho oli rajoittunut ${duration(m.reduced_s)}, minkä takia jäi saamatta noin ${num(m.lost_kwh)} kWh.`
      : ` Power was reduced for ${duration(m.reduced_s)}, costing about ${num(m.lost_kwh)} kWh.`
    : "";

  switch (event.event_type) {
    case "session_started":
      return { tone: "info", label: fi ? "Auto kytkettiin" : "Car plugged in",
        text: typeof m.soc === "number" ? `${fi ? "Akku" : "Battery"} ${num(m.soc, 0)} %` : "" };
    case "session_ended":
      return { tone: has(m.short_kwh) ? "bad" : "good", label: fi ? "Lataus päättyi" : "Session ended",
        text: `${num(m.kwh)} kWh · ${num(m.cost, 2)} €${has(m.short_kwh)
          ? fi ? `. Tavoitteesta puuttui ${num(m.short_kwh)} kWh.` : `. ${num(m.short_kwh)} kWh short of the goal.` : ""}` };
    case "plan_changed": {
      const label = fi ? "Suunnitelma" : "Plan";
      if (!m.departure_at) return { tone: "info", label, text: fi ? "Ei lähtötavoitetta" : "No departure goal" };
      const by = fi ? `${goal}, lähtö ${time(m.departure_at)}` : `${goal} by ${time(m.departure_at)}`;
      if (m.reached) return { tone: "good", label, text: `${by}. ${fi ? "Tavoite on jo saavutettu." : "Target already reached."}` };
      const spans = Array.isArray(m.windows) ? (m.windows as [string, string][]) : [];
      const list = spans.map(([a, b], i) => `${time(a, i === 0)}–${time(b, false)}`).join(", ");
      return { tone: has(m.short_kwh) ? "bad" : "info", label, text: [
        by, ...(list ? [`${fi ? "Lataus" : "Charging"} ${list}`] : []),
        ...(has(m.short_kwh) ? [fi ? `Tavoitteesta uhkaa puuttua ${num(m.short_kwh)} kWh` : `${num(m.short_kwh)} kWh may be missing`] : []),
        ...(m.battery_assumed && !m.reached ? [fi ? "Akun varausta ei tiedetty, joten oletuksena on tyhjä akku" : "Battery level unknown, so an empty battery is assumed"] : []),
        ...(m.slowdown ? [fi ? "Laskettu viime aikojen hitaammalla teholla" : "Based on the recent lower power"] : []),
      ].join(". ") + "." };
    }
    case "charging_access":
      return m.tag ? { tone: "good", label: fi ? "Lukitus" : "Charging access",
        text: fi ? `Lataus sallittu tagilla ${m.tag}` : `Charging approved with tag ${m.tag}` } : null;
    case "tag_rejected":
      return { tone: "bad", label: fi ? "Lukitus" : "Charging access", text: fi
        ? "Tagi torjuttiin, koska sitä ei ole lisätty tällä lukijalla." : "A tag was rejected because it has not been added with this reader." };
    case "battery_entered":
      return { tone: "info", label: fi ? "Akun varaus" : "Battery level", text: typeof m.soc === "number"
        ? `${fi ? "Syötetty" : "Entered"} ${num(m.soc, 0)} %${typeof m.old_reading === "number"
          ? fi ? `. Auton vanha lukema oli ${num(m.old_reading, 0)} %.` : `. The car's old reading was ${num(m.old_reading, 0)} %.` : ""}`
        : typeof m.old_reading === "number"
          ? fi ? `Tyhjennetty. Auton lukema ${num(m.old_reading, 0)} % on taas käytössä.` : `Cleared. The car's reading of ${num(m.old_reading, 0)} % is used again.`
          : fi ? "Tyhjennetty. Oletuksena on tyhjä akku." : "Cleared. An empty battery is assumed." };
    case "battery_asked":
      return { tone: "info", label: fi ? "Akun varaus" : "Battery level",
        text: fi ? "Varausta kysyttiin puhelimeen lähetetyllä ilmoituksella." : "A phone notification asked for the level." };
    case "power_reduced":
      return { tone: "bad", label: fi ? "Teho rajoittui" : "Power reduced", text: [
        fi ? `${num(m.power_kw)} kW, kun odotus oli ${num(m.expected_kw)} kW` : `${num(m.power_kw)} kW instead of ${num(m.expected_kw)} kW`,
        fi ? `Pyydetty ${num(m.requested_a, 0)} A, laturi tarjosi ${num(m.offered_a)} A, auto otti ${num(m.measured_a)} A`
          : `Requested ${num(m.requested_a, 0)} A, charger offered ${num(m.offered_a)} A, car drew ${num(m.measured_a)} A`,
        ...(typeof m.house_w === "number"
          ? [`${fi ? "Talon muu kulutus" : "Other house load"} ${num(m.house_w / 1000)} kW`] : []),
      ].join(". ") + "." };
    case "power_restored":
      return { tone: "info", label: fi ? "Rajoittunut jakso päättyi" : "Reduced period ended",
        text: fi ? `Kesto ${duration(m.seconds)}, keskiteho ${num(m.average_kw)} kW. Saamatta jäi noin ${num(m.lost_kwh)} kWh.`
          : `Lasted ${duration(m.seconds)} at ${num(m.average_kw)} kW on average. About ${num(m.lost_kwh)} kWh less than expected.` };
    case "target_reached":
      return { tone: "good", label: fi ? "Tavoite saavutettu" : "Target reached",
        text: fi ? `${goal}, ${duration(m.early_s)} ennen lähtöä` : `${goal}, ${duration(m.early_s)} before departure` };
    case "departure_met":
      return { tone: "good", label: fi ? "Valmis lähtöaikaan" : "Ready at departure",
        text: `${fi ? "Tavoite" : "Goal"} ${goal}.${reduced}` };
    case "departure_missed":
      return { tone: "bad", label: fi ? "Tavoite jäi vajaaksi lähtöaikaan" : "Goal missed at departure",
        text: `${fi ? "Tavoite" : "Goal"} ${goal}${typeof m.soc === "number" ? `, ${fi ? "akku" : "battery"} ${num(m.soc, 0)} %` : ""}${
          has(m.short_kwh) ? `. ${fi ? "Puuttui" : "Missing"} ${num(m.short_kwh)} kWh` : ""}.${reduced}` };
    case "settings_changed":
      return { tone: "info", label: fi ? "Asetuksia muutettiin" : "Settings changed",
        text: event.reason.replace(/^Settings changed: /, "") };
    case "started":
      return { tone: "info", label: fi ? "Lataamo käynnistyi" : "Lataamo started", text: event.reason.match(/\d[\w.]*/)?.[0] ?? "" };
    case "alert_opened":
    case "alert_resolved": {
      const open = event.event_type === "alert_opened";
      return { tone: open ? "bad" : "good", text: alertMessage(String(m.alert_code ?? event.reason), fi)[0],
        label: open ? (fi ? "Hälytys" : "Alert") : (fi ? "Hälytys poistui" : "Alert resolved") };
    }
    default:
      return null;
  }
}
