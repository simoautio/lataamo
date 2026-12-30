from homeassistant.components.number import NumberEntity, NumberMode

from .entity import LataamoEntity, setup


class Number(LataamoEntity, NumberEntity):
    def __init__(self, entry, key):
        super().__init__(entry, key)
        self._attr_native_min_value = self.description["min"]
        self._attr_native_max_value = self.description["max"]
        self._attr_native_step = self.description["step"]
        self._attr_native_unit_of_measurement = self.description.get("unit_of_measurement")
        self._attr_mode = NumberMode(self.description.get("mode", "auto"))

    @property
    def available(self):
        # The level can be entered only when the car does not report a recent one.
        editable = self.key != "battery_level_pct" or self.coordinator.data["state"].get("battery_level_editable")
        return super().available and bool(editable)

    @property
    def native_value(self):
        return self.value

    async def async_set_native_value(self, value):
        if self.key == "battery_level_pct":
            await self.coordinator.write("vehicle/soc", {"soc_pct": value})
            return
        if self.key in {"max_current_a", "min_current_a", "min_soc_pct"}:
            await self.require_admin()
        path = (
            "planner"
            if self.key == "planner_target_value"
            else "vehicle/limits"
        )
        await self.coordinator.write(path, {self.key: value})


async_setup_entry = setup("number", Number)
