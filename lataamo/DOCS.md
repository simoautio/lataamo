# Lataamo Smart EV Charger Controller

Local-first, evcc-inspired smart EV charger controller with a **built-in OCPP server** for one home charger, dynamic spot pricing, and solar surplus charging.

## Installation and first startup

[Install the controller from GitHub](https://github.com/simoautio/lataamo#home-assistant-os) as a Home Assistant app or [run Docker Compose](https://github.com/simoautio/lataamo#standalone-docker-compose). With the app, start **Lataamo EV Charger**, choose **Open Web UI** and sign in to Home Assistant as an administrator. The default Supervisor connection supplies Home Assistant credentials. The [companion integration](https://github.com/simoautio/lataamo#native-home-assistant-integration) and MQTT are optional.

### First setup

Use **Settings → Guided setup** to revisit setup. The basic route covers Welcome, Charger, Price, Vehicle and Review. Select **Include grid meter and solar** on Welcome for all seven steps. Either route keeps existing settings for steps you skip.

**Save and continue** applies each step immediately. Back and Skip discard edits on the current step. Reloading the same tab returns to the current step with saved values. **Exit with saved settings** opens the dashboard. [Suomenkielinen ohje](../docs/kayttoonotto.md)

1. **Welcome** — Confirm language and site time zone. To explore without a charger, choose **Open demo dashboard** on a fresh install. For standalone installations using Home Assistant sensors, enable **Use Home Assistant**, enter its URL and a long-lived access token, then test the connection. The URL must be reachable from the controller.
2. **Charger** — Choose [OCPP](#ocpp-setup-and-commissioning) if the station supports a custom server and charging profiles. Alternatively, map [Home Assistant entities](#home-assistant-charger-entities) or try [Watch only](#trial-alongside-evcc) with an existing controller. Enter a recognizable charger name. Confirm minimum and maximum current and the number of phases. Before switching to live control, disconnect the other controller. Saving a live driver from Demo or Watch only selects **Off** and may pause charging immediately.
3. **Grid meter** (optional) — For Solar, check the sign and units of the [grid readings](#configuring-sensors). Skip this step if you only want scheduled or immediate grid charging without a meter. Lataamo does not protect house fuses. Keep independent load management in place.
4. **Price** — Choose the appropriate Nord Pool area, a fixed price, a [fixed price with a consumption effect](#fixed-price-with-a-consumption-effect) or a Home Assistant price sensor. Expand **Grid transfer & electricity tax**. Check VAT, transfer fees, tax and supplier margin against your bill. The initial values are examples for Finland.
5. **Solar** (optional) — Review suggested sensors before saving. Skip this step to keep the current settings. A production forecast is optional.
6. **Vehicle** — Set the usable battery capacity and charge limit. Add a [battery level sensor](#vehicle-battery-level-from-home-assistant) if the car has one. Otherwise [enter the level](#when-the-car-reports-no-level) after plugging in, or plan in kWh. Add other cars later in **Settings → Cars**.
7. **Review** — Select **Edit** beside a row to change it, then **Save and return to review**. A configured sensor still needs to be checked against a live reading. **Open dashboard** finishes setup.

### Finding and saving settings

Open **Settings** to see your charger connection, cars, price source and optional features. Search by topic such as OCPP, transfer or MQTT. Use **All settings** to return to the list or switch sections using the menu. The save bar follows you between sections. **Save** applies all pending edits and **Discard** restores the last saved settings. If a highlighted issue is in another section, follow the edit link. Leaving with unsaved changes prompts you to discard them or keep editing.

### First live charge

Select your vehicle on the dashboard and check that plugging in changes the cable state. With charging permitted by the car, select **Now** and check actual power at the station. Select **Off** and verify that power falls. If either action fails, check **Activity & Alerts** and the charger’s own controls before using a schedule. For OCPP, also complete the [commissioning checks](#ocpp-setup-and-commissioning).

For a first scheduled session, choose **Smart**, set the target and departure, enable the plan and save. Check the planned start and finish. For fixed hours, choose **Timer** and save at least one window. For surplus-only charging choose **Solar** and check the meter readings.

### Home Assistant charger entities

Choose **Home Assistant entities** if an existing integration can enable charging and adjust the current. In Home Assistant, find the charger’s entities and check their actual states. Avoid using the output entities created by the Lataamo companion integration as inputs.

| Field | Example | Expected behavior |
| --- | --- | --- |
| Pause/resume switch or selector | `switch.garage_charging` or `select.garage_force_state` | For a switch, choose what **on** does. For a selector, choose two distinct options that explicitly allow and pause charging. |
| Max current number | `number.garage_current_limit` | Required for live control. The value is writable in whole amps and covers your configured range. |
| Charger status or cable sensor | `sensor.garage_status` or `binary_sensor.garage_cable` | Recommended. Use a text status such as Available, Charging or Paused, or an on/off signal that stays on while a vehicle is connected. |
| Charging power | `sensor.garage_power` | Live EV power in W or kW. Verify that it tracks charging and returns to zero on pause. |
| Charger energy meter | `sensor.garage_total_energy` | Cumulative energy in Wh or kWh for session accounting. |

For a [binary plug sensor](https://www.home-assistant.io/integrations/binary_sensor/), `on` means plugged in and `off` means unplugged. A sensor that turns off during a charging pause can incorrectly end a session. A missing or unavailable configured cable signal makes status unknown. If you leave the status field blank, Lataamo assumes a car is connected while the Home Assistant link is up and cannot detect unplugging. This affects session boundaries and Guest plans.

Helpers such as `input_boolean`, `input_select` and `input_number` need an automation that actually controls the charger. A power sensor alone is suitable for observation. For **Watch only**, supply at least one status, power or energy reading. Lataamo sends no charging commands in this mode.

### V2C Trydan and go-eCharger

Open **Settings → Charger → Home Assistant entities**. Select the entities belonging to one charger. These examples use the linked integrations' names. Entity IDs and translated labels vary. The command mappings have been tested with simulated devices.

| Integration | Control | When the switch is on or selector values | Max current number | Cable sensor |
| --- | --- | --- | --- | --- |
| [V2C Trydan](https://www.home-assistant.io/integrations/v2c/) | [Pause session](https://github.com/home-assistant/core/blob/dev/homeassistant/components/v2c/switch.py) | **Pause charging**. Off resumes the session. | Intensity | Connected |
| [go-eCharger MQTT](https://github.com/syssi/homeassistant-goecharger-mqtt) | [Force state](https://github.com/syssi/homeassistant-goecharger-mqtt/blob/main/custom_components/goecharger_mqtt/definitions/select.py) | Allow with `charge` and pause with `dont_charge`. The `neutral` option may allow a charge. | [Requested current](https://github.com/syssi/homeassistant-goecharger-mqtt/blob/main/custom_components/goecharger_mqtt/definitions/number.py) | [Car connected](https://github.com/syssi/homeassistant-goecharger-mqtt/blob/main/custom_components/goecharger_mqtt/definitions/binary_sensor.py) |

On V2C, leave the separate **Pause dynamic control modulation** switch alone. On go-e, check that the integration exposes both Force state options and the adjustable current. Use the actual option values listed by Home Assistant. If you have only sensors, choose **Watch only**.

Pause charging before changing the mapping. Changing the control, its meaning or the current entity selects **Off** and cancels any current approval. Existing switch setups retain their direction. A new switch requires choosing the direction. Check the actual charger after saving. Use **Now**, then **Off**, verify that charging stops and confirm that the cable sensor stays on until unplugged. For a locked installation also [test access after reconnection](#charging-access).

## Household access

Enable **Show in sidebar** on the app page. The panel is available to all Home Assistant users. Regular users can select vehicles and charging modes, change charge targets and schedules, and view prices and session history. Settings, diagnostics, charger current and phase limits, home battery controls and session edits are reserved for administrators. The add-on relies on the user ID and groups supplied by Supervisor. If an administrator cannot see Settings, update Supervisor and sign in again. Standalone password access is unchanged.

Update the Lataamo app and the HACS integration together. Restart Home Assistant Core and reload the dashboard in each browser or companion app. If an old Min+PV button remains, check for a manually added duplicate Lovelace resource. The integration registers the bundled card automatically.

## Charging access

Lataamo starts with access open, including after an upgrade. To require approval, sign in as an administrator and select **Access open · Enable lock → Enable lock** on the charger dashboard. This requests a pause immediately. The setting persists across restarts. In Demo you can practice the workflow without controlling a charger. Watch only cannot enforce access.

1. Plug in your car. Wait for **Charging locked** and confirm that the connected car is yours.
2. Select **Allow charging**. This gives one connection permission to use the selected mode. **Off** stays off, **Timer** waits for the next window and **Smart** follows its plan. A visitor can use the same one-time approval. Choosing Guest by itself grants no permission.
3. Choose **Lock now** to revoke approval and cancel temporary charging, or unplug. Lataamo requires fresh approval after it detects a disconnection, loses the charger link or restarts. If a station cannot distinguish a pause from a disconnection it may require approval again. Check **Activity & Alerts → All** for access changes.
4. To return to open access, an administrator can use the settings button beside the lock and choose **Disable lock**. This allows future connections to charge without approval.

Regular users with charging controls can approve or revoke one connection. Limit access to the app, the integration and its lock entity to trusted people. The native integration exposes **Charging access** as a Home Assistant lock. It is unavailable while access is open. MQTT controls cannot grant approval. A remote start ID is not a personal key.

### Check the charger before relying on the lock

The lock controls Lataamo commands. Your station must report cable changes and enforce access locally when disconnected. Disable free charging, offline authorization for unknown users and any independent schedules that could start charging. Check the station manufacturer's instructions for your model. [Wallbox OCPP setup and authentication](https://support.wallbox.com/en/knowledge-base/ocpp-activation-and-setup-guide/)

- **OCPP** — Wait for a confirmed connection before approving. Lataamo blocks automatic reactivation and remote starts while locked. It rejects incoming authorization requests until approved. Once approved, it accepts the configured remote start ID. A station that stays unavailable or never reports a plugged cable may need intervention in its own app.
- **Home Assistant entities** — Use a charger switch or selector (`switch` or `select`) and a dedicated binary cable sensor with a reliable state change timestamp. It must stay on during pauses and turn off on unplug. A sensor indicating only power draw cannot distinguish a different car. A missing or unknown cable reading prevents approval.
- **Test with your own car** — While locked, select **Now** and check the actual charger reading. Approve once and confirm power starts. Lock again and verify it stops. Unplug, reconnect and verify it stays stopped. Also check offline behavior with the controller disconnected. If power flows without permission, use the station’s own access controls and investigate before leaving it unattended.

### RFID tags

Tags are optional. Without them, you approve charging with **Allow charging**, or leave the lock off and charging needs no approval.

Use a reader that sends Home Assistant [tag_scanned events](https://www.home-assistant.io/integrations/tag/), such as an ESPHome reader. Lataamo receives the tags through its Home Assistant connection. No automation is needed.

1. Open **Settings → Charger → RFID tags** as an administrator and select **Add a tag**.
2. Show the tag to the reader within a minute. Enter a name and select **Save the tag**.
3. Enable the lock on the dashboard. Plug in and show the tag. It does the same as **Allow charging**. The selected mode decides when charging starts.

- You can show a tag up to two minutes before plugging in. It approves one connection. Showing it again while charging changes nothing.
- A tag works only with the reader it was added with. If you remove the reader from Home Assistant and add it again, add the tags again too.
- **Remove** takes effect immediately for new approvals. Select **Lock now** if the tag has already approved the current connection.
- **Activity & Alerts** shows the name of the tag that approved charging, and tags that were rejected. Lataamo shows only the last four characters of an ID. Tag IDs and names are left out of the copied diagnostics report.
- If you run Lataamo outside Home Assistant, its access token must belong to an administrator. Home Assistant sends tag events only to administrators.

If you already use the [tag reader blueprint](../blueprints/automation/lataamo/approve_tag.yaml), delete its automations after adding the tags to Lataamo. Otherwise they keep opening the lock even after you remove a tag. The charger's built-in card reader cannot grant approval directly. Tag IDs can be copied, so keep the station's own access control in use.

### Phone approval

Install the matching [native Home Assistant integration](https://github.com/simoautio/lataamo#native-home-assistant-integration). Copy the YAML file below from the repository into `config/blueprints/automation/lataamo/` on Home Assistant. Reload automations, create an automation from the blueprint and select the **Charging access** lock. Test first in Demo.

[Phone approval](../blueprints/automation/lataamo/approve_phone.yaml) — Enter the full notification action for a trusted phone, for example `notify.mobile_app_my_phone`. Customize the default Finnish prompt and button if needed. A new approval request sends a [Companion app notification](https://companion.home-assistant.io/docs/notifications/actionable-notifications/). The button expires after five minutes. It cannot grant access to a later connection. Check your phone's lock-screen action settings and approve only when you recognize the connection.

## Dashboard

The status at the top explains what the charger is doing. **Simulation mode** means the mock charger is selected. In **Shadow mode**, Lataamo observes your equipment and calculates what it would do without sending commands.

When plugged in, choose **Charge 30 min**, **Charge 1 h** or **Pause 30 min** below the mode buttons. Only actions that change the current mode appear. The countdown runs in wall-clock time, including time spent waiting for the car. A temporary charge uses **Now** with the normal car and charger limits. It can draw grid power outside scheduled hours. When the countdown ends or you tap **Cancel**, the saved mode resumes. Charging may continue if that mode calls for it.

Selecting a mode ends the temporary action. Changing car or charger, losing the charger connection, unplugging or restarting Lataamo also clears it. The saved mode stays in effect when control resumes. Use **Off** for a persistent pause. Home Assistant and MQTT expose **Temporary charging** with options `charge_30`, `charge_60`, `pause_30` and `cancel`. The latter also means no action is running. Send MQTT commands without retention to `<base>/set/temporary`.

The main choices are **Off**, **Smart**, **Solar** and **Now**. Select **Timer** just below the main row. The Home Assistant card uses the same controls. With an updated integration the card shows the controller’s actual departure, including weekly changes. During a weekly plan the drawer controls apply to a separate one-time plan. Edit weekly departures in Lataamo.

Use **Set schedule** to choose a target and departure. If the battery level is unavailable, [enter it](#when-the-car-reports-no-level) in the plan or choose a kWh target. Check the estimated charging time, finish, cost and savings. Open **More options** to compare strategies, adjust the buffer or set preconditioning. **Save and activate Smart** enables the plan and switches modes in one step. If Smart is already selected, enable the plan under **More options** and use **Save**. Saving alone keeps the current mode. **Save draft** keeps the values but disables the one-time goal. Off and Now show a preview. Timer and Solar keep the vehicle's normal charge limit. Open **Plan details** to see how much energy should come from the grid and solar. When the car is plugged in, the same panel shows the charging windows.

**Timer** replaces Min+PV. Select **Add time**, choose the start days, set start and end times and save. Add separate windows for different days or several windows on the same day. Friday 22:00–06:00 ends on Saturday morning. The dashboard shows the next start or end, combining overlapping times. Other household members see changes automatically. If two people edit the same schedule, cancel the outdated draft and reopen it before saving. Times use the site time zone. The charger uses the maximum allowed current during the selected windows, subject to normal charge limits and meter protection. An empty schedule pauses charging. Saved Min+PV modes switch to Off on upgrade.

**Solar** follows measured surplus after household consumption. It requires a working net grid meter or both import and export readings. It waits for the start delay, then uses whole amps up to the configured maximum. If surplus cannot cover the minimum, it requests a pause immediately. Actual power can lag meter readings and commands. Grid top-up, battery boost and minimum state of charge cannot force Solar to start. A selling suggestion compares current export revenue with the cheapest known consecutive four quarters of all-in purchase prices in the next 24 hours. It never changes charging.

Optional phase switching is off by default. Enable it in Solar settings only for a car and charger that support both directions via OCPP 1.6 charging profiles. Set phases to Auto with a three-phase default. Lataamo checks the station's reported capability, requests a pause before changing phases under load and waits for two minutes of sufficient surplus before returning to three phases. Without confirmation the normal phase setting applies.

On phones, open **More** for alerts, energy flow, forecast, theme and language. Use the expand button on **Plan ahead** for a full-screen chart. Tap or drag across the chart to inspect a time, or focus the price bars and use the arrow keys. Press Escape or the collapse button to return.

On wide displays the charger and price chart sit side by side. Select **Breakdown** for the selected interval or tap the live price. The VAT-inclusive energy price already contains VAT. Grid transfer, electricity tax and the buying margin are added separately. Fixed energy prices include the buying margin. In **Settings → Electricity contract**, spot export uses the price before VAT by default. Choose VAT-inclusive spot only if your contract uses it. Set the selling fee to zero for a commission-free contract. Fixed export prices are unaffected.

Tap the estimated plan cost to compare it with immediate charging, see the latest feasible start and inspect the original schedule alongside measured energy. The comparison uses the first feasible Smart schedule recorded before energy delivery. Older sessions without that schedule have no comparison line. The controller recalculates the remaining schedule as time, energy readings and prices change.

## Session history

Select today, this week, this month or this year for a calendar period in the site time zone. Weeks start on Monday. Rolling 30-day and 365-day periods are also available. Totals and CSV filters use the session start time. The immediate grid comparison prices the same energy at full configured power from plug-in, using the fallback price for missing slots.

Open a session to see how the charge went. **Charging power** compares measured and requested power and shows the other house load when a grid meter is connected. Separate charts show the car's battery level against the target and the electricity price for each quarter. Shaded areas mark reduced power, and a dashed red line marks the departure. Point at or touch a chart for exact values, including the current the charger offered and the car drew. **What happened** lists plan changes, reduced power, alerts and whether the goal was ready in time.

Lataamo records a reading every minute while charging, every five minutes while the car waits and whenever the charging state changes. Sessions from earlier versions show power and price only. Deleting a session also deletes its curves.

Open **Vehicle costs and comparison** for per-car totals. The cost per 100 km estimate uses charging costs from the first session with an odometer reading up to, but excluding, the last session with a reading. The last charge is for subsequent driving. A decreasing reading restarts the comparison. Guest sessions and cars without two increasing readings have no distance estimate. Charging elsewhere and differences in battery level affect this estimate.

## Charging diagnostics and alerts

When an OCPP charger acknowledges a positive limit but remains in SuspendedEVSE, the dashboard shows the wait time. After three minutes Lataamo warns about unexplained waits and can repeat the same limit once for an active transaction with a fresh zero-current report. This does not start a second transaction. After reconnecting, Lataamo still requires fresh meter data before resuming.

**Local load management monitoring** uses OCPP without the Wallbox cloud integration. SuspendedEVSE indicates a station pause. Lataamo labels Power Boost or Power Sharing only when it recognizes an explicit reason in an OCPP 1.6 connector status report. When available, the live meter's current offer is shown separately from the accepted limit and actual draw. A lower offer alone does not identify its cause.

For optional three-phase monitoring, open **Settings → Home energy → Grid meter → Load management and Power Boost**. Select three different Home Assistant current sensors from the main meter (L1–L3 in A or mA, including the car) and copy the existing per-phase load management limit. Zero disables the comparison. With fresh readings Lataamo can flag possible load management when a paused station has less than the minimum current available on one phase, or when charging draws less than requested near the phase limit. This estimate never changes the charging current. Keep independent load management enabled.

Enable **Settings → Connections → Notify if charging may miss departure** for persistent notifications in Home Assistant. If you also select a **Phone for notifications**, the warning is sent there too. Phones need the Home Assistant Companion app. Notify groups work as well. Use **Send a test notification** to check delivery. Both are off by default and disabled in simulation and shadow mode. The departure watch warns if a saved plan is still in Off or the vehicle is unplugged within 30 minutes of the latest feasible start. If that time is unknown it uses the final hour before departure. In Smart it also checks the car’s reported target, a charger waiting for power, a shortfall or a risk based on past charging power. Temporary actions suspend these reminders. The app shows warnings even when Home Assistant notifications are off.

Open **Activity & Alerts** from the bell or the phone's **More** menu. When an alert appears on the dashboard, choose **View diagnostics** to see all active issues, suggested checks and start times. **Alerts** in the history shows when issues appeared and cleared, including changes between two faults. Each active issue keeps its start time while the controller runs. Restarting the controller starts a new observation period.

Compare the requested current, the command acknowledged by the charger, the current offered to the car and the measured draw. A dash means the reading is unavailable. A failed command leaves the actual charger response uncertain. Check the latest measurement and charger log. **Copy all** copies the diagnostic report, including application logs and OCPP messages. Review it before sharing.

**Sensor health** lists configured power and battery level sensors. Each row gives the age of its last report and the time limit. Power readings use the configured sensor timeout. Vehicle and home battery percentages use 30 minutes. Lataamo checks for updated report times even when a value stays constant. A fresh zero is a valid reading. A missing timestamp, unavailable value or disconnected Home Assistant link is shown separately. These checks do not change the configured grid fallback current.

Optional sensor warnings appear under **Activity & Alerts** with an amber dot on the menu. If the last solar reading was 0 W and updates stop, **Sensor health** still shows the reading and its age. This alone does not trigger a charging alert. Missing or unavailable readings still generate a warning. Grid sensor faults remain visible on the dashboard.

**Browser fault notifications** are off by default. In a supported browser on HTTPS or localhost, open **Activity & Alerts**, select **Enable** and grant permission. Keep the tab open. Browser notifications cover errors during live operation. Warnings, simulation and shadow mode remain visible in the app.

For alerts when the browser is closed, create a Home Assistant automation using the **Charging Problem** binary sensor or the **Primary Alert** sensor. Charging Problem turns on for any active warning or error. Primary Alert reports the highest-priority code, such as `command_failed`, `meter_stale`, `current_mismatch` or `sensor_stale`, and returns to `none` when all alerts clear. Trigger on changes to Primary Alert to catch a new fault while another is still open. MQTT publishes the same fields as `charging_problem` and `primary_alert`. These sensors reflect the selected driver, including simulation and shadow mode.

## Choosing the car

Lataamo reads the cable state from OCPP or a configured Home Assistant charger status sensor. It cannot tell which car is plugged in, so you choose the car on the dashboard. The choice stays in place between connections. Change it whenever a different car is plugged in. Charging follows that car's rules, so select the right one.

- **A saved car** uses its own limits and your chosen departure strategy. The default is **Cheapest**.
- **Guest** is for a car Lataamo knows nothing about. Choose how many hours to charge and when charging must be done. Lataamo places those hours in the cheapest quarter-hours before that time and shows the estimated cost. One hour means one hour at full power, with solar taken into account. The guest plan ends when the cable is unplugged.

## Daily settings and routines

**Settings → Charging routines** opens weekly plans for saved cars. Select weekdays or weekends, a departure time and a target. When a weekly departure is next, choose **Edit next departure → This departure only** on the dashboard. Moving Monday’s 07:00 departure to 08:15 replaces 07:00 for this car on that local date. Use **Restore weekly departure** to undo it. Other weekly and one-time departures still compete for the earliest time. Check the dashboard after saving. Each tab saves only its own changes.

Search settings for *max current* to jump to the charger or car limit, including controls inside collapsed sections. **Settings → Cars → Automatic optimization** changes all three learning options together. **Optimization settings** lets you choose them individually. A manual planning power still takes precedence. The 20–80% estimate assumes constant power and uses battery capacity and charging efficiency. Temporary compensation for slower charging remains automatic.

## Comparing departure plans

Select a saved car, open **Set schedule** or **Edit target** and choose a target and departure. **Compare plans** uses the same prices, solar forecast, battery level and available power for every row. Select a row to preview its charging windows. To use it, enable the one-time plan, save and select **Smart**. Weekly plans offer the same strategies. New repeating plans default to the selected car. Choose **All saved cars** to share a weekly plan. Existing weekly plans still apply to all saved cars. Guest has its own hours-based plan. The earliest applicable departure wins.

| Strategy | How it schedules charging |
| --- | --- |
| Cheapest | Favors the lowest estimated cost, including the value of solar exports you give up. |
| Solar first | Prioritizes intervals with the highest share of surplus solar, then fills the gap from the grid. It can cost more than Cheapest. |
| Immediate | Starts at the first opportunity at the allowed current limit and follows the plan target. |
| Continuous | Chooses the lowest-cost uninterrupted block. |
| Just-in-time | Uses the latest available intervals before departure. |

If the target cannot be reached, the last column shows the missing energy. Prices for unpublished intervals are estimates. Solar first works best with a production forecast. Without a forecast, Lataamo can still use measured surplus now.

### Fixed price with a consumption effect

Some Finnish contracts have a fixed price that rises or falls with the timing of your use (*kulutusvaikutus*). Choose **Fixed + consumption effect** under **Settings → Electricity contract** and enter the contract's fixed price and your Nord Pool area. Each kilowatt-hour then costs:

**fixed price + spot price in that quarter − average spot price of the calendar month**

Grid transfer and electricity tax are added as usual. With a fixed price of 8 c and a monthly average of 6 c, energy costs 4 c when spot is 2 c and 16 c when spot is 14 c. Shifting a charge within the month saves as much as with a spot contract.

- Lataamo downloads the month's earlier Nord Pool prices when you select the contract.
- The average is an estimate until all prices for the month are published. Days without a price are expected at the average level of the last 28 days.
- Recorded costs and savings of the current month are corrected when the average changes. They are final once the last day's prices are known. The electricity price curve of a past session keeps the values known at the time.
- Lataamo uses VAT-inclusive spot prices for the effect. It does not consider a cap on the consumption effect or a lower limit for the billed price. Check your contract terms.

### Missing prices

For Nord Pool, a consumption effect and Home Assistant price sensors, open **Settings → Electricity contract → Missing prices**. This changes how Smart compares grid purchases. **Prefer known prices** minimizes purchases at unconfirmed prices. **Balanced** (default) adds a reserve to estimated grid prices when ranking periods. **Prefer the forecast** compares the estimates directly. The reserve never increases the displayed cost. All three keep unpublished periods available to meet the departure target. Solar first still prioritizes solar, and explicit immediate and late timing keep their original order.

Lataamo looks back up to 28 days at the same local quarter-hour. It uses the same weekday when there are at least three observations, then falls back to weekdays or weekends, then all days. The estimate gives 75% weight to the median of those samples and 25% to the median of the three most recent observations for that time of day. It adds the applicable transfer charge, electricity tax and supplier margin, or the terms of a consumption effect. Changing fees, VAT or the time zone keeps the price history and recalculates it. A new price area, currency or price sensor starts a new history. The Balanced reserve is the median absolute difference from the estimate, with a minimum of 1 c/kWh.

With fewer than three observations, Lataamo averages the fallback night total and the lower quartile of available upcoming totals, adjusting for day and night transfer charges. With no upcoming prices it uses the fallback alone. The reserve in both cases is 3 c/kWh. These are planning heuristics. The chart marks estimates with hatching and dashed boundaries. The plan shows grid energy at known and estimated prices separately and recalculates as prices arrive.

### Departure buffer

Use **Departure buffer** to aim for an earlier finish. For example, a 30-minute buffer on a 07:00 departure asks the planner to finish by 06:30. If charging needs until 06:50, the planner uses 20 minutes of the buffer and shows 10 minutes left. If the target is still out of reach at 07:00, the plan shows the expected shortfall. Preheating and plan expiry stay tied to 07:00.

With **Cheapest**, select **Automatic** to compare 60, 45, 30 and 15 minutes against the same plan with zero buffer. Lataamo takes the longest affordable option and falls back to zero if necessary. It aims to spend at most five cents extra on the remaining charge at each recalculation. The estimate can change with prices, solar production and actual power. The final bill can differ. The dashboard shows the time available and the estimated extra cost.

The buffer defaults to **Off**. Choose up to 120 minutes separately for a one-time plan and each repeating plan. Both percentage and kWh goals support a buffer. Guest plans keep their original hours-based schedule.

In **Sessions**, open a completed session to compare the initial estimate with the recorded cost. Lataamo saves the first feasible Smart estimate before energy starts flowing, excluding shadow mode. Both costs cover grid purchases only. Check the planned and delivered kWh alongside them, especially if you changed the goal or unplugged early. Older sessions have no estimate.

## Learning charging efficiency

Enable **Settings → Cars → Optimization settings → Learn charging efficiency** separately for each car. Check the usable battery capacity and battery level sensor first. Lataamo checks up to 100 recent sessions from the last 90 days. Each qualifying session must be completed with the same vehicle and charger driver, show a battery rise of at least 10 percentage points, and imply an efficiency between 70% and 100%. Guest and simulator sessions are excluded.

After three qualifying sessions, the median estimate applies to departure plans, projected battery levels and remaining time. **Plan details** shows the value and sample count. The profile refreshes hourly and after session closure. With less history or when you turn learning off, Lataamo uses the configured efficiency. Changing cars during an active session invalidates its starting battery reading so different cars' readings cannot be combined.

## Planning power

Open **Settings → Cars → Optimization settings** and enable **Learn maximum charging current** for a saved car. Leave **Planning power (kW)** at **0** to use the estimate automatically. Learning is off by default. Until an estimate is available, Lataamo calculates power from voltage, phases and the lower of the charger and vehicle current limits. At 13 A on three phases at 230 V this gives 8.97 kW.

Open the power row under **Target** on the dashboard to see the measurement history. The row shows progress, then **Estimated maximum power**. If the car repeatedly draws 11 A at 7.5 kW, plans and previews use 7.5 kW. Lataamo can still request 13 A and detect a higher peak later.

At full current request, Lataamo takes the median of three fresh readings at least 30 seconds apart in a quarter. It skips detected load management limits, preheating, known battery levels of 90% or more, simulation, shadow mode and guest charging. OCPP needs an acknowledged request and fresh meter data. A Home Assistant charger needs fresh power reports. When current is unavailable, Lataamo estimates it from AC power, voltage and phase count.

After four qualifying quarters, Lataamo uses the highest current and power each reached in at least two quarters. History covers the latest 24 qualifying quarters within 28 days for the same vehicle, charger, phase count and current limit. A single high spike or brief drop has little effect. Persistent load management that the charger does not report can still produce a low estimate.

To override the estimate, enter the total measured AC power across all phases, for example **5.5**. A manual value takes priority while learning can continue in the background. The planner always caps power at the configured limits. It can still request less current for a partial interval or to match solar surplus.

For a 58 kWh battery going from 20% to 90%, charging at 90% efficiency requires 45.1 kWh at the charger. At 5.5 kW this takes about 8 hours 12 minutes, or 33 quarter-hour slots starting on a quarter-hour boundary. Charging pauses can extend this time.

### When charging slows before departure

Smart charging automatically monitors the current session for a saved vehicle, even with maximum current learning off. If load management reduces charging power, Lataamo can start earlier, add more expensive intervals or raise the request within the configured current limits. The charger can still restrict the actual power.

Lataamo checks fresh readings from the last 15 minutes while requesting full current. Power must be at least 10% below normal planning power for at least five minutes and on a time-weighted average. Pauses and deliberately lower requests do not count.

For percentage and kWh goals, the plan uses this average when the slower pace leaves at most 30 minutes to spare before the planned finish deadline. The temporary value appears under **Target**. The adjustment clears after two minutes at 95% or more of normal planning power or 15 minutes after the last confirmed slowdown. Vehicle settings remain unchanged.

## Charging power by battery level

In **Settings → Cars**, enable **Predict charging power by battery level** for a saved car. Open **Power by battery level** below the dashboard battery gauge or in a percentage-based plan preview. This option works independently of efficiency learning.

Lataamo records at most one qualifying reading per 15-minute interval. It needs a connected Home Assistant instance, a vehicle battery reading updated within 30 minutes and a real charger reporting power while offering the full current limit. Simulation, shadow mode and guest vehicles do not contribute. A grid meter is optional.

The display shows the median power for three battery ranges, below 70%, 70% to below 90%, and 90% to full. Each range needs four qualifying readings from the last 28 days for the same vehicle, charger driver, phase count and current limit. Collection starts when you enable the option. The counts show how much data each estimate uses.

Once a range between the current battery level and the target has sufficient history, Lataamo estimates uninterrupted charging time across those ranges. The estimate uses the configured battery capacity, effective charging efficiency and planning power for any range still missing data. Battery-level predictions are advisory and independent of maximum current learning. Historical replays retain the planning power and any saved battery-level power bands.

## Solar forecast accuracy

Open **Forecast** on the dashboard or **More → Forecast** on a phone. Choose **Same interval** to compare raw forecasts saved during each quarter-hour with matching production readings. Choose **1 hour ahead** for forecasts saved four quarter-hours earlier. The second view starts collecting data with version 0.14.0. It needs an earlier forecast and a later measurement for the matching interval.

**Mean absolute error** shows the average size of the miss in watts. **Forecast bias** shows how far forecasts ran high or low on average. Open **By local hour** to see whether errors concentrate at particular times. The report uses the site's timezone and up to 28 days of readings. It excludes missing readings and intervals where both forecast and production were below 200 W. A measured zero still counts if the forecast reached 200 W, and vice versa.

The report compares the original forecast with a point measurement of production. It can reflect short cloud changes within the interval. The planner applies its own calibration separately. Configure a production sensor and solar forecast in **Settings → Home energy → Solar & battery** to collect pairs.

## Vehicle battery level from Home Assistant

1. Check that Home Assistant shows the car’s current traction battery level as a percentage. Lataamo reads this directly through the Home Assistant API. MQTT and the companion Lataamo integration are optional.
2. In **Lataamo → Settings → Cars**, choose **Vehicle battery level from Home Assistant (%)** for each profile. Check the reading against the car, then save. You can also use a percentage helper populated by an automation. Optionally select the car’s charge target, remaining electric range and odometer. The car target is read-only and does not change Lataamo’s charge limit. Distances in miles or metres are converted to kilometres. A dash means a configured reading is unavailable.
3. Select the matching vehicle on the dashboard. The displayed time is the last Home Assistant state update. The car may have measured the value earlier. When the sensor is unavailable, the dashboard shows charged energy and the session energy limit applies if configured.

For CUPRA, the community [VW Group EU Data Act integration](https://github.com/mikrohard/hass-vw-eu-data-act) uses a continuous 15-minute data request from the [VW Group portal](https://eu-data-act.vwgroup-datahub.com/). For Jeep, check [Uconnect](https://github.com/hass-uconnect/hass-uconnect) for the model, region and app version. Cloud readings can lag behind charging. Set the desired charging limit in the vehicle as well when supported.

### Between vehicle updates

Set the usable battery capacity in **Settings → Cars**. During a plug-in session, Lataamo estimates the battery gain from metered energy and the configured or learned charging efficiency. With a power-only charger it integrates fresh readings up to 60 seconds apart. The dashboard marks estimates with **Estimate** or **≈** and shows the reported percentage and its age. A changed vehicle reading corrects the estimate in either direction.

The estimate informs minimum charging, percentage-based plans and remaining time. For example, with a 77 kWh battery and 90% efficiency, 2.6 kWh delivered at 17% brings the estimate just above 20%. At a 20% minimum, Smart resumes normal scheduling. Charging can continue in a planned slot or with solar surplus. The separate vehicle limit check and efficiency learning still use reported levels.

Lataamo starts from a reading at most 30 minutes old and stops adding energy one hour after that reading. It skips known preconditioning periods, meter faults and implausible energy jumps. Independent cabin or battery heating can still make the estimate too high. A restart restores the estimate for the same session. Unplugging clears it.

### When the car reports no level

With a percentage goal, the plan then shows **Battery level now**. Enter the percentage from the car after plugging in. Lataamo adds the energy delivered since and keeps the value until you unplug. A new reading from the car replaces it.

If you leave the field empty, Lataamo assumes the battery was empty at plug-in and allows time for the usable capacity set in **Settings → Cars**, up to the target. The schedule is then longer than needed and may include more expensive quarters. The price estimate is also too high, because the car stops at its own limit. Set that limit in the car. The assumption never triggers the minimum charge level.

If the reading disappears during a session, Lataamo continues from the last one and the delivered energy. You can correct the level in the same field.

If the car keeps reporting the same level, the plan shows the age of the reading after 30 minutes. Select **Correct** and enter the right percentage if the level has changed. Lataamo then ignores that old value, even if Home Assistant repeats it after a restart. A different reading from the car takes over again. Clear the field to return to the old reading.

You can also enter the level on the [Home Assistant card](../README.md#native-home-assistant-integration) or with the **Battery Level Now** entity. The entity is available only while the level can be entered. Clear an entered level in Lataamo.

To get a reminder, select a phone under **Settings → Connections → Phone for notifications**. When a car that reports no level is plugged in and Smart has a percentage goal, Lataamo asks for the level once per connection. If the car has a battery sensor, Lataamo first waits two minutes for a reading. Tap the notification to open Lataamo. It disappears when you enter the level, the car reports one or you unplug.

When the car refuses offered current for 15 minutes after taking at least 0.5 kWh, Lataamo treats the goal as reached. An entered or last known level must also be within 10 percentage points of the goal. This needs a charger that reports when the car has stopped charging.

## Upgrading from 0.3 to 0.4

Back up the add-on or stop the standalone service and copy the data volume. Startup adds a transaction table and three nullable session fields. Existing OCPP integer IDs remain intact and are copied into the textual ID field with protocol `ocpp1.6`. Historical charger identities stay blank when unknown. Existing Wallbox paths, Ingress, MQTT and session history remain available.

## OCPP setup and commissioning

1. Select **Settings → Charger → Built-in OCPP**. Use one charger, EVSE 1 and connector 1. Match the charge point ID exactly, including case. New installations suggest `ev-charger`. Existing IDs stay unchanged. If the charger accepts a complete URL, enter e.g. `ws://192.168.1.10:8887/ev-charger`. If firmware appends the identity, enter only `ws://192.168.1.10:8887` as the base URL. The final path must contain the ID exactly once. Use the server's reachable LAN address, which may differ from the Ingress hostname.
2. **Automatic** prefers 2.0.1 over 1.6J. Enable experimental 2.1 to prefer it, or select a specific version to restrict negotiation. Selecting 2.1 explicitly also opts in. Pause before changing identity or protocol. Save and reconnect. The station must offer the corresponding WebSocket subprotocol.
3. Keep plain WS on an isolated trusted LAN. Anyone with network access can impersonate a known ID. The server accepts chargers only from local addresses (private, link-local, IPv6 ULA and VPN ranges such as Tailscale). A charger connecting from a public IPv4 or IPv6 address needs WSS and `ocpp_allow_public`. For authenticated WSS, set all three options below and restart. In Compose, put a dedicated certificate chain and key in `./ocpp-tls/`, mounted read-only at `/ssl`. Set `LATAAMO_OCPP_CERT=/ssl/fullchain.pem`, `LATAAMO_OCPP_KEY=/ssl/privkey.pem` and `LATAAMO_OCPP_PASSWORD` in the protected `.env` file. An incomplete configuration fails startup. WSS replaces WS on the same port.
4. Configure the station with `wss://<certificate-hostname>:8887/<charge-point-id>`, the issuing CA, its charge point ID as HTTP Basic username and a unique randomly generated charger password. Keep this separate from UI credentials and the remote start tag. Protect options, keys and backups, and rotate the password after commissioning. The server requires TLS 1.2 or newer in WSS mode. See the [Open Charge Alliance Security Operations Guide, sections 4 and 10](https://openchargealliance.org/wp-content/uploads/2026/01/ocpp_security_operations_guide-2.pdf). With open access, Lataamo accepts tags from the configured station. Enable [charging access](#charging-access) to require approval.
5. Under supervision, verify connection, serial number, protocol, phase currents and register units. **Test connection** checks ping/pong. Request a meter reading and verify its timestamp advances. With a vehicle plugged in and charging already permitted, compare the 6 A test with measured current. Verify the pause actually stops draw. The next controller update may replace test limits. Select stop-transaction pausing if the charger cannot hold a 0 A profile. A rejected zero profile also attempts a transaction stop when possible.
6. Verify recovery after a network interruption and test the charger's own offline limits before unattended use. A disconnected charger cannot be controlled. A missing power/current reading during charging requests a pause after three configured sample intervals, with a 30-second minimum. A heartbeat or energy-only report cannot release this fault. Check station time, sampling configuration and measured draw. Reconnecting with an active transaction requires fresh telemetry. A command acknowledgement alone does not establish that the current changed.

On OCPP 1.6J, if a station rejects the requested measurements, Lataamo tries smaller combinations. A station can report current without power, or live measurements without a cumulative energy register. With current alone, power is estimated from voltage and phase information. Verify the phase count and compare the estimate with the station before scheduling.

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

Back up the database before upgrading. Existing settings and session totals are retained. Historical meter overcounts cannot be reconstructed from the old totals. The new site history table starts empty. So does the table for session curves.

- Open the add-on through Home Assistant Ingress. The direct HTTP port mapping has been removed. Standalone deployments require `LATAAMO_PASSWORD` and the username `lataamo`.
- Credentials come back blank in Settings. Leave them blank to keep saved credentials for an unchanged destination. Re-enter them when changing the HA URL or MQTT broker identity.
- Existing enabled clock-only departures become a single dated departure at their next occurrence. Use repeating plans for regular commutes. New one-time plans use the site timezone and can be set up to eight days ahead.
- In Smart mode an active departure plan controls charging until departure. Minimum SoC and site limits still apply. The selected strategy schedules charging in quarter-hour intervals, and the dashboard shows the estimated cost. Without a plan, Smart mode charges only from solar surplus. With no battery level, a percentage goal uses the [level you enter](#when-the-car-reports-no-level). A kWh goal represents energy added to the battery after charging losses.
- Select the exact OCPP charge point identity. A hardware driver requires real metering. If a grid power sensor is configured and its reading becomes old or invalid, Lataamo uses the configured fallback current, which defaults to zero.
- Lataamo has no house fuse protection. It never lowers the current because of the house load, so use a load-management meter or similar device that limits the charger when the house draws too much. Lataamo offers up to the charger and vehicle maximum current you set.
- For optional home battery control, choose a Home Assistant switch whose **on** state blocks discharge on **Settings → Home energy → Solar & battery**, then enable the grid charging lock in the battery dialog on the dashboard. Lataamo verifies the switch state and releases only a lock it took. Without that switch the battery settings inform calculations only. The inverter remains responsible for its own charge limits, reserve and grid charging.

## Trial alongside evcc

1. Keep evcc connected to the charger. Configure the Home Assistant grid, prices, solar and vehicle sensors.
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

1. In Lataamo → **Settings → Charger**, select **Built-in OCPP**, set **Charge point ID** to `wallbox-pulsar` for this example and save.
2. In the **Wallbox App** (`Settings → OCPP`):
   - Enable OCPP
   - Use `ws://<lataamo-host>:8887` if the station appends the identity. Otherwise use `ws://<lataamo-host>:8887/wallbox-pulsar`.
   - **Charge Point Identity**: `wallbox-pulsar`
3. Reboot the Wallbox. It will appear as **Connected** inside Lataamo's **Settings → Charger** panel, where you can view live OCPP messages and test `6A` / `0A Pause`.

If the charger stays locked or does not react:
- Keep only **one** OCPP controller connected. If the charger used evcc before, remove the Lataamo address from evcc and stop evcc's charger, otherwise the two fight over the connection.
- A charger that reports **Unavailable** is out of service or locked in its own app (myWallbox). With open access and automatic start enabled, Lataamo asks it to come back into service. If the charger refuses, the dashboard says so, and you need to unlock it in the app.
- With firmware 6.x the charger can accept a start command without starting. Unplug the cable from the car and plug it in again; the dashboard shows this hint.
- Open **Settings → Charger → OCPP** to see the charger's model, firmware, last status, the answers to the last commands and the reason of the last disconnect. **Copy all** (top right of the OCPP section and of Settings → Logs) copies one report for troubleshooting. It covers the charger state, settings that affect charging, the current plan, prices, OCPP messages and the application log. For up to four sessions from the last 72 hours, it also shows power, battery level and house load per quarter, plus events such as reduced power, plan changes and missed departures. This history survives a restart. Passwords, tokens and server addresses are left out. Entity names, vehicle names and plan times can appear, so read the report before posting it publicly.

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
