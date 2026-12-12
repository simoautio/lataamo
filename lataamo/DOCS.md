# Lataamo Smart EV Charger Controller

Local-first, evcc-inspired smart EV charger controller with a **built-in OCPP 1.6J server** for **Wallbox Pulsar Plus**, dynamic spot pricing, solar surplus charging, and main house fuse protection.

## Installation & First Startup

1. Start the **Lataamo EV Charger** add-on and enable **Show in sidebar** for one-click Home Assistant Ingress access.
2. When running inside Home Assistant OS / Supervised:
   - **Home Assistant API** is auto-configured automatically via `SUPERVISOR_TOKEN` (`http://supervisor/core`) — no Long-Lived Access Token needed!
   - **MQTT Broker (Mosquitto)** is auto-discovered automatically if you have the Mosquitto add-on installed, publishing all Lataamo controls & sensors via Home Assistant MQTT Auto-Discovery.
   - All settings and charging session history are persisted in `/data/lataamo.db` (included automatically in Home Assistant backups).

## Configuring Sensors

1. Open **Lataamo** from the Home Assistant sidebar → **Settings → Home Assistant**.
2. Enter your entity IDs:
   - **Grid Power** (import positive, export negative — or check *Invert Grid Power sign*)
   - **Phase L1 / L2 / L3 Currents** (optional, strongly recommended for `3x25A` per-phase fuse protection)
   - **Solar PV Production**
   - **Spot Price Entity** (Nord Pool `raw_today`/`raw_tomorrow` or ENTSO-E `prices_today`/`prices_tomorrow`, 15-min or hourly)
   - **Solar Forecast Today / Tomorrow** (optional — Solcast `detailedForecast`, Forecast.Solar `wh_period`/`watts`, or Open-Meteo; used to evaluate free solar hours and blended effective costs in the Departure Planner)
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
