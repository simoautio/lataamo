import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "./helpers/render.mjs";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { Diagnostics, AlertBanner } = await server.ssrLoadModule("/src/components/Diagnostics.tsx");
  const { syncNotifications } = await server.ssrLoadModule("/src/api/useFaultNotifications.ts");
  const since = "2026-12-17T06:00:00Z";
  const fault = { code: "current_mismatch", severity: "error", since };
  const snapshot = {
    timestamp: since, alerts: [fault, { code: "solar_sensor", severity: "warning", since }],
    charger: { connected: true, status: "Charging", power_w: 4000, requested_current_a: 0,
      offered_current_a: 6, measured_current_a: 13.5, last_meter_at: since, active_phases: 1 },
    telemetry: { grid_power_w: 0, solar_power_w: 0, sensor_health: [
      { key: "grid", status: "fresh", age_s: 0, limit_s: 60 },
      { key: "solar", status: "unavailable", age_s: null, limit_s: 60 },
    ] },
  };
  const render = (component, props) => renderToStaticMarkup(createElement(component, { snapshot, fi: false, ...props }));
  assert.match(render(AlertBanner, { onOpen: () => {} }), /role="alert".*Current exceeds limit.*View diagnostics/s);
  assert.match(render(AlertBanner), /role="alert".*Current exceeds limit/s);
  assert.doesNotMatch(render(AlertBanner), /View diagnostics/);
  assert.equal(render(AlertBanner, {snapshot: {...snapshot, alerts: []}}), "");
  const split = { ...snapshot, alerts: [{ ...fault, code: "sensor_stale" }],
    telemetry: { ...snapshot.telemetry, sensor_health: [
      { key: "grid_import", status: "unavailable", issue: "unit" },
      { key: "grid_export", status: "stale", age_s: 600, limit_s: 60 },
    ] } };
  assert.match(render(AlertBanner, { snapshot: split, fi: true }), /Teho verkosta.*W tai kW.*Teho verkkoon.*10 minuuttia sitten/);
  assert.match(render(Diagnostics, { snapshot: split }), /Power from grid.*instantaneous power.*Power to grid.*10 minutes ago/);
  const quiet = { ...split, telemetry: { ...split.telemetry, grid_export_w: 0, sensor_health: [
    { key: "grid_import", status: "fresh", age_s: 2, limit_s: 60 },
    { key: "grid_export", status: "stale", age_s: 60 * 86400, limit_s: 60 },
  ] } };
  const banner = render(AlertBanner, { snapshot: quiet, fi: true });
  assert.match(banner, /Myyntitehon lukema ei ole päivittynyt.*0 W.*60 päivää sitten.*myydään taas/);
  const importOnly = { ...quiet, alerts: [{ code: "grid_export_sensor", severity: "warning", since }] };
  assert.equal(render(AlertBanner, { snapshot: importOnly }), "");
  assert.match(render(Diagnostics, { snapshot: importOnly, fi: true }),
    /60 päivää sitten.*Verkkolataus on käytettävissä.*Ylijäämälataus odottaa/);
  quiet.telemetry.grid_export_w = 250;
  assert.doesNotMatch(render(AlertBanner, { snapshot: quiet, fi: true }), /myydään taas/);
  assert.match(render(AlertBanner, { snapshot: quiet }), /250 W.*60 days ago/);
  const content = render(Diagnostics, { timeZone: "UTC" });
  assert.match(content, /Requested.*0 A.*Offered.*6 A.*Measured.*13.5 A/);
  assert.match(content, /Grid power.*0 W.*Fresh.*Solar power.*Unavailable/);
  assert.doesNotMatch(content.split("Solar power").pop(), /\b0 W|NaN|undefined/);
  assert.match(render(Diagnostics, { fi: true }), /Mitattu.*Verkkoteho.*Aurinkoteho/);
  assert.match(render(Diagnostics, { stale: true }), /Last known/);

  const haCharger = { ...snapshot, charger: { ...snapshot.charger, protocol_version: "ha_entity", meter_available: false },
    telemetry: { ...snapshot.telemetry, sensor_health: [{key: "charger_power", status: "fresh", age_s: 30, limit_s: 60}] } };
  assert.match(render(Diagnostics, {snapshot: haCharger}), /Charging power<\/dt><dd[^>]*>4.0 kW/);
  const active = new Map();
  let shows = 0, closes = 0;
  const show = () => { shows++; return { close() { closes++; } }; };
  syncNotifications(active, snapshot.alerts, show);
  syncNotifications(active, snapshot.alerts, show);
  assert.equal(shows, 1);
  syncNotifications(active, [], show);
  assert.equal(closes, 1);
  syncNotifications(active, [fault], show);
  assert.equal(shows, 2);
} finally {
  await server.close();
}
