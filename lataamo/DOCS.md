# Lataamo Smart EV Charger Controller

Local-first, evcc-inspired smart EV charger controller with a **built-in OCPP server** for one home charger, dynamic spot pricing, and solar surplus charging.

## Installation & First Startup

1. Start the **Lataamo EV Charger** add-on and enable **Show in sidebar** for one-click Home Assistant Ingress access.
2. On a new install, Lataamo opens a setup wizard that walks through charger, grid meter, electricity price, solar & battery and vehicles. Each step can be skipped, and the wizard resumes after a reload. Existing installs don't see it. To run it again, open **Settings → General → Run setup again**.
3. When running inside Home Assistant OS / Supervised:
   - **Home Assistant API** is auto-configured automatically via `SUPERVISOR_TOKEN` (`http://supervisor/core`) — no Long-Lived Access Token needed!
   - Install the [native Lataamo integration](https://github.com/simoautio/lataamo#native-home-assistant-integration) separately, restart Home Assistant Core and confirm Lataamo under **Settings → Devices & services**. It works without MQTT.
   - MQTT is optional. Existing configurations continue to work. Enabling both integrations can create duplicate entities.
   - All settings and charging session history are persisted in `/data/lataamo.db` (included automatically in Home Assistant backups).

## Household access

Enable **Show in sidebar** on the app page. The panel is available to all Home Assistant users. Regular users can select vehicles and charging modes, change charge targets and schedules, and view prices and session history. Settings, diagnostics, charger current and phase limits, home battery controls and session edits are reserved for administrators. The add-on relies on the user ID and groups supplied by Supervisor. If an administrator cannot see Settings, update Supervisor and sign in again. Standalone password access is unchanged.

Update the Lataamo app and the HACS integration together. Restart Home Assistant Core and reload the dashboard in each browser or companion app. If an old Min+PV button remains, check for a manually added duplicate Lovelace resource. The integration registers the bundled card automatically.

## Dashboard

The status at the top explains what the charger is doing. **Simulation mode** means the mock charger is selected. In **Shadow mode**, Lataamo observes your equipment and calculates what it would do without sending commands.

Use **Set schedule** to choose a target and departure. Select **Smart** to follow the plan. Off and Now show a preview. The other modes keep the vehicle's normal charge limit. Open **Plan details** to see how much energy should come from the grid and solar. When the car is plugged in, the same panel shows the charging windows.

**Timer** replaces Min+PV. Select **Add time**, choose the start days, set start and end times and save. Add separate windows for different days or several windows on the same day. Friday 22:00–06:00 ends on Saturday morning. Times use the site time zone. The charger uses the maximum allowed current during the selected windows, subject to normal charge limits and meter protection. An empty schedule pauses charging. Saved Min+PV modes switch to Off on upgrade.

**Solar** follows measured surplus after household consumption. It requires a working net grid meter or both import and export readings. It waits for the start delay, then uses whole amps up to the configured maximum. If surplus cannot cover the minimum, it requests a pause immediately. Actual power can lag meter readings and commands. Grid top-up, battery boost and minimum state of charge cannot force Solar to start. A selling suggestion compares current export revenue with the cheapest known consecutive four quarters of all-in purchase prices in the next 24 hours. It never changes charging.

Optional phase switching is off by default. Enable it in Solar settings only for a car and charger that support both directions via OCPP 1.6 charging profiles. Set phases to Auto with a three-phase default. Lataamo checks the station's reported capability, requests a pause before changing phases under load and waits for two minutes of sufficient surplus before returning to three phases. Without confirmation the normal phase setting applies.

On phones, open **More** for alerts, energy flow, forecast, theme and language. Use the expand button on **Plan ahead** for a full-screen chart. Tap or drag across the chart to inspect a time, or focus the price bars and use the arrow keys. Press Escape or the collapse button to return.

On wide displays the charger and price chart sit side by side. Select **Breakdown** for the selected interval or tap the live price. The VAT-inclusive energy price already contains VAT. Grid transfer, electricity tax and the buying margin are added separately. Fixed energy prices include the buying margin. In **Settings → Electricity price**, spot export uses the price before VAT by default. Choose VAT-inclusive spot only if your contract uses it. Set the selling fee to zero for a commission-free contract. Fixed export prices are unaffected.

Tap the estimated plan cost to compare it with immediate charging, see the latest feasible start and inspect the original schedule alongside measured energy. The comparison uses the first feasible Smart schedule recorded before energy delivery. Older sessions without that schedule have no comparison line. The controller recalculates the remaining schedule as time, energy readings and prices change.

## Session history

Select today, this week, this month or this year for a calendar period in the site time zone. Weeks start on Monday. Rolling 30-day and 365-day periods are also available. Totals and CSV filters use the session start time. The immediate grid comparison prices the same energy at full configured power from plug-in, using the fallback price for missing slots.

Open **Vehicle costs and comparison** for per-car totals. The cost per 100 km estimate uses charging costs from the first session with an odometer reading up to, but excluding, the last session with a reading. The last charge is for subsequent driving. A decreasing reading restarts the comparison. Guest sessions and cars without two increasing readings have no distance estimate. Charging elsewhere and differences in battery level affect this estimate.

## Charging diagnostics and alerts

When an OCPP charger acknowledges a positive limit but remains in SuspendedEVSE, the dashboard shows the wait time. After three minutes Lataamo warns and can repeat the same limit once for an active transaction with a fresh zero-current report. This does not start a second transaction. After reconnecting, Lataamo still requires fresh meter data before resuming.

Enable **Settings → Connections → Notify Home Assistant if charging may miss departure** for a persistent notification if a plugged-in Smart plan cannot meet its deadline. This is off by default and disabled in simulation and shadow mode.

Open **Activity & Alerts** from the bell or the phone's **More** menu. When an alert appears on the dashboard, choose **View diagnostics** to see all active issues, suggested checks and start times. **Alerts** in the history shows when issues appeared and cleared, including changes between two faults. Each active issue keeps its start time while the controller runs. Restarting the controller starts a new observation period.

Compare the requested current, the command acknowledged by the charger, the current offered to the car and the measured draw. A dash means the reading is unavailable. A failed command leaves the actual charger response uncertain. Check the latest measurement and charger log. **Copy all** copies the diagnostic report, including application logs and OCPP messages. Review it before sharing.

**Sensor health** lists configured power and battery level sensors. Each row gives the age of its last report and the time limit. Power readings use the configured sensor timeout. Vehicle and home battery percentages use 30 minutes. Lataamo checks for updated report times even when a value stays constant. A fresh zero is a valid reading. A missing timestamp, unavailable value or disconnected Home Assistant link is shown separately. These checks do not change the configured grid fallback current.

Optional sensor warnings appear under **Activity & Alerts** with an amber dot on the menu. If the last solar reading was 0 W and updates stop, **Sensor health** still shows the reading and its age. This alone does not trigger a charging alert. Missing or unavailable readings still generate a warning. Grid sensor faults remain visible on the dashboard.

**Browser fault notifications** are off by default. In a supported browser on HTTPS or localhost, open **Activity & Alerts**, select **Enable** and grant permission. Keep the tab open. Browser notifications cover errors during live operation. Warnings, simulation and shadow mode remain visible in the app.

For alerts when the browser is closed, create a Home Assistant automation using the **Charging Problem** binary sensor or the **Primary Alert** sensor. Charging Problem turns on for any active warning or error. Primary Alert reports the highest-priority code, such as `command_failed`, `meter_stale`, `current_mismatch` or `sensor_stale`, and returns to `none` when all alerts clear. Trigger on changes to Primary Alert to catch a new fault while another is still open. MQTT publishes the same fields as `charging_problem` and `primary_alert`. These sensors reflect the selected driver, including simulation and shadow mode.

## Choosing the car

Lataamo learns that a cable is connected only from the charger (OCPP). It cannot tell which car is plugged in, so you choose the car on the dashboard. The choice stays in place between connections. Change it whenever a different car is plugged in. Charging follows that car's rules, so select the right one.

- **A saved car** uses its own limits and your chosen departure strategy. The default is **Cheapest**.
- **Guest** is for a car Lataamo knows nothing about. Choose how many hours to charge and when charging must be done. Lataamo places those hours in the cheapest quarter-hours before that time and shows the estimated cost. One hour means one hour at full power, with solar taken into account. The guest plan ends when the cable is unplugged.

## Comparing departure plans

Select a saved car, open **Set schedule** or **Edit plan** and choose a target and departure. **Compare plans** uses the same prices, solar forecast, battery level and available power for every row. Select a row to preview its charging windows. To use it, enable the one-time plan, save and select **Smart**. Weekly plans offer the same strategies.

| Strategy | How it schedules charging |
| --- | --- |
| Cheapest | Favors the lowest estimated cost, including the value of solar exports you give up. |
| Solar first | Prioritizes intervals with the highest share of surplus solar, then fills the gap from the grid. It can cost more than Cheapest. |
| Immediate | Starts at the first opportunity at the allowed current limit and follows the plan target. |
| Continuous | Chooses the lowest-cost uninterrupted block. |
| Just-in-time | Uses the latest available intervals before departure. |

If the target cannot be reached, the last column shows the missing energy. Prices for unpublished intervals are estimates. Solar first works best with a production forecast. Without a forecast, Lataamo can still use measured surplus now.

Use **Departure buffer** to aim for an earlier finish. For example, a 30-minute buffer on a 07:00 departure asks the planner to finish by 06:30. If charging needs until 06:50, the planner uses 20 minutes of the buffer and shows 10 minutes left. If the target is still out of reach at 07:00, the plan shows the expected shortfall. Preheating and plan expiry stay tied to 07:00.

The buffer defaults to **Off**. Choose up to 120 minutes separately for a one-time plan and each repeating plan. Both percentage and kWh goals support a buffer. Guest plans keep their original hours-based schedule.

In **Sessions**, open a completed session to compare the initial estimate with the recorded cost. Lataamo saves the first feasible Smart estimate before energy starts flowing, excluding shadow mode. Both costs cover grid purchases only. Check the planned and delivered kWh alongside them, especially if you changed the goal or unplugged early. Older sessions have no estimate.

## Learning charging efficiency

Enable **Settings → Vehicles → Learn charging efficiency** separately for each car. Check the usable battery capacity and battery level sensor first. Lataamo checks up to 100 recent sessions from the last 90 days. Each qualifying session must be completed with the same vehicle and charger driver, show a battery rise of at least 10 percentage points, and imply an efficiency between 70% and 100%. Guest and simulator sessions are excluded.

After three qualifying sessions, the median estimate applies to departure plans, projected battery levels and remaining time. **Plan details** shows the value and sample count. The profile refreshes hourly and after session closure. With less history or when you turn learning off, Lataamo uses the configured efficiency. Changing cars during an active session invalidates its starting battery reading so different cars' readings cannot be combined.

## Charging power by battery level

In **Settings → Vehicles**, enable **Predict charging power by battery level** for a saved car. Open **Power by battery level** below the dashboard battery gauge or in a percentage-based plan preview. This option works independently of efficiency learning.

Lataamo records at most one qualifying reading per 15-minute interval. It needs a connected Home Assistant instance, a vehicle battery reading updated within 30 minutes and a real charger reporting power while offering the full current limit. Simulation, shadow mode and guest vehicles do not contribute. A grid meter is optional.

The display shows the median power for three battery ranges, below 70%, 70% to below 90%, and 90% to full. Each range needs four qualifying readings from the last 28 days for the same vehicle, charger driver, phase count and current limit. Collection starts when you enable the option. The counts show how much data each estimate uses.

Once a range between the current battery level and the target has sufficient history, Lataamo estimates uninterrupted charging time across those ranges. The estimate uses the configured battery capacity, effective charging efficiency and rated power for any range still missing data. Predictions are advisory. If the estimate exceeds the time reserved for charging, review the target, strategy or departure.

Smart plans and previews use the lower of the charger and vehicle maximum currents. At 13 A on three phases at 230 V, the planner assumes 8.97 kW, or about 2.24 kWh from the wall per full 15-minute interval. Recent draw and learned power estimates do not change that assumption. The planner can still request less current for a partial interval or to match solar surplus. Historical replays retain any saved battery-level power bands.

## Solar forecast accuracy

Open **Forecast** on the dashboard or **More → Forecast** on a phone. Choose **Same interval** to compare raw forecasts saved during each quarter-hour with matching production readings. Choose **1 hour ahead** for forecasts saved four quarter-hours earlier. The second view starts collecting data with version 0.14.0. It needs an earlier forecast and a later measurement for the matching interval.

**Mean absolute error** shows the average size of the miss in watts. **Forecast bias** shows how far forecasts ran high or low on average. Open **By local hour** to see whether errors concentrate at particular times. The report uses the site's timezone and up to 28 days of readings. It excludes missing readings and intervals where both forecast and production were below 200 W. A measured zero still counts if the forecast reached 200 W, and vice versa.

The report compares the original forecast with a point measurement of production. It can reflect short cloud changes within the interval. The planner applies its own calibration separately. Configure a production sensor and solar forecast in **Settings → Solar & battery** to collect pairs.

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
- In Smart mode an active departure plan controls charging until departure. Minimum SoC and site limits still apply. The selected strategy schedules charging in quarter-hour intervals, and the dashboard shows the estimated cost. Without a plan, Smart mode charges only from solar surplus. A percentage goal requires vehicle SoC. With no SoC sensor, choose a kWh goal, which represents energy added to the battery after charging losses.
- Select the exact OCPP charge point identity. A hardware driver requires real metering. If a grid power sensor is configured and its reading becomes old or invalid, Lataamo uses the configured fallback current, which defaults to zero.
- Lataamo has no house fuse protection. It never lowers the current because of the house load, so use a load-management meter or similar device that limits the charger when the house draws too much. Lataamo offers up to the charger and vehicle maximum current you set.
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
   - Under **Grid meter**, choose **One sensor – net power** for a single signed reading. Import is positive and export is negative. Select **Invert** if your sensor uses the opposite sign. You can leave this field empty if you only charge by plan or at full power.
   - Choose **Two sensors – import and export** for separate **Power from grid** and **Power to grid** readings. Select two distinct sensors reporting nonnegative instantaneous power in W or kW. Lataamo subtracts export from import, converting each unit separately. For example, 1.2 kW from the grid and 200 W to the grid gives 1,000 W net import. A fresh import reading is sufficient for grid charging, including scheduled slots. If export is unavailable or stale, the dashboard shows import alone and surplus charging waits for both readings to recover. A missing, invalid or stale import reading still triggers the configured fallback current. Check each reading in **Activity & Alerts → Sensor health**.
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

If the charger stays locked or does not react:
- Keep only **one** OCPP controller connected. If the charger used evcc before, remove the Lataamo address from evcc and stop evcc's charger, otherwise the two fight over the connection.
- A charger that reports **Unavailable** is out of service or locked in its own app (myWallbox). Lataamo asks it to come back into service; if the charger refuses, the dashboard says so, and you need to unlock it in the app.
- With firmware 6.x the charger can accept a start command without starting. Unplug the cable from the car and plug it in again; the dashboard shows this hint.
- Open **Settings → Charger → OCPP** to see the charger's model, firmware, last status, the answers to the last commands and the reason of the last disconnect. **Copy all** (top right of the OCPP section and of Settings → Logs) copies one report with the charger state, every OCPP message and the application log, for a bug report.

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
