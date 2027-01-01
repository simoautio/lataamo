# Changelog

## 0.38.0
- Numbers, prices, dates and times look the same everywhere. In Finnish they use a decimal comma, a space before the unit and times such as `07.00`. Number fields show and accept a decimal comma too.
- **Activity** (earlier **Activity & Alerts**) describes changes of state and settings in plain language, such as *Charging mode: Off → Smart* or *Charge limit: 80% → 90%*, instead of internal names.
- Every button in the top bar has a visible name. On narrower screens the buttons are in the menu.
- On a phone, **Sessions** is a list instead of a wide table, and the period is a menu.
- One name for each thing. The dashboard is now called **Home**, shadow mode **Monitoring only** and simulation mode **Demo**. The settings page for prices is **Electricity contract**. Searching the settings with the old names still works.
- The chart legend lists only what the chart shows. Collapsible sections and form fields look the same on every page.
- In Finnish, the default names *My EV* and *EV charger* are shown as *Oma auto* and *Laturi*. Names you have given do not change.
- Charging control, calculations, saved data and Home Assistant entity names are the same as before. The copied diagnostic report is still in English.
- The Home Assistant card uses the same notation and names. Update both the Lataamo app and the Home Assistant integration to 0.38.0, restart Home Assistant Core and reload the dashboard.

## 0.37.0
- RFID tags can now approve charging. Add, name and remove tags under **Settings → Charger → RFID tags**. You need a reader that sends Home Assistant `tag_scanned` events, such as an ESPHome reader. No automation is needed.
- Tags are optional. Without them, charging and the **Allow charging** button work as before. Tags matter only when the charging lock is enabled on the dashboard.
- A tag approves one cable connection and does not change the charging mode. Show it after plugging in or up to two minutes before. It works only with the reader it was added with.
- **Activity & Alerts** shows whose tag approved charging and when a tag was rejected. Only administrators can see tags and their names.
- If you already use the tag reader blueprint, delete its automations after adding the tags to Lataamo. Otherwise they keep opening the lock even after you remove a tag.
- Update the Lataamo app to 0.37.0. The Home Assistant integration has no functional changes in this version.

## 0.36.0
- New contract type **Fixed + consumption effect** under **Settings → Electricity contract**, for fixed-price contracts that cost less or more depending on when you use electricity (*kulutusvaikutus*). Enter the contract's fixed price and your Nord Pool area. Lataamo downloads the earlier prices it needs.
- Each kilowatt-hour costs the fixed price plus the spot price in that quarter minus the average spot price of the calendar month, plus grid transfer and electricity tax. Smart charging, the price chart, costs and savings all use this price.
- The monthly average is an estimate until all prices for the month are published. Lataamo then corrects the costs and savings already recorded for that month.
- A cap on the consumption effect and a lower limit for the billed price are not considered. The effect uses VAT-inclusive spot prices. Compare the result with your bill.
- Lataamo keeps 42 days of prices instead of 29, so a whole month is always available.
- Update the Lataamo app to 0.36.0. The Home Assistant integration has no functional changes in this version.

## 0.35.1
- Home Assistant now downloads a finished Lataamo image. Earlier versions were compiled on your own device during every install and update, which could use up the memory of a small Raspberry Pi and make Home Assistant stop responding.
- Every release image is built and started on both ARM (`aarch64`) and x86 (`amd64`) before it is published.
- Settings, history and features are the same as in 0.35.0.

## 0.35.0
- Lataamo can ask for the battery level on your phone. Select a phone under **Settings → Connections → Phone for notifications** and use **Send a test notification** to check delivery. When a car that reports no level is plugged in and Smart has a percentage goal, you get one notification per connection. Tap it to open Lataamo. It disappears when the level is known or you unplug. Phones need the Home Assistant Companion app.
- Warnings about a charging target at risk are also sent to the selected phone when **Notify if charging may miss departure** is on.
- Enter the battery level on the Home Assistant card or with the new **Battery Level Now** entity. Both are available only while the level can be entered.
- If the car's reading has not changed for 30 minutes, the plan shows its age. Select **Correct** to enter the right level. Lataamo ignores the old value until the car reports a different one or you unplug. Lataamo's own percentage limit does not stop charging during that time, so keep a limit set in the car.
- Changing transfer fees, taxes, VAT, the supplier margin or the time zone no longer erases the 28-day price history used for forecasts. The stored prices are recalculated. A new price area, currency or price sensor still starts a new history.
- Update both the Lataamo app and the Home Assistant integration to 0.35.0, restart Home Assistant Core and reload the dashboard.

## 0.34.0
- Percentage goals now work with cars that report no battery level. The plan on the dashboard and in the editor shows **Battery level now**. Enter the percentage from the car after plugging in. Lataamo adds the energy delivered since and keeps the level until you unplug or the car reports a new reading.
- If you leave the field empty, Lataamo assumes the battery was empty at plug-in and allows time to charge up to the target. The schedule is then longer than needed and the price estimate is too high. Set a charge limit in the car and check the usable battery capacity under **Settings → Cars**. The assumption never triggers the minimum charge level.
- If the car's reading disappears during a session, charging continues from the last known level. You can correct it in the same field.
- When the car refuses offered current for 15 minutes after taking at least 0.5 kWh, the goal counts as reached. An entered or last known level must also be within 10 percentage points of the goal. This needs a charger that reports when the car has stopped charging.
- A new alert asks for the battery level when an empty battery could not be charged by departure.
- New plans and charging routines start from an 80% target even when the battery level is missing. You can still choose kWh.
- Update the Lataamo app to 0.34.0. The Home Assistant integration has no functional changes in this version.

## 0.33.2
- Open a session under **Sessions** to see the whole charge. Charts show measured and requested power, the other house load, the car's battery level against the target and the electricity price. Reduced power and the departure are marked. **What happened** explains plan changes, reduced power, alerts and missed goals.
- Detailed curves are recorded from this version on. Earlier sessions show power and price only.
- **Copy all** now creates a report that explains problems on its own. It includes charging settings, the plan, prices, recent events and up to four sessions from the last 72 hours per quarter. The history survives a restart. Passwords, tokens and server addresses are left out.
- The add-on log records plan changes, reduced power with the current the charger offered, setting changes and whether the goal was ready at departure.
- The price and charging plan charts each have their own legend and time axis. The layer buttons are gone, and prices use a color of their own.
- Texts say battery level or battery % instead of SoC. The **Timer** button on the wall display is full size again.
- Update the Lataamo app to 0.33.2. The Home Assistant integration has no functional changes in this version.

## 0.33.1
- **Solar** is now next to **Smart** on the Lataamo dashboard and the Home Assistant card. Switch between them with one tap. The main row shows **Off**, **Smart**, **Solar** and **Now** above the charging plan.
- Select **Timer** directly below the main row. Charging rules, saved plans and limits stay the same.
- Update both the Lataamo app and the Home Assistant integration to 0.33.1, restart Home Assistant Core and reload the dashboard.

## 0.33.0
- The dashboard puts the next target, planning power, timing and cost together. **Off**, **Smart** and **Now** are the main choices. Open **More charging modes** for **Timer** and **Solar**.
- Choose a percentage preset or enter your own target and departure. New plans suggest kWh when the battery level is unavailable. Open **More options** for strategy comparisons, preconditioning and the departure buffer.
- Set up **Settings → Charging routines** for weekdays or weekends. Choose **Edit next departure** to change the time or target for one car on one date. The usual routine resumes automatically. Other plans still apply, with the earliest departure taking priority.
- Search settings to jump directly to a control. Under **Cars**, **Automatic optimization** groups three learning options. You can still change them separately. Existing settings, current limits and manual planning power are preserved.
- The Home Assistant card shows the actual departure, including weekly changes. The card and dashboard check charging conditions before showing that the car is on track.
- Update both the Lataamo app and the Home Assistant integration to 0.33.0, restart Home Assistant Core and reload the dashboard.

## 0.32.1
- The Home Assistant dashboard card and its editor now follow the language saved in Lataamo. Existing cards pick up the change automatically. If the language is unavailable, the card follows Home Assistant.
- Under **Card language**, choose **Suomi**, **English** or each user's Home Assistant language for an individual card. In YAML, use `language: fi`, `en`, `ha` or `auto` (default).
- Update both the Lataamo app and the Home Assistant integration, restart Home Assistant Core and reload the dashboard.

## 0.32.0
- Smart charging now reacts to sustained slowdowns for saved vehicles with a percentage or kWh goal. When the measured pace leaves 30 minutes or less to spare, Lataamo can start earlier, use more expensive intervals or increase the requested current within the configured limits.
- Lataamo checks fresh readings from the last 15 minutes while requesting full current. It adjusts the plan when power stays at or below 90% of normal planning power for at least five minutes and the time-weighted average is also at or below that threshold. Pauses and deliberately lower requests do not count.
- See the temporary planning power under **Target**. Plans, previews and the price chart use the adjusted value. It clears after two minutes at 95% or more of normal power or 15 minutes without a confirmed slowdown.
- This works automatically with maximum current learning on or off. Vehicle settings and charger limits stay unchanged. If available power is still insufficient, the plan warns that the target may be missed.

## 0.31.0
- Enable **Settings → Vehicles → Learn maximum charging current** and leave **Planning power (kW)** at **0** to schedule charging using the power your car repeatedly draws. Learning is off by default. Your current limits stay the same.
- Open the power row under **Target** to see the estimated maximum power, current and measurement history. Lataamo starts using the estimate after four qualifying quarters. It looks for a level reached in at least two of the latest 24 qualifying quarters within 28 days.
- Learning skips detected load management limits, scheduled preheating and known battery levels of 90% or more. Persistent restrictions that the charger does not report can still lower the estimate.
- Enter a planning power in kW to override the estimate. Smart schedules, previews, solar estimates and departure warnings use the selected power.
- The dashboard distinguishes requested current from actual draw and shows the power range allowed by the vehicle and charger settings.

## 0.30.0
- The dashboard distinguishes pauses reported by the car and the charger over local OCPP. No Wallbox cloud integration is required.
- Diagnostics separate requested, acknowledged, offered and measured current. A reported 0 A stays visible even when the charger accepted a higher limit. A dash means the offer is unknown.
- Open **Settings → Grid meter → Load management and Power Boost** to select optional L1–L3 current sensors from the house meter and enter the existing per-phase limit. This comparison does not change charger settings or current limits.
- Lataamo marks possible load management based on phase readings. It names Power Boost or Power Sharing only when the OCPP report explicitly identifies the cause.
- During reduced charging, the dashboard estimates the time remaining at the current power and warns if a sustained restriction puts the departure target at risk.

## 0.29.0
- Lataamo estimates battery level between vehicle updates using energy delivered by the charger and charging efficiency. Check the usable battery capacity in **Settings → Vehicles**.
- Once the estimate reaches the minimum charge, Smart returns to normal scheduling. Percentage-based plans and remaining time also use the estimate.
- The dashboard marks estimates with **Estimate** or **≈**. The battery bar also shows the car's reported level and how long ago Home Assistant updated it.
- A changed vehicle reading corrects the estimate. Restarting Lataamo restores it for the same charging session. Unplugging clears it.
- Estimation starts with a reading up to 30 minutes old and stops adding energy an hour after that reading. Lataamo skips scheduled preheating, but independent heating can still make the estimate too high.

## 0.28.0
- Open **Settings → Electricity price → Missing prices** when using Nord Pool or a Home Assistant price sensor. Choose **Prefer known prices**, **Balanced** (default) or **Prefer the forecast**. All three keep unpublished periods available when needed to reach the departure target.
- Price estimates use up to 28 days of local price history. Balanced accounts for uncertainty when scheduling without adding the reserve to displayed costs.
- The charging plan shows how much grid energy uses confirmed prices and how much uses estimates. Dashed lines mark the boundaries on the chart.
- The vehicle selector gives the icon and the larger vehicle name separate space so they stay readable on small screens.

## 0.27.0
- Open **Dashboard view** in the toolbar or **More → Dashboard view** on mobile. Choose Standard, Compact or Wall display for each browser.
- Compact puts charge limits behind a summary row. Wall display shows large readings and charging controls. Account permissions stay the same.
- Show or hide quick actions, session metrics, savings and the price chart. Use Home Assistant's accent color when available.
- The dashboard explains why charging is active or waiting and flags outdated power readings.

## 0.26.0
- Choose **Automatic** from the toolbar or **More → Theme** on mobile to follow Home Assistant's light or dark mode as it changes. Lataamo follows the browser when the host does not provide a color scheme.
- Toolbar choices now apply to this browser only. Administrators can set the shared default under **Settings → General → Default theme**.
- Improved contrast for price bars, charging statistics and settings help. Charging history now loads when you open it.

## 0.25.1
- Fixed a 403 response to Home Assistant Supervisor's watchdog that could trigger a restart even when Lataamo was healthy. A stalled controller still returns 503.
- Update the **Lataamo EV Charger** app and re-enable **Watchdog** if you turned it off temporarily.

## 0.25.0
- Guided setup now takes five steps by default. Add the grid meter and solar steps on Welcome or edit them from Review.
- Search settings by topic, see connection status and jump to settings that need attention. Save or discard pending edits from any section.
- The wizard remembers your step when you reload the same tab. Improved time zone selection, smaller vehicle and price forms, and new instructions in Finnish and English.

## 0.24.0
- Home Assistant chargers can now use a switch that pauses charging when on, or a selector with separate allow and pause options. Existing switch mappings retain their direction.
- Setup and settings include examples for V2C Trydan and go-eCharger MQTT. Changing the controls returns charging to Off. Verify pause and cable detection on your own hardware.
- OCPP 1.6J tries alternate meter combinations for stations that cannot report power or cumulative energy.

## 0.23.0
- **Charging access is optional and defaults to open.** Administrators can enable a lock on the dashboard. Each new cable connection then requires approval, including Guest, Now, Timer and temporary charging.
- Approve once or lock again from Lataamo or the native Home Assistant lock. Access changes appear in the event history. Power reported while locked triggers an alert.
- Home Assistant automation blueprints support phone approval and a trusted external RFID or NFC reader. A built-in OCPP card reader cannot grant approval directly.
- When using Home Assistant charger entities, protection requires a switch and a binary cable sensor. Verify offline access restrictions on the station before relying on the lock.

## 0.22.0
- Charge for 30 or 60 minutes or pause for 30 minutes from the dashboard, Home Assistant or MQTT. Cancel early or let the saved mode resume. Updating the companion integration and reloading the dashboard adds the new card controls.
- Timer shows the next start or end in the site time zone. Household dashboards refresh when settings change and warn before overwriting another person’s schedule or plan.
- Save and activate Smart in one step. Assign repeating plans to individual cars. Existing repeating plans keep applying to all saved cars.
- Cheapest offers an optional automatic departure buffer of up to 60 minutes. Each recalculation compares the remaining charge against a zero-buffer plan with an estimated five-cent allowance.
- Departure warnings now cover unplugged cars, Off mode, lower vehicle targets and insufficient charging power. The existing Home Assistant notification preference remains in effect.

## 0.21.0
- **Switching from Demo or Watch only to live charging now selects Off.** Saving the change can pause an attached car. Check the connection and select a charging mode on the dashboard when ready. Existing live installations keep their mode on update.
- The English and Finnish setup wizard offers a demo shortcut, explicit saves, optional meter and solar steps, and direct editing from the review screen. Selecting a driver or leaving the charge point ID field no longer saves automatically.
- New installations use the charger name EV charger and OCPP ID `ev-charger`. Existing names and IDs stay unchanged. Setup shows both the full station URL and a base URL for chargers that append their own ID.
- Home Assistant charger status now accepts a binary cable sensor. Use a signal that stays on while plugged in, including during pauses. Check any existing binary status mapping before updating. An off reading now means unplugged.
- The Home Assistant card hides Smart departure information in Timer and Solar before a session starts. Update the integration alongside the app and reload the dashboard.

## 0.20.1
- The Home Assistant sidebar now includes Lataamo for regular users when **Show in sidebar** is enabled. Household members can see prices and charging history, select vehicles and modes, set targets and edit schedules.
- System settings, charger current and phase configuration, home battery controls, diagnostic tools and session edits require administrator access. The add-on uses the identity and groups supplied by Supervisor. If group information is missing, administration stays unavailable.
- The Lovelace card now refreshes its resource URL when the bundled JavaScript changes. Timer shows the weekly schedule state instead of Smart departure controls. Update both the app and the HACS integration, restart Home Assistant Core and reload the dashboard.

## 0.20.0
- **Upgrade note** — Timer replaces Min+PV. Existing Min+PV selections and vehicle defaults switch to Off. Update both the app and Home Assistant integration, and change automations using `min_pv` to `schedule` after saving your charging windows.
- Set weekly charging windows with weekday groups, multiple periods per day and overnight support. Timer uses the maximum allowed current during those windows regardless of price. An empty schedule keeps charging paused.
- Solar follows measured surplus after household use and requests a pause when surplus falls below minimum current. Smart retains the configurable grid top-up and stop delay.
- A dashboard hint compares current export revenue with the cheapest known hour of electricity including fees in the next 24 hours. It does not interrupt solar charging.
- Optional OCPP 1.6 phase switching is off by default. Enable it only if both the car and charger support switching in both directions. Lataamo checks the station capability and requests changes at rest.

## 0.19.0
- The dashboard places charging controls and prices side by side on wide screens. Phones keep the single-column layout.
- Tap a price to inspect energy, VAT, transfer, electricity tax and margins. Price settings preview the current spot price when available. Spot export still excludes VAT by default. Choose VAT-inclusive spot only if your contract uses it.
- If an OCPP station accepts a positive limit but remains in SuspendedEVSE, Lataamo shows the wait time. After three minutes it can resend the same limit once for an active transaction with fresh zero-current readings. Reconnecting still requires fresh meter data.
- Plan details show price comparisons, scheduling changes and the latest feasible start. New Smart sessions can compare delivered energy with the first feasible schedule recorded before charging.
- Enable departure risk notifications under **Settings → Connections** to receive persistent Home Assistant alerts. This option is off by default.
- Session history adds calendar periods and per-vehicle costs, savings and solar share. Cost per 100 km uses recorded charges between increasing odometer readings for the same vehicle.

## 0.16.6
- With separate grid import and export sensors, Smart and immediate grid charging can continue when the export sensor stops reporting, as long as import readings stay fresh. Missing or stale import readings still trigger the configured fallback current.
- Solar surplus charging waits for both sensors to recover. Lataamo ignores old export readings when calculating grid power.
- Export-only warnings now appear in diagnostics. Sensor messages identify the affected direction and explain stale readings, unsupported units and negative values.

## 0.16.5
- Smart charging plans and previews now assume the car can accept the lower of the charger and vehicle current limits. At 13 A on three phases at 230 V, that means 8.97 kW even if the car recently drew only 8 A.
- Battery-level power predictions are now advisory only. The option to use learned power for scheduling has been removed. Previously enabled predictions remain visible.
- Diagnostics show the configured maximum power alongside the current range.

## 0.16.4
- **Grid meter** now supports either one signed net power sensor or two separate sensors for import and export. Existing installations keep their single sensor. In dual sensor mode, both readings must be fresh and valid. Check each reading in **Activity & Alerts**.
- Smart charging uses recent draw to estimate how much energy the car can accept while keeping the configured current range available. A temporary drop in charging power no longer lowers the maximum current offered by the planner.
- Diagnostics show the effective charger and vehicle current range and any recent power estimate used for planning.

## 0.16.3
- Lataamo gives the charger time to complete its first OCPP exchange before configuration. If connector status is still missing after three requests, Lataamo continues retrying at a slower rate.
- OCPP 1.6 retries alternate between asking for connector 1 and asking for all connectors. Station and connector reports now track timestamps separately.
- Use **Settings → Charger → OCPP → Request status** to request a fresh report. Diagnostics show the request count and latest result, and mark unconfirmed cable status as unknown.

## 0.16.2
- The Home Assistant card now shows **Plan avg.** below the current electricity price. It estimates the cost per kWh for the remaining scheduled charge, including grid and solar energy.
- The new **Plan Average Price** sensor is available through the native integration and MQTT. Update both the controller and the integration to see the estimate on the card.

## 0.16.1
- Optional sensor warnings now appear under **Activity & Alerts** with an amber menu indicator. Charging faults and grid protection alerts stay on the dashboard.
- When solar updates stop after a 0 W reading, **Sensor health** shows the last reading and its age without triggering a charging alert. Missing or unavailable readings still generate a warning.

## 0.16.0
This release includes all changes since 0.11.12. The mobile dashboard now shows charging windows and estimated costs. Compare five charging strategies, set a departure buffer, and optionally let Lataamo learn each car's efficiency and charging power. The forecast view now tracks solar prediction accuracy.

- Smart charging respects planned windows without a grid meter. Guest plans survive temporary outages and clear on confirmed unplugging.
- **Activity & Alerts** shows live charger diagnostics, current readings, sensor freshness, and the time each alert started or cleared. The dashboard suggests a next step in English or Finnish.
- Enable browser fault notifications on supported devices, or use **Charging Problem** and **Primary Alert** in Home Assistant or MQTT automations.
- Lataamo rechecks quiet Home Assistant sensors for updated report times. The entity charger driver ignores non-finite readings.
- Setup and settings now load on demand to reduce the dashboard download.

## 0.15.0
- **Departure buffer** lets a saved car aim to finish up to two hours early. One-time and weekly schedules have separate settings. The planner uses the buffer if needed to reach the target by departure. Preheating still follows the departure time.
- **Use learned power for scheduling** is an optional vehicle setting for percentage targets. The planner accounts for charging speed changes as the battery fills, including changes within a quarter-hour. Existing predictions remain advisory until you enable scheduling.
- The dashboard and plan preview show when a buffer has been reduced or learned power is in use. The power chart shows the expected draw, and replay uses the recorded buffer and learned rates.

## 0.14.0
- Enable **Predict charging power by battery level** for a saved vehicle to see typical power across three battery ranges. The dashboard and percentage-based plan preview flag schedules that may leave too little charging time. These estimates are advisory.
- **Forecast → Solar forecast accuracy** shows average absolute error and whether the forecast was high or low. Compare same-interval and one-hour-ahead forecasts over 28 days, with a breakdown by local hour.
- Both features work without a grid meter. Lataamo excludes those readings from household demand learning and charging replay.

## 0.13.0
- **Compare plans** shows estimated cost, solar share and finish time for five strategies. Solar first and Immediate join Cheapest, Continuous and Just-in-time for one-time and weekly plans. Guest charging keeps its hours-based schedule.
- **Learn charging efficiency** is an opt-in vehicle setting. Plans, projected battery levels and remaining time use the configured value until three qualifying sessions are available. Plan details show the efficiency and sample count.
- Completed sessions show the initial Smart estimate for grid purchases alongside recorded cost and energy when a feasible plan was available before charging. Existing sessions keep their history and have no retroactive estimate.

## 0.12.0
- The dashboard brings charging status, target, planned start, finish, departure and estimated cost together. Open **Plan details** for individual charging windows and the grid and solar breakdown. Preview and shortfall warnings stay visible.
- A **Simulation mode** badge identifies the mock charger. While a Smart plan is active, the dashboard shows the scheduled finish instead of a competing countdown based on current power.
- Phones get a single navigation row, larger touch controls and a **More** menu for energy flow, alerts, forecast, theme and language.
- **Plan ahead** expands to fill the screen. Tap, drag or use the arrow keys to inspect prices. Closing the chart keeps the selected time, resolution and layers.

## 0.11.13
- Smart charging now stops at the end of a planned charging window when no grid meter is configured. The charger’s own power draw no longer counts as solar surplus.
- Only Smart mode lets a departure plan raise the vehicle charge limit. Now, PV and Min+PV use the saved vehicle limit for charging and remaining time.
- Guest plans and sessions survive temporary charger outages. Confirmed cable removal clears the guest plan in storage so restarting the controller cannot restore it.
- Plan Ahead uses the planner’s allocated energy and solar contribution for the visible 24 or 48 hours, including partially used charging slots.

## 0.11.12
- **Automatic tiered house baseload learning:** Lataamo now learns your real household consumption (excluding EV charging) progressively from the grid meter: exact `(weekday, hour)` median → clock-hour median across all days (after 1 day) → overall median (after just 1 hour / 4 samples), falling back to the manual setting only when no history exists yet.
- **Hourly profile refresh & visibility in Settings:** Refreshes the learned profile hourly (and immediately during the first 24 hours), applies it to effective slot price calculations, and displays the learned baseload wattage (`~W`, samples, days) directly in **Settings → Solar**.

## 0.11.11
- **Bundled Home Assistant Lovelace dashboard card (`custom:lataamo-card`):** Shipped directly inside the HACS integration (`custom_components/lataamo`) and auto-registered with Home Assistant's frontend—no manual Lovelace resource setup needed. Includes live charging status & power, battery SoC progress bar with charge limit marker, 1-tap mode switcher (`Off`, `Solar`, `Min+PV`, `Smart`, `Now`), session/price/solar metric tiles, departure planner toggle, expandable quick controls drawer (charge limit, max current, departure time, target, vehicle, phases), compact mode, visual card editor, and automatic FI/EN localization.

## 0.11.10
- **Partial solar charging support (`min_solar_share_pct`):** Added a **Minimum solar share at start (%)** setting (25–100%, with 50/60/75/100% quick presets and live kW breakdown) under **Settings → Solar**. Lets 3-phase chargers (6 A / 4.1 kW minimum) start PV charging and negative-export absorption when a smaller PV array covers most of the minimum current, topping up only the gap from the grid and tracking pure solar once surplus exceeds 6 A.

## 0.11.9
- **Unified Plan Ahead chart on the dashboard and Forecast modal:** Combines electricity prices, planned EV charging windows & power (split into solar-covered vs grid-covered charging), solar production forecast, house load, and projected EV / home battery SoC trajectories into one synchronized two-band timeline.
- **Interactive scrubbing & clean auto-collapsing layers:** Hovering or touch-dragging across either band updates a single slot readout strip (price breakdown, export rate, charging kW, solar kW, house kW, and SoC %), with layer chips (`Solar`, `House`, `SoC`, `Export`), `15 min` (24 h) / `48 h` toggle, departure deadline marker, and automatic collapse of the power band when no forward power/solar/SoC data is configured.

## 0.11.8
- **Redesigned Settings → Electricity price into three clean sections:**
  1. **Contract & buying price:** One-click switch between **Spot (Nord Pool 15 min)**, **Fixed price** (single rate or day/night, with optional VAT on top), and **Home Assistant sensor**, with VAT (ALV %) and buying margin right up front plus a live price breakdown preview.
  2. **Grid transfer & electricity tax:** Day/night transfer rates, night hours, and electricity tax.
  3. **Selling & solar export:** Moved export pricing out of Solar into its own dedicated card with spot selling margin (`spot ex-VAT − selling margin`), fixed export price, negative-price EV charging, and a live sell-price preview.
- **Fixed-price contract support:** Fixed contracts generate 15-minute slots directly without adding the spot supplier margin, still support spot-linked solar export when desired, and no longer show a false "all prices are identical" warning on the dashboard price chart.

## 0.11.7
- **Direct 15-minute Nord Pool integration.** Lataamo now fetches 15-minute day-ahead prices directly from Nord Pool (`FI`, `SE1`–`SE4`, `NO1`–`NO5`, `DK1`–`DK2`, `EE`, `LV`, `LT`, `DE-LU`, `NL`, `BE`, `FR`, `AT`, `PL`) with no Home Assistant price sensor or API key required. VAT, transfer, tax, and margin are applied automatically. Home Assistant price sensors remain available as an option in **Settings → Electricity price** and now also support `porssisahko.net` (`startDate`/`endDate`), `Tibber`, `energidataservice`, `spotprices2ha` (`raw`), and sub-second timestamp alignment.
- **15-minute price chart on the dashboard.** The electricity price card now shows a **15 min (24 h, 96 bars)** view automatically whenever 15-minute prices are available, with a toggle to switch to the **48 h (hourly)** overview.

## 0.11.6
- **Clear stale boot faults when connector 1 recovers.** The Wallbox Pulsar Plus reports `Faulted` on both connector 0 and connector 1 during boot self-test, then reports `Preparing` / `Available` on connector 1 alone without a follow-up connector 0 update. Previously, the leftover connector 0 fault kept Lataamo stuck in `Faulted` and blocked `RemoteStartTransaction` even after the charger was ready.
- **Strict UTC `Z` timestamps & richer status logs.** OCPP `BootNotification` and `Heartbeat` replies now use `YYYY-MM-DDTHH:MM:SSZ` format, `StatusNotification` logs include the connector and error code when non-empty, and `TriggerMessage` stops retrying after 3 timeouts.

## 0.11.5
- **Disabled WebSocket compression (`permessage-deflate`) and relaxed WebSocket ping timeouts on the OCPP server.** Embedded OCPP clients such as the Wallbox Pulsar Plus can silently drop compressed server frames or disconnect with code 1006 on empty pong payloads while still sending heartbeats.
- **Stopped startup command storms.** `ChangeAvailability` is no longer sent before the charger has reported its status, `TriggerMessage` is skipped when status is already known or unsupported, and configuration stops on timeout instead of chaining fallback timeouts that starve `RemoteStartTransaction` and `SetChargingProfile`.
- **More reliable OCPP 1.6 and 2.x control and metering.** Merged same-timestamp `MeterValues` readings, fixed auto-start transaction attachment racing with in-flight limits, skipped 0 A profiles when unplugged or idle under remote-stop pausing, preserved remote-stop resume across `Finishing` and `SuspendedEV` across 2.x `Occupied` updates, waited for fresh telemetry before escalating current mismatches to `RemoteStopTransaction`, handled `RebootRequired`/`Scheduled`/`NotSupported` profile fallbacks, and added handlers for `DataTransfer`, `SecurityEventNotification`, and status notifications.
- **Better wire diagnostics.** Late, mismatched, or error replies from the charger are now shown in the OCPP log, and repeated timeouts collapse even when latency varies by a few milliseconds.

## 0.11.4
- **A charger that has not reported its status is no longer treated as faulty.** A reconnected charger often sends only heartbeats. Lataamo took the missing status for `Unavailable`, forced the current limit to 0 A and never reached the start and unlock commands. Now it waits for the status and asks the charger for it every 30 seconds, without waiting for a BootNotification.
- **An Unavailable charger is put back into service without a charge target.** While charging is wanted, the availability command goes out every minute until the charger accepts or refuses it. Zero-amp profiles are no longer sent to a charger that has nothing running.
- The number of phases is left out of the charging profile unless you set it, as evcc does.
- The dashboard shows "No status yet" instead of a made-up status. The OCPP panel lists the messages received from the charger, and refused charger messages (CallError) show in the OCPP log.

## 0.11.3
- **Better support for the Wallbox Pulsar Plus.** When the charger refuses a current limit, Lataamo tries the other profile shapes (stack level 0, then a default profile) and remembers the one that works. When it refuses the meter value list, the list is shortened step by step. All profiles share one id, so a charger that holds a single profile accepts them.
- Commands wait up to 10 seconds for an answer. After three unanswered current limit commands, Lataamo asks again only every 30 seconds. A reduction to zero is never held back.
- Lataamo asks the charger for its status when it connects, and it stops asking again when the charger refuses to be put back into service.
- **A hint on the dashboard** when the charger is locked in its own app, does not answer, or accepted the start command without starting (unplug and plug the cable in again).
- **Settings → Charger → OCPP shows** the charger model and firmware, its last status, the answers to the last commands and why the last connection ended.
- **Copy all button** (top right of Settings → Logs and of the OCPP section) copies one report with the charger state, every OCPP message and the application log. If the browser blocks the clipboard, the report opens in a text box. The OCPP log keeps 300 entries and repeated lines are merged, the application log keeps 2000 entries, and the Home Assistant request lines no longer fill it.

## 0.11.2
- **A charger that reports Unavailable is put back into service.** When charging is wanted and the charger reports the connector as Unavailable, Lataamo now sends an availability command (Operative) before the start command and the current limit. Before, such a charger ignored every command and stayed locked. It follows the setting **Unlock the charger automatically**. If the charger answers Rejected, it is locked in the charger's own app or schedule and has to be unlocked there.

## 0.11.1
- **The charger is unlocked automatically.** Lataamo now sends the start command as soon as charging is wanted and the cable is in, before it sets the current limit. Before, a charger that waits for authorization rejected the limit, the start command was never sent and the charger stayed locked. The setting **Unlock the charger automatically** is on by default (OCPP, Advanced) and works like the auto-start option in evcc.
- While charging, the car card shows the charging power, the current price per kWh and the cost per hour.

## 0.11.0
- **The dashboard now focuses on charging and the plan.** It shows the car, the charging plan with its estimated cost and charging windows, and the electricity price. The energy flow moved to its own window, opened with the lightning button in the top bar. The comparison of observed and replayed charging moved to the Sessions page.
- **New price chart.** One bar per hour for the next 48 hours with the buy price, the planned charging hours in green, the current hour in blue and the departure time marked. Hours without a real price are hatched. A notice says how far the real prices reach, and warns when no prices arrive or all of them are identical, which points to a problem in the price source.
- The solar, house load and charge level line charts are gone from the dashboard.

## 0.10.1
- **Charging windows when you plug in.** When a car is plugged in, the dashboard shows a timeline of the scheduled charging windows and the energy planned for each, together with the estimated cost. Without a plan it prompts you to set the charging times and see the price.
- Hours plans show `h` instead of `kWh` in the price outlook.

## 0.10.0
- **Home Assistant connection problems are now visible.** When Settings cannot load the Home Assistant entities, it shows why: missing address or token, a rejected token, an HTTP error or no connection. Before, the list stayed empty without a reason and **Refresh sensors** seemed to do nothing.
- In the add-on, a Home Assistant address typed without a token now switches to the Supervisor connection on the next start. Before, the setup stayed without a token and no entities loaded.
- **Removed the house fuse protection.** Lataamo no longer lowers the charging current because of house load, and it no longer pauses for a fuse limit. Use a load-management meter or similar device to protect the main fuse. The main fuse, safety margin, phase sensor, site phase and fuse recovery settings are gone, together with the Fuse Safe Headroom entity.
- The grid power sensor is optional. The stale-sensor failsafe applies only when one is configured, so charging by plan or at full power no longer needs it.

## 0.9.3
- Read the hourly and 15-minute prices of the spot-hinta.fi sensor (`data` attribute with `DateTime`, `PriceWithTax` and `PriceNoTax`). Before, Lataamo used the flat fallback price for every hour with this sensor. Choose the sensor itself as the price sensor, not a template that already adds transfer and tax, and set transfer and tax in the price settings.

## 0.9.2
- **Removed the Smart price and CO₂ limit.** Smart mode no longer starts grid charging just because the price is low. Set a departure plan instead: Lataamo charges in the cheapest hours that still reach the target by the departure time. Without a plan, Smart mode charges from solar surplus only.
- **Cable detection is OCPP only.** The per-car cable sensor is gone, and Lataamo no longer tries to recognize the car or pauses an unknown car. The car you select stays selected between connections. You are responsible for selecting the right one.
- **Guest replaces the unknown vehicle.** Choose how many hours to charge and the departure time. The hours go to the cheapest quarter-hours before departure. The guest plan ends when the cable is unplugged. Guests can use every charging mode.
- The dashboard and the plan dialog show the estimated charging cost, the grid and solar energy, the average price and the saving compared with charging immediately.
- The Home Assistant entities `price_threshold_enabled` and `price_threshold_c` are gone, so automations that use them need updating.

## 0.8.1
- Choose the cable, battery level, charge target, range and odometer sensors from dropdowns in the setup wizard and **Settings → Vehicles**.
- Use **Refresh sensors** if Home Assistant entities are missing. Saved sensor IDs stay visible even when unavailable. Search and manual entry remain available.

## 0.8.0
- **Charging behavior changes on upgrade.** Each new real plug-in starts paused unless one saved car is recognized. Configure each car’s own cable sensor in **Settings → Vehicles** for automatic charging. Without a match, select a saved vehicle or use **Charge now** for this connection only.
- The unknown vehicle replaces the editable Guest profile. Home Assistant offers Off and Now for manual charging. A restart can require selecting the car again.
- Install the integration from [Marketplace or HACS](https://my.home-assistant.io/redirect/marketplace_repository/?owner=simoautio&repository=lataamo&category=integration) and update it from the same GitHub releases as the app.
- Added a local integration icon and automated release checks for version alignment, entity registration and control commands in both setup modes.

## 0.7.0
- The new [Home Assistant integration](https://github.com/simoautio/lataamo#native-home-assistant-integration) exposes one device with 20 sensors and 14 controls over the local API. Install it separately through HACS or manually, restart Home Assistant Core and confirm the discovered app. Standalone controllers support manual setup.
- MQTT discovery is optional and defaults to off for new installations. Existing MQTT settings are preserved. If you switch integrations, update automations and dashboards before disabling MQTT to avoid losing references.
- Choose Home Assistant entities for each vehicle’s battery percentage, remaining electric range, charge target and odometer in setup or Settings → Vehicles. The dashboard shows the latest readings and the battery sensor update time. The car’s reported target leaves Lataamo’s charging limit unchanged.
- Added setup guidance for CUPRA and Jeep, distance conversion to kilometres and checks for invalid vehicle readings.

## 0.6.1
- Setup and Settings now hide the Home Assistant URL and access token when Supervisor manages the connection, including during startup.
- Lataamo confirms the automatic connection once it receives live data or loads entities. Standalone installations retain manual connection settings.

## 0.6.0
- **Departure Preconditioning:** Added optional preconditioning window (`0..60 min`) to one-time and repeating plans so cabin preheating runs off wall power before departure even after the SoC limit is reached.
- **CO₂ Smart Charging Limit:** Smart Cost Limit now supports both Electricity Price (`c/kWh`) and Grid CO₂ Intensity (`g/kWh`) with live intensity feedback.
- **Home Battery Buffer Start SoC:** Implemented `bufferStartSoc` → `bufferSoc` hysteresis in PV and Smart modes, plus a visual Battery Zones bar in the Home Battery dialog.
- **1P / 3P / Auto Phase Switching:** Added phase configuration (`Auto`, `1-phase`, `3-phase`) in Loadpoint quick controls, OCPP charging profiles, Mock simulator, and MQTT.
- **Full MQTT Parity:** Added bidirectional MQTT controls (`active_vehicle`, `phases`, `min_current_a`, `limit_soc_pct`, `min_soc_pct`, `limit_energy_kwh`, `battery_boost`), binary sensors (`vehicle_connected`, `charging`), and live site/savings telemetry sensors.
- **Usability Parity:** Added floating drag tooltip & quick SoC/kWh limit presets on `VehicleSocBar`, animated PV/fuse countdown bars, complete Loadpoint quick drawer, clickable Energyflow drill-downs & self-consumption %, header Activity & Alerts modal (`/api/events`), quick departure presets & visual strategy cards in `ChargingPlanModal`, clickable Session Detail inspector with solar/grid interval chart, odometer editing & session deletion, Settings unsaved-changes guard (`Discard`, `Ctrl/Cmd+S`, `beforeunload`), one-click OCPP URL copy, vehicle icon picker, and sanitized Settings JSON export.

## 0.5.1
- Refreshed UI across dark and light modes with elevated surfaces, frosted header navigation, unified emerald accents, tabular telemetry readouts, custom sliders, an upgraded interactive Vehicle SoC gauge, and gradient 48-hour outlook charts.
- Home Assistant entity dropdowns in Settings and the setup wizard now filter strictly to relevant sensor types (power, phase current, spot price, solar forecast, battery SoC, distance, energy, CO₂, charger status) with an optional "Show all" toggle and click-outside/Esc dismissal.

## 0.5.0
- New installs open a setup wizard on first start. Existing installs don't see it. Settings → General has "Run setup again".
- Settings is regrouped by purpose (Charger, Fuse protection, Electricity price, Solar & battery, Vehicles, Connections, General, Logs), with help text under each field.
- New in the UI: night tariff hours, battery power invert, charging efficiency, per-vehicle defaults, OCPP ID tag, MQTT topics.
- The OCPP URL shows Home Assistant's LAN address.

## 0.4.8
- The OCPP server accepts chargers only from the local network by default. Connections from public IPv4 or IPv6 addresses are rejected and logged. The new `ocpp_allow_public` option allows them, but only with WSS, because plain WS has no password.
- Times are shown in the site timezone instead of the browser's.
- Releasing a slider drag outside a dialog no longer closes it. Dialogs trap focus and close with Esc.

## 0.4.7
- Settings → Tariff has a spot price unit select. Auto shows the unit read from the configured price sensor, and EUR/kWh, EUR/MWh or c/kWh can be set by hand when the sensor reports no unit or a wrong one.

## 0.4.6
- Smart mode with a departure plan now also charges from unexpected solar surplus between planned slots. The same start and stop delays as PV mode (60 s and 180 s by default) prevent a passing cloud from switching the charger on and off.

## 0.4.5
- The add-on image installs the dependency versions the tests were run with, so a new upstream release can't break an install.
- `/api/health` reports an error when the control loop stops updating, and the Supervisor watchdog restarts the add-on in that case.

## 0.4.4
- The dashboard dims and shows a notice when the controller has not sent an update for a while, instead of showing old values as live. Reconnects back off up to 30 seconds, and a silent connection (for example after a phone sleeps) is reopened.
- Failed dashboard actions show an error message instead of failing silently. Settings shows load and save errors in red with a readable reason.
- The max current and minimum SoC sliders save once on release instead of on every step.
- Number fields in Settings accept a decimal comma, and clearing a field no longer saves 0.

## 0.4.3
- Upgrading no longer fails to start when a stored setting breaks a newer validation rule. The invalid setting is reset to its default and logged.
- Spot prices in €/MWh are converted correctly. Without a unit, the unit is now judged from the whole price series, so very cheap c/kWh hours are no longer multiplied by 100.
- The Home Assistant "Departure Target" control now changes the plan target.
- Saving Settings no longer reverts the charging mode, plans, vehicle choice or battery boost changed elsewhere in the meantime.
- "Today" savings and the daily and monthly charts use the site timezone instead of UTC.
- Closing the dashboard no longer logs an error. List endpoints reject negative limits, and control events older than a year are pruned.

## 0.4.2
- OCPP: an unanswered stop request no longer blocks current reductions. A missing-meter fault no longer outlives its transaction or blocks a new session. A station-level fault clears when the station reports Available again.
- OCPP: charging profiles send the configured phase count instead of a measured one. Watchdog errors are logged instead of silently disabling the stale-meter pause.
- Home Assistant charger: an `unavailable` or `unknown` status entity now means the charger is offline, not unplugged. `not_charging` is no longer read as charging.
- Fuse protection: when the EV's phase is unknown, every site phase is checked, not just L1.
- Settings with a minimum current above the maximum are rejected.

## 0.4.1
- Increased text sizes and improved contrast across the dashboard, settings and session history.
- Added Home Assistant-style navigation with visible tab labels on phones and larger charging controls.

## 0.4.0
- Added automatic OCPP 2.0.1 and 1.6J negotiation, optional experimental 2.1 and version restrictions on the existing port.
- Added authenticated WSS, persistent transaction recovery, serialized commands and a pause request on stale charging telemetry.
- Added bilingual commissioning diagnostics, measured current checks and filterable logs. See the [upgrade and commissioning guide](DOCS.md#ocpp-setup-and-commissioning).

## 0.3.0
- Smart plans set current by quarter hour using import prices, export value, learned household demand and calibrated solar forecasts. The dashboard shows a 48-hour outlook, target shortfalls and provisional prices.
- Added read-only shadow mode, 28-day replay and optional Home Assistant battery discharge locking.
- Fixed clock-only plan rollover, duplicate energy counting, client restarts, invalid grid readings and unacknowledged commands.
- The add-on uses Ingress only. Standalone deployments require a password. See [upgrade notes](DOCS.md).

## 0.2.0
- **evcc-Style UI Overhaul:** Signature expandable twin-bar `Energyflow` header, unified `LoadpointCard`, interactive draggable `VehicleSocBar` (Limit SoC, Min SoC, Plan Goal pin, range & ETA), Light/Dark/System themes, and 100% localized Finnish & English dynamic status messages.
- **Interactive Modals:** `ChargingPlanModal` (one-time + repeating weekly commute schedules, Cheapest/Continuous/Just-in-time strategies, live slot preview), `SmartCostModal` (live threshold slider), `ForecastModal` (48h Solar kWh + Grid/Feed-in prices + CO₂), `SavingsModal` (Today / 30d / 365d / Total + Solar Share donut), and `BatteryModal`.
- **Multi-Vehicle Profiles & Min/Limit SoC:** Manage multiple EVs + Guest Vehicle with per-car capacity, HA SoC/range/odometer sensors, Min SoC emergency charging, and Limit SoC automatic stop.
- **Home Battery & Feed-in Tariff:** Optional Home Battery priority/buffer/boost coordination, feed-in export pricing, and negative-price EV solar absorption.
- **Home Assistant Live Entity Picker & Auto-Detect:** Searchable entity dropdowns showing friendly names & live values, one-click HA sensor auto-detection, and an in-app filterable Live Logs viewer.
- **Sessions Analytics & CSV Export:** Period & vehicle filters, stacked Solar vs. Grid bar charts, inline vehicle/note editing, and Excel-compatible CSV export.

## 0.1.3
- Added predicted solar output configuration (Solcast `today`/`tomorrow`, Forecast.Solar, Open-Meteo), forecast confidence factor, and expected daytime house baseload in Settings.
- Upgraded Smart Departure Planner to optimize using predicted solar output (free PV energy deduction + blended effective pricing for partial-solar slots).
- Added a golden predicted solar curve overlay and solar-adjusted effective price tooltips to the Spot Price & Schedule chart.

## 0.1.2
- Added full Finnish (`fi`) and English (`en`) UI translations with a quick `FI / EN` language switcher in the header and Settings.
- Added Home Assistant add-on configuration translations (`translations/fi.yaml` and `translations/en.yaml`).

## 0.1.1
- Added custom Home Assistant add-on `icon.png`, `logo.png`, and web UI favicon/header brand icon.

## 0.1.0
- Initial Home Assistant Add-on release with Ingress UI and sidebar support.
- Built-in OCPP 1.6J server (`mobilityhouse/ocpp`) on port `:8887` tuned for Wallbox Pulsar Plus.
- Automatic Home Assistant Core API (`SUPERVISOR_TOKEN`) and Mosquitto MQTT Auto-Discovery setup.
- 5 evcc-style charging modes (`Off`, `PV`, `Min+PV`, `Smart`, `Now`), 15-min Departure Planner, per-phase house fuse guard, PV anti-flapping hysteresis, and SQLite session & savings logging.
