import { Plus, Trash2 } from "lucide-react";
import { useI18n } from "../../i18n/I18nContext";
import { EntityPicker } from "../EntityPicker";
import { NumberField } from "../NumberField";
import { VEHICLE_ICONS, VehicleIcon } from "../VehicleIcon";
import { Advanced, Field, inputCls } from "./Field";
import type { ChargeMode, HaEntityItem, VehicleProfile } from "../../types/api";

const MODES: ChargeMode[] = ["off", "pv", "min_pv", "smart", "now"];
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

export function newVehicle(name: string): VehicleProfile {
  return {
    id: `ev-${Date.now()}`,
    name,
    icon: "car",
    capacity_kwh: 64,
    soc_entity: "",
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

export function VehicleFields({ vehicle: v, onChange, entities, wizard }: {
  vehicle: VehicleProfile;
  onChange: (p: Partial<VehicleProfile>) => void;
  entities: HaEntityItem[];
  wizard?: boolean;
}) {
  const { t, lang } = useI18n();
  const fi = lang === "fi";
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-4">
        <Field {...t.fields.vehicleName}>
          <input value={v.name} onChange={(e) => onChange({ name: e.target.value })} className={inputCls} />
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
      <EntityPicker {...t.fields.vehicleSoc} value={v.soc_entity} onChange={(e) => onChange({ soc_entity: e })}
        entities={entities} categories={["battery_soc"]} placeholder="sensor.ev_battery_level" />
      {!wizard && (
        <>
          <Field {...t.fields.vehicleMinSoc}>
            <NumberField min={0} max={80} value={v.min_soc_pct}
              onChange={(n) => onChange({ min_soc_pct: n })} className={inputCls} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <EntityPicker {...t.fields.vehicleRange} value={v.range_entity} onChange={(e) => onChange({ range_entity: e })}
              entities={entities} categories={["distance"]} placeholder="sensor.ev_range" />
            <EntityPicker {...t.fields.vehicleOdometer} value={v.odometer_entity} onChange={(e) => onChange({ odometer_entity: e })}
              entities={entities} categories={["distance"]} placeholder="sensor.ev_odometer" />
          </div>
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
          </Advanced>
        </>
      )}
    </div>
  );
}

export function VehicleSection({ vehicles, patchVehicle, setVehicles, entities }: {
  vehicles: VehicleProfile[];
  patchVehicle: (id: string, p: Partial<VehicleProfile>) => void;
  setVehicles: (v: VehicleProfile[]) => void;
  entities: HaEntityItem[];
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold">{t.settings.sections.vehicles.title}</h3>
        <p className="mt-0.5 text-xs text-slate-500">{t.settings.sections.vehicles.purpose}</p>
      </div>
      {vehicles.map((v) => (
        <section key={v.id} className="evcc-card space-y-4 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold">
              <VehicleIcon icon={v.icon} className="h-4 w-4 text-emerald-500" />
              <span>{v.name}</span>
              <span className="font-mono text-caption text-slate-500">({v.id})</span>
            </div>
            {vehicles.length > 1 && v.id !== "guest" && (
              <button type="button" aria-label={t.settings.deleteVehicle} className="text-rose-500 hover:text-rose-400"
                onClick={() => setVehicles(vehicles.filter((x) => x.id !== v.id))}>
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
          <VehicleFields vehicle={v} entities={entities} onChange={(p) => patchVehicle(v.id, p)} />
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
