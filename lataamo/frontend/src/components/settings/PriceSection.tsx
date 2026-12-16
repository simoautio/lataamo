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
        <option key={h} value={h}>
          {String(h).padStart(2, "0")}:00
        </option>
      ))}
    </select>
  );
}

export function PriceSection({ form, patch, entities, wizard }: SectionProps) {
  const { t, lang } = useI18n();
  const fi = lang === "fi";
  const unit = fi ? "snt/kWh" : "c/kWh";
  const tf = form.tariff;
  const source = tf.price_source ?? "nordpool";
  const isNordpool = source === "nordpool";
  const isFixed = source === "fixed";
  const isHa = source === "home_assistant";

  const [sameTransfer, setSameTransfer] = useState(
    tf.grid_transfer_day_c === tf.grid_transfer_night_c,
  );
  const [sameFixed, setSameFixed] = useState(
    (tf.fixed_price_day_c ?? 8) === (tf.fixed_price_night_c ?? 8),
  );

  // undefined = price entity not in the loaded HA list; "" = entity has no unit.
  const detected = entities.find((e) => e.entity_id === form.home_assistant.price_entity)?.unit;
  const spotSell = tf.feedin_mode === "spot";
  const needsNightHours = !sameTransfer || (isFixed && !sameFixed);

  const vatFactor = 1 + tf.vat_percent / 100;
  const sampleSpotExVat = 5.0;
  const fixedDayVat =
    (tf.fixed_price_day_c ?? 8) * (tf.fixed_price_includes_vat === false ? vatFactor : 1);
  const fixedNightVat =
    (tf.fixed_price_night_c ?? 8) * (tf.fixed_price_includes_vat === false ? vatFactor : 1);

  const sampleBuyDay = isFixed
    ? fixedDayVat + tf.grid_transfer_day_c + tf.electricity_tax_c
    : sampleSpotExVat * vatFactor +
      tf.supplier_margin_c +
      tf.grid_transfer_day_c +
      tf.electricity_tax_c;
  const sampleBuyNight = isFixed
    ? fixedNightVat + tf.grid_transfer_night_c + tf.electricity_tax_c
    : sampleSpotExVat * vatFactor +
      tf.supplier_margin_c +
      tf.grid_transfer_night_c +
      tf.electricity_tax_c;
  const sampleSell = spotSell
    ? sampleSpotExVat - tf.feedin_deduction_c
    : tf.feedin_fixed_c;

  const contractChoices: {
    id: AppSettings["tariff"]["price_source"];
    title: string;
    sub: string;
  }[] = [
    {
      id: "nordpool",
      title: t.settings.price.sourceNordpool,
      sub: t.settings.price.sourceNordpoolSub,
    },
    {
      id: "fixed",
      title: t.settings.price.sourceFixed,
      sub: t.settings.price.sourceFixedSub,
    },
    {
      id: "home_assistant",
      title: t.settings.price.sourceHa,
      sub: t.settings.price.sourceHaSub,
    },
  ];

  return (
    <div className="space-y-5">
      {/* 1. Contract type, VAT & buying margin */}
      <Card title={t.settings.sections.price.title} purpose={t.settings.sections.price.purpose}>
        <Field {...t.fields.priceSource}>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup">
            {contractChoices.map((opt) => {
              const active = source === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => patch("tariff", { price_source: opt.id })}
                  className={`rounded-xl border px-3.5 py-2.5 text-left transition ${
                    active
                      ? "border-emerald-500/60 bg-emerald-500/12 text-[var(--evcc-text)] ring-1 ring-emerald-500/30"
                      : "border-[var(--evcc-border)] bg-[var(--evcc-surface-alt)]/50 text-[var(--evcc-muted)] hover:border-emerald-500/35 hover:text-[var(--evcc-text)]"
                  }`}
                >
                  <div className="text-xs font-semibold">{opt.title}</div>
                  <div className="mt-0.5 text-caption opacity-80">{opt.sub}</div>
                </button>
              );
            })}
          </div>
        </Field>

        {isNordpool && (
          <div className="grid gap-4 sm:grid-cols-3">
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
            <Field {...t.fields.vat}>
              <NumberField
                step="0.1"
                min={0}
                max={50}
                value={tf.vat_percent}
                onChange={(v) => patch("tariff", { vat_percent: v })}
                className={inputCls}
              />
            </Field>
            <Field {...t.fields.supplierMargin}>
              <NumberField
                step="0.01"
                min={0}
                value={tf.supplier_margin_c}
                onChange={(v) => patch("tariff", { supplier_margin_c: v })}
                className={inputCls}
              />
            </Field>
          </div>
        )}

        {isFixed && (
          <>
            <CheckField
              {...t.fields.fixedSameDayNight}
              checked={sameFixed}
              onChange={(v) => {
                setSameFixed(v);
                if (v) patch("tariff", { fixed_price_night_c: tf.fixed_price_day_c });
              }}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              {sameFixed ? (
                <Field {...t.fields.fixedPrice}>
                  <NumberField
                    step="0.01"
                    min={-50}
                    max={500}
                    value={tf.fixed_price_day_c ?? 8}
                    className={inputCls}
                    onChange={(v) =>
                      patch("tariff", { fixed_price_day_c: v, fixed_price_night_c: v })
                    }
                  />
                </Field>
              ) : (
                <>
                  <Field {...t.fields.fixedDayPrice}>
                    <NumberField
                      step="0.01"
                      min={-50}
                      max={500}
                      value={tf.fixed_price_day_c ?? 8}
                      className={inputCls}
                      onChange={(v) => patch("tariff", { fixed_price_day_c: v })}
                    />
                  </Field>
                  <Field {...t.fields.fixedNightPrice}>
                    <NumberField
                      step="0.01"
                      min={-50}
                      max={500}
                      value={tf.fixed_price_night_c ?? 8}
                      className={inputCls}
                      onChange={(v) => patch("tariff", { fixed_price_night_c: v })}
                    />
                  </Field>
                </>
              )}
              <Field {...t.fields.vat}>
                <NumberField
                  step="0.1"
                  min={0}
                  max={50}
                  value={tf.vat_percent}
                  onChange={(v) => patch("tariff", { vat_percent: v })}
                  className={inputCls}
                />
              </Field>
            </div>
            <CheckField
              {...t.fields.fixedIncludesVat}
              checked={tf.fixed_price_includes_vat !== false}
              onChange={(v) => patch("tariff", { fixed_price_includes_vat: v })}
            />
          </>
        )}

        {isHa && (
          <>
            <EntityPicker
              {...t.fields.priceSensor}
              required
              value={form.home_assistant.price_entity}
              entities={entities}
              categories={["price"]}
              placeholder="sensor.nordpool_kwh_fi_eur_3_10_0255"
              onChange={(v) => patch("home_assistant", { price_entity: v })}
            />
            <div className="grid gap-4 sm:grid-cols-3">
              <Field {...t.fields.priceUnit}>
                <select
                  value={tf.ha_price_unit}
                  className={inputCls}
                  onChange={(e) =>
                    patch("tariff", {
                      ha_price_unit: e.target.value as AppSettings["tariff"]["ha_price_unit"],
                    })
                  }
                >
                  <option value="auto">
                    {t.settings.price.unitAuto}
                    {detected !== undefined &&
                      ` (${t.settings.price.unitDetected}: ${detected || t.settings.price.unitNone})`}
                  </option>
                  <option value="eur_kwh">EUR/kWh</option>
                  <option value="eur_mwh">EUR/MWh</option>
                  <option value="c_kwh">c/kWh</option>
                </select>
              </Field>
              <Field {...t.fields.vat}>
                <NumberField
                  step="0.1"
                  min={0}
                  max={50}
                  value={tf.vat_percent}
                  onChange={(v) => patch("tariff", { vat_percent: v })}
                  className={inputCls}
                />
              </Field>
              <Field {...t.fields.supplierMargin}>
                <NumberField
                  step="0.01"
                  min={0}
                  value={tf.supplier_margin_c}
                  onChange={(v) => patch("tariff", { supplier_margin_c: v })}
                  className={inputCls}
                />
              </Field>
            </div>
            <CheckField
              {...t.fields.includesVat}
              checked={tf.ha_price_includes_vat}
              onChange={(v) => patch("tariff", { ha_price_includes_vat: v })}
            />
          </>
        )}

        {/* Live price breakdown */}
        <div className="evcc-inset rounded-xl px-3.5 py-2.5 text-xs text-[var(--evcc-muted)] tabular-nums">
          {isFixed ? (
            <div className="space-y-0.5">
              <div>
                {fi ? "Ostohinta" : "Buy price"}
                {needsNightHours ? ` (${fi ? "päivä" : "day"})` : ""}:{" "}
                {fixedDayVat.toFixed(2)} + {tf.grid_transfer_day_c.toFixed(2)}{" "}
                {fi ? "siirto" : "transfer"} + {tf.electricity_tax_c.toFixed(2)}{" "}
                {fi ? "vero" : "tax"} ={" "}
                <strong className="text-[var(--evcc-text)]">
                  {sampleBuyDay.toFixed(2)} {unit}
                </strong>
              </div>
              {needsNightHours && (
                <div>
                  {fi ? "Ostohinta (yö)" : "Buy price (night)"}: {fixedNightVat.toFixed(2)} +{" "}
                  {tf.grid_transfer_night_c.toFixed(2)} {fi ? "siirto" : "transfer"} +{" "}
                  {tf.electricity_tax_c.toFixed(2)} {fi ? "vero" : "tax"} ={" "}
                  <strong className="text-[var(--evcc-text)]">
                    {sampleBuyNight.toFixed(2)} {unit}
                  </strong>
                </div>
              )}
            </div>
          ) : (
            <div>
              {fi ? "Esimerkki 5,0 snt verottomalla pörssihinnalla" : "Example at 5.0 c ex-VAT spot"}:{" "}
              {(sampleSpotExVat * vatFactor).toFixed(2)} ({fi ? "ALV" : "VAT"}{" "}
              {tf.vat_percent}%) + {tf.supplier_margin_c.toFixed(2)}{" "}
              {fi ? "marg." : "margin"} + {tf.grid_transfer_day_c.toFixed(2)}{" "}
              {fi ? "siirto" : "transfer"} + {tf.electricity_tax_c.toFixed(2)}{" "}
              {fi ? "vero" : "tax"} ={" "}
              <strong className="text-[var(--evcc-text)]">
                {sampleBuyDay.toFixed(2)} {unit}
              </strong>
            </div>
          )}
        </div>
      </Card>

      {/* 2. Grid transfer & electricity tax */}
      <Card
        title={t.settings.price.transferTitle}
        purpose={t.settings.price.transferPurpose}
      >
        <CheckField
          {...t.fields.sameDayNight}
          checked={sameTransfer}
          onChange={(v) => {
            setSameTransfer(v);
            if (v) patch("tariff", { grid_transfer_night_c: tf.grid_transfer_day_c });
          }}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          {sameTransfer ? (
            <Field {...t.fields.transfer}>
              <NumberField
                step="0.01"
                min={0}
                value={tf.grid_transfer_day_c}
                className={inputCls}
                onChange={(v) =>
                  patch("tariff", { grid_transfer_day_c: v, grid_transfer_night_c: v })
                }
              />
            </Field>
          ) : (
            <>
              <Field {...t.fields.dayTransfer}>
                <NumberField
                  step="0.01"
                  min={0}
                  value={tf.grid_transfer_day_c}
                  className={inputCls}
                  onChange={(v) => patch("tariff", { grid_transfer_day_c: v })}
                />
              </Field>
              <Field {...t.fields.nightTransfer}>
                <NumberField
                  step="0.01"
                  min={0}
                  value={tf.grid_transfer_night_c}
                  className={inputCls}
                  onChange={(v) => patch("tariff", { grid_transfer_night_c: v })}
                />
              </Field>
            </>
          )}
          <Field {...t.fields.electricityTax}>
            <NumberField
              step="0.01"
              min={0}
              value={tf.electricity_tax_c}
              className={inputCls}
              onChange={(v) => patch("tariff", { electricity_tax_c: v })}
            />
          </Field>
          {needsNightHours && (
            <>
              <Field {...t.fields.nightStart}>
                <HourSelect
                  value={tf.night_start_hour}
                  onChange={(h) => patch("tariff", { night_start_hour: h })}
                />
              </Field>
              <Field {...t.fields.nightEnd}>
                <HourSelect
                  value={tf.night_end_hour}
                  onChange={(h) => patch("tariff", { night_end_hour: h })}
                />
              </Field>
            </>
          )}
        </div>
      </Card>

      {/* 3. Selling / solar export margin */}
      {!wizard && (
        <Card
          title={t.settings.price.sellingTitle}
          purpose={t.settings.price.sellingPurpose}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field {...t.fields.feedinMode}>
              <select
                value={tf.feedin_mode}
                className={inputCls}
                onChange={(e) =>
                  patch("tariff", { feedin_mode: e.target.value as "fixed" | "spot" })
                }
              >
                <option value="spot">{t.settings.solar.feedinSpot}</option>
                <option value="fixed">{t.settings.solar.feedinFixed}</option>
              </select>
            </Field>
            <Field
              label={
                spotSell ? t.settings.price.sellingMarginLabel : t.fields.feedinFixed.label
              }
              help={
                spotSell ? t.settings.price.sellingMarginHelp : t.fields.feedinFixed.help
              }
            >
              <NumberField
                step="0.05"
                min={spotSell ? 0 : -50}
                max={spotSell ? 20 : 100}
                value={spotSell ? tf.feedin_deduction_c : tf.feedin_fixed_c}
                className={inputCls}
                onChange={(v) =>
                  patch(
                    "tariff",
                    spotSell ? { feedin_deduction_c: v } : { feedin_fixed_c: v },
                  )
                }
              />
            </Field>
          </div>
          <CheckField
            {...t.fields.absorbNegative}
            checked={tf.smart_feedin_negative_price}
            onChange={(v) => patch("tariff", { smart_feedin_negative_price: v })}
          />
          <div className="evcc-inset rounded-xl px-3.5 py-2.5 text-xs text-[var(--evcc-muted)] tabular-nums">
            {spotSell ? (
              <>
                {fi ? "Myyntihinta 5,0 snt verottomalla pörssihinnalla" : "Sell price at 5.0 c ex-VAT spot"}:{" "}
                {sampleSpotExVat.toFixed(2)} − {tf.feedin_deduction_c.toFixed(2)} ={" "}
                <strong className="text-[var(--evcc-text)]">
                  {sampleSell.toFixed(2)} {unit}
                </strong>
              </>
            ) : (
              <>
                {fi ? "Kiinteä myyntihinta" : "Fixed sell price"}:{" "}
                <strong className="text-[var(--evcc-text)]">
                  {sampleSell.toFixed(2)} {unit}
                </strong>
              </>
            )}
          </div>

          <Advanced>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field {...t.fields.fallbackNightPrice}>
                <NumberField
                  step="0.1"
                  min={-50}
                  max={500}
                  value={tf.fallback_night_price_c}
                  onChange={(v) => patch("tariff", { fallback_night_price_c: v })}
                  className={inputCls}
                />
              </Field>
              <Field {...t.fields.currency}>
                <input
                  value={tf.currency}
                  className={inputCls}
                  onChange={(e) => patch("tariff", { currency: e.target.value })}
                />
              </Field>
              <EntityPicker
                {...t.fields.co2Sensor}
                value={form.home_assistant.co2_entity}
                entities={entities}
                categories={["co2"]}
                placeholder="sensor.electricity_maps_co2_intensity"
                onChange={(v) => patch("home_assistant", { co2_entity: v })}
              />
            </div>
          </Advanced>
        </Card>
      )}
    </div>
  );
}
