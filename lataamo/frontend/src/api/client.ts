import type {
  AppSettings,
  ChargeMode,
  HaValidationResult,
  LiveSnapshot,
  PlannerTargetType,
  PricesResponse,
  SessionsResponse,
} from "../types/api";

function apiUrl(relativePath: string): string {
  const basePath = window.location.pathname.endsWith("/")
    ? window.location.pathname
    : `${window.location.pathname}/`;
  return `${basePath}${relativePath.replace(/^\.?\//, "")}`;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getStatus: () => apiFetch<LiveSnapshot>("./api/status"),
  setMode: (mode: ChargeMode) =>
    apiFetch<LiveSnapshot>("./api/mode", {
      method: "POST",
      body: JSON.stringify({ mode }),
    }),
  updatePlanner: (payload: {
    planner_enabled?: boolean;
    planner_target_type?: PlannerTargetType;
    planner_target_value?: number;
    planner_departure_time?: string;
    price_threshold_enabled?: boolean;
    price_threshold_c?: number;
    solar_forecast_enabled?: boolean;
  }) =>
    apiFetch<LiveSnapshot>("./api/planner", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSimulator: (payload: {
    plugged?: boolean;
    soc_pct?: number;
    solar_w?: number;
    house_base_w?: number;
    sauna_spike_w?: number;
  }) =>
    apiFetch<LiveSnapshot>("./api/simulator", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getPrices: () => apiFetch<PricesResponse>("./api/prices"),
  getSessions: () => apiFetch<SessionsResponse>("./api/sessions"),
  getSettings: () => apiFetch<AppSettings>("./api/settings"),
  saveSettings: (settings: AppSettings) =>
    apiFetch<AppSettings>("./api/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  validateHa: (url: string, token: string, entities: Record<string, string>) =>
    apiFetch<HaValidationResult>("./api/settings/validate-ha", {
      method: "POST",
      body: JSON.stringify({ url, token, entities }),
    }),
  ocppCommand: (action: string) =>
    apiFetch<{ ok: boolean; message: string }>("./api/settings/ocpp/command", {
      method: "POST",
      body: JSON.stringify({ action }),
    }),
};
