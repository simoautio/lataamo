from homeassistant.components.switch import SwitchEntity

from .entity import LataamoEntity, setup


class Switch(LataamoEntity, SwitchEntity):
    @property
    def is_on(self):
        return self.value

    async def _set(self, enabled):
        if self.key == "battery_boost":
            await self.require_admin()
            await self.coordinator.write("battery/settings", {"boost_active": enabled})
        else:
            await self.coordinator.write("planner", {self.key: enabled})

    async def async_turn_on(self, **kwargs):
        await self._set(True)

    async def async_turn_off(self, **kwargs):
        await self._set(False)


async_setup_entry = setup("switch", Switch)
