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

/** ok: L1-L3 all set; noPhases: grid sensor only; noMeter: neither (1-2 phases count as missing). */
export function meterStatus(form: AppSettings): "ok" | "noPhases" | "noMeter" {
  const h = form.home_assistant;
  if (h.phase_l1_current_entity && h.phase_l2_current_entity && h.phase_l3_current_entity) return "ok";
  return h.grid_power_entity ? "noPhases" : "noMeter";
}

const PHASES = ["phase_l1_current_entity", "phase_l2_current_entity", "phase_l3_current_entity"] as const;

export function FuseSection({ form, patch, entities, wizard }: SectionProps) {
  const { t } = useI18n();
  const ha = form.home_assistant;
  const status = meterStatus(form);
  const warn = "rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-600 dark:text-amber-400";

  return (
    <Card title={t.settings.sections.fuse.title} purpose={t.settings.sections.fuse.purpose}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field {...t.fields.mainFuse}>
          <NumberField min={10} max={100} value={form.site.main_fuse_a}
            onChange={(v) => patch("site", { main_fuse_a: v })} className={inputCls} />
        </Field>
      </div>
      <div className="space-y-2">
        <EntityPicker {...t.fields.gridPower} required value={ha.grid_power_entity} entities={entities}
          categories={["power", "sensor"]} placeholder="sensor.shelly_3em_total_power"
          onChange={(v) => patch("home_assistant", { grid_power_entity: v })} />
        <CheckField {...t.fields.gridInverted} checked={ha.grid_power_inverted}
          onChange={(v) => patch("home_assistant", { grid_power_inverted: v })} />
      </div>
      <div>
        <div className="mb-1 text-xs text-slate-500">{t.fields.phaseCurrents.label}</div>
        <div className="grid gap-4 sm:grid-cols-3">
          {PHASES.map((field, i) => (
            <EntityPicker key={field} label={`L${i + 1}`} value={ha[field]} entities={entities}
              categories={["current", "sensor"]} placeholder={`sensor.meter_current_l${i + 1}`}
              onChange={(v) => patch("home_assistant", { [field]: v })} />
          ))}
        </div>
        <p className="mt-1 text-caption text-slate-500">{t.fields.phaseCurrents.help}</p>
      </div>

      {status === "noPhases" && <p role="alert" className={warn}>{t.setup.warnNoPhases}</p>}
      {status === "noMeter" && realCharger(form) && <p role="alert" className={warn}>{t.setup.warnNoMeter}</p>}

      {!wizard && (
        <Advanced>
          <Field {...t.fields.safetyMargin}>
            <NumberField step="0.01" min={0.7} max={1} value={form.site.fuse_safety_margin}
              onChange={(v) => patch("site", { fuse_safety_margin: v })} className={inputCls} />
          </Field>
          <Field {...t.fields.failsafeCurrent}>
            <NumberField min={0} max={32} value={form.site.failsafe_current_a}
              onChange={(v) => patch("site", { failsafe_current_a: v })} className={inputCls} />
          </Field>
          <Field {...t.fields.fuseRecovery}>
            <NumberField min={5} max={300} value={form.control.fuse_recovery_delay_s}
              onChange={(v) => patch("control", { fuse_recovery_delay_s: v })} className={inputCls} />
          </Field>
          <Field {...t.fields.sitePhases}>
            <NumberField min={1} max={3} value={form.site.site_phases}
              onChange={(v) => patch("site", { site_phases: v })} className={inputCls} />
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
