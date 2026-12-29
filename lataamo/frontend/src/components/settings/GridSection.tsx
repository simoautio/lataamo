import { useI18n } from "../../i18n/I18nContext";
import { gridPairHint, hasGridMeter } from "../../gridMeter";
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
  return hasGridMeter(form.home_assistant) ? "ok" : "noMeter";
}

export function GridSection({ form, patch, entities, wizard }: SectionProps) {
  const { t, lang } = useI18n();
  const fi = lang === "fi";
  const ha = form.home_assistant;
  const split = ha.grid_meter_mode === "split";
  const status = meterStatus(form);
  const warn = "rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-600 dark:text-amber-400";

  return (
    <Card plain={wizard} title={t.settings.sections.grid.title} purpose={t.settings.sections.grid.purpose}>
      <div className="space-y-2">
        <Field label={fi ? "Mittarin anturit" : "Meter sensors"}>
          <select className={inputCls} value={ha.grid_meter_mode ?? "net"}
            onChange={(e) => patch("home_assistant", { grid_meter_mode: e.target.value === "split" ? "split" : "net" })}>
            <option value="net">{fi ? "Yksi anturi – nettoteho" : "One sensor – net power"}</option>
            <option value="split">{fi ? "Kaksi anturia – osto ja myynti" : "Two sensors – import and export"}</option>
          </select>
        </Field>
        {split ? (
          <div className="space-y-3">
            <p className="text-xs text-[var(--evcc-muted)]">
              {fi ? "Valitse hetkelliset tehot (W tai kW). Molempien arvojen tulee olla vähintään nolla."
                : "Choose live power readings in W or kW. Both values should be zero or positive."}
            </p>
            <EntityPicker label={fi ? "Teho verkosta" : "Power from grid"} required
              value={ha.grid_import_entity} entities={entities} categories={["power"]}
              placeholder="sensor.grid_import_power"
              onChange={(v) => patch("home_assistant", { grid_import_entity: v })} />
            <EntityPicker label={fi ? "Teho verkkoon" : "Power to grid"} required
              value={ha.grid_export_entity} entities={entities} categories={["power"]}
              placeholder="sensor.grid_export_power"
              onChange={(v) => patch("home_assistant", { grid_export_entity: v })} />
            {status === "noMeter" && <p className={warn}>{gridPairHint(fi)}</p>}
          </div>
        ) : (
          <>
            <EntityPicker {...t.fields.gridPower} value={ha.grid_power_entity} entities={entities}
              categories={["power"]} placeholder="sensor.shelly_3em_total_power"
              onChange={(v) => patch("home_assistant", { grid_power_entity: v })} />
            <CheckField {...t.fields.gridInverted} checked={ha.grid_power_inverted}
              onChange={(v) => patch("home_assistant", { grid_power_inverted: v })} />
          </>
        )}
      </div>
      {!split && status === "noMeter" && realCharger(form) && <p role="alert" className={warn}>{t.setup.warnNoMeter}</p>}

      {!wizard && form.charger.driver === "ocpp" && (
        <details className="space-y-3 border-t border-[var(--evcc-border)] pt-3">
          <summary className="cursor-pointer text-sm font-semibold">
            {fi ? "Kuormanhallinta ja Power Boost" : "Load management and Power Boost"}
          </summary>
          <p className="text-xs text-[var(--evcc-muted)]">
            {fi ? "Lataamo lukee laturin tilan suoraan OCPP-yhteydestä. Voit lisäksi arvioida kuormanhallinnan vaikutusta kolmivaihelataukseen talon päämittarin avulla. Valitse L1–L3-virrat (A tai mA), jotka sisältävät auton kulutuksen."
              : "Lataamo reads the charger status directly over OCPP. To help explain three-phase charging limits, select the house meter’s L1–L3 currents in A or mA, including the car."}
          </p>
          {([1, 2, 3] as const).map(n => {
            const field = `phase_l${n}_current_entity` as const;
            return <EntityPicker key={n} label={`L${n} · ${fi ? "Verkkovirta" : "Grid current"}`}
              value={ha[field] ?? ""} entities={entities} categories={["current"]}
              placeholder={`sensor.grid_current_l${n}`} required={ha.grid_phase_limit_a > 0}
              onChange={v => patch("home_assistant", { [field]: v })} />;
          })}
          <Field label={fi ? "Kuormanhallinnan vaihekohtainen raja (A)" : "Load management limit per phase (A)"}
            help={fi ? "Kopioi kuormanhallinnan nykyinen raja. Tämä asetus vaikuttaa vain seurantaan. Arvo 0 poistaa vaihevertailun käytöstä."
              : "Copy the existing limit from the load manager for monitoring only. Set to 0 to disable phase comparison."}>
            <NumberField min={0} max={1000} value={ha.grid_phase_limit_a ?? 0}
              onChange={v => patch("home_assistant", { grid_phase_limit_a: v })} className={inputCls} />
          </Field>
        </details>
      )}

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
