from homeassistant.components.select import SelectEntity

from .entity import LataamoEntity, setup


class Select(LataamoEntity, SelectEntity):
    @property
    def extra_state_attributes(self):
        attrs = super().extra_state_attributes
        language = self.coordinator.data.get("language")
        if self.key == "mode" and language in ("fi", "en"):
            attrs["lataamo_language"] = language
        plan = self.coordinator.data.get("plan")
        if self.key == "mode" and isinstance(plan, dict):
            attrs["lataamo_plan"] = plan
        return attrs

    @property
    def options(self):
        return self.description["options"]

    @property
    def current_option(self):
        return self.value

    async def async_select_option(self, option):
        if self.key == "phases":
            await self.require_admin()
            await self.coordinator.write(
                "vehicle/limits", {"phases_configured": 0 if option == "auto" else int(option)}
            )
        elif self.key == "temporary":
            await self.coordinator.write("temporary", {"action": option})
        elif self.key == "active_vehicle":
            await self.coordinator.write("vehicle/select", {"vehicle_id": option})
        else:
            await self.coordinator.write("mode", {"mode": option})


async_setup_entry = setup("select", Select)
