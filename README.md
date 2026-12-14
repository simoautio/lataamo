# Lataamo — Smart EV Charger Controller

Self-hosted, local-first smart EV charging controller inspired by **evcc**, for one home charger and **Home Assistant**, including **Wallbox Pulsar Plus**.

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

## Native Home Assistant integration

Use the app and integration from the same revision. The integration requires Home Assistant Core 2026.1 or later. The older v0.6.1 app lacks the native API.

1. Install the integration separately. In HACS, add this repository as a custom **Integration** repository and download Lataamo. For manual installation, copy the [lataamo folder](custom_components/lataamo) to `/config/custom_components/lataamo` so that `manifest.json` is directly inside it.
2. Restart Home Assistant Core with the updated Lataamo app running.
3. Open **Settings → Devices & services** and confirm the discovered **Lataamo** device. If it is missing, restart the app and check its log for discovery errors.

Supervisor supplies a dedicated credential over the internal app network. Leave port 7070 unpublished. For standalone installations, choose **Add integration → Lataamo** and enter the controller URL and Lataamo password. Use HTTPS across untrusted networks.

The device has 20 sensors and 14 controls. Home Assistant reads one snapshot every five seconds and refreshes after commands. Controls change the live controller, including charging mode, vehicle, current limits, departure plan and battery boost.

**Migrating from MQTT** — Existing MQTT settings stay in place. Both integrations can expose the same values with different entity IDs. Update dashboards and automations before switching off MQTT. To stop automatic reconnection, disable **Auto-discover MQTT broker** in the app options, then disable MQTT under **Lataamo → Settings → Connections**. This leaves other MQTT devices alone.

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
