import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { gridPairHint, validGridPair } from "../../gridMeter";
import type { AppSettings, HaEntityItem, LiveSnapshot, SetupHints, VehicleProfile } from "../../types/api";

export type Section = Exclude<keyof AppSettings, "vehicles" | "ha_supervisor_managed" | "can_admin" | "has_grid_meter" | "settings_revision">;
export type Patch = <K extends Section>(section: K, partial: Partial<AppSettings[K]>) => void;
export type SectionProps = {
  form: AppSettings;
  patch: Patch;
  entities: HaEntityItem[];
  wizard?: boolean;
  snapshot?: LiveSnapshot | null;
};

/** Autodetect suggestion key -> form field. */
export const SUGGESTION_FIELDS: Record<string, [Section, string]> = {
  price_entity: ["home_assistant", "price_entity"],
  solar_forecast_entity: ["home_assistant", "solar_forecast_entity"],
  solar_forecast_tomorrow_entity: ["home_assistant", "solar_forecast_tomorrow_entity"],
  grid_power_entity: ["home_assistant", "grid_power_entity"],
  solar_power_entity: ["home_assistant", "solar_power_entity"],
  co2_entity: ["home_assistant", "co2_entity"],
  battery_soc_entity: ["battery", "soc_entity"],
  battery_power_entity: ["battery", "power_entity"],
};

const NO_HINTS: SetupHints = { time_zone: null, lan_host: null };

/** Settings form state shared by the Settings page and the setup wizard. */
export function useSettingsForm() {
  const [form, setForm] = useState<AppSettings | null>(null);
  const [saved, setSaved] = useState<AppSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entities, setEntities] = useState<HaEntityItem[]>([]);
  const [loadingEntities, setLoadingEntities] = useState(false);
  const [entitiesError, setEntitiesError] = useState<string | null>(null);
  const entityRequest = useRef(0);
  const [hints, setHints] = useState<SetupHints>(NO_HINTS);

  const reloadEntities = useCallback(async (url?: string, token?: string) => {
    const request = ++entityRequest.current;
    setLoadingEntities(true);
    try {
      const res = await api.listHaEntities(url, token);
      if (request === entityRequest.current) {
        setEntities(res.entities || []);
        setEntitiesError(res.error ?? null);
      }
    } catch (err) {
      if (request === entityRequest.current) {
        setEntities([]);
        setEntitiesError(`connect: ${err instanceof Error ? err.message : "request failed"}`);
      }
    } finally {
      if (request === entityRequest.current) setLoadingEntities(false);
    }
  }, []);

  useEffect(() => {
    api
      .getSettings()
      .then((s) => {
        setForm(s);
        setSaved(s);
        if (s.home_assistant.enabled && s.home_assistant.url) {
          void reloadEntities(s.home_assistant.url, s.home_assistant.token);
        }
      })
      .catch((err) => setLoadError(err instanceof Error ? err.message : String(err)));
    api.getHints().then(setHints).catch(() => {});
  }, [reloadEntities]);

  const patch: Patch = (section, partial) =>
    setForm((f) => f && { ...f, [section]: { ...f[section], ...partial } });

  const patchVehicle = (id: string, partial: Partial<VehicleProfile>) =>
    setForm(
      (f) => f && { ...f, vehicles: f.vehicles.map((v) => (v.id === id ? { ...v, ...partial } : v)) },
    );

  const setVehicles = (vehicles: VehicleProfile[]) => setForm((f) => f && { ...f, vehicles });

  const save = async (next: AppSettings | null = form): Promise<AppSettings | null> => {
    if (!next) return null;
    if (next.home_assistant.grid_meter_mode === "split" && !validGridPair(next.home_assistant)) {
      setError(gridPairHint(next.site.language === "fi"));
      return null;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await api.saveSettings(next);
      setSaved(updated);
      // Keep edits made while the request was in flight.
      setForm((f) => (f === next ? updated : f));
      return updated;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setSaving(false);
    }
  };

  /** Fill only empty fields; returns how many were filled. */
  const applySuggestions = (s: Record<string, string>, keys?: string[]): number => {
    if (!form) return 0;
    let filled = 0;
    const next: AppSettings = { ...form };
    for (const key of keys ?? Object.keys(s)) {
      const target = SUGGESTION_FIELDS[key];
      if (!target || !s[key]) continue;
      if (key === "grid_power_entity" && form.home_assistant.grid_meter_mode === "split") continue;
      const [section, field] = target;
      if (section === "battery" && !next.battery.enabled) continue;
      const current = next[section] as unknown as Record<string, unknown>;
      if (current[field]) continue;
      (next as unknown as Record<string, unknown>)[section] = { ...current, [field]: s[key] };
      filled++;
    }
    if (filled) setForm(next);
    return filled;
  };

  const dirty = Boolean(form && saved && JSON.stringify(form) !== JSON.stringify(saved));
  const reset = () => {
    if (saved) {
      setForm(saved);
      setError(null);
    }
  };

  return {
    form, saved, dirty, reset, loadError, patch, patchVehicle, setVehicles, save, saving, error, clearError: () => setError(null),
    entities, loadingEntities, entitiesError, reloadEntities, applySuggestions, hints,
  };
}
