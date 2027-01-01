import { shownName } from "../../i18n/format";
import { useI18n } from "../../i18n/I18nContext";
import { EntityPicker } from "../EntityPicker";
import { NumberField } from "../NumberField";
import { Advanced, Card, Field, inputCls } from "./Field";
import { chargerIssue, isSelector } from "./chargerSetup";
import { OcppConnect, OcppSettings } from "./OcppSettings";
import { RfidTags } from "./RfidTags";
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
  form, patch, entities, wizard, snapshot, lanHost, timeZone,
}: SectionProps & {
  snapshot: LiveSnapshot | null;
  lanHost: string | null;
  timeZone?: string;
}) {
  const { t, lang } = useI18n();
  const fi = lang === "fi";
  const choice = driverChoice(form);
  const issue = wizard && chargerIssue(form, entities);
  const c = form.charger;
  const options = entities.find(e => e.entity_id === c.ha_switch_entity)?.options;
  const setChoice = (id: DriverChoice) => {
    patch("charger", { driver: id === "shadow" ? "ha_entity" : id });
    patch("smart", { shadow_mode: id === "shadow" });
  };
  const onCharger = (p: Partial<AppSettings["charger"]>) => patch("charger", p);

  return (
    <div className="space-y-5">
      <Card plain={wizard} title={t.settings.sections.charger.title} purpose={t.settings.sections.charger.purpose}>
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{t.fields.driverQuestion}</legend>
          {CHOICES.map(({ id, key }) => (
            <label key={id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${
              choice === id ? "border-emerald-500/60 bg-emerald-500/10" : "border-[var(--evcc-border)]"
            }`}>
              <input type="radio" name="charger-driver" className="mt-1 h-4 w-4 shrink-0 accent-emerald-500"
                checked={choice === id} onChange={() => setChoice(id)} />
              <span>
                {t.fields[key].label}
                <span className="mt-0.5 block text-caption text-[var(--evcc-muted)]">{t.fields[key].help}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {wizard && choice !== "mock" && <Field {...t.fields.loadpointName}>
          <input value={shownName(form.site.loadpoint_name, fi)} className={inputCls}
            onChange={(e) => patch("site", { loadpoint_name: e.target.value })} />
        </Field>}
        {(!wizard || choice !== "mock") && <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Field {...t.fields.minCurrent}>
            <NumberField min={6} max={16} value={c.min_current_a}
              onChange={(v) => patch("charger", { min_current_a: v })} className={inputCls} />
          </Field>
          <Field {...t.fields.maxCurrent}>
            <NumberField min={6} max={32} value={c.max_current_a}
              onChange={(v) => patch("charger", { max_current_a: v })} className={inputCls} />
          </Field>
          <div className="max-sm:col-span-2"><Field {...t.fields.phases}>
            <select value={c.default_phases} className={inputCls}
              onChange={(e) => patch("charger", { default_phases: Number(e.target.value) })}>
              <option value={3}>{t.settings.charger.phases3}</option>
              <option value={1}>{t.settings.charger.phases1}</option>
            </select>
          </Field></div>
        </div>}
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
            onChange={onCharger} />
        </Card>
      ) : (
        <OcppSettings snapshot={snapshot} charger={c} shadowMode={form.smart.shadow_mode}
          onChange={onCharger} timeZone={timeZone} lanHost={lanHost} />
      ))}

      {c.driver === "ha_entity" && (
        <Card title={choice === "shadow" ? t.fields.driverShadow.label : t.fields.driverHa.label}>
          <div className="grid gap-4 sm:grid-cols-2">
            {choice !== "shadow" && <>
              <EntityPicker {...t.fields.haSwitch} required value={c.ha_switch_entity} entities={entities}
                categories={["switch", "input_boolean", "select", "input_select"]}
                onChange={(v) => {
                  if (v !== c.ha_switch_entity) onCharger({
                    ha_switch_entity: v, ha_switch_inverted: isSelector(v) ? false : undefined, ha_enable_option: "", ha_pause_option: "",
                  });
                }} />
              <EntityPicker {...t.fields.haCurrent} required value={c.ha_current_entity} entities={entities}
                categories={["number", "input_number"]} onChange={(v) => patch("charger", { ha_current_entity: v })} />
              {isSelector(c.ha_switch_entity) ? <>
                {(["ha_enable_option", "ha_pause_option"] as const).map(key => (
                  <Field key={key} required {...(key === "ha_enable_option" ? t.fields.haEnable : t.fields.haPause)}>
                    {options ? (
                      <select className={inputCls} value={c[key]} onChange={e => onCharger({ [key]: e.target.value })}>
                        <option value="">—</option>
                        {options.map(value => <option key={value} value={value}>{value}</option>)}
                      </select>
                    ) : (
                      <input className={inputCls} value={c[key]} maxLength={255}
                        onChange={e => onCharger({ [key]: e.target.value })} />
                    )}
                  </Field>
                ))}
              </> : c.ha_switch_entity && (
                <Field required {...t.fields.haDirection}>
                  <select className={inputCls} value={c.ha_switch_inverted == null ? "" : c.ha_switch_inverted ? "pause" : "enable"}
                    onChange={e => onCharger({ ha_switch_inverted: e.target.value === "pause" })}>
                    <option value="" disabled>—</option>
                    <option value="enable">{t.fields.haOnAllows}</option>
                    <option value="pause">{t.fields.haOnPauses}</option>
                  </select>
                </Field>
              )}
            </>}
            <EntityPicker {...t.fields.haPower} value={c.ha_power_entity} entities={entities}
              categories={["power"]} onChange={(v) => patch("charger", { ha_power_entity: v })} />
            <EntityPicker {...t.fields.haEnergy} value={c.ha_energy_entity} entities={entities}
              categories={["energy"]} onChange={(v) => patch("charger", { ha_energy_entity: v })} />
            <EntityPicker {...t.fields.haStatus} value={c.ha_status_entity} entities={entities}
              categories={["status", "binary_sensor"]} onChange={(v) => patch("charger", { ha_status_entity: v })} />
          </div>
          {!c.ha_status_entity && <p className="text-xs text-amber-700 dark:text-amber-300">{t.setup.noStatus}</p>}
        </Card>
      )}
      {issue && <p role="alert" className="rounded-xl bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
        {t.setup.reasons[issue]}
      </p>}
      {!wizard && choice !== "shadow" && <RfidTags snapshot={snapshot} timeZone={timeZone} />}
    </div>
  );
}
