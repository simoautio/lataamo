import { useEffect, useState } from "react";
import { useI18n } from "../i18n/I18nContext";
import type { AppSettings, LiveSnapshot } from "../types/api";
import { ChargerSection, driverChoice } from "./settings/ChargerSection";
import { HaConnection } from "./settings/ConnectionsSection";
import { FuseSection, meterStatus, realCharger } from "./settings/FuseSection";
import { GeneralSection } from "./settings/GeneralSection";
import { PriceSection } from "./settings/PriceSection";
import { BatterySection, SolarSection } from "./settings/SolarSection";
import { VehicleFields } from "./settings/VehicleSection";
import { useSettingsForm } from "./settings/useSettingsForm";

export const STEPS = ["welcome", "charger", "fuse", "price", "solar", "vehicle", "done"] as const;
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

  const setStep = (n: number) => {
    setStepState(n);
    f.clearError();
    try {
      window.sessionStorage.setItem(STEP_KEY, String(n));
    } catch {
      // ignore
    }
  };

  // Prefill the timezone once, while it is still the default.
  useEffect(() => {
    if (saved && hints.time_zone && saved.site.timezone === "Europe/Helsinki" && hints.time_zone !== saved.site.timezone) {
      patch("site", { timezone: hints.time_zone });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hints.time_zone, saved === null]);

  if (!form || !saved) {
    return <div className="py-20 text-center text-sm text-slate-500">{f.loadError ?? "…"}</div>;
  }

  // Skip and Finish: store only reviewed settings plus the flag.
  const complete = async () => {
    const done = await f.save({ ...saved, site: { ...saved.site, setup_complete: true } });
    if (!done) return;
    clearStep();
    onDone(done);
  };

  const next = async () => {
    if (await f.save()) setStep(step + 1);
  };

  const id = STEPS[step];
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
    const fuse: [Status, string] =
      meter === "noMeter"
        ? realCharger(form) ? ["warn", r.noMeter] : ["unused", r.noMeterUnused]
        : meter === "noPhases" ? ["ok", r.noPhases] : ["ok", r.fuseOk];
    const h = form.home_assistant;
    return [
      { key: "charger", to: 1, status: charger[0], reason: charger[1] },
      { key: "fuse", to: 2, status: fuse[0], reason: fuse[1] },
      { key: "price", to: 3, status: h.price_entity ? "ok" : "warn", reason: h.price_entity ? r.priceOk : r.priceMissing },
      { key: "solar", to: 4, status: h.solar_power_entity ? "ok" : "unused", reason: h.solar_power_entity ? r.solarOk : r.solarNone },
      {
        key: "vehicle", to: 5, status: vehicle ? "ok" : "warn",
        reason: vehicle ? `${vehicle.name} · ${vehicle.capacity_kwh} kWh` : r.vehicleNone,
      },
    ];
  })();

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4">
      <ol className="flex flex-wrap gap-2 text-xs">
        {STEPS.map((k, i) => (
          <li key={k} aria-current={i === step ? "step" : undefined} className={i === step ? "font-semibold text-[var(--evcc-accent,#16a34a)]" : "opacity-60"}>
            {i + 1}. {s.steps[k].title}
          </li>
        ))}
      </ol>

      <div className="evcc-card space-y-4 p-4">
        <div>
          <h1 className="text-lg font-semibold">{s.steps[id].title}</h1>
          <p className="text-sm opacity-70">{s.steps[id].intro}</p>
        </div>

        {id === "welcome" && (
          <>
            <GeneralSection {...sp} />
            {snapshot?.telemetry.ha_connected ? (
              <p className="text-sm">✓ {s.haConnected}</p>
            ) : (
              <HaConnection {...sp}
                onTested={(ok) => ok && void f.reloadEntities(form.home_assistant.url, form.home_assistant.token)} />
            )}
          </>
        )}
        {id === "charger" && <ChargerSection {...sp} snapshot={snapshot} lanHost={hints.lan_host} timeZone={form.site.timezone} />}
        {id === "fuse" && <FuseSection {...sp} />}
        {id === "price" && <PriceSection {...sp} />}
        {id === "solar" && (
          <>
            <SolarSection {...sp} />
            <BatterySection {...sp} />
          </>
        )}
        {id === "vehicle" && (
          <>
            {vehicle && (
              <VehicleFields vehicle={vehicle} entities={entities} wizard
                onChange={(p) => f.patchVehicle(vehicle.id, p)} />
            )}
            <p className="text-sm opacity-70">{s.vehicleMoreHint}</p>
          </>
        )}
        {id === "done" && (
          <ul className="space-y-2">
            {rows.map((r) => (
              <li key={r.key} className="evcc-inset flex items-center justify-between gap-2 p-2 text-sm">
                <span>
                  {r.status === "ok" ? "✓" : r.status === "warn" ? "⚠" : "–"} <b>{s.rows[r.key]}</b>:{" "}
                  {r.status === "unused" ? `${s.notUsed}. ` : ""}{r.reason}
                </span>
                {r.status === "warn" && (
                  <button type="button" className="underline" aria-label={`${s.fix} ${s.rows[r.key]}`} onClick={() => setStep(r.to)}>{s.fix}</button>
                )}
              </li>
            ))}
          </ul>
        )}

        {f.error && <p className="text-sm text-rose-600">{f.error}</p>}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" className="evcc-inset rounded-xl px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50" disabled={step === 0} onClick={() => setStep(step - 1)}>{s.back}</button>
          {id === "done" ? (
            <button type="button" className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50" disabled={f.saving} onClick={() => void complete()}>{s.finish}</button>
          ) : (
            <button type="button" className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50" disabled={f.saving} onClick={() => void next()}>{s.next}</button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs opacity-70">
        <button type="button" className="underline disabled:opacity-50" disabled={f.saving} onClick={() => void complete()}>{s.skipSetup}</button>
        <span>{s.skippedNote}</span>
      </div>
    </div>
  );
}
