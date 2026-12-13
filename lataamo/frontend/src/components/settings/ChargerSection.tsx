import { useI18n } from "../../i18n/I18nContext";
import { EntityPicker } from "../EntityPicker";
import { NumberField } from "../NumberField";
import { Advanced, Card, Field, inputCls } from "./Field";
import { OcppConnect, OcppSettings } from "./OcppSettings";
import type { SectionProps } from "./useSettingsForm";
import type { AppSettings, LiveSnapshot } from "../../types/api";

export type DriverChoice = "ocpp" | "ha_entity" | "shadow" | "mock";

export function driverChoice(form: AppSettings): DriverChoice {
  return form.smart.shadow_mode ? "shadow" : form.charger.driver;
}

const CHOICES: { id: DriverChoice; key: "driverOcpp" | "driverHa" | "driverShadow" | "driverMock" }[] = [
  { id: "ocpp", key: "driverOcpp" },
  { id: "ha_entity", key: "driverHa" },
  { id: "shadow", key: "driverShadow" },
  { id: "mock", key: "driverMock" },
];

export function ChargerSection({
  form, patch, entities, wizard, snapshot, lanHost, timeZone, onIdBlur,
}: SectionProps & {
  snapshot: LiveSnapshot | null;
  lanHost: string | null;
  timeZone?: string;
  onIdBlur?: () => void;
}) {
  const { t } = useI18n();
  const choice = driverChoice(form);
  const c = form.charger;
  const setChoice = (id: DriverChoice) => {
    patch("charger", { driver: id === "shadow" ? "ha_entity" : id });
    patch("smart", { shadow_mode: id === "shadow" });
  };
  const onCharger = (p: Partial<AppSettings["charger"]>) => patch("charger", p);

  return (
    <div className="space-y-5">
      <Card title={t.settings.sections.charger.title} purpose={t.settings.sections.charger.purpose}>
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{t.fields.driverQuestion}</legend>
          {CHOICES.map(({ id, key }) => (
            <label key={id} className="flex items-start gap-3 text-sm">
              <input type="radio" name="charger-driver" className="mt-1 h-4 w-4 accent-emerald-500"
                checked={choice === id} onChange={() => setChoice(id)} />
              <span>
                {t.fields[key].label}
                <span className="block text-caption text-slate-500">{t.fields[key].help}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field {...t.fields.minCurrent}>
            <NumberField min={6} max={16} value={c.min_current_a}
              onChange={(v) => patch("charger", { min_current_a: v })} className={inputCls} />
          </Field>
          <Field {...t.fields.maxCurrent}>
            <NumberField min={6} max={32} value={c.max_current_a}
              onChange={(v) => patch("charger", { max_current_a: v })} className={inputCls} />
          </Field>
          <Field {...t.fields.phases}>
            <select value={c.default_phases} className={inputCls}
              onChange={(e) => patch("charger", { default_phases: Number(e.target.value) })}>
              <option value={3}>{t.settings.charger.phases3}</option>
              <option value={1}>{t.settings.charger.phases1}</option>
            </select>
          </Field>
        </div>
        {!wizard && (
          <Advanced>
            <Field {...t.fields.efficiency}>
              <NumberField min={0.7} max={1} value={form.smart.charging_efficiency}
                onChange={(v) => patch("smart", { charging_efficiency: v })} className={inputCls} />
            </Field>
          </Advanced>
        )}
      </Card>

      {choice === "ocpp" && (wizard ? (
        <Card title={t.settings.charger.ocppTitle}>
          <OcppConnect charger={c} diag={snapshot?.ocpp_diagnostics} lanHost={lanHost}
            onChange={onCharger} onIdBlur={onIdBlur} />
        </Card>
      ) : (
        <OcppSettings snapshot={snapshot} charger={c} shadowMode={form.smart.shadow_mode}
          onChange={onCharger} timeZone={timeZone} lanHost={lanHost} />
      ))}

      {c.driver === "ha_entity" && (
        <Card title={t.fields.driverHa.label}>
          <div className="grid gap-4 sm:grid-cols-2">
            <EntityPicker {...t.fields.haSwitch} value={c.ha_switch_entity} entities={entities}
              categories={["switch", "input_boolean"]} onChange={(v) => patch("charger", { ha_switch_entity: v })} />
            <EntityPicker {...t.fields.haCurrent} value={c.ha_current_entity} entities={entities}
              categories={["number", "input_number"]} onChange={(v) => patch("charger", { ha_current_entity: v })} />
            <EntityPicker {...t.fields.haPower} value={c.ha_power_entity} entities={entities}
              categories={["power", "sensor"]} onChange={(v) => patch("charger", { ha_power_entity: v })} />
            <EntityPicker {...t.fields.haEnergy} value={c.ha_energy_entity} entities={entities}
              categories={["sensor"]} onChange={(v) => patch("charger", { ha_energy_entity: v })} />
            <EntityPicker {...t.fields.haStatus} value={c.ha_status_entity} entities={entities}
              categories={["sensor"]} onChange={(v) => patch("charger", { ha_status_entity: v })} />
          </div>
        </Card>
      )}
    </div>
  );
}
