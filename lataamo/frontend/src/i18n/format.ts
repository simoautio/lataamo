/** The one notation for every number the app shows: "1,56 €" in Finnish, "€1.56" in English. */
type Value = number | null | undefined;

const MISSING = "—";
/** Keeps a number and its unit on the same line. */
const NB = "\u00a0";
const cache = new Map<string, Intl.NumberFormat>();

function write(value: number, fi: boolean, min: number, max: number): string {
  const key = `${fi}${min}${max}`;
  let format = cache.get(key);
  if (!format) {
    format = new Intl.NumberFormat(fi ? "fi-FI" : "en-GB", { minimumFractionDigits: min, maximumFractionDigits: max });
    cache.set(key, format);
  }
  const text = format.format(Math.abs(value));
  // A value that rounds to zero has no sign.
  return value < 0 && /[1-9]/.test(text) ? "−" + text : text;
}

const known = (value: Value): value is number => typeof value === "number" && Number.isFinite(value);
const withUnit = (value: Value, fi: boolean, unit: string, min: number, max = min) =>
  known(value) ? write(value, fi, min, max) + NB + unit : MISSING;

/** Fixed number of decimals. */
export const num = (value: Value, fi: boolean, digits = 1) => known(value) ? write(value, fi, digits, digits) : MISSING;
/** As many decimals as the value needs. */
export const upTo = (value: Value, fi: boolean, digits = 2) => known(value) ? write(value, fi, 0, digits) : MISSING;

export function money(value: Value, fi: boolean): string {
  if (!known(value)) return MISSING;
  const text = write(value, fi, 2, 2);
  return fi ? text + NB + "€" : text.startsWith("−") ? "−€" + text.slice(1) : "€" + text;
}

/** For savings and extra costs, where the sign matters. */
export function signedMoney(value: Value, fi: boolean): string {
  const text = money(value, fi);
  return known(value) && value > 0 && /[1-9]/.test(text) ? "+" + text : text;
}

export const cent = (fi: boolean) => (fi ? "snt" : "c");
export const perKwh = (fi: boolean) => cent(fi) + "/kWh";
export const cents = (value: Value, fi: boolean, digits = 1) => withUnit(value, fi, perKwh(fi), digits);

export const kwh = (value: Value, fi: boolean, digits = 1) => withUnit(value, fi, "kWh", digits);
/** For energy and limits that the user has set: 20 kWh, 12,5 kWh. */
export const kwhUpTo = (value: Value, fi: boolean) => withUnit(value, fi, "kWh", 0, 1);
export const km = (value: Value, fi: boolean) => withUnit(value, fi, "km", 0);
export const kw = (value: Value, fi: boolean, digits = 1) => withUnit(value, fi, "kW", digits);
export const amps = (value: Value, fi: boolean) => withUnit(value, fi, "A", 0, 1);
export const power = (watts: Value, fi: boolean) =>
  known(watts) && Math.abs(watts) < 1000 ? withUnit(Math.round(watts), fi, "W", 0) : kw(known(watts) ? watts / 1000 : null, fi);

const percentText = (value: Value, fi: boolean, min: number, max: number) =>
  known(value) ? write(value, fi, min, max) + (fi ? NB : "") + "%" : MISSING;
export const percent = (value: Value, fi: boolean, digits = 0) => percentText(value, fi, digits, digits);
/** For exact readings and tax rates: 25,5 %, 80 %. */
export const percentUpTo = (value: Value, fi: boolean) => percentText(value, fi, 0, 1);

const defaultNames: Record<string, string> = { "My EV": "Oma auto", "EV charger": "Laturi" };
/** Lataamo's own default names are stored in English. A name given by the user is shown as it is. */
export const shownName = (name: string, fi: boolean) => (fi && Object.hasOwn(defaultNames, name) ? defaultNames[name] : name);

/** A stored "07:00" in the notation of the language. */
export const clock = (time: string, fi: boolean) => (fi ? time.replace(":", ".") : time);

export function duration(seconds: number): string {
  const minutes = Math.round(Math.max(0, seconds) / 60);
  return minutes < 60 ? `${minutes}${NB}min` : `${Math.floor(minutes / 60)}${NB}h${NB}${minutes % 60}${NB}min`;
}

/** A label of the history chart: a day, a month or an hour. */
export function chartLabel(label: string, fi: boolean): string {
  if (!/^\d{4}-\d{2}/.test(label)) return fi ? label.replace(":", ".") : label;
  const [year, month, day] = label.split("-").map(Number);
  if (day) {
    return fi ? `${day}.${month}.` : day + NB + new Date(Date.UTC(year, month - 1, day))
      .toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  }
  const name = new Date(Date.UTC(year, month - 1, 1)).toLocaleString(fi ? "fi-FI" : "en-GB", { month: "long", timeZone: "UTC" });
  return (fi ? name.replace(/kuu$/, "") : name.slice(0, 3)) + NB + year;
}

/** SVG coordinates always use a decimal point. */
export const coord = (value: number) => (Math.round(value * 10) / 10).toFixed(1);
