import { useI18n } from "../../i18n/I18nContext";
import { EntityPicker } from "../EntityPicker";
import { NumberField } from "../NumberField";
import { Advanced, Card, CheckField, Field, inputCls } from "./Field";
import type { SectionProps } from "./useSettingsForm";
import type { AppSettings } from "../../types/api";

export function SolarSection({ form, patch, entities, wizard }: SectionProps) {
  const { t } = useI18n();
  const ha = form.home_assistant;
  const tf = form.tariff;
  const spot = tf.feedin_mode === "spot";

  return (
    <Card title={t.settings.sections.solar.title} purpose={t.settings.sections.solar.purpose}>
      <div className="grid gap-4 sm:grid-cols-2">
        <EntityPicker {...t.fields.solarPower} value={ha.solar_power_entity} entities={entities}
          categories={["power", "sensor"]} placeholder="sensor.inverter_active_power"
          onChange={(v) => patch("home_assistant", { solar_power_entity: v })} />
        <span />
        <EntityPicker {...t.fields.forecastToday} value={ha.solar_forecast_entity} entities={entities}
          categories={["solar_forecast", "sensor"]} placeholder="sensor.solcast_pv_forecast_forecast_today"
          onChange={(v) => patch("home_assistant", { solar_forecast_entity: v })} />
        <EntityPicker {...t.fields.forecastTomorrow} value={ha.solar_forecast_tomorrow_entity} entities={entities}
          categories={["solar_forecast", "sensor"]} placeholder="sensor.solcast_pv_forecast_forecast_tomorrow"
          onChange={(v) => patch("home_assistant", { solar_forecast_tomorrow_entity: v })} />
        <Field {...t.fields.feedinMode}>
          <select value={tf.feedin_mode} className={inputCls}
            onChange={(e) => patch("tariff", { feedin_mode: e.target.value as "fixed" | "spot" })}>
            <option value="spot">{t.settings.solar.feedinSpot}</option>
            <option value="fixed">{t.settings.solar.feedinFixed}</option>
          </select>
        </Field>
        <Field {...(spot ? t.fields.feedinDeduction : t.fields.feedinFixed)}>
          <NumberField step="0.05" min={spot ? undefined : -50} max={spot ? undefined : 100}
            value={spot ? tf.feedin_deduction_c : tf.feedin_fixed_c} className={inputCls}
            onChange={(v) => patch("tariff", spot ? { feedin_deduction_c: v } : { feedin_fixed_c: v })} />
        </Field>
      </div>
      {!wizard && (
        <>
          <CheckField {...t.fields.absorbNegative} checked={tf.smart_feedin_negative_price}
            onChange={(v) => patch("tariff", { smart_feedin_negative_price: v })} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field {...t.fields.forecastConfidence}>
              <NumberField step="0.05" min={0.1} max={1} value={form.smart.solar_forecast_confidence}
                onChange={(v) => patch("smart", { solar_forecast_confidence: v })} className={inputCls} />
            </Field>
            <Field {...t.fields.baseload}>
              <NumberField step="50" min={0} max={15000} value={form.smart.expected_house_baseload_w}
                onChange={(v) => patch("smart", { expected_house_baseload_w: v })} className={inputCls} />
            </Field>
            <Field {...t.fields.enableDelay}>
              <NumberField min={0} max={600} value={form.control.enable_delay_s}
                onChange={(v) => patch("control", { enable_delay_s: v })} className={inputCls} />
            </Field>
            <Field {...t.fields.disableDelay}>
              <NumberField min={0} max={900} value={form.control.disable_delay_s}
                onChange={(v) => patch("control", { disable_delay_s: v })} className={inputCls} />
            </Field>
          </div>
          <Advanced>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field {...t.fields.residualGrid}>
                <NumberField min={-5000} max={5000} value={form.control.residual_grid_w}
                  onChange={(v) => patch("control", { residual_grid_w: v })} className={inputCls} />
              </Field>
              <Field {...t.fields.solarPowerUnit}>
                <select value={ha.solar_power_unit} className={inputCls}
                  onChange={(e) => patch("home_assistant", { solar_power_unit: e.target.value as AppSettings["home_assistant"]["solar_power_unit"] })}>
                  <option value="W">W</option>
                  <option value="kW">kW</option>
                </select>
              </Field>
            </div>
          </Advanced>
        </>
      )}
    </Card>
  );
}

export function BatterySection({ form, patch, entities }: SectionProps) {
  const { t } = useI18n();
  const b = form.battery;

  return (
    <Card title={t.settings.sections.battery.title} purpose={t.settings.sections.battery.purpose}>
      <CheckField {...t.fields.batteryEnabled} checked={b.enabled}
        onChange={(v) => patch("battery", { enabled: v })} />
      {b.enabled && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <EntityPicker {...t.fields.batteryPower} value={b.power_entity} entities={entities}
              categories={["power", "sensor"]} placeholder="sensor.battery_power"
              onChange={(v) => patch("battery", { power_entity: v })} />
            <CheckField {...t.fields.batteryInverted} checked={b.power_inverted}
              onChange={(v) => patch("battery", { power_inverted: v })} />
            <EntityPicker {...t.fields.batterySoc} value={b.soc_entity} entities={entities}
              categories={["battery_soc", "sensor"]} placeholder="sensor.battery_soc"
              onChange={(v) => patch("battery", { soc_entity: v })} />
            <Field {...t.fields.batteryCapacity}>
              <NumberField min={1} max={200} value={b.capacity_kwh}
                onChange={(v) => patch("battery", { capacity_kwh: v })} className={inputCls} />
            </Field>
            <EntityPicker {...t.fields.batteryLock} value={b.discharge_lock_entity} entities={entities}
              categories={["switch"]} placeholder="switch.inverter_discharge_lock"
              onChange={(v) => patch("battery", { discharge_lock_entity: v })} />
          </div>
          <p className="text-caption text-slate-500">{t.settings.batteryPrioritiesNote}</p>
        </>
      )}
    </Card>
  );
}
