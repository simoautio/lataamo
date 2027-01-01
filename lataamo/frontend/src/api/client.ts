import type {
  AppSettings,
  ChargeMode,
  TemporaryAction,
  PlanPreview,
  ControlEventRecord,
  HaEntityItem,
  HaValidationResult,
  LiveSnapshot,
  OcppResult,
  LogEntry,
  PlannerTargetType,
  PlanStrategy,
  PricesResponse,
  SetupHints,
  RepeatingPlan,
  RfidTags,
  SessionHistoryData,
  SessionSample,
  SessionSummary,
  SessionsResponse,
} from "../types/api";

export function apiUrl(relativePath: string): string {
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
    let message = text || `HTTP ${res.status}`;
    try {
      const { detail } = JSON.parse(text);
      if (typeof detail === "string") message = detail;
      else if (Array.isArray(detail))
        message = detail.map((d) => `${(d.loc ?? []).slice(-1)[0] ?? ""}: ${d.msg}`).join("; ");
    } catch {
      // not JSON: keep the raw text
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export type ReplayMetrics = {
  cost: number; solar: number; kwh: number; grid: number; export: number;
  starts: number; stops: number; net: number; met: boolean | null;
};
export type ReplayRun = {
  start: string; departure: string; shadow: boolean; samples: number;
  needed: number; observed: ReplayMetrics; simulated: ReplayMetrics;
};

export const api = {
  replay: () => apiFetch<{runs:ReplayRun[]}>("./api/replay?days=28"),
  getStatus: () => apiFetch<LiveSnapshot>("./api/status"),
  setAccessPolicy: (enabled: boolean) =>
    apiFetch<LiveSnapshot>("./api/access/settings", { method: "POST", body: JSON.stringify({ enabled }) }),
  setAccess: (action: "allow" | "lock", connection_id: string | null) =>
    apiFetch<LiveSnapshot>("./api/access", { method: "POST", body: JSON.stringify({ action, connection_id }) }),
  getTags: () => apiFetch<RfidTags>("./api/tags"),
  learnTag: () => apiFetch<RfidTags>("./api/tags/learn", { method: "POST" }),
  stopLearning: () => apiFetch<RfidTags>("./api/tags/learn", { method: "DELETE" }),
  saveTag: (name: string) => apiFetch<RfidTags>("./api/tags", { method: "POST", body: JSON.stringify({ name }) }),
  removeTag: (id: number) => apiFetch<RfidTags>(`./api/tags/${id}`, { method: "DELETE" }),
  setTemporary: (action: TemporaryAction) =>
    apiFetch<LiveSnapshot>("./api/temporary", { method: "POST", body: JSON.stringify({ action }) }),
  updateSchedule: (windows: AppSettings["smart"]["schedule"], previous: AppSettings["smart"]["schedule"]) =>
    apiFetch<LiveSnapshot>("./api/schedule", { method: "PUT", body: JSON.stringify({ windows, previous }) }),
  setMode: (mode: ChargeMode) =>
    apiFetch<LiveSnapshot>("./api/mode", {
      method: "POST",
      body: JSON.stringify({ mode }),
    }),
  selectVehicle: (vehicle_id: string) =>
    apiFetch<LiveSnapshot>("./api/vehicle/select", {
      method: "POST",
      body: JSON.stringify({ vehicle_id }),
    }),
  setVehicleSoc: (soc_pct: number | null) =>
    apiFetch<LiveSnapshot>("./api/vehicle/soc", {
      method: "POST",
      body: JSON.stringify({ soc_pct }),
    }),
  updateVehicleLimits: (payload: {
    limit_soc_pct?: number;
    min_soc_pct?: number;
    limit_energy_kwh?: number;
    max_current_a?: number;
    min_current_a?: number;
    phases_configured?: 0 | 1 | 3;
  }) =>
    apiFetch<LiveSnapshot>("./api/vehicle/limits", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  updateBatterySettings: (payload: {
    boost_active?: boolean;
    priority_soc_pct?: number;
    buffer_soc_pct?: number;
    buffer_start_soc_pct?: number;
    boost_min_soc_pct?: number;
    grid_charge_lock?: boolean;
  }) =>
    apiFetch<LiveSnapshot>("./api/battery/settings", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updatePlanner: (payload: {
    planner_enabled?: boolean;
    planner_target_type?: PlannerTargetType;
    planner_target_value?: number;
    planner_departure_time?: string;
    planner_strategy?: PlanStrategy;
    planner_precondition_min?: number;
    planner_departure_margin_min?: number;
    planner_auto_margin?: boolean;
    expected_revision?: string;
    activate_smart?: boolean;
    repeating_plans?: RepeatingPlan[];
    solar_forecast_enabled?: boolean;
    guest_plan_enabled?: boolean;
    guest_hours?: number;
    guest_departure_time?: string;
  }) =>
    apiFetch<LiveSnapshot>("./api/planner", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  previewPlanner: (payload: {
    target_type: PlannerTargetType;
    target_value: number;
    departure_time: string;
    strategy: PlanStrategy;
    precondition_min?: number;
    departure_margin_min?: number;
    auto_margin?: boolean;
    solar_forecast_enabled?: boolean;
  }) =>
    apiFetch<PlanPreview>("./api/planner/preview", {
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
  getSessions: (period = "30d", vehicle_id = "all") =>
    apiFetch<SessionsResponse>(
      `./api/sessions?period=${encodeURIComponent(period)}&vehicle_id=${encodeURIComponent(vehicle_id)}`
    ),
  patchSession: (
    id: number,
    payload: { vehicle_id?: string; odometer_km?: number; notes?: string }
  ) =>
    apiFetch<SessionSummary>(`./api/sessions/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteSession: (id: number) =>
    apiFetch<{ deleted: boolean; id: number }>(`./api/sessions/${id}`, {
      method: "DELETE",
    }),
  getSessionSamples: (id: number) =>
    apiFetch<SessionSample[]>(`./api/sessions/${id}/samples`),
  getSessionHistory: (id: number) =>
    apiFetch<SessionHistoryData>(`./api/sessions/${id}/history`),
  exportSessionsCsvUrl: (period = "all", vehicle_id = "all") =>
    apiUrl(
      `./api/sessions/export.csv?period=${encodeURIComponent(period)}&vehicle_id=${encodeURIComponent(vehicle_id)}`
    ),
  exportSettingsJsonUrl: () => apiUrl("./api/settings/export.json"),
  getEvents: (limit = 50) =>
    apiFetch<ControlEventRecord[]>(`./api/events?limit=${limit}`),
  getDashboard: () => apiFetch<AppSettings>("./api/dashboard"),
  getSettings: () => apiFetch<AppSettings>("./api/settings"),
  getHints: () => apiFetch<SetupHints>("./api/settings/hints"),
  appearance: (patch: Partial<Pick<AppSettings["site"], "language" | "theme">>) =>
    apiFetch<AppSettings>("./api/settings/appearance", {method:"PATCH",body:JSON.stringify(patch)}),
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
  listHaEntities: (url?: string, token?: string) =>
    apiFetch<{ entities: HaEntityItem[]; error?: string | null }>("./api/settings/ha/entities", {
      method: "POST",
      body: JSON.stringify({ url, token }),
    }),
  autodetectHaEntities: (url?: string, token?: string) =>
    apiFetch<{ suggestions: Record<string, string> }>("./api/settings/ha/autodetect", {
      method: "POST",
      body: JSON.stringify({ url, token }),
    }),
  listPhones: () => apiFetch<{ phones: string[] }>("./api/settings/ha/phones"),
  testPhone: (service: string) =>
    apiFetch<{ ok: boolean }>("./api/settings/ha/test-phone", {
      method: "POST",
      body: JSON.stringify({ service }),
    }),
  ocppCommand: (action: string) =>
    apiFetch<{ ok: boolean; message: string; latency_ms?: number; result?: OcppResult }>("./api/settings/ocpp/command", {
      method: "POST",
      body: JSON.stringify({ action }),
    }),
  getLogs: (category = "all") =>
    apiFetch<{ entries: LogEntry[] }>(`./api/logs?category=${encodeURIComponent(category)}`),
  getDiagnosticsReport: () => apiFetch<{ text: string }>("./api/diagnostics/report"),
};
