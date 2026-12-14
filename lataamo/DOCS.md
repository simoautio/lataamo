# Lataamo Smart EV Charger Controller

Local-first, evcc-inspired smart EV charger controller with a **built-in OCPP server** for one home charger, dynamic spot pricing, solar surplus charging, and main house fuse protection.

## Installation & First Startup

1. Start the **Lataamo EV Charger** add-on and enable **Show in sidebar** for one-click Home Assistant Ingress access.
2. On a new install, Lataamo opens a setup wizard that walks through charger, fuse protection, electricity price, solar & battery and vehicles. Each step can be skipped, and the wizard resumes after a reload. Existing installs don't see it. To run it again, open **Settings → General → Run setup again**.
3. When running inside Home Assistant OS / Supervised:
   - **Home Assistant API** is auto-configured automatically via `SUPERVISOR_TOKEN` (`http://supervisor/core`) — no Long-Lived Access Token needed!
   - Install the [native Lataamo integration](https://github.com/simoautio/lataamo#native-home-assistant-integration) separately, restart Home Assistant Core and confirm Lataamo under **Settings → Devices & services**. It works without MQTT.
   - MQTT is optional. Existing configurations continue to work. Enabling both integrations can create duplicate entities.
   - All settings and charging session history are persisted in `/data/lataamo.db` (included automatically in Home Assistant backups).

## Recognizing a connected car

Under **Settings → Vehicles**, set **Car’s cable sensor** for each saved car. Use the car’s own Home Assistant cable sensor. A charger-wide status, Lataamo’s vehicle-connected output or a car’s battery percentage cannot identify which car is plugged in.

For real chargers, Lataamo looks for one sensor changing to on, connected or plugged in within two minutes of plug-in. Other configured car sensors must report disconnected. A missing, conflicting or delayed reading leaves the car unidentified. The previous vehicle selection does not authorize the next plug-in. A car plugged in elsewhere can also report connected, so use only sensors you trust. This feature does not authenticate vehicles.

Select a saved car to use its rules or choose **Charge now** for manual charging until you stop or disconnect. A restart or lost charger connection can require confirmation again. Cloud reports such as CUPRA’s 15-minute updates may arrive too late. For automatic operation, use a timely car-specific sensor. These controls apply to real chargers under Lataamo control. The simulator and read-only shadow mode retain their existing behavior.

## Vehicle battery level from Home Assistant

1. Check that Home Assistant shows the car’s current traction battery level as a percentage. Lataamo reads this directly through the Home Assistant API. MQTT and the companion Lataamo integration are optional.
2. In **Lataamo → Settings → Vehicles**, choose **Vehicle battery level from Home Assistant (%)** for each profile. Check the reading against the car, then save. You can also use a percentage helper populated by an automation. Optionally select the car’s charge target, remaining electric range and odometer. The car target is read-only and does not change Lataamo’s charge limit. Distances in miles or metres are converted to kilometres. A dash means a configured reading is unavailable.
3. Select the matching vehicle on the dashboard. The displayed time is the last Home Assistant state update. The car may have measured the value earlier. When the sensor is unavailable, the dashboard shows charged energy and the session energy limit applies if configured.

For CUPRA, the community [VW Group EU Data Act integration](https://github.com/mikrohard/hass-vw-eu-data-act) uses a continuous 15-minute data request from the [VW Group portal](https://eu-data-act.vwgroup-datahub.com/). For Jeep, check [Uconnect](https://github.com/hass-uconnect/hass-uconnect) for the model, region and app version. Cloud readings can lag behind charging. Set the desired charging limit in the vehicle as well when supported.

## Upgrading from 0.3 to 0.4

Back up the add-on or stop the standalone service and copy the data volume. Startup adds a transaction table and three nullable session fields. Existing OCPP integer IDs remain intact and are copied into the textual ID field with protocol `ocpp1.6`. Historical charger identities stay blank when unknown. Existing Wallbox paths, Ingress, MQTT and session history remain available.

## OCPP setup and commissioning

1. Select **Settings → Charger → Built-in OCPP**. Use one charger, EVSE 1 and connector 1. The final connection URL must have exactly one path segment, e.g. `ws://192.168.1.10:8887/wallbox-pulsar`. If firmware appends the identity, enter only the base URL. Use the server's reachable LAN address, which may differ from the Ingress hostname.
2. **Automatic** prefers 2.0.1 over 1.6J. Enable experimental 2.1 to prefer it, or select a specific version to restrict negotiation. Selecting 2.1 explicitly also opts in. Pause before changing identity or protocol. Save and reconnect. The station must offer the corresponding WebSocket subprotocol.
3. Keep plain WS on an isolated trusted LAN. Anyone with network access can impersonate a known ID. The server accepts chargers only from local addresses (private, link-local, IPv6 ULA and VPN ranges such as Tailscale). A charger connecting from a public IPv4 or IPv6 address needs WSS and `ocpp_allow_public`. For authenticated WSS, set all three options below and restart. In Compose, put a dedicated certificate chain and key in `./ocpp-tls/`, mounted read-only at `/ssl`. Set `LATAAMO_OCPP_CERT=/ssl/fullchain.pem`, `LATAAMO_OCPP_KEY=/ssl/privkey.pem` and `LATAAMO_OCPP_PASSWORD` in the protected `.env` file. An incomplete configuration fails startup. WSS replaces WS on the same port.
4. Configure the station with `wss://<certificate-hostname>:8887/<charge-point-id>`, the issuing CA, its charge point ID as HTTP Basic username and a unique randomly generated charger password. Keep this separate from UI credentials and the remote start tag. Protect options, keys and backups, and rotate the password after commissioning. The server requires TLS 1.2 or newer in WSS mode. See the [Open Charge Alliance Security Operations Guide, sections 4 and 10](https://openchargealliance.org/wp-content/uploads/2026/01/ocpp_security_operations_guide-2.pdf). Local driver authorization accepts tags from the configured station.
5. Under supervision, verify connection, serial number, protocol, phase currents and register units. **Test connection** checks ping/pong. Request a meter reading and verify its timestamp advances. With a vehicle plugged in and charging already permitted, compare the 6 A test with measured current. Verify the pause actually stops draw. The next controller update may replace test limits. Select stop-transaction pausing if the charger cannot hold a 0 A profile. A rejected zero profile also attempts a transaction stop when possible.
6. Verify recovery after a network interruption and test the charger's own offline limits before unattended use. A disconnected charger cannot be controlled. A missing power/current reading during charging requests a pause after three configured sample intervals, with a 30-second minimum. A heartbeat or energy-only report cannot release this fault. Check station time, sampling configuration and measured draw. Reconnecting with an active transaction requires fresh telemetry. A command acknowledgement alone does not establish that the current changed.

### Simulated coverage

| Capability | 1.6J | 2.0.1 | 2.1 experimental |
|---|---|---|---|
| Boot, authorization, connector status, transaction start and end | Tested | Tested | Tested |
| Current profiles, pause and resume | Tested | Tested | Tested |
| Remote start | Tested | Tested | Tested |
| Transaction stop command | Tested | Tested | Tested |
| Metering | One phase and register | Three phases, register and multiplied units | Three phases, register and multiplied units |
| Configuration and triggered samples | Tested | Tested | Tested |
| Restart and replay protection | Tested | Tested | Shared 2.x implementation |

Tests also cover protocol restrictions, authenticated WSS, stale readings, delayed commands and a simulated 24-hour session. Capability indicators reflect responses from the connected station. Verify each feature on your hardware. Formal OCPP certification requires separate conformance testing. Bidirectional charging, Plug & Charge certificate management, public billing and multi-charger balancing are outside this release.

## Upgrading to 0.3

Back up the database before upgrading. Existing settings and session totals are retained. Historical meter overcounts cannot be reconstructed from the old totals. The new site history table starts empty.

- Open the add-on through Home Assistant Ingress. The direct HTTP port mapping has been removed. Standalone deployments require `LATAAMO_PASSWORD` and the username `lataamo`.
- Credentials come back blank in Settings. Leave them blank to keep saved credentials for an unchanged destination. Re-enter them when changing the HA URL or MQTT broker identity.
- Existing enabled clock-only departures become a single dated departure at their next occurrence. Use repeating plans for regular commutes. New one-time plans use the site timezone and can be set up to eight days ahead.
- In Smart mode an active departure plan controls charging until departure. Minimum SoC and site limits still apply. The automatic price threshold operates outside plans. A percentage goal requires vehicle SoC. With no SoC sensor, choose a kWh goal, which represents energy added to the battery after charging losses.
- Select the exact OCPP charge point identity. A hardware driver requires real metering. Invalid or old grid and phase readings invoke the configured fallback current, which defaults to zero. Configure all three phase sensors together. A total-power reading alone cannot identify an overloaded phase.
- For optional home battery control, choose a Home Assistant switch whose **on** state blocks discharge on **Settings → Solar & battery**, then enable the grid charging lock in the battery dialog on the dashboard. Lataamo verifies the switch state and releases only a lock it took. Without that switch the battery settings inform calculations only. The inverter remains responsible for its own charge limits, reserve and grid charging.

## Trial alongside evcc

1. Keep evcc connected to the Wallbox. Configure the Home Assistant grid, prices, solar and vehicle sensors.
2. In Charger settings choose Shadow mode, then select the charger status, power and optional cumulative energy entities exposed in Home Assistant. Save all changes together. The OCPP listener and hardware commands are disabled in this mode. If switching from live control, pause first.
3. Choose Smart and set a departure. Compare the planned power trace with measured EV power. The chart shades unpublished prices. Estimated cost includes the value of exports forgone. Session cost shows purchased electricity.
4. Open **Compare observed and replayed charging** on the dashboard. The comparison needs completed 15-minute intervals with a plugged vehicle, a Smart goal and known prices. Gaps split runs. The read-only endpoint `GET /api/replay?days=28` also returns results.
5. Before disabling shadow mode, disconnect the previous controller. Verify the driver, control entities, phase count, sensor units, power direction, current limits and fallback behavior with supervised charging.

Site readings are retained locally for 28 days. Household load uses the median by weekday and hour. Solar calibration uses observed production divided by the forecast for that hour. Until enough samples exist the configured baseload and confidence are used. The home battery trace estimates self-consumption and priority charging. Actual inverter behavior can differ.

Replay runs the planner again using recorded prices, forecasts, observed limits and the current planner configuration. Energy uses boundary meter readings where available and sampled power otherwise. Export, solar share, starts, stops and goal completion are estimates. Changes within a quarter hour can be missed. Compare similar delivered energy before interpreting net cost differences. Replay does not send commands.

## Configuring Sensors

1. Open **Lataamo** from the Home Assistant sidebar → **Settings**, or use the setup wizard.
2. Enter your entity IDs on the matching tabs:
   - **Fuse protection**: **Grid Power** (import positive, export negative — or check *Invert Grid Power sign*) and/or **Phase L1 / L2 / L3 Currents**. The house meter (a grid power sensor or all three phase currents) is required for charging with a real charger.
   - **Solar & battery**: **Solar PV Production**, battery sensors, and **Solar Forecast Today / Tomorrow** (optional — Solcast `detailedForecast`, Forecast.Solar `wh_period`/`watts`, or Open-Meteo; used to estimate surplus and forgone export earnings in the Departure Planner)
   - **Electricity price**: **Spot Price Entity** (Nord Pool `raw_today`/`raw_tomorrow` or ENTSO-E `prices_today`/`prices_tomorrow`, 15-min or hourly)
   - **Vehicles**: vehicle SoC % (optional)
3. Each picker shows the live value of the entity. Click **Save Settings**.

## Connecting Wallbox Pulsar Plus (Built-in OCPP 1.6J)

1. In Lataamo → **Settings → Charger**, set **Active Driver** to **Built-in OCPP** and click **Save Settings**.
2. In the **Wallbox App** (`Settings → OCPP`):
   - Enable OCPP
   - **URL**: `ws://<home-assistant-ip>:8887` (or `ws://<home-assistant-ip>:8887/wallbox-pulsar`)
   - **Charge Point Identity**: `wallbox-pulsar`
3. Reboot the Wallbox. It will appear as **Connected** inside Lataamo's **Settings → Charger** panel, where you can view live OCPP messages and test `6A` / `0A Pause`.

## Add-on Options

| Option | Default | Description |
|---|---|---|
| `log_level` | `INFO` | Backend log verbosity (`DEBUG`, `INFO`, `WARNING`, `ERROR`) |
| `auto_configure_ha` | `true` | Automatically connect to Home Assistant Core via Supervisor API |
| `auto_configure_mqtt` | `false` | Automatically discover and connect to the HA Mosquitto broker service |
| `ocpp_cert` | Empty | PEM certificate chain path in the read-only `/ssl` mount |
| `ocpp_key` | Empty | PEM private key path in `/ssl` |
| `ocpp_password` | Empty | Dedicated password for authenticated WSS |
| `ocpp_allow_public` | `false` | Accept chargers from public IP addresses. Takes effect only with WSS |
