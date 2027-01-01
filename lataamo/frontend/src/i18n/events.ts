import type { ControlEventRecord } from "../types/api";
import { alertMessage } from "./alerts";
import { amps, duration as formatDuration, kw, kwh, kwhUpTo, money, num as formatNumber, percent } from "./format";
import { formatTime } from "./formatReason";
import { reasonNames, stateNames } from "./reasons";
import { settingChanges } from "./settingNames";

export type EventText = { label: string; text: string; tone: "good" | "bad" | "info" };

const accessNames: Record<string, [fi: string, en: string]> = {
  open: ["Latauslupaa ei enää vaadita", "Charging approval is no longer required"],
  locked: ["Lataus lukittiin", "Charging was locked"],
  pending: ["Odotetaan latauslupaa", "Waiting for charging approval"],
  approved: ["Lataus sallittiin tälle kytkennälle", "Charging was approved for this connection"],
};

/** Plain-language text for recorded charging events. Null means the event has no translation here. */
export function describeEvent(
  event: ControlEventRecord, fi: boolean, locale: string, timeZone?: string,
): EventText | null {
  const m = event.metadata;
  const value = (v: unknown) => (typeof v === "number" ? v : null);
  const num = (v: unknown, digits = 1) => formatNumber(value(v), fi, digits);
  const has = (value: unknown): value is number => typeof value === "number" && value > 0.05;
  const time = (value: unknown, weekday = true) => typeof value !== "string" ? "—"
    : formatTime(value, locale, timeZone, {
      ...(weekday ? { weekday: "short" as const } : {}), hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
  const duration = (v: unknown) => formatDuration(Number(v ?? 0));
  const goal = m.target_type === "kwh" ? kwhUpTo(value(m.target), fi) : m.target_type === "hours" ? `${num(m.target, 0)}\u00a0h` : percent(value(m.target), fi);
  const reduced = has(m.reduced_s)
    ? fi ? ` Teho oli rajoittunut ${duration(m.reduced_s)}, minkä takia jäi saamatta noin ${kwh(value(m.lost_kwh), fi)}.`
      : ` Power was reduced for ${duration(m.reduced_s)}, costing about ${kwh(value(m.lost_kwh), fi)}.`
    : "";

  switch (event.event_type) {
    case "state_change": {
      const code = typeof m.reason_code === "string" ? m.reason_code : "";
      const lang = fi ? "fi" : "en";
      // Without the charger's status, the cable may be connected.
      const state = code === "charger_status_unknown" ? "connected_standby" : event.to_state;
      return { tone: state === "fault" ? "bad" : state === "charging" || state === "vehicle_full" ? "good" : "info",
        label: stateNames[state]?.[lang] ?? (fi ? "Tila vaihtui" : "Status changed"),
        text: Object.hasOwn(reasonNames, code) ? reasonNames[code][lang] : "" };
    }
    case "session_started":
      return { tone: "info", label: fi ? "Auto kytkettiin" : "Car plugged in",
        text: typeof m.soc === "number" ? `${fi ? "Akku" : "Battery"} ${percent(value(m.soc), fi)}` : "" };
    case "session_ended":
      return { tone: has(m.short_kwh) ? "bad" : "good", label: fi ? "Lataus päättyi" : "Session ended",
        text: `${kwh(value(m.kwh), fi)} · ${money(value(m.cost), fi)}${has(m.short_kwh)
          ? fi ? `. Tavoitteesta puuttui ${kwh(value(m.short_kwh), fi)}.` : `. ${kwh(value(m.short_kwh), fi)} short of the goal.` : ""}` };
    case "plan_changed": {
      const label = fi ? "Suunnitelma" : "Plan";
      if (!m.departure_at) return { tone: "info", label, text: fi ? "Ei lähtötavoitetta" : "No departure goal" };
      const by = fi ? `${goal}, lähtö ${time(m.departure_at)}` : `${goal} by ${time(m.departure_at)}`;
      if (m.reached) return { tone: "good", label, text: `${by}. ${fi ? "Tavoite on jo saavutettu." : "Target already reached."}` };
      const spans = Array.isArray(m.windows) ? (m.windows as [string, string][]) : [];
      const list = spans.map(([a, b], i) => `${time(a, i === 0)}–${time(b, false)}`).join(", ");
      return { tone: has(m.short_kwh) ? "bad" : "info", label, text: [
        by, ...(list ? [`${fi ? "Lataus" : "Charging"} ${list}`] : []),
        ...(has(m.short_kwh) ? [fi ? `Tavoitteesta uhkaa puuttua ${kwh(value(m.short_kwh), fi)}` : `${kwh(value(m.short_kwh), fi)} may be missing`] : []),
        ...(m.battery_assumed && !m.reached ? [fi ? "Akun varausta ei tiedetty, joten oletuksena on tyhjä akku" : "Battery level unknown, so an empty battery is assumed"] : []),
        ...(m.slowdown ? [fi ? "Laskettu viime aikojen hitaammalla teholla" : "Based on the recent lower power"] : []),
      ].join(". ") + "." };
    }
    case "charging_access":
      return { tone: event.to_state === "approved" ? "good" : "info", label: fi ? "Lukitus" : "Charging access",
        text: m.tag ? (fi ? `Lataus sallittu tagilla ${m.tag}` : `Charging approved with tag ${m.tag}`)
          : accessNames[event.to_state]?.[fi ? 0 : 1] ?? "" };
    case "tag_rejected":
      return { tone: "bad", label: fi ? "Lukitus" : "Charging access", text: fi
        ? "Tagi torjuttiin, koska sitä ei ole lisätty tällä lukijalla." : "A tag was rejected because it has not been added with this reader." };
    case "battery_entered":
      return { tone: "info", label: fi ? "Akun varaus" : "Battery level", text: typeof m.soc === "number"
        ? `${fi ? "Syötetty" : "Entered"} ${percent(value(m.soc), fi)}${typeof m.old_reading === "number"
          ? fi ? `. Auton vanha lukema oli ${percent(value(m.old_reading), fi)}.` : `. The car's old reading was ${percent(value(m.old_reading), fi)}.` : ""}`
        : typeof m.old_reading === "number"
          ? fi ? `Tyhjennetty. Auton lukema ${percent(value(m.old_reading), fi)} on taas käytössä.` : `Cleared. The car's reading of ${percent(value(m.old_reading), fi)} is used again.`
          : fi ? "Tyhjennetty. Oletuksena on tyhjä akku." : "Cleared. An empty battery is assumed." };
    case "battery_asked":
      return { tone: "info", label: fi ? "Akun varaus" : "Battery level",
        text: fi ? "Varausta kysyttiin puhelimeen lähetetyllä ilmoituksella." : "A phone notification asked for the level." };
    case "power_reduced":
      return { tone: "bad", label: fi ? "Teho rajoittui" : "Power reduced", text: [
        fi ? `${kw(value(m.power_kw), fi)}, kun odotus oli ${kw(value(m.expected_kw), fi)}` : `${kw(value(m.power_kw), fi)} instead of ${kw(value(m.expected_kw), fi)}`,
        fi ? `Pyydetty ${amps(value(m.requested_a), fi)}, laturi tarjosi ${amps(value(m.offered_a), fi)}, auto otti ${amps(value(m.measured_a), fi)}`
          : `Requested ${amps(value(m.requested_a), fi)}, charger offered ${amps(value(m.offered_a), fi)}, car drew ${amps(value(m.measured_a), fi)}`,
        ...(typeof m.house_w === "number"
          ? [`${fi ? "Talon muu kulutus" : "Other house load"} ${kw(m.house_w / 1000, fi)}`] : []),
      ].join(". ") + "." };
    case "power_restored":
      return { tone: "info", label: fi ? "Rajoittunut jakso päättyi" : "Reduced period ended",
        text: fi ? `Kesto ${duration(m.seconds)}, keskiteho ${kw(value(m.average_kw), fi)}. Saamatta jäi noin ${kwh(value(m.lost_kwh), fi)}.`
          : `Lasted ${duration(m.seconds)} at ${kw(value(m.average_kw), fi)} on average. About ${kwh(value(m.lost_kwh), fi)} less than expected.` };
    case "target_reached":
      return { tone: "good", label: fi ? "Tavoite saavutettu" : "Target reached",
        text: fi ? `${goal}, ${duration(m.early_s)} ennen lähtöä` : `${goal}, ${duration(m.early_s)} before departure` };
    case "departure_met":
      return { tone: "good", label: fi ? "Valmis lähtöaikaan" : "Ready at departure",
        text: `${fi ? "Tavoite" : "Goal"} ${goal}.${reduced}` };
    case "departure_missed":
      return { tone: "bad", label: fi ? "Tavoite jäi vajaaksi lähtöaikaan" : "Goal missed at departure",
        text: `${fi ? "Tavoite" : "Goal"} ${goal}${typeof m.soc === "number" ? `, ${fi ? "akku" : "battery"} ${percent(value(m.soc), fi)}` : ""}${
          has(m.short_kwh) ? `. ${fi ? "Puuttui" : "Missing"} ${kwh(value(m.short_kwh), fi)}` : ""}.${reduced}` };
    case "settings_changed":
      return { tone: "info", label: fi ? "Asetuksia muutettiin" : "Settings changed",
        text: settingChanges(event.reason.replace(/^Settings changed: /, ""), fi, timeZone).join(". ") };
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
