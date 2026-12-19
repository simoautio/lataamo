import { useI18n } from "../../i18n/I18nContext";
import { EntityPicker } from "../EntityPicker";
import { NumberField } from "../NumberField";
import { Advanced, Card, CheckField, Field, inputCls } from "./Field";
import type { SectionProps } from "./useSettingsForm";
import type { AppSettings } from "../../types/api";

export function SolarSection({ form, patch, entities, wizard, snapshot }: SectionProps) {
  const { t, lang } = useI18n();
  const fi = lang === "fi";
  const ha = form.home_assistant;
  const sharePct = form.control.min_solar_share_pct ?? 100;
  const phases = form.charger.phases_configured || form.charger.default_phases || 3;
  const minA = form.charger.min_current_a || 6;
  const minKw = (minA * phases * (form.site.nominal_voltage_v || 230)) / 1000;
  const solarNeedKw = minKw * (sharePct / 100);
  const maxGridKw = Math.max(0, minKw - solarNeedKw);

  return (
    <Card title={t.settings.sections.solar.title} purpose={t.settings.sections.solar.purpose}>
      <div className="grid gap-4 sm:grid-cols-2">
        <EntityPicker {...t.fields.solarPower} value={ha.solar_power_entity} entities={entities}
          categories={["power"]} placeholder="sensor.inverter_active_power"
          onChange={(v) => patch("home_assistant", { solar_power_entity: v })} />
        <span />
        <EntityPicker {...t.fields.forecastToday} value={ha.solar_forecast_entity} entities={entities}
          categories={["solar_forecast"]} placeholder="sensor.solcast_pv_forecast_forecast_today"
          onChange={(v) => patch("home_assistant", { solar_forecast_entity: v })} />
        <EntityPicker {...t.fields.forecastTomorrow} value={ha.solar_forecast_tomorrow_entity} entities={entities}
          categories={["solar_forecast"]} placeholder="sensor.solcast_pv_forecast_forecast_tomorrow"
          onChange={(v) => patch("home_assistant", { solar_forecast_tomorrow_entity: v })} />
      </div>
      {!wizard && (
        <>
          <p className="text-sm">{fi
            ? "Aurinko käyttää talon kulutuksen jälkeen jäävän ylijäämän. Kun teho ei riitä minimivirtaan, lataus keskeytyy. Verkkosähkön osuus ja lopetusviive koskevat vain Äly-tilaa."
            : "Solar uses surplus after household consumption and pauses below minimum current. Grid top-up and stop delay apply only to Smart."}</p>
          {form.charger.driver === "ocpp" && (
            <CheckField checked={!!form.charger.solar_phase_switch}
              label={fi ? "Aurinko · automaattinen vaiheenvaihto 1 ↔ 3" : "Solar · automatic phase switching 1 ↔ 3"}
              help={fi
                ? "Ota käyttöön vain, jos auto ja laturi tukevat vaihtoa molempiin suuntiin. Vaatii automaattisen vaihevalinnan, kolmen vaiheen oletuksen ja laturin vahvistuksen OCPP 1.6 -yhteydellä."
                : "Enable only if both car and charger support switching in both directions. Requires automatic phases, three-phase default and charger confirmation over OCPP 1.6."}
              onChange={v => patch("charger", { solar_phase_switch: v })} />
          )}
          <div className="evcc-inset space-y-2.5 rounded-xl p-3.5">
            <strong>{fi ? "Äly-tila" : "Smart mode"}</strong>
            <Field {...t.fields.minSolarShare}>
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-24">
                  <NumberField
                    step="5"
                    min={25}
                    max={100}
                    value={sharePct}
                    onChange={(v) =>
                      patch("control", {
                        min_solar_share_pct: Math.round(Math.min(100, Math.max(25, v))),
                      })
                    }
                    className={inputCls}
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[50, 60, 75, 100].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => patch("control", { min_solar_share_pct: preset })}
                      className={`rounded-lg border px-2.5 py-1 text-caption font-semibold tabular-nums transition ${
                        sharePct === preset
                          ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "border-[var(--evcc-border)] text-[var(--evcc-muted)] hover:text-[var(--evcc-text)]"
                      }`}
                    >
                      {preset}%
                    </button>
                  ))}
                </div>
              </div>
            </Field>
            <p className="text-caption text-[var(--evcc-muted)] tabular-nums">
              {sharePct >= 100
                ? fi
                  ? `Käynnistyy ${minA} A:lla (${minKw.toFixed(1)} kW) vasta kun koko teho saadaan auringosta (≥ ${minKw.toFixed(1)} kW).`
                  : `Starts at ${minA} A (${minKw.toFixed(1)} kW) only when 100% covered by solar (≥ ${minKw.toFixed(1)} kW).`
                : fi
                  ? `Käynnistyy ${minA} A:lla (${minKw.toFixed(1)} kW), kun aurinkoylijäämää on ≥ ${solarNeedKw.toFixed(1)} kW (enintään ${maxGridKw.toFixed(1)} kW verkosta). Yli ${minKw.toFixed(1)} kW teholla seuraa pelkkää aurinkoa.`
                  : `Starts at ${minA} A (${minKw.toFixed(1)} kW) once solar surplus reaches ≥ ${solarNeedKw.toFixed(1)} kW (up to ${maxGridKw.toFixed(1)} kW from grid). Above ${minKw.toFixed(1)} kW follows pure solar.`}
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field {...t.fields.forecastConfidence}>
              <NumberField step="0.05" min={0.1} max={1} value={form.smart.solar_forecast_confidence}
                onChange={(v) => patch("smart", { solar_forecast_confidence: v })} className={inputCls} />
            </Field>
            <Field {...t.fields.baseload}>
              <NumberField step="50" min={0} max={15000} value={form.smart.expected_house_baseload_w}
                onChange={(v) => patch("smart", { expected_house_baseload_w: v })} className={inputCls} />
              <p className="mt-1 text-caption tabular-nums text-[var(--evcc-muted)]">
                {snapshot?.learned_baseload_w != null
                  ? fi
                    ? `Opittu mittarista: ~${snapshot.learned_baseload_w} W (${snapshot.baseload_samples ?? 0} mittausta${snapshot.baseload_days ? ` · ${snapshot.baseload_days} pv` : ""}) — käytössä automaattisesti.`
                    : `Learned from meter: ~${snapshot.learned_baseload_w} W (${snapshot.baseload_samples ?? 0} samples${snapshot.baseload_days ? ` · ${snapshot.baseload_days} d` : ""}) — used automatically.`
                  : fi
                    ? "Opii automaattisesti verkkomittarista ensimmäisen tunnin jälkeen."
                    : "Learns automatically from your grid meter after the first hour."}
              </p>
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
              categories={["power"]} placeholder="sensor.battery_power"
              onChange={(v) => patch("battery", { power_entity: v })} />
            <CheckField {...t.fields.batteryInverted} checked={b.power_inverted}
              onChange={(v) => patch("battery", { power_inverted: v })} />
            <EntityPicker {...t.fields.batterySoc} value={b.soc_entity} entities={entities}
              categories={["battery_soc"]} placeholder="sensor.battery_soc"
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
