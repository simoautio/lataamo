from homeassistant.components.text import TextEntity

from .entity import LataamoEntity, setup


class DepartureTime(LataamoEntity, TextEntity):
    @property
    def pattern(self):
        return self.description["pattern"]

    @property
    def native_value(self):
        return self.value

    async def async_set_value(self, value):
        await self.coordinator.write("planner", {self.key: value})


async_setup_entry = setup("text", DepartureTime)
