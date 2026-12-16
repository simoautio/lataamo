"""Shared device and entity metadata from the controller."""

from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from . import DOMAIN


class LataamoEntity(CoordinatorEntity):
    _attr_has_entity_name = True

    def __init__(self, entry, key):
        super().__init__(entry.runtime_data)
        self.key = key
        self._attr_unique_id = f"{entry.unique_id}_{key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.unique_id)},
            name="Lataamo",
            manufacturer="Lataamo",
            model="Smart EV Controller",
            sw_version=self.coordinator.data.get("version"),
        )
        self._attr_name = self.description["name"]
        self._attr_icon = self.description.get("icon")

    @property
    def description(self):
        return self.coordinator.data["entities"][self.key]

    @property
    def value(self):
        return self.coordinator.data["state"].get(self.key)

    @property
    def extra_state_attributes(self):
        return {"lataamo_key": self.key}


def setup(platform, entity_class):
    async def async_setup_entry(hass, entry, async_add_entities):
        async_add_entities(
            entity_class(entry, key)
            for key, info in entry.runtime_data.data["entities"].items()
            if info["platform"] == platform
        )

    return async_setup_entry
