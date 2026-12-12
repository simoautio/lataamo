# Lataamo — Smart EV Charger Controller

Self-hosted, local-first smart EV charging controller inspired by **evcc**, built for **Wallbox Pulsar Plus** and **Home Assistant**.

## Features
- **Built-in OCPP 1.6J Server (`:8887`)**: Powered by `mobilityhouse/ocpp` (structured for future OCPP 2.0.1 support). Direct LAN control of Wallbox Pulsar Plus (`BootNotification`, `MeterValues`, `Start/StopTransaction`, dynamic `SetChargingProfile` current limiting, automatic 1P/3P detection, restart transaction adoption).
- **Home Assistant Entity Fallback Driver**: Optional control via HA `switch` + `number` + `sensor` entities.
- **5 evcc-Style Charging Modes**: `Off`, `PV` (solar surplus), `Min+PV`, `Smart` (default plug-and-forget), `Now` (fast).
- **Smart Cost Optimizer**: Combines **Price Threshold** charging + **Target Departure Planner** (target kWh or SoC % across 15-min canonical slots from Nord Pool / ENTSO-E, handling midnight/DST rollovers and missing tomorrow prices).
- **House Load Management (Fuse Protection)**: Continuous per-phase (L1/L2/L3) or total site monitoring with immediate throttling/pausing to protect main breakers (e.g. `3x25A`).
- **Anti-Flapping Hysteresis**: Configurable PV enable/disable delays (`60s` / `180s`) and IEC 61851 `6A` minimum current floor.
- **Home Assistant MQTT Auto-Discovery**: Publishes mode selectors, departure planner controls, live power/price/amps, and session savings natively into HA.
- **Minimalist Web Dashboard (`:7070`)**: Live energy flow card, interactive spot price + planned schedule chart, SQLite session history & savings tracking, and a no-YAML Settings UI with live HA entity validation and OCPP diagnostics.

## Quick Start (Docker Compose)
```bash
cp .env.example .env
docker compose up -d --build
```
Open **http://localhost:7070** in your browser.

## Connecting Wallbox Pulsar Plus (Built-in OCPP 1.6J)
1. Open Lataamo → **Settings → Charger & OCPP**, select **Built-in OCPP 1.6J**, and save.
2. In the **Wallbox App** (`Settings → OCPP`):
   - Enable OCPP.
   - **URL**: `ws://<lataamo-host-ip>:8887` (or `ws://<lataamo-host-ip>:8887/wallbox-pulsar`)
   - **Charge Point Identity**: `wallbox-pulsar` (matching Lataamo Settings)
3. Reboot the Wallbox. It will appear as **Connected** in Lataamo's Settings → Charger & OCPP panel, where you can verify live OCPP messages and test `6A` / `0A Pause` directly.

## Embedding in Home Assistant Dashboard
Lataamo automatically serves iframe-friendly headers (`frame-ancestors *`). Add a **Webpage** card or sidebar panel in Home Assistant:
```yaml
type: iframe
url: http://<lataamo-host-ip>:7070
aspect_ratio: 120%
```

## Local Development
### Backend
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
pytest -v
uvicorn app.main:app --reload --port 7070
```

### Frontend
```bash
cd frontend
npm install
npm run dev
```
