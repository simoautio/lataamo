"""Per-connection approval for the Lataamo controller."""

from homeassistant.components.lock import LockEntity
from homeassistant.exceptions import HomeAssistantError

from .entity import LataamoEntity, setup


class ChargingAccessLock(LataamoEntity, LockEntity):
    @property
    def available(self):
        return super().available and self.value in ("pending", "locked", "approved")

    @property
    def is_locked(self):
        return self.value != "approved"

    @property
    def extra_state_attributes(self):
        return {
            **super().extra_state_attributes,
            "approval_pending": self.value == "pending",
            "connection_id": self.coordinator.data.get("connection_id"),
        }

    async def async_lock(self, **kwargs):
        await self.coordinator.write("access", {"action": "lock"})

    async def async_unlock(self, **kwargs):
        # A notification carries the connection it was issued for. A direct
        # button press uses the connection displayed at the last refresh.
        connection = self.coordinator.data.get("connection_id")
        if not connection or kwargs.get("code", connection) != connection:
            raise HomeAssistantError("Cable connection changed or missing")
        await self.coordinator.write("access", {"action": "allow", "connection_id": connection})


async_setup_entry = setup("lock", ChargingAccessLock)
