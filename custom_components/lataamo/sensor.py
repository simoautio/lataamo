from homeassistant.components.sensor import SensorEntity

from .entity import LataamoEntity, setup


class Sensor(LataamoEntity, SensorEntity):
    def __init__(self, entry, key):
        super().__init__(entry, key)
        self._attr_device_class = self.description.get("device_class")
        self._attr_state_class = self.description.get("state_class")

    @property
    def native_unit_of_measurement(self):
        return self.description.get("unit_of_measurement")

    @property
    def native_value(self):
        return self.value


async_setup_entry = setup("sensor", Sensor)
