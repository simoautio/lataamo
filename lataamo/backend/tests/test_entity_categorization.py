from __future__ import annotations

from app.integrations.ha_client import _categorize_entity


def test_power_and_current_are_sensor_only() -> None:
    power_sensor = {
        "entity_id": "sensor.shelly_3em_total_power",
        "state": "2450",
        "attributes": {"device_class": "power", "unit_of_measurement": "W"},
    }
    current_sensor = {
        "entity_id": "sensor.shelly_3em_channel_a_current",
        "state": "11.2",
        "attributes": {"device_class": "current", "unit_of_measurement": "A"},
    }
    current_number = {
        "entity_id": "number.wallbox_max_charging_current",
        "state": "16",
        "attributes": {"device_class": "current", "unit_of_measurement": "A"},
    }

    assert "power" in _categorize_entity(power_sensor)
    assert "current" not in _categorize_entity(power_sensor)
    assert "current" in _categorize_entity(current_sensor)
    assert _categorize_entity(current_number) == ["number"]


def test_battery_soc_excludes_humidity_and_system_percentages() -> None:
    ev_soc = {
        "entity_id": "sensor.ev_battery_level",
        "state": "62",
        "attributes": {"device_class": "battery", "unit_of_measurement": "%"},
    }
    custom_soc = {
        "entity_id": "sensor.house_battery_soc",
        "state": "78",
        "attributes": {"unit_of_measurement": "%"},
    }
    humidity = {
        "entity_id": "sensor.living_room_humidity",
        "state": "45",
        "attributes": {"device_class": "humidity", "unit_of_measurement": "%"},
    }
    cpu_pct = {
        "entity_id": "sensor.host_cpu_usage",
        "state": "14",
        "attributes": {"unit_of_measurement": "%"},
    }

    assert "battery_soc" in _categorize_entity(ev_soc)
    assert "battery_soc" in _categorize_entity(custom_soc)
    assert "battery_soc" not in _categorize_entity(humidity)
    assert "battery_soc" not in _categorize_entity(cpu_pct)


def test_price_solar_forecast_energy_distance_co2_and_status() -> None:
    nordpool = {
        "entity_id": "sensor.nordpool_kwh_fi_eur_3_10_0255",
        "state": "0.08",
        "attributes": {"unit_of_measurement": "EUR/kWh", "raw_today": [{"value": 0.08}]},
    }
    solcast = {
        "entity_id": "sensor.solcast_pv_forecast_forecast_today",
        "state": "18.4",
        "attributes": {"unit_of_measurement": "kWh", "detailedForecast": []},
    }
    energy = {
        "entity_id": "sensor.wallbox_added_energy",
        "state": "12.5",
        "attributes": {"device_class": "energy", "unit_of_measurement": "kWh"},
    }
    odometer = {
        "entity_id": "sensor.ev_odometer",
        "state": "42100",
        "attributes": {"device_class": "distance", "unit_of_measurement": "km"},
    }
    co2 = {
        "entity_id": "sensor.electricity_maps_co2_intensity",
        "state": "68",
        "attributes": {"unit_of_measurement": "gCO2eq/kWh"},
    }
    charger_status = {
        "entity_id": "sensor.wallbox_status_description",
        "state": "Ready",
        "attributes": {},
    }
    temp = {
        "entity_id": "sensor.outside_temperature",
        "state": "4.2",
        "attributes": {"device_class": "temperature", "unit_of_measurement": "°C"},
    }

    assert "price" in _categorize_entity(nordpool)
    assert "solar_forecast" in _categorize_entity(solcast)
    assert "energy" in _categorize_entity(energy)
    assert "distance" in _categorize_entity(odometer)
    assert "co2" in _categorize_entity(co2)
    assert "status" in _categorize_entity(charger_status)
    assert _categorize_entity(temp) == ["sensor"]


async def test_car_batteries_are_not_suggested_as_home_storage(monkeypatch):
    from app.core.models import AppSettings
    from app.integrations.ha_client import HomeAssistantClient

    settings = AppSettings()
    settings.vehicles[0].soc_entity = "sensor.abc_battery_level"
    client = HomeAssistantClient(lambda: settings)
    items = []
    for name in ("cupra", "jeep", "abc", "house"):
        eid = f"sensor.{name}_battery_level"
        cats = _categorize_entity({"entity_id": eid, "attributes": {"unit_of_measurement": "%"}})
        assert ("vehicle_battery" in cats) == (name in ("cupra", "jeep"))
        items.append({"entity_id": eid, "categories": cats, "friendly_name": name})

    async def entities(**kwargs):
        return items

    monkeypatch.setattr(client, "list_all_entities", entities)
    try:
        assert (await client.autodetect_entities())["battery_soc_entity"] == "sensor.house_battery_level"
    finally:
        await client.stop()
