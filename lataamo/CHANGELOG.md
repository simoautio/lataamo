# Changelog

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
