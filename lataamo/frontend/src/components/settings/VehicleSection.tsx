import { useMemo } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useI18n } from "../../i18n/I18nContext";
import { EntityPicker } from "../EntityPicker";
import { NumberField } from "../NumberField";
import { VEHICLE_ICONS, VehicleIcon } from "../VehicleIcon";
import { Advanced, Field, inputCls } from "./Field";
import type { ChargeMode, HaEntityItem, LiveSnapshot, VehicleProfile } from "../../types/api";
import { duration, percent, upTo, shownName } from "../../i18n/format";

const MODES: ChargeMode[] = ["off", "pv", "schedule", "smart", "now"];
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

export function newVehicle(name: string): VehicleProfile {
  return {
    id: `ev-${Date.now()}`,
    name,
    icon: "car",
    capacity_kwh: 64,
    planning_power_kw: 0,
    learn_max_current: false,
    adaptive_charging: false,
    predict_charging_power: false,
    soc_entity: "",
    target_soc_entity: "",
    range_entity: "",
    odometer_entity: "",
    min_soc_pct: 0,
    limit_soc_pct: 80,
    default_mode: null,
    min_current_a: null,
    max_current_a: null,
  };
}

function CurrentSelect({ value, from, to, onChange }: {
  value: number | null; from: number; to: number; onChange: (v: number | null) => void;
}) {
  const { t } = useI18n();
  return (
    <select value={value ?? ""} className={inputCls}
      onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}>
      <option value="">{t.settings.chargerDefault}</option>
      {range(from, to).map((a) => <option key={a} value={a}>{a} A</option>)}
    </select>
  );
}

export function VehicleSensorList({ count, loading, error, refresh }: {
  count: number;
  loading: boolean;
  error?: string | null;
  refresh: () => void;
}) {
  const { t } = useI18n();
  const reason = error
    ? error.startsWith("connect")
      ? `${t.settings.entitiesError.connect} (${error.replace(/^connect:?\s*/, "")})`
      : (t.settings.entitiesError as Record<string, string>)[error] ??
        (error.startsWith("http_") ? `${t.settings.entitiesError.http} ${error.slice(5)}` : error)
    : "";
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span role="status" className="text-[var(--evcc-muted)]">
        {loading ? t.settings.loading : count ? `${count} ${t.settings.entitiesLoaded}` : t.settings.noSensors}
      </span>
      {!loading && !count && reason && (
        <span role="alert" className="font-medium text-amber-600 dark:text-amber-400">{reason}</span>
      )}
      <button type="button" disabled={loading} onClick={refresh}
        className="rounded-xl border border-[var(--evcc-border)] px-3 py-1.5 font-semibold disabled:opacity-50">
        {t.settings.refreshSensors}
      </button>
    </div>
  );
}

type LearningProps = {
  snapshot?: LiveSnapshot | null;
  efficiency?: number;
  supply?: { voltage: number; phases: number; maxCurrent: number };
};

function Optimization({ vehicle: v, snapshot, efficiency, supply, onChange }: LearningProps & {
  vehicle: VehicleProfile;
  onChange: (p: Partial<VehicleProfile>) => void;
}) {
  const { lang, t } = useI18n();
  const fi = lang === "fi";
  const count = [v.learn_max_current, v.adaptive_charging, v.predict_charging_power].filter(Boolean).length;
  const live = snapshot?.active_vehicle?.id === v.id ? snapshot : null;
  const estimate = live?.current_estimate;
  const learned = v.adaptive_charging && live?.plan?.efficiency?.learned ? live.plan.efficiency : null;
  const ratio = learned?.value ?? efficiency;
  const peak = v.learn_max_current ? estimate?.peak_kw : null;
  const requested = v.planning_power_kw || peak;
  const rated = supply
    ? supply.voltage * supply.phases * Math.min(supply.maxCurrent, v.max_current_a || supply.maxCurrent) / 1000
    : live?.plan?.power_range_kw?.[1];
  const power = requested && rated && Math.min(requested, rated);
  const minutes = power && ratio && v.capacity_kwh ? Math.round(36 * v.capacity_kwh / (power * ratio)) : null;
  return (
    <div className="evcc-inset space-y-2 rounded-xl p-3.5 text-xs">
      <label data-field={t.fields.automaticOptimization.label} className="flex cursor-pointer items-center justify-between gap-3 text-sm font-semibold">
        {t.fields.automaticOptimization.label}
        <input type="checkbox" className="size-5 accent-emerald-500" checked={count === 3}
          ref={node => { if (node) node.indeterminate = count > 0 && count < 3; }}
          onChange={e => onChange({ learn_max_current: e.target.checked, adaptive_charging: e.target.checked,
            predict_charging_power: e.target.checked })} />
      </label>
      <p className="text-[var(--evcc-muted)]">
        {count === 3 ? (fi ? "Käytössä" : "Enabled") : count ? (fi ? "Osittain käytössä" : "Partially enabled")
          : (fi ? "Pois käytöstä" : "Off")} · {fi ? "Maksimiteho, hyötysuhde ja latausaika" : "Peak power, efficiency and charging time"}
      </p>
      {peak ? <p>{fi ? "Opittu maksimiteho" : "Learned peak power"} <strong>{upTo(peak, fi, 1)}&nbsp;kW</strong></p>
        : v.learn_max_current && live && <p>{fi ? "Tehon oppiminen" : "Learning peak power"} · {estimate?.history.length ?? 0}/4 {fi ? "mittausta" : "samples"}</p>}
      {learned && <p>{fi ? "Opittu hyötysuhde" : "Learned efficiency"} · {percent(learned.value * 100, fi)}</p>}
      {v.planning_power_kw > 0 && <p className="font-medium text-amber-700 dark:text-amber-300">{fi
        ? "Käsin asetettu teho ohittaa opitun tehon" : "Manual power overrides learning"} · {upTo(v.planning_power_kw, fi, 1)}&nbsp;kW</p>}
      {!!power && !!requested && requested > power && <p>
        {fi ? "Virtarajoilla enintään" : "Limited by current settings to"} {upTo(power, fi, 1)}&nbsp;kW
      </p>}
      {!!minutes && <p>{fi ? "Arvio 20–80\u00a0%" : "Estimated 20–80%"} · {duration(minutes * 60)}</p>}
    </div>
  );
}

export function VehicleFields({ vehicle: v, onChange, entities, wizard, showSensors = true, snapshot, efficiency, supply }: LearningProps & {
  vehicle: VehicleProfile;
  onChange: (p: Partial<VehicleProfile>) => void;
  entities: HaEntityItem[];
  wizard?: boolean;
  showSensors?: boolean;
}) {
  const { t, lang } = useI18n();
  const fi = lang === "fi";
  const [batteryEntities, targetEntities] = useMemo(() => {
    const carName = v.name.trim().toLowerCase();
    const rank = (e: HaEntityItem, target: boolean) => {
      const name = (e.entity_id + " " + e.friendly_name).toLowerCase().replaceAll("_", " ");
      if (/12 ?v|health|fuel|lataamo/.test(name)) return -2;
      if (/target|limit|tavoite|latausraja/.test(name) !== target) return -1;
      if (carName && name.includes(carName)) return 2;
      return e.categories.includes("vehicle_battery") ? 1 : 0;
    };
    return [false, true].map((target) => [...entities].sort((a, b) => rank(b, target) - rank(a, target)));
  }, [entities, v.name]);
  const distanceFields = (
    <>
      <EntityPicker dropdown {...t.fields.vehicleRange} value={v.range_entity} onChange={(e) => onChange({ range_entity: e })}
        entities={entities} categories={["distance"]} placeholder="sensor.ev_range" />
      <EntityPicker dropdown {...t.fields.vehicleOdometer} value={v.odometer_entity} onChange={(e) => onChange({ odometer_entity: e })}
        entities={entities} categories={["distance"]} placeholder="sensor.ev_odometer" />
    </>
  );
  const sensors = showSensors && <>
        <div className="grid gap-4 sm:grid-cols-2">
          <EntityPicker dropdown {...t.fields.vehicleSoc} value={v.soc_entity} onChange={(e) => onChange({ soc_entity: e })}
            entities={batteryEntities} categories={["battery_soc", "vehicle_soc_helper"]} placeholder="sensor.ev_battery_level" />
          <EntityPicker dropdown {...t.fields.vehicleTargetSoc} value={v.target_soc_entity} onChange={(e) => onChange({ target_soc_entity: e })}
            entities={targetEntities} categories={["vehicle_target_soc"]} placeholder="number.ev_charge_limit" />
        </div>
        {wizard ? <Advanced>{distanceFields}</Advanced> : <div className="grid gap-4 sm:grid-cols-2">{distanceFields}</div>}
        <details className="text-xs text-[var(--evcc-muted)]">
          <summary className="disclosure min-h-8 font-medium">{fi ? "Miten saan auton akun varauksen Home Assistantiin?" : "How do I get the car’s battery level into Home Assistant?"}</summary>
          <div className="mt-2 space-y-2 leading-relaxed">
            <p><strong>CUPRA</strong> · <a className="underline" href="https://github.com/mikrohard/hass-vw-eu-data-act" target="_blank" rel="noreferrer">VW Group EU Data Act</a>
              {fi ? " – Valitse portaalissa jatkuva tietopyyntö 15 minuutin välein. Lukema voi tulla viiveellä." : " – Set up a continuous 15-minute request in the portal. Readings can be delayed."}</p>
            <p><strong>Jeep</strong> · <a className="underline" href="https://github.com/hass-uconnect/hass-uconnect" target="_blank" rel="noreferrer">Uconnect</a>
              {fi ? " – Tarkista auton ja puhelinsovelluksen yhteensopivuus." : " – Check compatibility with the vehicle and its phone app."}</p>
            <p>{fi ? "Kun integraatio on käytössä, avaa asetukset uudelleen ja valitse yllä ajoakun varausprosentti." : "Once the integration is running, reopen settings and select the traction battery percentage above."}</p>
          </div>
        </details>
      </>;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-4">
        <Field {...t.fields.vehicleName}>
          <input value={shownName(v.name, fi)} onChange={(e) => onChange({ name: e.target.value })} className={inputCls} />
        </Field>
        <Field label={fi ? "Kuvake" : "Icon"}>
          <div className="evcc-inset flex gap-1 rounded-xl p-1">
            {VEHICLE_ICONS.map((item) => (
              <button
                key={item.id}
                type="button"
                title={fi ? item.labelFi : item.labelEn}
                onClick={() => onChange({ icon: item.id })}
                className={`flex flex-1 items-center justify-center rounded-lg py-1.5 transition ${
                  (v.icon || "car") === item.id
                    ? "bg-emerald-500/18 text-emerald-600 ring-1 ring-emerald-500/35 dark:text-emerald-300"
                    : "text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
                }`}
              >
                <VehicleIcon icon={item.id} className="h-4 w-4" />
              </button>
            ))}
          </div>
        </Field>
        <Field {...t.fields.vehicleCapacity}>
          <NumberField min={5} max={250} value={v.capacity_kwh}
            onChange={(n) => onChange({ capacity_kwh: n })} className={inputCls} />
        </Field>
        <Field {...t.fields.vehicleLimit}>
          <NumberField min={20} max={100} value={v.limit_soc_pct}
            onChange={(n) => onChange({ limit_soc_pct: n })} className={inputCls} />
        </Field>
      </div>
      {wizard ? sensors : showSensors && <details className="space-y-4">
        <summary className="disclosure text-sm font-medium [overflow-wrap:anywhere]">{fi ? "Auton anturit" : "Car sensors"} · {v.soc_entity || (fi ? "Ei varaustietoa" : "No battery sensor")}</summary>
        {sensors}
      </details>}
      {!wizard && (
        <>
          <Field {...t.fields.vehicleMinSoc}>
            <NumberField min={0} max={80} value={v.min_soc_pct}
              onChange={(n) => onChange({ min_soc_pct: n })} className={inputCls} />
          </Field>
          {v.id !== "guest" && <Optimization vehicle={v} snapshot={snapshot} efficiency={efficiency} supply={supply} onChange={onChange} />}
          <details className="space-y-3">
            <summary className="disclosure text-sm font-medium">{fi ? "Optimoinnin asetukset" : "Optimization settings"}</summary>
            <Field {...t.fields.vehiclePlanningPower}>
              <NumberField min={0} max={25} value={v.planning_power_kw ?? 0}
                onChange={(n) => onChange({ planning_power_kw: n })} className={inputCls} />
            </Field>
            {v.id !== "guest" && (
              <label data-field={t.fields.learnMaximumCurrent.label} className="evcc-inset flex cursor-pointer items-start gap-3 rounded-xl p-3 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-emerald-500"
                  checked={v.learn_max_current ?? false}
                  onChange={(e) => onChange({ learn_max_current: e.target.checked })} />
                <span>
                  {t.fields.learnMaximumCurrent.label}
                  <span className="mt-1 block text-xs text-[var(--evcc-muted)]">
                    {fi
                      ? "Lataamo arvioi maksimitehon neljän mitatun vartin jälkeen. Virtarajat pysyvät ennallaan. Näet mittaushistorian etusivulla."
                      : "Lataamo estimates peak power after four qualifying quarters. Current limits stay the same. See the measurement history on the Home page."}
                  </span>
                  {v.learn_max_current && v.planning_power_kw > 0 && (
                    <span className="mt-1 block text-xs font-medium text-amber-700 dark:text-amber-300">
                      {fi ? "Mittauksia kerätään. Aseta suunnittelutehoksi 0, jotta suunnitelma käyttää opittua tehoa."
                        : "Measurements are being collected. Set planning power to 0 to use the learned estimate."}
                    </span>
                  )}
                </span>
              </label>
            )}
            {v.id !== "guest" && (
              <label data-field={t.fields.learnEfficiency.label} className="evcc-inset flex cursor-pointer items-start gap-3 rounded-xl p-3 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-emerald-500"
                  checked={v.adaptive_charging ?? false}
                  onChange={(e) => onChange({ adaptive_charging: e.target.checked })} />
                <span>
                  {t.fields.learnEfficiency.label}
                  <span className="mt-1 block text-xs text-[var(--evcc-muted)]">
                    {fi
                      ? "Lataussuunnitelma käyttää asetettua hyötysuhdetta, kunnes autolta on vähintään kolme latausta 90 päivän ajalta. Varauksen on noustava vähintään 10 prosenttiyksikköä."
                      : "Plans use the configured efficiency until this car has three qualifying sessions in 90 days. Battery level must rise by at least 10 percentage points per session."}
                  </span>
                </span>
              </label>
            )}
            {v.id !== "guest" && (
              <label data-field={t.fields.predictPower.label} className="evcc-inset flex cursor-pointer items-start gap-3 rounded-xl p-3 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-emerald-500"
                  checked={v.predict_charging_power ?? false}
                  onChange={(e) => onChange({
                    predict_charging_power: e.target.checked,
                  })} />
                <span>
                  {t.fields.predictPower.label}
                  <span className="mt-1 block text-xs text-[var(--evcc-muted)]">
                    {fi
                      ? "Arvioi latausaikaa auton akun varauksen ja mitatun lataustehon perusteella. Arvio ei vaikuta ajoitukseen."
                      : "Estimate charging time from battery level and measured power. This estimate does not affect scheduling."}
                  </span>
                </span>
              </label>
            )}
          </details>
          <Advanced>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field {...t.fields.vehicleDefaultMode}>
                <select value={v.default_mode ?? ""} className={inputCls}
                  onChange={(e) => onChange({ default_mode: (e.target.value || null) as ChargeMode | null })}>
                  <option value="">{t.settings.defaultModeKeep}</option>
                  {MODES.map((m) => <option key={m} value={m}>{t.modes[m]}</option>)}
                </select>
              </Field>
              <Field {...t.fields.vehicleMinCurrent}>
                <CurrentSelect value={v.min_current_a} from={6} to={16} onChange={(a) => onChange({ min_current_a: a })} />
              </Field>
              <Field {...t.fields.vehicleMaxCurrent}>
                <CurrentSelect value={v.max_current_a} from={6} to={32} onChange={(a) => onChange({ max_current_a: a })} />
              </Field>
            </div>
            <p className="self-end text-caption text-[var(--evcc-muted)]">{fi ? "Auton tunnus" : "Car ID"}: <code>{v.id}</code></p>
          </Advanced>
        </>
      )}
    </div>
  );
}

export function VehicleSection({ vehicles, patchVehicle, setVehicles, entities, snapshot, efficiency, supply }: LearningProps & {
  vehicles: VehicleProfile[];
  patchVehicle: (id: string, p: Partial<VehicleProfile>) => void;
  setVehicles: (v: VehicleProfile[]) => void;
  entities: HaEntityItem[];
}) {
  const { t, lang } = useI18n();
  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold">{t.settings.sections.vehicles.title}</h3>
        <p className="mt-0.5 text-xs text-slate-500">{t.settings.sections.vehicles.purpose}</p>
      </div>
      {vehicles.filter((v) => v.id !== "guest").map((v) => (
        <section key={v.id} className="evcc-card space-y-4 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold">
              <VehicleIcon icon={v.icon} className="h-4 w-4 text-emerald-500" />
              <span>{shownName(v.name, lang === "fi")}</span>
            </div>
            {vehicles.length > 1 && (
              <button type="button" aria-label={t.settings.deleteVehicle} className="text-rose-500 hover:text-rose-400"
                onClick={() => setVehicles(vehicles.filter((x) => x.id !== v.id))}>
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
          <VehicleFields vehicle={v} entities={entities} snapshot={snapshot} efficiency={efficiency} supply={supply} onChange={(p) => patchVehicle(v.id, p)} />
        </section>
      ))}
      <button type="button" onClick={() => setVehicles([...vehicles, newVehicle(t.settings.newVehicleName)])}
        className="evcc-card inline-flex w-full items-center justify-center gap-2 rounded-2xl py-3 text-xs font-semibold hover:border-emerald-500">
        <Plus className="h-4 w-4 text-emerald-500" />
        {t.settings.addVehicle}
      </button>
    </div>
  );
}
