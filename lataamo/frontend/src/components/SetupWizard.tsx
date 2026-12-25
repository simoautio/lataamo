import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Minus } from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { AppSettings, LiveSnapshot } from "../types/api";
import { ChargerSection, driverChoice } from "./settings/ChargerSection";
import { HaConnection } from "./settings/ConnectionsSection";
import { GridSection, meterStatus, realCharger } from "./settings/GridSection";
import { GeneralSection } from "./settings/GeneralSection";
import { PriceSection } from "./settings/PriceSection";
import { BatterySection, SolarSection } from "./settings/SolarSection";
import { VehicleFields, VehicleSensorList, newVehicle } from "./settings/VehicleSection";
import { chargerIssue } from "./settings/chargerSetup";
import { useSettingsForm } from "./settings/useSettingsForm";

export const STEPS = ["welcome", "charger", "grid", "price", "solar", "vehicle", "done"] as const;
const STEP_KEY = "lataamo_setup_step";

function readStep(): number {
  try {
    const n = Number(window.sessionStorage.getItem(STEP_KEY));
    return Number.isInteger(n) && n >= 0 && n < STEPS.length ? n : 0;
  } catch {
    return 0;
  }
}

function clearStep() {
  try {
    window.sessionStorage.removeItem(STEP_KEY);
  } catch {
    // ignore
  }
}

export const STEP_SUGGESTIONS: Partial<Record<(typeof STEPS)[number], string[]>> = {
  grid: ["grid_power_entity"],
  price: ["price_entity"],
  solar: ["solar_power_entity", "solar_forecast_entity", "solar_forecast_tomorrow_entity", "battery_soc_entity", "battery_power_entity"],
};

type Status = "ok" | "warn" | "unused";

export function SetupWizard({ snapshot, onDone }: {
  snapshot: LiveSnapshot | null;
  onDone: (s: AppSettings) => void;
}) {
  const { t, setLang } = useI18n();
  const s = t.setup;
  const f = useSettingsForm();
  const { form, saved, patch, entities, hints } = f;
  const [step, setStepState] = useState(readStep);

  const review = STEPS.length - 1;
  const [editing, setEditing] = useState(false);
  const applied = useRef(new Set<string>());
  const setStep = (n: number, keep = false) => {
    if (!keep) {
      if (STEPS[step] === "welcome" && saved) setLang(saved.site.language);
      f.reset();
      applied.current.delete(STEPS[step]);
    }
    if (n === review) setEditing(false);
    setStepState(n);
    f.clearError();
    try {
      window.sessionStorage.setItem(STEP_KEY, String(n));
    } catch {
      // ignore
    }
  };

  const id = STEPS[step];

  // Prefill the timezone once, while it is still the default.
  useEffect(() => {
    if (id === "welcome" && saved && !saved.site.setup_complete && form?.site.timezone === saved.site.timezone
      && hints.time_zone && saved.site.timezone === "Europe/Helsinki" && hints.time_zone !== saved.site.timezone) {
      patch("site", { timezone: hints.time_zone });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hints.time_zone, saved === null, id]);

  const [suggestions, setSuggestions] = useState<Record<string, string> | null>(null);
  const detectStarted = useRef(false);

  const ready = !!form && !!saved;
  const choiceNow = form ? driverChoice(form) : null;

  // Entities refresh on every step; auto-detect runs once, on the first step after Welcome.
  useEffect(() => {
    if (!ready || !saved?.home_assistant.enabled) return;
    void f.reloadEntities();
    if (id !== "welcome" && !detectStarted.current) {
      detectStarted.current = true;
      api.autodetectHaEntities().then((r) => setSuggestions(r.suggestions ?? {})).catch(() => setSuggestions({}));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ready]);

  // Suggestions fill empty fields once per step; nothing is saved until Next.
  useEffect(() => {
    if (!ready || !suggestions || applied.current.has(id)) return;
    applied.current.add(id);
    const keys = STEP_SUGGESTIONS[id];
    if (keys && form?.home_assistant.enabled) f.applySuggestions(suggestions, keys);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ready, suggestions]);

  // Vehicle step: offer one vehicle to fill in when only the guest exists.
  useEffect(() => {
    if (id === "vehicle" && form && !form.vehicles.some((v) => v.id !== "guest")) {
      f.setVehicles([...form.vehicles, newVehicle(t.settings.newVehicleName)]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ready]);

  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (ready) {
      heading.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }, [step, ready]);

  if (!form || !saved) {
    return (
      <div className="py-20 text-center text-sm text-slate-500">
        {f.loadError ?? "…"}
        {f.loadError && (
          <button type="button" className="evcc-inset ml-2 rounded-xl px-3 py-1.5 text-xs font-semibold" onClick={() => window.location.reload()}>{s.retry}</button>
        )}
      </div>
    );
  }

  // Skip and Finish: store only reviewed settings plus the flag.
  const complete = async () => {
    const done = await f.save({ ...saved, site: { ...saved.site, language: form.site.language, setup_complete: true } });
    if (!done) return;
    clearStep();
    onDone(done);
  };

  const offerDemo = id === "welcome" && driverChoice(saved) === "mock";
  const forward = editing ? review : step + 1;
  const issue = chargerIssue(form, entities);
  const next = async () => {
    if (await f.save()) setStep(forward, true);
  };

  const vehicle = form.vehicles.find((v) => v.id !== "guest");
  const sp = { form, patch, entities, wizard: true };

  const rows = ((): { key: keyof typeof s.rows; to: number; status: Status; reason: string }[] => {
    const r = s.reasons;
    const diag = snapshot?.ocpp_diagnostics;
    const choice = driverChoice(form);
    let charger: [Status, string];
    if (issue) {
      charger = ["warn", r[issue]];
    } else if (choice === "ocpp") {
      charger = diag?.connected && diag.charge_point_id === form.charger.ocpp_charge_point_id
        ? ["ok", [r.ocppConnected, `${diag.vendor ?? ""} ${diag.model ?? ""}`.trim()].filter(Boolean).join(": ")]
        : ["warn", r.ocppWaiting];
    } else if (choice === "mock") {
      charger = ["ok", r.mock];
    } else if (!snapshot?.telemetry.ha_connected || snapshot.charger.protocol_version !== "ha_entity" || !snapshot.charger.connected) {
      charger = ["warn", r.haOffline];
    } else if (!form.charger.ha_status_entity) {
      charger = ["warn", s.noStatus];
    } else {
      charger = ["ok", choice === "shadow" ? r.shadow : r.haOk];
    }
    const meter = meterStatus(form);
    const grid: [Status, string] =
      meter === "noMeter"
        ? realCharger(form) ? ["warn", r.noMeter] : ["unused", r.noMeterUnused]
        : ["ok", r.gridOk];
    const h = form.home_assistant;
    const priceSource = form.tariff.price_source ?? "nordpool";
    const priceConfigured = priceSource !== "home_assistant" || Boolean(h.enabled && h.price_entity);
    const priceReason =
      priceSource === "nordpool"
        ? `Nord Pool · ${form.tariff.nordpool_area || "FI"}`
        : priceSource === "fixed"
          ? `${t.settings.price.sourceFixed} · ${(form.tariff.fixed_price_day_c ?? 8).toFixed(1)} ${t.energy.priceUnit}`
          : priceConfigured
            ? r.priceOk
            : r.priceMissing;
    return [
      { key: "welcome", to: 0, status: "ok", reason: form.site.timezone },
      { key: "charger", to: 1, status: charger[0], reason: charger[1] },
      { key: "grid", to: 2, status: grid[0], reason: grid[1] },
      {
        key: "price",
        to: 3,
        status: priceConfigured ? "ok" : "warn",
        reason: priceReason,
      },
      { key: "solar", to: 4, status: h.solar_power_entity ? "ok" : "unused", reason: h.solar_power_entity ? r.solarOk : r.solarNone },
      {
        key: "vehicle", to: 5, status: vehicle ? "ok" : "warn",
        reason: vehicle ? `${vehicle.name} · ${vehicle.capacity_kwh} kWh` : r.vehicleNone,
      },
    ];
  })();

  return (
    <div className="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:py-10">
      <div className="flex items-center gap-3">
        <img
          src="./favicon.png"
          alt=""
          className="h-9 w-9 rounded-xl shadow-sm ring-1 ring-black/10 dark:ring-white/10"
        />
        <div>
          <div className="text-base font-semibold tracking-tight">Lataamo</div>
          <div className="text-caption text-[var(--evcc-muted)]">
            {step + 1} / {STEPS.length} · {s.steps[id].title}
          </div>
        </div>
      </div>

      {/* Stepper */}
      <ol className="evcc-card flex flex-wrap gap-1.5 rounded-2xl p-2 text-caption">
        {STEPS.map((k, i) => {
          const current = i === step;
          const past = i < step;
          return (
            <li
              key={k}
              aria-current={current ? "step" : undefined}
              className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 font-medium transition ${
                current
                  ? "bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/30 dark:text-emerald-300"
                  : past
                    ? "text-[var(--evcc-text)] opacity-80"
                    : "text-[var(--evcc-muted)] opacity-60"
              }`}
            >
              <span
                className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${
                  current
                    ? "bg-emerald-500 text-slate-950"
                    : past
                      ? "bg-emerald-500/20 text-emerald-500"
                      : "bg-[var(--evcc-surface-alt)]"
                }`}
              >
                {past ? <Check className="h-2.5 w-2.5" /> : i + 1}
              </span>
              {s.steps[k].title}
            </li>
          );
        })}
      </ol>

      <fieldset disabled={f.saving} className="evcc-card min-w-0 space-y-5 rounded-2xl p-5 sm:p-6">
        <div className="border-b border-[var(--evcc-border)] pb-4">
          <h1 ref={heading} tabIndex={-1} className="text-lg font-semibold tracking-tight outline-none">{s.steps[id].title}</h1>
          <p className="mt-1 text-xs text-[var(--evcc-muted)]">{s.steps[id].intro}</p>
        </div>

        {id === "welcome" && (
          <>
            <div className="evcc-inset space-y-3 rounded-xl p-3 text-sm">
              <p>{s.savingHint}</p>
              {offerDemo && <button type="button" disabled={f.saving} onClick={() => void complete()}
                className="min-h-10 rounded-lg bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                {s.openDemo}
              </button>}
            </div>
            <GeneralSection {...sp} />
            {!form.ha_supervisor_managed && <p className="text-sm">{s.optionalHa}</p>}
            <HaConnection
              {...sp}
              snapshot={snapshot}
              onTested={(ok) =>
                ok && void f.reloadEntities(form.home_assistant.url, form.home_assistant.token)
              }
            />
          </>
        )}
        {id === "charger" && (
          <ChargerSection
            {...sp}
            snapshot={snapshot}
            lanHost={hints.lan_host}
            timeZone={form.site.timezone}
          />
        )}
        {id === "charger" && realCharger(form) && !realCharger(saved) && (
          <p role="status" className="rounded-xl bg-emerald-500/10 p-3 text-sm">{s.handover}</p>
        )}
        {id === "charger" && choiceNow === "ocpp" && !snapshot?.ocpp_diagnostics?.connected && (
          <p className="text-xs text-[var(--evcc-muted)]">{s.ocppWaitingNote}</p>
        )}
        {id === "grid" && <GridSection {...sp} />}
        {id === "price" && form.tariff.price_source === "home_assistant" &&
          (!form.home_assistant.enabled || !form.home_assistant.price_entity) &&
          <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">{s.reasons.priceMissing}</p>}
        {id === "price" && <PriceSection {...sp} />}
        {id === "solar" && (
          <>
            <SolarSection {...sp} />
            <BatterySection {...sp} />
          </>
        )}
        {id === "vehicle" && (
          <>
            {form.home_assistant.enabled && <VehicleSensorList count={entities.length} loading={f.loadingEntities} error={f.entitiesError}
              refresh={() => f.reloadEntities(form.home_assistant.url, form.home_assistant.token)} />}
            {vehicle && (
              <VehicleFields
                vehicle={vehicle}
                entities={entities}
                wizard
                onChange={(p) => f.patchVehicle(vehicle.id, p)}
              />
            )}
            <p className="text-xs text-[var(--evcc-muted)]">{s.vehicleMoreHint}</p>
          </>
        )}
        {id === "done" && (
          <>
            <ul className="space-y-2.5">
              {rows.map((r) => (
                <li
                  key={r.key}
                  className="evcc-inset flex items-center justify-between gap-3 rounded-xl px-3.5 py-3 text-xs"
                >
                  <span className="flex items-start gap-2.5">
                    {r.status === "ok" ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                    ) : r.status === "warn" ? (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                    ) : (
                      <Minus className="mt-0.5 h-4 w-4 shrink-0 text-[var(--evcc-muted)]" />
                    )}
                    <span className="break-words [overflow-wrap:anywhere]">
                      <strong className="font-semibold">{s.rows[r.key]}</strong>:{" "}
                      <span className="text-[var(--evcc-muted)]">
                        {r.status === "unused" ? `${s.notUsed}. ` : ""}
                        {r.reason}
                      </span>
                    </span>
                  </span>
                  <button
                    type="button"
                    className="min-h-10 shrink-0 rounded-lg px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-500/10 dark:text-emerald-300"
                    aria-label={`${s.edit} ${s.rows[r.key]}`}
                    disabled={f.saving}
                    onClick={() => { setEditing(true); setStep(r.to); }}
                  >
                    {s.edit}
                  </button>
                </li>
              ))}
            </ul>
            <p className="evcc-inset rounded-xl p-3 text-sm">{choiceNow === "mock" ? s.tryDemo
              : choiceNow === "shadow" ? s.tryShadow : s.firstCharge}</p>
          </>
        )}

        {(id === "solar" || id === "grid") && (
          <button disabled={f.saving}
            type="button"
            className="evcc-inset rounded-xl px-3.5 py-2 text-xs font-semibold transition hover:border-emerald-500/45"
            onClick={() => setStep(forward)}
          >
            {s.skipStep}
          </button>
        )}

        {f.error && (
          <p role="alert" className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-600 dark:text-rose-300">
            {f.error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--evcc-border)] pt-4">
          <button
            type="button"
            className="evcc-inset rounded-xl px-4 py-2 text-xs font-semibold transition hover:border-emerald-500/45 disabled:cursor-not-allowed disabled:opacity-45"
            disabled={f.saving || (step === 0 && !editing)}
            onClick={() => setStep(editing ? review : step - 1)}
          >
            {editing ? s.cancel : s.back}
          </button>
          {id === "done" ? (
            <button
              type="button"
              className="rounded-xl bg-gradient-to-b from-emerald-400 to-emerald-500 px-5 py-2 text-xs font-semibold text-slate-950 shadow-sm transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={f.saving}
              onClick={() => void complete()}
            >
              {s.finish}
            </button>
          ) : (
            <button
              type="button"
              className="rounded-xl bg-gradient-to-b from-emerald-400 to-emerald-500 px-5 py-2 text-xs font-semibold text-slate-950 shadow-sm transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={f.saving || (id === "charger" && !!issue)}
              onClick={() => void next()}
            >
              {editing ? s.saveReview : s.next}
            </button>
          )}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3 px-1 text-caption text-[var(--evcc-muted)]">
        {id !== "done" && !offerDemo && <button
          type="button"
          className="underline underline-offset-2 hover:text-[var(--evcc-text)] disabled:opacity-50"
          disabled={f.saving}
          onClick={() => void complete()}
        >
          {s.skipSetup}
        </button>}
        <span>{s.skippedNote}</span>
        {realCharger(saved) && meterStatus(saved) === "noMeter" && (
          <span className="text-amber-600 dark:text-amber-400">{s.reasons.noMeter}</span>
        )}
      </div>
    </div>
  );
}
