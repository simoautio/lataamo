"""One approval belongs to one observed cable connection, never to a car profile."""

from uuid import uuid4

from app.core.models import ChargerHardwareStatus as Status
from app.core.models import ChargerState


class ChargingAccess:
    def __init__(self) -> None:
        self.reset()

    def reset(self) -> None:
        self.connection_id: str | None = None
        self.approved = False
        self._marker: str | None = None

    def observe(self, state: ChargerState, marker: str | None = None) -> None:
        if not (
            state.connected and state.status_known and state.vehicle_plugged
            and state.status in (Status.PREPARING, Status.CHARGING, Status.SUSPENDED_EV, Status.SUSPENDED_EVSE)
        ):
            self.reset()
        elif self.connection_id is None or marker != self._marker:
            self.connection_id = uuid4().hex
            self._marker = marker
            self.approved = False

    def allow(self, connection_id: str | None) -> bool:
        if not connection_id or connection_id != self.connection_id:
            return False
        self.approved = True
        return True

    @property
    def status(self) -> str:
        if self.approved:
            return "approved"
        return "pending" if self.connection_id else "locked"
