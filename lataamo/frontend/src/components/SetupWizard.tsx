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
import { SUGGESTION_FIELDS, useSettingsForm } from "./settings/useSettingsForm";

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
  const { t } = useI18n();
  const s = t.setup;
  const f = useSettingsForm();
  const { form, saved, patch, entities, hints } = f;
  const [step, setStepState] = useState(readStep);

  // Fields each step's suggestions filled (key -> suggested value), so leaving without Next can undo them.
  const filled = useRef(new Map<string, Record<string, string>>());
  const applied = useRef(new Set<string>());

  // keep=true (Next) keeps them, since Next saves; anything else reverts the still-unchanged ones.
  const setStep = (n: number, keep = false) => {
    const cur = STEPS[step];
    const mine = filled.current.get(cur);
    if (!keep && mine && saved && form) {
      for (const [key, val] of Object.entries(mine)) {
        const [section, field] = SUGGESTION_FIELDS[key];
        const now = (form[section] as unknown as Record<string, unknown>)[field];
        const old = (saved[section] as unknown as Record<string, unknown>)[field];
        if (now === val) patch(section, { [field]: old });
      }
      filled.current.delete(cur);
      applied.current.delete(cur);
    }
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
    if (id === "welcome" && saved && hints.time_zone && saved.site.timezone === "Europe/Helsinki" && hints.time_zone !== saved.site.timezone) {
      patch("site", { timezone: hints.time_zone });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hints.time_zone, saved === null, id]);

  const [suggestions, setSuggestions] = useState<Record<string, string> | null>(null);
  const detectStarted = useRef(false);
  const tried = useRef<string | null>(null);
  const ready = !!form && !!saved;
  const choiceNow = form ? driverChoice(form) : null;
  const choiceSaved = saved ? driverChoice(saved) : null;

  // Entities refresh on every step; auto-detect runs once, on the first step after Welcome.
  useEffect(() => {
    if (!ready) return;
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
    if (keys && form) {
      const mine: Record<string, string> = {};
      for (const k of keys) {
        const [section, field] = SUGGESTION_FIELDS[k];
        if (section === "battery" && !form.battery.enabled) continue;
        if (suggestions[k] && !(form[section] as unknown as Record<string, unknown>)[field]) mine[k] = suggestions[k];
      }
      filled.current.set(id, mine);
      f.applySuggestions(suggestions, keys);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ready, suggestions]);

  // Vehicle step: offer one vehicle to fill in when only the guest exists.
  useEffect(() => {
    if (id === "vehicle" && form && !form.vehicles.some((v) => v.id !== "guest")) {
      f.setVehicles([...form.vehicles, newVehicle(t.settings.newVehicleName)]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ready]);

  // Charger step: save the driver choice at once so OCPP can start listening.
  const saveCharger = () => { tried.current = choiceNow; void f.save(); };
  useEffect(() => {
    if (id !== "charger" || !ready || f.saving || choiceNow === choiceSaved || tried.current === choiceNow) return;
    saveCharger();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ready, choiceNow, choiceSaved, f.saving]);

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

  const next = async () => {
    if (await f.save()) setStep(step + 1, true);
  };

  const vehicle = form.vehicles.find((v) => v.id !== "guest");
  const sp = { form, patch, entities, wizard: true };

  const rows = ((): { key: keyof typeof s.rows; to: number; status: Status; reason: string }[] => {
    const r = s.reasons;
    const c = form.charger;
    const diag = snapshot?.ocpp_diagnostics;
    const choice = driverChoice(form);
    let charger: [Status, string];
    if (choice === "ocpp") {
      charger = diag?.connected
        ? ["ok", [r.ocppConnected, `${diag.vendor ?? ""} ${diag.model ?? ""}`.trim()].filter(Boolean).join(": ")]
        : ["warn", r.ocppWaiting];
    } else if (choice === "ha_entity") {
      charger = c.ha_switch_entity && c.ha_current_entity ? ["ok", r.haOk] : ["warn", r.haMissing];
    } else {
      charger = choice === "shadow" ? ["ok", r.shadow] : ["warn", r.mock];
    }
    const meter = meterStatus(form);
    const grid: [Status, string] =
      meter === "noMeter"
        ? realCharger(form) ? ["warn", r.noMeter] : ["unused", r.noMeterUnused]
        : ["ok", r.gridOk];
    const h = form.home_assistant;
    const priceSource = form.tariff.price_source ?? "nordpool";
    const priceConfigured = priceSource !== "home_assistant" || Boolean(h.price_entity);
    const priceReason =
      priceSource === "nordpool"
        ? `Nord Pool · ${form.tariff.nordpool_area || "FI"}`
        : priceSource === "fixed"
          ? `${t.settings.price.sourceFixed} · ${(form.tariff.fixed_price_day_c ?? 8).toFixed(1)} ${t.energy.priceUnit}`
          : h.price_entity
            ? r.priceOk
            : r.priceMissing;
    return [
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

      <div className="evcc-card space-y-5 rounded-2xl p-5 sm:p-6">
        <div className="border-b border-[var(--evcc-border)] pb-4">
          <h1 className="text-lg font-semibold tracking-tight">{s.steps[id].title}</h1>
          <p className="mt-1 text-xs text-[var(--evcc-muted)]">{s.steps[id].intro}</p>
        </div>

        {id === "welcome" && (
          <>
            <GeneralSection {...sp} />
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
            onIdBlur={() => {
              if (form.charger.ocpp_charge_point_id !== saved.charger.ocpp_charge_point_id && !f.saving)
                void f.save();
            }}
          />
        )}
        {id === "charger" && choiceNow === "ocpp" && !snapshot?.ocpp_diagnostics?.connected && (
          <p className="text-xs text-[var(--evcc-muted)]">{s.ocppWaitingNote}</p>
        )}
        {id === "grid" && <GridSection {...sp} />}
        {id === "price" && <PriceSection {...sp} />}
        {id === "solar" && (
          <>
            <SolarSection {...sp} />
            <BatterySection {...sp} />
          </>
        )}
        {id === "vehicle" && (
          <>
            <VehicleSensorList count={entities.length} loading={f.loadingEntities} error={f.entitiesError}
              refresh={() => f.reloadEntities(form.home_assistant.url, form.home_assistant.token)} />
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
                  <span>
                    <strong className="font-semibold">{s.rows[r.key]}</strong>:{" "}
                    <span className="text-[var(--evcc-muted)]">
                      {r.status === "unused" ? `${s.notUsed}. ` : ""}
                      {r.reason}
                    </span>
                  </span>
                </span>
                {r.status === "warn" && (
                  <button
                    type="button"
                    className="shrink-0 rounded-lg bg-amber-500/15 px-2.5 py-1 text-caption font-semibold text-amber-700 transition hover:bg-amber-500/25 dark:text-amber-300"
                    aria-label={`${s.fix} ${s.rows[r.key]}`}
                    onClick={() => setStep(r.to)}
                  >
                    {s.fix}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {id === "solar" && (
          <button
            type="button"
            className="evcc-inset rounded-xl px-3.5 py-2 text-xs font-semibold transition hover:border-emerald-500/45"
            onClick={() => setStep(step + 1)}
          >
            {s.noSolar}
          </button>
        )}

        {f.error && (
          <p className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-600 dark:text-rose-300">
            {f.error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--evcc-border)] pt-4">
          <button
            type="button"
            className="evcc-inset rounded-xl px-4 py-2 text-xs font-semibold transition hover:border-emerald-500/45 disabled:cursor-not-allowed disabled:opacity-45"
            disabled={step === 0}
            onClick={() => setStep(step - 1)}
          >
            {s.back}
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
              disabled={f.saving}
              onClick={() => void next()}
            >
              {s.next}
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 px-1 text-caption text-[var(--evcc-muted)]">
        <button
          type="button"
          className="underline underline-offset-2 hover:text-[var(--evcc-text)] disabled:opacity-50"
          disabled={f.saving}
          onClick={() => void complete()}
        >
          {s.skipSetup}
        </button>
        <span>{s.skippedNote}</span>
        {realCharger(saved) && meterStatus(saved) === "noMeter" && (
          <span className="text-amber-600 dark:text-amber-400">{s.reasons.noMeter}</span>
        )}
      </div>
    </div>
  );
}
