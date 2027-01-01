import assert from "node:assert/strict";
import { createElement } from "react";
import { plain, renderToStaticMarkup } from "./helpers/render.mjs";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { ChargingTimeline } = await server.ssrLoadModule("/src/components/ChargingTimeline.tsx");
  const plan = {
    generated_at: "2026-12-15T21:10:00Z",
    departure_at: "2026-12-15T22:10:00Z",
    energy_by_slot: {
      "2026-12-15T22:00:00Z": 1,
      "2026-12-15T21:15:00Z": 2,
      "2026-12-15T21:00:00Z": 0.5,
    },
    estimated_cost: 0.42,
    estimated_grid_cost: 0.37, estimated_savings: 0.12, strategy: "cheapest",
    awaiting_tomorrow_prices: true,
  };
  const { ChargingPlanModal, chargingMinutes } = await server.ssrLoadModule("/src/components/modals/ChargingPlanModal.tsx");
  const smart = { planner_enabled: false, planner_target_type: "soc", planner_target_value: 80,
    planner_departure_time: "07:00", active_vehicle_id: "car", repeating_plans: [{id:"wk", departure_time:"07:00",
    strategy:"cheapest", target_type:"soc", target_value:80, active:true, weekdays:[0,1,2]}] };
  const editor = (snapshot, overrides = {}, startRoutines = false) => renderToStaticMarkup(createElement(ChargingPlanModal, {
    settings: { site:{timezone:"Europe/Helsinki"}, smart:{...smart,...overrides}, vehicles:[] }, snapshot, startRoutines,
  }));
  assert.match(editor({telemetry:{vehicle_soc_pct:45}}), /60%.*80%.*90%.*100%.*Departure.*More options/);
  assert.match(editor({telemetry:{}}), /value="soc" selected=.*value="80"/);
  const unknown = { charger: {vehicle_plugged:true}, active_vehicle: {capacity_kwh:77}, telemetry: {vehicle_soc_source:"assumed"} };
  assert.match(editor(unknown), /Target %.*Battery level now.*empty 77 kWh battery.*Departure/);
  assert.doesNotMatch(editor(unknown, {planner_target_type:"kwh"}), /Battery level now/);
  assert.doesNotMatch(editor({telemetry:{vehicle_soc_pct:45}}), /Battery level now/);
  assert.match(editor({telemetry:{}}, {planner_enabled:true}), /value="soc" selected=.*value="80"/);
  assert.match(editor({plan:{...plan, source_plan_id:"wk",target_type:"soc",target_value:90}}), /This departure only.*value="90".*type="time"/);
  assert.match(editor({}, {}, true), /Weekdays.*Weekends/);
  assert.equal(chargingMinutes(plan), 30);
  const render = (overrides = {}, smart = true) => renderToStaticMarkup(
    createElement(ChargingTimeline, { plan: { ...plan, ...overrides }, smart, timeZone: "Europe/Helsinki" })
  );
  const html = render();
  const { StrategyComparison, EfficiencyNote } = await server.ssrLoadModule(
    "/src/components/StrategyComparison.tsx"
  );
  const compare = (fi, comparisons) => renderToStaticMarkup(createElement(StrategyComparison, {
    fi, locale: fi ? "fi-FI" : "en-GB", timeZone: "Europe/Helsinki",
    comparisons, selected: "solar", onSelect: () => {},
  }));
  const row = {
    strategy: "solar", estimated_cost: 0.42, grid_kwh: 1, expected_solar_kwh: 3,
    estimated_finish_at: "2026-12-15T22:10:00Z",
  };
  const choices = compare(false, [row]);
  assert.equal(choices.match(/<button /g).length, 5);
  assert.equal(choices.match(/aria-pressed="true"/g).length, 1);
  assert.match(choices, /Solar first.*€0\.42.*75%.*Wed,? 00:10/);
  assert.doesNotMatch(compare(false, []), /€0\.00/);
  const shortChoice = compare(true, [{ ...row, deadline_warning: true, shortfall_kwh: 1.5 }]);
  assert.match(shortChoice, /Aurinko ensin.*1[.,]5.*kWh/);
  assert.doesNotMatch(shortChoice, /00[.:]10/);
  const note = (learned, sample_count) => renderToStaticMarkup(createElement(EfficiencyNote, {
    fi: false, estimate: { value: 0.83, learned, sample_count },
  }));
  assert.match(note(true, 5), /83%.*5 sessions/);
  assert.match(note(false, 2), /83%.*2 of 3/);
  assert.match(render({ estimated_finish_at: "2026-12-15T22:03:00Z" }), /Wed,? 00:03/);
  const { SessionDetailModal } = await server.ssrLoadModule("/src/components/modals/SessionDetailModal.tsx");
  const detail = (overrides = {}) => renderToStaticMarkup(createElement(SessionDetailModal, {
    vehicles: [], session: {
      id: 1, started_at: plan.generated_at, ended_at: plan.departure_at, status: "completed",
      total_kwh: 10, solar_kwh: 1, grid_kwh: 9, solar_share_pct: 10, avg_price_c_kwh: 12,
      odometer_km: null, total_cost: 1.2, estimated_savings: 0, planned_kwh: 10, planned_grid_cost: 1.1,
      ...overrides,
    },
  }));
  assert.match(detail(), /Initial grid estimate.*€1\.10.*€1\.20/);
  assert.doesNotMatch(detail({ planned_grid_cost: null }), /Initial grid estimate/);
  assert.doesNotMatch(detail({ status: "active" }), /Initial grid estimate/);
  assert.equal(html.match(/<li /g).length, 2);
  assert.match(html, /Now – Tue,? 23:30.*2\.5 kWh.*Wed,? 00:00 – Wed,? 00:10.*1\.0 kWh/);
  const { PlanPanel } = await server.ssrLoadModule("/src/components/PlanPanel.tsx");
  const panel = (plugged, withPlan = true, overrides = {}) => renderToStaticMarkup(createElement(PlanPanel, {
    timeZone: "Europe/Helsinki",
    onOpenPlanModal: () => {},
    snapshot: {
      mode: "smart", schedule_change: "", shadow_mode: false,
      charger: { vehicle_plugged: plugged },
      plan: withPlan
        ? { ...plan, target_type: "hours", target_value: 1, grid_kwh: 3, expected_solar_kwh: 0.5, ...overrides }
        : null,
    },
  }));
  const guest = panel(true);
  assert.match(guest, /Charging schedule/);
  assert.equal(guest.match(/€0\.42/g).length, 1);
  assert.match(guest, /Some prices are estimates/);
  const provisional = panel(true, true, { known_grid_kwh: 2, estimated_grid_kwh: 1 });
  assert.match(provisional, /Known prices.*2.0 kWh.*Estimates.*1.0 kWh/);
  assert.doesNotMatch(panel(true, true, { awaiting_tomorrow_prices: false }), /Estimates/);
  assert.doesNotMatch(panel(false), /Charging schedule/);
  assert.match(panel(false), /€0\.42/);
  assert.match(panel(true, false), /No plan/);
  assert.doesNotMatch(html, /Preview only/);
  assert.match(render({}, false), /Preview only/);
  assert.match(render({ energy_by_slot: {} }), /Target reached/);
  const warning = render({ energy_by_slot: {}, deadline_warning: true, message: "Battery level unavailable" });
  assert.match(warning, /Battery level unavailable/);
  assert.doesNotMatch(warning, /Target reached|€/);

  const { LoadpointCard } = await server.ssrLoadModule("/src/components/LoadpointCard.tsx");
  const dashboard = (overrides = {}, planOverrides = {}, view, stale = false) => renderToStaticMarkup(createElement(LoadpointCard, {
    view, stale,
    settings: null,
    snapshot: {
      mode: "smart", control_state: "connected_standby", reason_code: "standby_smart_plan",
      charger: { vehicle_plugged: true, protocol_version: "mock", power_w: 0, status: "SuspendedEVSE" },
      telemetry: { vehicle_soc_pct: 42, vehicle_range_km: null },
      session_duration_s: 120, ocpp_diagnostics: {},
      plan: { ...plan, target_type: "soc", target_value: 80, estimated_savings: 0.18,
        grid_kwh: 3, expected_solar_kwh: 0.5, next_planned_start: "2026-12-15T21:15:00Z",
        estimated_finish_at: plan.departure_at, ...planOverrides },
      ...overrides,
    },
  }));
  assert.match(dashboard({}, { configured_power_kw: 5.5, power_range_kw: [4.14, 8.97] }),
    /Planning power.*5\.5 kW.*4\.1–9\.0 kW/);
  const current = {
    peak_a: 11, peak_kw: 7.5, limit_a: 13, phases: 3,
    history: [11, 12, 11, 8].map((current_a, i) => ({
      timestamp: `2026-12-15T2${3-i}:00:00Z`, current_a, power_kw: [7.5, 8.28, 7.5, 5.52][i],
    })),
  };
  const learned = dashboard({ plan_on_track:true, current_estimate: current, charger: {vehicle_plugged:true, connected:true, status:"SuspendedEVSE", protocol_version:"ocpp1.6"} }, { configured_power_kw: 7.5, learned_current_a: 11 });
  assert.match(learned, /42% → 80%.*Estimated maximum power.*7\.5 kW.*11 A.*Start.*Ready by/s);
  assert.match(learned, /11 A.*12 A.*8\.3 kW.*8 A.*5\.5 kW/);
  assert.match(dashboard({ telemetry: { vehicle_soc_pct: null },
    current_estimate: { ...current, peak_a: null, peak_kw: null, history: current.history.slice(0, 2) },
  }, { configured_power_kw: 8.97 }), /9\.0 kW.*2\/4/);
  assert.match(dashboard({ current_estimate: current, active_vehicle: { planning_power_kw: 6 } },
    { configured_power_kw: 6, power_source: "manual" }), /Manual planning power.*6 kW.*7\.5 kW/);
  const catchup = dashboard({}, { configured_power_kw: 7.5, learned_current_a: 11, recent_power_kw: 5.52 });
  assert.match(catchup, /Estimated maximum power.*7\.5 kW.*5\.5 kW.*departure/s);
  assert.doesNotMatch(learned, /Charging has slowed/);
  const waiting = dashboard({ access: "pending", connection_id: "cable",
    charger: {connected: true, vehicle_plugged: true, power_w: 0, status: "Preparing"} });
  assert.match(waiting, /Allow charging/);
  assert.doesNotMatch(waiting, /Charge 30 min|Ready by/);
  assert.match(dashboard({access: "approved"}), /Lock now/);
  const summary = dashboard().split("<details")[0];
  const primaryModes = html => html.match(/aria-label="Charging mode"[^>]*>(.*?)<\/div>/s)?.[1] ?? "";
  assert.match(primaryModes(dashboard()), />Off<.*>Smart<.*>Solar<.*>Now</s);
  assert.match(primaryModes(dashboard({mode:"pv"})), /aria-pressed="true"[^>]*>.*?>Solar</s);
  assert.match(dashboard({mode:"schedule"}), /aria-pressed="true"[^>]*>.*?>Timer</s);
  assert.match(dashboard(), />Solar<.*>Timer<.*Edit target.*Charging details/s);
  assert.doesNotMatch(dashboard(), /More charging modes/);
  const live = {plan_on_track:true, charger: {vehicle_plugged:true, connected:true, status:"Preparing", power_w:0}};
  assert.match(dashboard(live), /On track/);
  assert.doesNotMatch(dashboard({ ...live, control_state:"vehicle_full",reason_code:"limit_energy_reached" }), /On track|Ready by/);
  assert.doesNotMatch(dashboard({ ...live, control_state:"charging" }), /On track|Ready by/);
  assert.doesNotMatch(dashboard({ ...live, plan_on_track:false }), /On track|Ready by/);
  assert.doesNotMatch(dashboard(live, {}, undefined, true), /On track|Ready by/);
  assert.doesNotMatch(dashboard({ ...live, access:"locked" }), /On track|Ready by/);
  assert.doesNotMatch(dashboard({ ...live, telemetry:{vehicle_target_soc_pct:60} }), /On track|Ready by/);
  assert.match(dashboard({ ...live, telemetry:{vehicle_target_soc_pct:60} }), /car.*60%/i);
  assert.doesNotMatch(dashboard(live, {deadline_warning:true,shortfall_kwh:2}), /On track/);
  assert.doesNotMatch(dashboard(), /On track/);
  assert.match(summary, /Demo</);
  assert.match(summary, /42% → 80%/);
  assert.match(summary, /Start.*End.*Departure/);
  assert.doesNotMatch(summary, /Ready by/);
  const buffered = panel(true, true, {
    departure_margin_min: 30, charge_by: "2026-12-15T21:40:00Z",
  });
  assert.match(buffered, /30 min buffer.*23:40/);
  assert.doesNotMatch(buffered, /Uses learned charging power/);
  const reduced = panel(true, true, {
    departure_margin_min: 30, charge_by: "2026-12-15T22:00:00Z", margin_reduced: true,
  });
  assert.match(reduced, /Buffer reduced.*10 min/);
  assert.doesNotMatch(guest, /buffer|learned charging power/);
  const optimistic = dashboard({
    power_estimate: { schedule_risk: true, bands: [], charge_minutes: 155, target_soc_pct: 80 },
  });
  assert.doesNotMatch(optimistic, /Ready by/);
  assert.match(summary, /€0\.42.*€0\.18/);
  assert.match(summary, /Some prices are estimates/);
  assert.match(dashboard(), /<details.*Charging schedule/);
  assert.match(dashboard({ mode: "now" }).split("<details")[0], /Preview only/);
  const short = dashboard({}, { deadline_warning: true, shortfall_kwh: 2 }).split("<details")[0];
  assert.match(short, /Short of target by 2.00 kWh/);
  assert.doesNotMatch(short, /Ready by/);
  const real = dashboard({ charger: { protocol_version: "ocpp1.6", power_w: 0, status: "Available" }, plan: null });
  assert.doesNotMatch(real, /Simulation mode/);
  assert.equal(real.match(/Set schedule/g)?.length, 1);
  const charging = {
    control_state: "charging", reason_code: "charging_plan_slot", reason_params: { amps: 6 },
    charger: { vehicle_plugged: true, protocol_version: "ocpp1.6", power_w: 4140, status: "Charging" },
    estimated_remaining_s: 7200,
  };
  assert.doesNotMatch(dashboard(charging), /~2 h 0 min/);
  assert.match(dashboard({ ...charging, mode: "now" }), /~2 h 0 min/);
  assert.match(dashboard({ ...charging, charger: { ...charging.charger, power_w: 0 } }), /Waiting for charging to start/);
  assert.match(dashboard(charging), /Charging now.*Charging as scheduled/i);
  const { defaults, readView } = await server.ssrLoadModule("/src/dashboardView.ts");
  assert.deepEqual(readView(), defaults);
  globalThis.localStorage = { getItem: () => '{"layout":"oops","chart":false,"metrics":"no"}' };
  assert.deepEqual(readView(), { ...defaults, chart: false });
  const wall = { ...defaults, layout: "wall" };
  const screen = dashboard(charging, {}, wall);
  assert.match(primaryModes(screen), />Smart<.*>Solar</s);
  // Every mode, Timer included, stays large enough to read and tap on a wall display.
  const modeButton = (html, label) => html.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*>${label}</span></button>`, "s"))?.[0] ?? "";
  for (const label of ["Off", "Smart", "Solar", "Now", "Timer"])
    assert.match(modeButton(screen, label), /min-h-16[^"]*sm:min-h-20 sm:text-lg/, label);
  assert.doesNotMatch(modeButton(dashboard(), "Timer"), /min-h-16/);
  assert.match(screen, /4.1 kW/);
  assert.match(screen, /42%/);
  assert.doesNotMatch(screen, /Saved \(30d\)|Charging schedule|type="range"/);
  assert.match(dashboard({ access:"pending", connection_id:"cable" }, {}, wall), /Allow charging/);
  assert.match(dashboard({control_state:"fault",reason_code:"charger_fault"}, {}, wall), /Charger reported hardware fault/);
  const noSoc = dashboard({ telemetry: {vehicle_soc_pct:null},active_session:{total_kwh:5.54}}, {}, wall);
  assert.match(noSoc, /5.5 kWh/);
  assert.doesNotMatch(noSoc, /0%|NaN|undefined/);
  const compact = { ...defaults, layout: "compact", metrics:false, quick:false, savings:false };
  assert.match(dashboard({}, {}, compact), /<summary.*Charge limit/);
  assert.doesNotMatch(dashboard({}, {}, compact), /Charge 30 min|Saved \(30d\)|>Duration</);
  assert.match(dashboard({timestamp:"2026-12-15T20:45:00Z",temporary:{action:"pause_30",until:"2026-12-15T21:15:00Z",return_mode:"smart"}}, {}, compact), /Paused · 30 min.*Cancel/);
  const expiredReadings = dashboard({ ...charging, charger: { ...charging.charger, meter_stale:true,
    phase_currents_a:[7.8, 7.8, 7.8] } });
  assert.doesNotMatch(expiredReadings, /L1 · 7.8 A/);
  assert.match(dashboard({mode:"schedule"}), /Car battery.*42%/);
  const fault = dashboard({ control_state: "fault", reason_code: "charger_fault" });
  assert.match(fault, /Charger reported hardware fault/);
  assert.doesNotMatch(fault, /Ready by/);
  const blocked = dashboard({ mode: "now" }, { grid_kwh: 0, expected_solar_kwh: 0, energy_by_slot: {}, deadline_warning: true, message: "Battery level unavailable" });
  assert.match(blocked, /Battery level unavailable/);
  assert.doesNotMatch(blocked, /Ready by|Target reached/);
  const { formatStatusReason: statusReason, formatChargerStatus } = await server.ssrLoadModule("/src/i18n/formatReason.ts");
  const formatStatusReason = (...args) => plain(statusReason(...args));
  const minimum = {
    reason_code: "charging_min_soc", reason_params: { amps: 13, soc: 19, min_soc: 20 },
    target_current_a: 13, charger: { connected: true, measured_current_a: 8, offered_current_a: 13 },
  };
  assert.match(formatStatusReason(minimum, "fi", "fi-FI"), /Vähimmäisvaraus.*pyyntö 13 A · toteutunut 8 A/);
  assert.match(formatStatusReason({ ...minimum, charger: { ...minimum.charger, reported_offer_a: 13 } },
    "fi", "fi-FI"), /pyyntö 13 A · tarjottu 13 A · toteutunut 8 A/);
  assert.match(formatStatusReason({ ...minimum, reason_code: "charging_plan_slot" }, "en", "en-GB"),
    /requested 13 A · actual 8 A/);
  assert.doesNotMatch(formatStatusReason({ ...minimum, charger: { ...minimum.charger, meter_stale: true } },
    "fi", "fi-FI"), /toteutunut|ladataan 13/);
  const solarWait = { reason_code: "standby_smart_waiting" };
  assert.match(formatStatusReason(solarWait, "fi", "fi-FI"), /ylijäämää.*lähtöaika/);
  assert.match(formatStatusReason(solarWait, "en", "en-GB"), /solar.*departure/);
  const next = { reason_code: "standby_smart_plan", plan: {next_planned_start:"2026-12-15T21:15:00Z"} };
  const cheaper = { ...next, plan: { ...next.plan, strategy: "cheapest", estimated_savings: 2 } };
  assert.match(formatStatusReason(cheaper, "fi", "fi-FI"), /edullisempaa/);
  assert.doesNotMatch(formatStatusReason(next, "fi", "fi-FI"), /edullisempaa/);
  assert.match(formatStatusReason(next, "fi", "fi-FI", "Europe/Helsinki"), /23[.:]15/);
  assert.match(dashboard({ ...charging, charger:{...charging.charger, meter_stale:true} }, {}, wall), /Meter data outdated/);
  assert.doesNotMatch(dashboard({ ...charging, charger:{...charging.charger, meter_stale:true} }, {}, wall), /4.1 kW|Charging now/);
  const mixed = { reason_code: "charging_pv", reason_params: { amps: 6, pv_a: 4 } };
  assert.match(formatStatusReason(mixed, "en", "en-GB"), /solar and grid/);
  assert.match(formatStatusReason(mixed, "fi", "fi-FI"), /verkosta/);
  assert.equal(formatChargerStatus("Faulted", "fi"), "Vikatila");
  assert.equal(formatChargerStatus("SuspendedEVSE", "fi"), "Laturi keskeytti");
  assert.equal(formatChargerStatus("SuspendedEV", "en"), "Paused by car");
  assert.equal(formatChargerStatus("VendorState", "en"), "Vendor State");
} finally {
  await server.close();
}
