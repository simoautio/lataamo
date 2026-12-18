# Lataamo — Smart EV Charger Controller

Self-hosted, local-first smart EV charging controller inspired by **evcc**, for one home charger and **Home Assistant**, including **Wallbox Pulsar Plus**.

[![Open Lataamo in Home Assistant Marketplace](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=simoautio&repository=lataamo&category=integration)

## Install Directly in Home Assistant (Add-on / App)

1. In Home Assistant, go to **Settings → Add-ons (or Apps) → Add-on Store → ⋮ (top right) → Repositories**.
2. Add this repository URL:
   - If the repository is **private**, include a GitHub Fine-Grained Personal Access Token (read-only `Contents` access to `simoautio/lataamo`):
     ```text
     https://<YOUR_GITHUB_PAT>@github.com/simoautio/lataamo
     ```
   - If the repository is **public**:
     ```text
     https://github.com/simoautio/lataamo
     ```
3. Refresh the store, select **Lataamo EV Charger**, click **Install**, then **Start**.
4. Enable **Show in sidebar** to open Lataamo directly inside Home Assistant via **Ingress**.

When running as a Home Assistant Add-on:
- **Home Assistant API** is auto-configured automatically via `SUPERVISOR_TOKEN` (`http://supervisor/core`) — no manual token required.
- The [native integration](#native-home-assistant-integration) exposes Lataamo as a device. MQTT discovery remains optional.
- **OCPP server** on port `8887` negotiates 2.0.1 or 1.6J by default. OCPP 2.1 is experimental and opt-in. See [WSS setup and commissioning](lataamo/DOCS.md#ocpp-setup-and-commissioning).

**Choosing the car** — Lataamo detects the cable through OCPP only. Select the saved car or **Guest** on the dashboard for each connection. For a guest, choose the hours to charge and a departure time. See [Choosing the car](lataamo/DOCS.md#choosing-the-car).

## Native Home Assistant integration

Install the controller app separately. The integration needs Home Assistant Core 2026.1 or later and Lataamo 0.7.0 or later. Choose the same release for both.

1. [Open Lataamo in Marketplace](https://my.home-assistant.io/redirect/marketplace_repository/?owner=simoautio&repository=lataamo&category=integration) or [open in HACS](https://my.home-assistant.io/redirect/hacs_repository/?owner=simoautio&repository=lataamo&category=integration) and install **Lataamo**. If the link doesn't open, use **Marketplace → Add from link** or **HACS → ⋮ → Custom repositories**. Enter `https://github.com/simoautio/lataamo` and choose **Integration**.
2. Restart Home Assistant Core with the updated Lataamo app running.
3. Open **Settings → Devices & services** and confirm the discovered **Lataamo** device. If it is missing, restart the app and check its log for discovery errors.

Supervisor supplies a dedicated credential over the internal app network. Leave port 7070 unpublished. For standalone installations, choose **Add integration → Lataamo** and enter the controller URL and Lataamo password. Use HTTPS across untrusted networks.

The device has 22 sensors and 12 controls. Home Assistant reads one snapshot every five seconds and refreshes after commands. Controls change the live controller, including charging mode, vehicle, current limits, departure plan and battery boost. Use **Charging Problem** and **Primary Alert** to build [fault notifications](lataamo/DOCS.md#charging-diagnostics-and-alerts).

The standard Lataamo card shows **Plan avg.** below the current electricity price when charging is scheduled. The **Plan Average Price** sensor divides the remaining plan's estimated cost, including forgone solar export revenue, by the planned grid and solar energy. The estimate updates as the plan changes and disappears when no scheduled energy remains.

**Migrating from MQTT** — Existing MQTT settings stay in place. Both integrations can expose the same values with different entity IDs. Update dashboards and automations before switching off MQTT. To stop automatic reconnection, disable **Auto-discover MQTT broker** in the app options, then disable MQTT under **Lataamo → Settings → Connections**. This leaves other MQTT devices alone.

### Keeping the app and integration in sync

The integration ships from `custom_components/lataamo` in this repository. Install updates for both the app and the integration. To install manually, extract the integration ZIP from [Releases](https://github.com/simoautio/lataamo/releases) into the Home Assistant configuration directory.

For development, run `python3 tests/release_version.py --set X.Y.Z` with the next version and update the changelog. Every push and pull request tests the packaged integration against the backend. Extend the command cases in `tests/ha_smoke.py` when adding controls. Push a matching `vX.Y.Z` tag on the tested commit to publish the shared GitHub release after CI passes.

## Standalone Docker Compose

```bash
cp .env.example .env
# Set a unique LATAAMO_PASSWORD in .env before starting
docker compose up -d --build
```
Open **http://localhost:7070** and sign in as `lataamo` with that password. The Compose UI binds to loopback. Use TLS and preserve the original Host header if proxying it. Keep the unencrypted OCPP port on a trusted network.

See the [upgrade and shadow-mode guide](lataamo/DOCS.md) before connecting a live charger. The add-on uses Ingress exclusively. Standalone API and WebSocket clients must send HTTP Basic credentials.

## Connecting Wallbox Pulsar Plus (Built-in OCPP 1.6J)
1. Open Lataamo → **Settings → Charger**, select **Built-in OCPP**, and save.
2. In the **Wallbox App** (`Settings → OCPP`):
   - Enable OCPP.
   - **URL**: `ws://<host-ip>:8887` (or `ws://<host-ip>:8887/wallbox-pulsar`)
   - **Charge Point Identity**: `wallbox-pulsar`
3. Reboot the Wallbox. It will appear as **Connected** in Lataamo's Settings → Charger tab, with live OCPP message logs and quick `Test 6A` / `Test 0A Pause` buttons.

If the charger stays locked or does not react:
- Keep only **one** OCPP controller connected. If the charger used evcc before, remove the Lataamo address from evcc and stop evcc's charger, otherwise the two fight over the connection.
- A charger that reports **Unavailable** is out of service or locked in its own app (myWallbox). Lataamo asks it to come back into service; if the charger refuses, the dashboard says so, and you need to unlock it in the app.
- With firmware 6.x the charger can accept a start command without starting. Unplug the cable from the car and plug it in again; the dashboard shows this hint.
- Open **Settings → Charger → OCPP** to see the charger's model, firmware, last status, the answers to the last commands and the reason of the last disconnect. **Copy all** (top right of the OCPP section and of Settings → Logs) copies one report with the charger state, every OCPP message and the application log, for a bug report.

## Local Development
### Backend
```bash
cd lataamo/backend
python3 -m venv .venv
source .venv/bin/activate
pip install -c constraints.txt -e ".[dev]"
pytest -v
# Set LATAAMO_PASSWORD in the environment or backend/.env
uvicorn app.main:app --reload --port 7070 --no-proxy-headers
```

### Frontend
```bash
cd lataamo/frontend
npm install
npm run dev
```
