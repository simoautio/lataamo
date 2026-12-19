from homeassistant.components.number import NumberEntity

from .entity import LataamoEntity, setup


class Number(LataamoEntity, NumberEntity):
    def __init__(self, entry, key):
        super().__init__(entry, key)
        self._attr_native_min_value = self.description["min"]
        self._attr_native_max_value = self.description["max"]
        self._attr_native_step = self.description["step"]
        self._attr_native_unit_of_measurement = self.description.get("unit_of_measurement")

    @property
    def native_value(self):
        return self.value

    async def async_set_native_value(self, value):
        if self.key in {"max_current_a", "min_current_a", "min_soc_pct"}:
            await self.require_admin()
        path = (
            "planner"
            if self.key == "planner_target_value"
            else "vehicle/limits"
        )
        await self.coordinator.write(path, {self.key: value})


async_setup_entry = setup("number", Number)
