import { useI18n } from "../../i18n/I18nContext";
import { EntityPicker } from "../EntityPicker";
import { NumberField } from "../NumberField";
import { Advanced, Card, CheckField, Field, inputCls } from "./Field";
import type { SectionProps } from "./useSettingsForm";
import type { AppSettings } from "../../types/api";

/** True when a real charger is driven (not demo, not shadow mode). */
export function realCharger(form: AppSettings): boolean {
  return form.charger.driver !== "mock" && !form.smart.shadow_mode;
}

/** ok: grid power sensor set; noMeter: missing. */
export function meterStatus(form: AppSettings): "ok" | "noMeter" {
  return form.home_assistant.grid_power_entity ? "ok" : "noMeter";
}

export function GridSection({ form, patch, entities, wizard }: SectionProps) {
  const { t } = useI18n();
  const ha = form.home_assistant;
  const status = meterStatus(form);
  const warn = "rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-600 dark:text-amber-400";

  return (
    <Card title={t.settings.sections.grid.title} purpose={t.settings.sections.grid.purpose}>
      <div className="space-y-2">
        <EntityPicker {...t.fields.gridPower} required value={ha.grid_power_entity} entities={entities}
          categories={["power"]} placeholder="sensor.shelly_3em_total_power"
          onChange={(v) => patch("home_assistant", { grid_power_entity: v })} />
        <CheckField {...t.fields.gridInverted} checked={ha.grid_power_inverted}
          onChange={(v) => patch("home_assistant", { grid_power_inverted: v })} />
      </div>
      {status === "noMeter" && realCharger(form) && <p role="alert" className={warn}>{t.setup.warnNoMeter}</p>}

      {!wizard && (
        <Advanced>
          <Field {...t.fields.failsafeCurrent}>
            <NumberField min={0} max={32} value={form.site.failsafe_current_a}
              onChange={(v) => patch("site", { failsafe_current_a: v })} className={inputCls} />
          </Field>
          <Field {...t.fields.nominalVoltage}>
            <NumberField min={110} max={260} value={form.site.nominal_voltage_v}
              onChange={(v) => patch("site", { nominal_voltage_v: v })} className={inputCls} />
          </Field>
          <Field {...t.fields.staleTimeout}>
            <NumberField min={10} max={600} value={form.control.stale_sensor_timeout_s}
              onChange={(v) => patch("control", { stale_sensor_timeout_s: v })} className={inputCls} />
          </Field>
          <Field {...t.fields.gridPowerUnit}>
            <select value={ha.grid_power_unit} className={inputCls}
              onChange={(e) => patch("home_assistant", { grid_power_unit: e.target.value as "W" | "kW" })}>
              <option value="W">W</option>
              <option value="kW">kW</option>
            </select>
          </Field>
        </Advanced>
      )}
    </Card>
  );
}
