# Lataamo Smart EV Charger Controller

Local-first, evcc-inspired smart EV charger controller with a **built-in OCPP 1.6J server** for **Wallbox Pulsar Plus**, dynamic spot pricing, solar surplus charging, and main house fuse protection.

## Installation & First Startup

1. Start the **Lataamo EV Charger** add-on and enable **Show in sidebar** for one-click Home Assistant Ingress access.
2. When running inside Home Assistant OS / Supervised:
   - **Home Assistant API** is auto-configured automatically via `SUPERVISOR_TOKEN` (`http://supervisor/core`) — no Long-Lived Access Token needed!
   - **MQTT Broker (Mosquitto)** is auto-discovered automatically if you have the Mosquitto add-on installed, publishing all Lataamo controls & sensors via Home Assistant MQTT Auto-Discovery.
   - All settings and charging session history are persisted in `/data/lataamo.db` (included automatically in Home Assistant backups).

## Upgrading to 0.3

Back up the database before upgrading. Existing settings and session totals are retained. Historical meter overcounts cannot be reconstructed from the old totals. The new site history table starts empty.

- Open the add-on through Home Assistant Ingress. The direct HTTP port mapping has been removed. Standalone deployments require `LATAAMO_PASSWORD` and the username `lataamo`.
- Credentials come back blank in Settings. Leave them blank to keep saved credentials for an unchanged destination. Re-enter them when changing the HA URL or MQTT broker identity.
- Existing enabled clock-only departures become a single dated departure at their next occurrence. Use repeating plans for regular commutes. New one-time plans use the site timezone and can be set up to eight days ahead.
- In Smart mode an active departure plan controls charging until departure. Minimum SoC and site limits still apply. The automatic price threshold operates outside plans. A percentage goal requires vehicle SoC. With no SoC sensor, choose a kWh goal, which represents energy added to the battery after charging losses.
- Select the exact OCPP charge point identity. A hardware driver requires real metering. Invalid or old grid and phase readings invoke the configured fallback current, which defaults to zero. Configure all three phase sensors together. A total-power reading alone cannot identify an overloaded phase.
- For optional home battery control, choose a Home Assistant switch whose **on** state blocks discharge. Enable the grid charging lock in the battery dialog. Lataamo verifies the switch state and releases only a lock it took. Without that switch the battery settings inform calculations only. The inverter remains responsible for its own charge limits, reserve and grid charging.

## Trial alongside evcc

1. Keep evcc connected to the Wallbox. Configure the Home Assistant grid, prices, solar and vehicle sensors.
2. In Charger settings choose Shadow mode, then select the charger status, power and optional cumulative energy entities exposed in Home Assistant. Save all changes together. The OCPP listener and hardware commands are disabled in this mode. If switching from live control, pause first.
3. Choose Smart and set a departure. Compare the planned power trace with measured EV power. The chart shades unpublished prices. Estimated cost includes the value of exports forgone. Session cost shows purchased electricity.
4. Open **Compare observed and replayed charging** on the dashboard. The comparison needs completed 15-minute intervals with a plugged vehicle, a Smart goal and known prices. Gaps split runs. The read-only endpoint `GET /api/replay?days=28` also returns results.
5. Before disabling shadow mode, disconnect the previous controller. Verify the driver, control entities, phase count, sensor units, power direction, current limits and fallback behavior with supervised charging.

Site readings are retained locally for 28 days. Household load uses the median by weekday and hour. Solar calibration uses observed production divided by the forecast for that hour. Until enough samples exist the configured baseload and confidence are used. The home battery trace estimates self-consumption and priority charging. Actual inverter behavior can differ.

Replay runs the planner again using recorded prices, forecasts, observed limits and the current planner configuration. Energy uses boundary meter readings where available and sampled power otherwise. Export, solar share, starts, stops and goal completion are estimates. Changes within a quarter hour can be missed. Compare similar delivered energy before interpreting net cost differences. Replay does not send commands.

## Configuring Sensors

1. Open **Lataamo** from the Home Assistant sidebar → **Settings → Home Assistant**.
2. Enter your entity IDs:
   - **Grid Power** (import positive, export negative — or check *Invert Grid Power sign*)
   - **Phase L1 / L2 / L3 Currents** (optional, strongly recommended for `3x25A` per-phase fuse protection)
   - **Solar PV Production**
   - **Spot Price Entity** (Nord Pool `raw_today`/`raw_tomorrow` or ENTSO-E `prices_today`/`prices_tomorrow`, 15-min or hourly)
   - **Solar Forecast Today / Tomorrow** (optional — Solcast `detailedForecast`, Forecast.Solar `wh_period`/`watts`, or Open-Meteo; used to estimate surplus and forgone export earnings in the Departure Planner)
   - **Vehicle SoC %** (optional)
3. Click **Test Connection & Validate Entities** to verify live readings, then click **Save Settings**.

## Connecting Wallbox Pulsar Plus (Built-in OCPP 1.6J)

1. In Lataamo → **Settings → Charger & OCPP**, set **Active Driver** to **Built-in OCPP 1.6J** and click **Save Settings**.
2. In the **Wallbox App** (`Settings → OCPP`):
   - Enable OCPP
   - **URL**: `ws://<home-assistant-ip>:8887` (or `ws://<home-assistant-ip>:8887/wallbox-pulsar`)
   - **Charge Point Identity**: `wallbox-pulsar`
3. Reboot the Wallbox. It will appear as **Connected** inside Lataamo's **Settings → Charger & OCPP** panel, where you can view live OCPP messages and test `6A` / `0A Pause`.

## Add-on Options

| Option | Default | Description |
|---|---|---|
| `log_level` | `INFO` | Backend log verbosity (`DEBUG`, `INFO`, `WARNING`, `ERROR`) |
| `auto_configure_ha` | `true` | Automatically connect to Home Assistant Core via Supervisor API |
| `auto_configure_mqtt` | `true` | Automatically discover and connect to the HA Mosquitto broker service |
