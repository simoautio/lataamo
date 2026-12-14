from homeassistant.components.binary_sensor import BinarySensorEntity

from .entity import LataamoEntity, setup


class BinarySensor(LataamoEntity, BinarySensorEntity):
    @property
    def device_class(self):
        return self.description.get("device_class")

    @property
    def is_on(self):
        return self.value


async_setup_entry = setup("binary_sensor", BinarySensor)
