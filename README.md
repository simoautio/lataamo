# Lataamo · Smart EV charging at home

Lataamo controls one home EV charger. Set a departure time and a target, charge during weekly windows or use surplus solar power. The controller runs locally and keeps charging history in SQLite. The dashboard is available in English and Finnish.

**Start with the controller.** Install it as a [Home Assistant app](#home-assistant-os) or with [Docker Compose](#standalone-docker-compose). The [Home Assistant integration](#native-home-assistant-integration) adds entities and a dashboard card to a running controller. You can use Lataamo without the integration or MQTT.

![Lataamo demo dashboard planning a charge from 48% to 80% by 08:00, with charging periods highlighted on the electricity price chart](docs/dashboard.png)

## Will my charger work?

Check the controls your charger exposes. Firmware and installation settings can change what a particular model supports.

| What you have | Choose in setup | What to check |
| --- | --- | --- |
| A charger with a configurable OCPP server | **Built-in OCPP** | OCPP 1.6J or 2.0.1, current profiles, connector status and power or current readings. Use one charging outlet, EVSE 1 and connector 1. |
| A charger already integrated into Home Assistant | **Home Assistant entities** | An enable switch, pause switch or mode selector plus a writable current limit in amps. A cable or status sensor lets Lataamo detect unplugging. |
| A charger managed by another controller | **Watch only** | Supply charger measurements through Home Assistant to compare decisions without sending commands. |
| No charger yet | **Demo** | Open the simulated dashboard directly from Welcome. |

[V2C Trydan and go-eCharger examples](lataamo/DOCS.md#v2c-trydan-and-go-echarger) · [Check the Home Assistant entity mapping](lataamo/DOCS.md#home-assistant-charger-entities) · [OCPP setup and test coverage](lataamo/DOCS.md#ocpp-setup-and-commissioning) · [Wallbox Pulsar Plus example](lataamo/DOCS.md#connecting-wallbox-pulsar-plus-built-in-ocpp-16j)

**Before live control**, check the current limits and phase count for your installation. Lataamo does not provide house fuse protection. Keep your installation’s load management in place. Use only one active charger controller.

## Home Assistant OS

You need an administrator account and a supported host (`aarch64` or `amd64`). On older versions, **Apps** is called **Add-ons**. If your installation has no app store, use Docker Compose below.

1. Open **Settings → Apps → Install app → ⋮ → Repositories**. See the [Home Assistant OS guide](https://www.home-assistant.io/common-tasks/os/).
2. Paste the public repository URL and select **Add**. No GitHub token is needed for this step.

   ```text
   https://github.com/simoautio/lataamo
   ```

3. Close the dialog, refresh the store and search for **Lataamo EV Charger**. Select **Install**, then **Start**. Home Assistant downloads a finished image, so nothing is compiled on your device.
4. Choose **Open Web UI**. For everyday access, enable **Show in sidebar**. [Household access](lataamo/DOCS.md#household-access) includes charging controls for regular users.
5. On a new installation you should see **Welcome**. Supervisor supplies the Home Assistant connection automatically. Continue to [first setup](#first-setup).

Choose **Automatic** in the toolbar theme menu (**More → Theme** on mobile) to follow Home Assistant's light or dark mode. Lataamo follows the browser when opened separately or when the host does not provide a single color scheme. The toolbar choice applies to this browser. Administrators can set the shared default under **Settings → General → Default theme**.

Open **Dashboard view** in the toolbar (**More → Dashboard view** on mobile) to pick Standard, Compact or Wall display. Compact puts the charge limit controls behind a summary row. Wall display uses larger readings and keeps mode and approval controls available. It does not restrict account permissions. You can hide quick actions, metrics, savings and the chart in Standard and Compact. When Home Assistant exposes an accent color, you can turn it on or off in the same menu.

## Standalone Docker Compose

Install Git and Docker with the Compose plugin. On the machine that will run Lataamo, run these commands from a new working directory.

```sh
git clone https://github.com/simoautio/lataamo.git
cd lataamo
cp .env.example .env
```

Edit `.env` and set `LATAAMO_PASSWORD` to a unique password. From the directory containing `docker-compose.yml`, run

```sh
docker compose up -d --build
docker compose ps
```

Open [the local dashboard](http://127.0.0.1:7070/) on that machine. Sign in as `lataamo` with the password you set. For a remote server, use an SSH tunnel such as `ssh -L 7070:127.0.0.1:7070 user@server` and open the same URL on your computer. The web interface binds to loopback. A reverse proxy must support WebSockets and preserve the original Host header. Use HTTPS across untrusted networks.

Compose publishes the OCPP listener on TCP port 8887. Keep plain WS on a trusted network. See [authenticated WSS](lataamo/DOCS.md#ocpp-setup-and-commissioning) before connecting across networks. Settings and history live in the `lataamo_data` volume. Back it up before updating. To update a clean checkout, run `git pull --ff-only` and `docker compose up -d --build` again.

## First setup

[**Käyttöönotto ja asetukset suomeksi**](docs/kayttoonotto.md)

For scheduled charging, follow the five steps below. Select **Include grid meter and solar** on Welcome to add two steps for solar charging and home energy sensors.

1. **Welcome** — Confirm the site time zone. On standalone installations, enable Home Assistant if you need its entities. To explore first, select **Open demo dashboard**. Return through **Settings → Guided setup**.
2. **Charger** — Choose the connection method above, name the charger and check current limits and phases. **Save and continue** applies each step immediately. Switching from Demo or Watch only to live control selects **Off**, which can pause the charger.
3. **Price** — Choose Nord Pool and your area, a fixed price, a fixed price with a [consumption effect](lataamo/DOCS.md#fixed-price-with-a-consumption-effect) or a Home Assistant price sensor. Check local taxes and fees.
4. **Vehicle** — Set the car’s usable battery capacity and limit. With a battery percentage sensor, percentage plans follow the car. Otherwise enter the current level in the plan or choose a kWh target.
5. **Review** — Edit any row to correct a setting. Open the dashboard, select the car and confirm that the cable state matches the charger. Try **Now** and then **Off** while watching the charger. Verify the actual power response before scheduling unattended charging.

| I want to… | On the dashboard |
| --- | --- |
| Charge for half an hour, then resume the current mode | Plug in, tap **Charge 30 min** and check the return mode. Tap **Cancel** to return early. |
| Require approval for every plug-in | Choose **Access open → Enable lock**. Approve with **Allow charging**. [RFID tags and phone approval](lataamo/DOCS.md#rfid-tags) are optional. |
| Reach a target by tomorrow morning | Open **Set schedule** from Off, enter the departure and target and choose **Save and activate Smart**. Check the planned start and finish. |
| Finish earlier when the price difference is small | Open **More options** and choose **Cheapest → Departure buffer → Automatic**. [How the estimate works](lataamo/DOCS.md#comparing-departure-plans) |
| Use different departures for two cars | Open **Settings → Charging routines** and add a weekly plan for each car. Select the correct car when you plug in. |
| Change just the next weekly departure | Choose **Edit next departure → This departure only**. Change the time or target for that car and date. |
| Charge every weekday night | Choose **Timer → Add time**, select the start days, enter the hours and save. An empty timer stays paused. |
| Use excess solar production | Choose **Solar** next to **Smart**. Check grid export and the minimum power shown on the dashboard. |
| Charge a visitor’s car | Select **Guest**, set the hours and departure, then use **Smart**. |

See the [user guide](lataamo/DOCS.md) for sensors, plans, cost history, diagnostics and updates.

**[Latauslukitus, puhelinilmoitukset ja RFID suomeksi](docs/latauslukitus.md)**

**If other people can reach the charger**, access is open by default. Enable approval in Lataamo and check that the station itself refuses unapproved charging even if it loses contact with the controller. Test the actual power response before relying on the lock.

## Native Home Assistant integration

This optional integration adds a Lataamo device, sensors, controls and a Lovelace card. Use Home Assistant Core 2026.1 or later and the same release of the controller and integration.

1. With the controller running, [open Lataamo in Marketplace](https://my.home-assistant.io/redirect/marketplace_repository/?owner=simoautio&repository=lataamo&category=integration). Alternatively, use **Settings → Marketplace → Add from link** with the repository URL above. Choose **Integration** if prompted and install. [Marketplace instructions](https://www.home-assistant.io/integrations/marketplace/)
2. On installations using HACS, [open Lataamo in HACS](https://my.home-assistant.io/redirect/hacs_repository/?owner=simoautio&repository=lataamo&category=integration) or use **HACS → ⋮ → Custom repositories** with the same URL and type **Integration**. Install through one method only. [HACS instructions](https://www.hacs.xyz/docs/faq/custom_repositories/)
3. Restart Home Assistant Core. Under **Settings → Devices & services**, confirm the discovered Lataamo device. For the app, Supervisor supplies credentials internally. Leave port 7070 unpublished. For standalone, select **Add integration → Lataamo** and enter a controller URL reachable from Home Assistant and the Lataamo password. A separate host or container needs a reachable proxy URL.
4. Edit a Home Assistant dashboard, choose **Add card** and search for **Lataamo**. The integration registers the card automatically. Reload the browser after updating.

The card follows the language saved in Lataamo by default. In the card editor, use **Card language** to follow each user's Home Assistant language or pick **Suomi** or **English** for that card. The YAML options are `language: auto` (default), `ha`, `fi` and `en`. If the controller language is unavailable, the default falls back to Home Assistant.

The device refreshes every five seconds and after commands. Use **Charging Problem** and **Primary Alert** for [fault notifications](lataamo/DOCS.md#charging-diagnostics-and-alerts). **Plan Average Price** includes the value of solar exports forgone during the remaining charge. It disappears when no scheduled energy remains.

**Migrating from MQTT** — Both integrations can expose the same values with different entity IDs. Update dashboards and automations first. To stop automatic reconnection, disable **Auto-discover MQTT broker** in the app options, then disable MQTT under **Lataamo → Settings → Connections**.

For manual installation, extract the integration ZIP from [Releases](https://github.com/simoautio/lataamo/releases) into the Home Assistant configuration directory. Check that `custom_components/lataamo/manifest.json` exists and restart Core.

## Troubleshooting

| Symptom | First check |
| --- | --- |
| Installed the integration but there is no controller UI | Install and start the controller using one of the two installation methods above. |
| App fails to start | Read the app log or run `docker compose logs --tail=100 lataamo`. Check for a port conflict on 8887 or incomplete WSS settings. |
| OCPP keeps waiting | Check the reachable host, port and exact ID. The final path should contain the ID once. Check **Settings → Charger** for rejected connections. |
| Connected but no charge | Check the selected mode, vehicle limit, car schedule and lock. Review **Activity & Alerts**. A saved Smart plan runs in Smart mode. |
| No Home Assistant readings | Check **Settings → Connections**, test the link and refresh the sensor list. Verify units and entity IDs in Home Assistant. |
| Missing integration or card | Check matching versions, restart Core and the controller app, then reload the dashboard. Check the app log for discovery errors. |

For a [bug report or charger compatibility report](https://github.com/simoautio/lataamo/issues), include the Lataamo version, installation type, charger model, firmware, connection method and what happened. Remove credentials, identifiers and private addresses from logs before sharing.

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
npm ci
npm test
npm run dev
```

### Releases

For development, run `python3 tests/release_version.py --set X.Y.Z` with the next version and update the changelog. Every push and pull request tests the packaged integration against the backend. Extend the command cases in `tests/ha_smoke.py` when adding controls. Push a matching `vX.Y.Z` tag on the tested commit to publish the shared GitHub release after CI passes.
