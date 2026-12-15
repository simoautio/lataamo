import { useState } from "react";
import { useI18n } from "../../i18n/I18nContext";
import { EntityPicker } from "../EntityPicker";
import { NumberField } from "../NumberField";
import { Advanced, Card, CheckField, Field, inputCls } from "./Field";
import type { SectionProps } from "./useSettingsForm";
import type { AppSettings } from "../../types/api";

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const NORDPOOL_AREAS = [
  "FI",
  "SE1",
  "SE2",
  "SE3",
  "SE4",
  "NO1",
  "NO2",
  "NO3",
  "NO4",
  "NO5",
  "DK1",
  "DK2",
  "EE",
  "LV",
  "LT",
  "DE-LU",
  "NL",
  "BE",
  "FR",
  "AT",
  "PL",
];

function HourSelect({ value, onChange }: { value: number; onChange: (h: number) => void }) {
  return (
    <select value={value} className={inputCls} onChange={(e) => onChange(Number(e.target.value))}>
      {HOURS.map((h) => (
        <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
      ))}
    </select>
  );
}

export function PriceSection({ form, patch, entities, wizard }: SectionProps) {
  const { t } = useI18n();
  const tf = form.tariff;
  const [same, setSame] = useState(tf.grid_transfer_day_c === tf.grid_transfer_night_c);
  const directNordpool = (tf.price_source ?? "nordpool") === "nordpool";

  // undefined = price entity not in the loaded HA list; "" = entity has no unit.
  const detected = entities.find((e) => e.entity_id === form.home_assistant.price_entity)?.unit;

  return (
    <Card title={t.settings.sections.price.title} purpose={t.settings.sections.price.purpose}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field {...t.fields.priceSource}>
          <select
            value={tf.price_source ?? "nordpool"}
            className={inputCls}
            onChange={(e) =>
              patch("tariff", {
                price_source: e.target.value as AppSettings["tariff"]["price_source"],
              })
            }
          >
            <option value="nordpool">{t.settings.price.sourceNordpool}</option>
            <option value="home_assistant">{t.settings.price.sourceHa}</option>
          </select>
        </Field>
        {directNordpool ? (
          <Field {...t.fields.nordpoolArea}>
            <select
              value={tf.nordpool_area || "FI"}
              className={inputCls}
              onChange={(e) => patch("tariff", { nordpool_area: e.target.value })}
            >
              {NORDPOOL_AREAS.map((area) => (
                <option key={area} value={area}>
                  {area}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Field {...t.fields.priceUnit}>
            <select value={tf.ha_price_unit} className={inputCls}
              onChange={(e) => patch("tariff", { ha_price_unit: e.target.value as AppSettings["tariff"]["ha_price_unit"] })}>
              <option value="auto">
                {t.settings.price.unitAuto}
                {detected !== undefined && ` (${t.settings.price.unitDetected}: ${detected || t.settings.price.unitNone})`}
              </option>
              <option value="eur_kwh">EUR/kWh</option>
              <option value="eur_mwh">EUR/MWh</option>
              <option value="c_kwh">c/kWh</option>
            </select>
          </Field>
        )}
      </div>

      {!directNordpool && (
        <EntityPicker {...t.fields.priceSensor} required value={form.home_assistant.price_entity} entities={entities}
          categories={["price"]} placeholder="sensor.nordpool_kwh_fi_eur_3_10_0255"
          onChange={(v) => patch("home_assistant", { price_entity: v })} />
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field {...t.fields.vat}>
          <NumberField step="0.1" min={0} max={50} value={tf.vat_percent}
            onChange={(v) => patch("tariff", { vat_percent: v })} className={inputCls} />
        </Field>
      </div>

      {!directNordpool && (
        <CheckField {...t.fields.includesVat} checked={tf.ha_price_includes_vat}
          onChange={(v) => patch("tariff", { ha_price_includes_vat: v })} />
      )}

      <CheckField {...t.fields.sameDayNight} checked={same}
        onChange={(v) => {
          setSame(v);
          if (v) patch("tariff", { grid_transfer_night_c: tf.grid_transfer_day_c });
        }} />
      <div className="grid gap-4 sm:grid-cols-2">
        {same ? (
          <Field {...t.fields.transfer}>
            <NumberField step="0.01" min={0} value={tf.grid_transfer_day_c} className={inputCls}
              onChange={(v) => patch("tariff", { grid_transfer_day_c: v, grid_transfer_night_c: v })} />
          </Field>
        ) : (
          <>
            <Field {...t.fields.dayTransfer}>
              <NumberField step="0.01" min={0} value={tf.grid_transfer_day_c} className={inputCls}
                onChange={(v) => patch("tariff", { grid_transfer_day_c: v })} />
            </Field>
            <Field {...t.fields.nightTransfer}>
              <NumberField step="0.01" min={0} value={tf.grid_transfer_night_c} className={inputCls}
                onChange={(v) => patch("tariff", { grid_transfer_night_c: v })} />
            </Field>
            <Field {...t.fields.nightStart}>
              <HourSelect value={tf.night_start_hour} onChange={(h) => patch("tariff", { night_start_hour: h })} />
            </Field>
            <Field {...t.fields.nightEnd}>
              <HourSelect value={tf.night_end_hour} onChange={(h) => patch("tariff", { night_end_hour: h })} />
            </Field>
          </>
        )}
        <Field {...t.fields.electricityTax}>
          <NumberField step="0.01" min={0} value={tf.electricity_tax_c} className={inputCls}
            onChange={(v) => patch("tariff", { electricity_tax_c: v })} />
        </Field>
        <Field {...t.fields.supplierMargin}>
          <NumberField step="0.01" min={0} value={tf.supplier_margin_c} className={inputCls}
            onChange={(v) => patch("tariff", { supplier_margin_c: v })} />
        </Field>
      </div>

      {!wizard && (
        <Advanced>
          <Field {...t.fields.fallbackNightPrice}>
            <NumberField step="0.1" min={-50} max={500} value={tf.fallback_night_price_c} className={inputCls}
              onChange={(v) => patch("tariff", { fallback_night_price_c: v })} />
          </Field>
          <Field {...t.fields.currency}>
            <input value={tf.currency} className={inputCls}
              onChange={(e) => patch("tariff", { currency: e.target.value })} />
          </Field>
          <EntityPicker {...t.fields.co2Sensor} value={form.home_assistant.co2_entity} entities={entities}
            categories={["co2"]} placeholder="sensor.electricity_maps_co2_intensity"
            onChange={(v) => patch("home_assistant", { co2_entity: v })} />
        </Advanced>
      )}
    </Card>
  );
}
