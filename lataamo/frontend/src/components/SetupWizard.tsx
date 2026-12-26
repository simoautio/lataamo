import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Minus, Play } from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { AppSettings, LiveSnapshot } from "../types/api";
import { ChargerSection, driverChoice } from "./settings/ChargerSection";
import { HaConnection } from "./settings/ConnectionsSection";
import { GridSection, realCharger } from "./settings/GridSection";
import { GeneralSection } from "./settings/GeneralSection";
import { PriceSection } from "./settings/PriceSection";
import { BatterySection, SolarSection } from "./settings/SolarSection";
import { VehicleFields, VehicleSensorList, newVehicle } from "./settings/VehicleSection";
import { chargerIssue } from "./settings/chargerSetup";
import { useSettingsForm } from "./settings/useSettingsForm";
import { setupRows, setupSteps, STEPS, validZone, missingPrice, type Step } from "./settings/guide";
import { CheckField } from "./settings/Field";
import { validGridPair } from "../gridMeter";

const STEP_KEY = "lataamo_setup_step";

function readStep(): Step {
  try {
    const n = Number(window.sessionStorage.getItem(STEP_KEY));
    return Number.isInteger(n) && n >= 0 && n < STEPS.length ? STEPS[n] : "welcome";
  } catch {
    return "welcome";
  }
}

function clearStep() {
  try {
    window.sessionStorage.removeItem("lataamo_setup_open");
    window.sessionStorage.removeItem(STEP_KEY);
    window.sessionStorage.removeItem(STEP_KEY + "_energy");
    window.sessionStorage.removeItem(STEP_KEY + "_editing");
  } catch {
    // ignore
  }
}

export const STEP_SUGGESTIONS: Partial<Record<(typeof STEPS)[number], string[]>> = {
  grid: ["grid_power_entity"],
  price: ["price_entity"],
  solar: ["solar_power_entity", "solar_forecast_entity", "solar_forecast_tomorrow_entity", "battery_soc_entity", "battery_power_entity"],
};

function readEnergySteps() {
  try {
    return sessionStorage.getItem(STEP_KEY) !== null && sessionStorage.getItem(STEP_KEY + "_energy") !== "no";
  } catch {
    return false;
  }
}

export function SetupWizard({ snapshot, onDone }: {
  snapshot: LiveSnapshot | null;
  onDone: (s: AppSettings) => void;
}) {
  const { t, setLang } = useI18n();
  const s = t.setup;
  const f = useSettingsForm();
  const { form, saved, patch, entities, hints } = f;
  const [id, setId] = useState(readStep);
  const [includeEnergy, setIncludeEnergy] = useState(readEnergySteps);
  const steps = setupSteps(includeEnergy);
  const step = steps.indexOf(id);
  const [editing, setEditing] = useState(() => {
    try {
      return step < 0 || (id !== "done" && sessionStorage.getItem(STEP_KEY) !== null
        && sessionStorage.getItem(STEP_KEY + "_editing") === "yes");
    } catch {
      return step < 0;
    }
  });
  const applied = useRef(new Set<string>());
  const setStep = (next: Step, keep = false, edit = false) => {
    if (!keep) {
      if (id === "welcome" && saved) setLang(saved.site.language);
      f.reset();
      applied.current.delete(id);
    }
    setEditing(edit);
    setId(next);
    f.clearError();
    try {
      sessionStorage.setItem(STEP_KEY, String(STEPS.indexOf(next)));
      sessionStorage.setItem(STEP_KEY + "_editing", edit ? "yes" : "no");
      sessionStorage.setItem(STEP_KEY + "_energy", includeEnergy ? "yes" : "no");
    } catch {
      // Storage is optional in embedded browsers.
    }
  };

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
  }, [id, ready]);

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
  const forward = editing ? "done" : steps[step + 1];
  const issue = chargerIssue(form, entities);
  const blocked = (id === "charger" && !!issue) || (id === "welcome" && !validZone(form.site.timezone))
    || (id === "grid" && form.home_assistant.grid_meter_mode === "split" && !validGridPair(form.home_assistant))
    || (id === "price" && missingPrice(form));
  const next = async () => {
    if (await f.save()) setStep(forward, true);
  };

  const vehicle = form.vehicles.find((v) => v.id !== "guest");
  const sp = { form, patch, entities, wizard: true };

  const rows = setupRows(form, snapshot, entities, t);
  const needsReview = rows.some(row => row.status === "warn");
  const progress = editing ? steps.length : step + 1;
  return (
    <div className="mx-auto max-w-2xl space-y-4 px-3 py-4 sm:px-5 sm:py-8">
      <div className="flex items-center gap-2.5 px-1">
        <img src="./favicon.png" alt="" className="size-8 rounded-xl" />
        <span className="text-base font-semibold">Lataamo</span>
        <span className="ml-auto text-xs font-medium text-[var(--evcc-muted)]">
          {editing ? s.edit : s.startSetup} · {progress} / {steps.length}
        </span>
      </div>
      <ol aria-label={s.startSetup} className="flex gap-1.5 px-1">
        {steps.map((key, index) => (
          <li key={key} aria-current={key === id ? "step" : undefined} className="min-w-0 flex-1">
            <div className={`h-1 rounded-full ${index < progress ? "bg-emerald-500" : "bg-[var(--evcc-border)]"}`} />
            <span className={`mt-1.5 block text-center text-caption max-sm:sr-only ${key === id ? "font-bold" : "text-[var(--evcc-muted)]"}`}>
              {s.steps[key].title}
            </span>
          </li>
        ))}
      </ol>

      <fieldset disabled={f.saving} className="evcc-card min-w-0 space-y-5 rounded-2xl p-5 sm:p-6">
        <div className="border-b border-[var(--evcc-border)] pb-4">
          <h1 ref={heading} tabIndex={-1} className="text-lg font-semibold tracking-tight outline-none">{s.steps[id].title}</h1>
          <p className="mt-1 text-xs text-[var(--evcc-muted)]">{s.steps[id].intro}</p>
        </div>

        {id === "welcome" && (
          <>
            <GeneralSection {...sp} />
            {!editing && <div className="evcc-inset rounded-xl p-3.5">
              <CheckField label={s.energySteps} help={s.energyHelp} checked={includeEnergy} onChange={setIncludeEnergy} />
            </div>}
            <div className="space-y-2">
              <HaConnection {...sp} snapshot={snapshot}
                onTested={(ok) => ok && void f.reloadEntities(form.home_assistant.url, form.home_assistant.token)} />
              {!form.ha_supervisor_managed && !form.home_assistant.enabled &&
                <p className="ml-6 text-caption text-[var(--evcc-muted)]">{s.optionalHa}</p>}
            </div>
            <p className="text-xs text-[var(--evcc-muted)]">{s.savingHint}</p>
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
        {(id === "grid" || id === "solar") && !form.home_assistant.enabled && (
          <p role="status" className="rounded-xl bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
            {s.reasons.haDisabled}
          </p>
        )}
        {id === "grid" && <GridSection {...sp} />}
        {id === "price" && missingPrice(form) &&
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
                showSensors={form.home_assistant.enabled}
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
            {needsReview && <p className="flex items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-300">
              <AlertTriangle className="size-4" />{s.check}
            </p>}
            <ul className="space-y-2.5">
              {rows.slice().sort((a,b) => Number(b.status === "warn") - Number(a.status === "warn")).map((r) => (
                <li
                  key={r.key}
                  className="evcc-inset flex items-center justify-between gap-3 rounded-xl px-3.5 py-3 text-xs"
                >
                  <span className="flex min-w-0 items-start gap-2.5">
                    {r.status === "ok" ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                    ) : r.status === "warn" ? (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                    ) : (
                      <Minus className="mt-0.5 h-4 w-4 shrink-0 text-[var(--evcc-muted)]" />
                    )}
                    <span className="break-words [overflow-wrap:anywhere]">
                      <strong className="block font-semibold">{s.rows[r.key]}</strong>
                      <span className="mt-1 block text-[var(--evcc-muted)]">
                        {r.status === "unused" ? s.notUsed : r.reason}
                      </span>
                    </span>
                  </span>
                  <button
                    type="button"
                    className="min-h-10 shrink-0 rounded-lg px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-500/10 dark:text-emerald-300"
                    aria-label={`${s.edit} ${s.rows[r.key]}`}
                    disabled={f.saving}
                    onClick={() => setStep(r.key, false, true)}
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

        {!editing && (id === "solar" || id === "grid") && (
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
            disabled={f.saving}
            hidden={step === 0 && !editing}
            onClick={() => setStep(editing ? "done" : steps[step - 1])}
          >
            {editing ? s.cancel : s.back}
          </button>
          {offerDemo && !editing && <button type="button" onClick={() => void complete()}
            className="evcc-inset inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold">
            <Play className="size-3.5" />{s.openDemo}
          </button>}
          {id === "done" ? (
            <button
              type="button"
              className="ml-auto min-h-11 rounded-xl bg-gradient-to-b from-emerald-400 to-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 shadow-sm transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={f.saving}
              onClick={() => void complete()}
            >
              {s.finish}
            </button>
          ) : (
            <button
              type="button"
              className="ml-auto min-h-11 rounded-xl bg-gradient-to-b from-emerald-400 to-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 shadow-sm transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={f.saving || blocked}
              onClick={() => void next()}
            >
              {f.saving ? t.settings.saving : editing ? s.saveReview : s.next}
            </button>
          )}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3 px-1 text-caption text-[var(--evcc-muted)]">
        {id !== "done" && !editing && !offerDemo && <button
          type="button"
          className="underline underline-offset-2 hover:text-[var(--evcc-text)] disabled:opacity-50"
          disabled={f.saving}
          onClick={() => void complete()}
        >
          {s.skipSetup}
        </button>}
        <span>{s.skippedNote}</span>
      </div>
    </div>
  );
}
