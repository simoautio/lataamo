import secrets

from ocpp import v21, v201
from ocpp.routing import on

from app.core.models import ChargerHardwareStatus as Status
from app.drivers.ocpp.common import Station


class Station2(Station):
    @on("BootNotification")
    async def on_boot(self, charging_station, **kwargs):
        return self.boot(
            charging_station["vendor_name"],
            charging_station["model"],
            charging_station.get("serial_number"),
            charging_station.get("firmware_version"),
        )

    @on("Authorize")
    async def authorize(self, **kwargs):
        token = kwargs.get("id_token", {}).get("id_token")
        status = "Accepted" if self.accepts_token(token) else "Invalid"
        self.touch("Authorize", status)
        return self._call_result.Authorize(id_token_info={"status": status})

    @on("StatusNotification")
    async def status_notification(
        self, evse_id, connector_id, connector_status, **kwargs
    ):
        self.touch("StatusNotification", connector_status)
        stamp = self.bounded_stamp(kwargs["timestamp"])
        row = self.transactions.active
        tolerance = 5 if connector_status == "Available" else 0
        if evse_id == 0 and stamp and stamp >= self.last_status - tolerance:
            fault = (
                Status(connector_status)
                if connector_status in ("Faulted", "Unavailable")
                else None
            )
            if fault != self.station_fault:
                self.unlock_blocked = False
            self.station_fault = fault
            if fault:
                self.access.reset()
        elif (
            evse_id == connector_id == 1
            and stamp
            and stamp >= self.last_status - tolerance
            and (not row or stamp >= max(row.updated, row.meter_at or 0) - tolerance)
        ):
            self.last_status = max(self.last_status, stamp)
            if connector_status not in ("Faulted", "Unavailable"):
                self.station_fault = None
            if connector_status == "Available":
                await self.end(Status.AVAILABLE, stamp)
            elif connector_status == "Occupied":
                if not self.state.status_known or self.state.status in (
                    Status.AVAILABLE,
                    Status.UNAVAILABLE,
                    Status.FAULTED,
                    Status.RESERVED,
                ):
                    self.set_status(Status.PREPARING)
            else:
                self.set_status(Status(connector_status))
        return self._call_result.StatusNotification()

    @on("MeterValues")
    async def meter_values(self, evse_id, meter_value, **kwargs):
        if evse_id == 1:
            self.meter(meter_value)
            if self.transactions.active is not None:
                await self.transactions.save()
        return self._call_result.MeterValues()

    @on("TransactionEvent")
    async def transaction_event(self, event_type, seq_no, transaction_info, **kwargs):
        self.touch("TransactionEvent", f"{event_type} #{seq_no}")
        # A station can start a transaction on cable insertion before authorization.
        # Keep tracking it so that a zero limit / stop can still target that transaction.
        token = kwargs.get("id_token", {}).get("id_token")
        denied = not self.permitted or (token is not None and not self.accepts_token(token))
        result = self._call_result.TransactionEvent(
            id_token_info={"status": "Invalid" if denied else "Accepted"}
            if token is not None or (denied and event_type == "Started") else None
        )
        tx = transaction_info["transaction_id"]
        stamp = self.bounded_stamp(kwargs["timestamp"])
        evse = kwargs.get("evse") or {}
        if (
            not stamp
            or seq_no < 0
            or not tx.strip()
            or evse.get("id", 1) != 1
            or evse.get("connector_id", 1) != 1
        ):
            return result
        row = self.transactions.active
        if not row or tx != row.tx:
            if event_type == "Ended" or (row and event_type != "Started"):
                return result
            row = await self.transactions.begin(stamp, tx)
            if not row:
                return result
            self.attach()
        if (
            seq_no <= row.sequence
            or stamp < row.updated - 5
            or (event_type == "Started" and row.sequence >= 0)
        ):
            return result
        row.sequence, row.updated = seq_no, max(row.updated, stamp)
        self.state.status_known = True
        charging = transaction_info.get("charging_state")
        if charging:
            self.set_status(
                {
                    "EVConnected": Status.PREPARING,
                    "Idle": Status.FINISHING,
                    "Charging": Status.CHARGING,
                    "SuspendedEV": Status.SUSPENDED_EV,
                    "SuspendedEVSE": Status.SUSPENDED_EVSE,
                }.get(charging, Status.PREPARING)
            )
        if kwargs.get("number_of_phases_used") in (1, 2, 3):
            self.state.active_phases = kwargs["number_of_phases_used"]
        if kwargs.get("meter_value"):
            self.meter(kwargs["meter_value"])
        if event_type == "Ended":
            remote = (
                transaction_info.get("stopped_reason") == "Remote"
                and kwargs.get("trigger_reason") != "EVDeparted"
            )
            await self.end(Status.FINISHING, stamp, remote=remote)
        else:
            await self.transactions.save()
        return result

    @on("DataTransfer")
    async def data_transfer(self, vendor_id="", **kwargs):
        self.touch("DataTransfer", str(vendor_id)[:40])
        return self._call_result.DataTransfer(status="UnknownVendorId")

    @on("SecurityEventNotification")
    async def security_event(self, type="", **kwargs):
        self.touch("SecurityEventNotification", str(type)[:40])
        return self._call_result.SecurityEventNotification()

    @on("NotifyEvent")
    async def notify_event(self, **kwargs):
        self.touch("NotifyEvent")
        return self._call_result.NotifyEvent()

    @on("FirmwareStatusNotification")
    async def firmware_status(self, status="", **kwargs):
        self.touch("FirmwareStatusNotification", str(status)[:40])
        return self._call_result.FirmwareStatusNotification()

    @on("LogStatusNotification")
    async def log_status(self, status="", **kwargs):
        self.touch("LogStatusNotification", str(status)[:40])
        return self._call_result.LogStatusNotification()

    @on("NotifyChargingLimit")
    async def notify_charging_limit(self, **kwargs):
        self.touch("NotifyChargingLimit")
        return self._call_result.NotifyChargingLimit()

    @on("ClearedChargingLimit")
    async def cleared_charging_limit(self, **kwargs):
        self.touch("ClearedChargingLimit")
        return self._call_result.ClearedChargingLimit()

    def trigger_status_request(self):
        return self._call.TriggerMessage(
            requested_message="StatusNotification", evse={"id": 1, "connector_id": 1}
        )

    def _set_var(self, component: str, key: str, value: str):
        return self._call.SetVariables(
            set_variable_data=[
                {
                    "component": {"name": component},
                    "variable": {"name": key},
                    "attribute_value": value,
                }
            ]
        )

    def config_requests(self):
        yield [
            self._set_var(
                "SampledDataCtrlr",
                "TxUpdatedInterval",
                str(self.settings.charger.ocpp_meter_interval_s),
            )
        ]
        measurands = [
            "Energy.Active.Import.Register",
            "Power.Active.Import",
            "Current.Import",
            "Voltage",
        ]
        yield [
            self._set_var(
                "SampledDataCtrlr",
                "TxUpdatedMeasurands",
                ",".join(m for m in measurands if m not in dropped),
            )
            for dropped in ((), ("Voltage",), ("Voltage", "Current.Import"))
        ]
        yield [
            self._set_var(
                "SampledDataCtrlr",
                "TxStartedMeasurands",
                "Energy.Active.Import.Register",
            )
        ]
        yield [
            self._set_var(
                "SampledDataCtrlr",
                "TxEndedMeasurands",
                "Energy.Active.Import.Register",
            )
        ]
        yield [self._set_var("OCPPCommCtrlr", "HeartbeatInterval", "60")]

    def start_request(self):
        return self._call.RequestStartTransaction(
            evse_id=1,
            remote_start_id=secrets.randbelow(2**31 - 1) + 1,
            id_token={"id_token": self.settings.charger.ocpp_id_tag, "type": "Central"},
        )

    def availability_request(self, whole_station=False):
        if whole_station:
            return self._call.ChangeAvailability(operational_status="Operative")
        return self._call.ChangeAvailability(
            operational_status="Operative", evse={"id": 1}
        )

    def stop_request(self, tx):
        return self._call.RequestStopTransaction(transaction_id=tx)

    def trigger_request(self):
        return self._call.TriggerMessage(
            requested_message="MeterValues", evse={"id": 1}
        )

    def profile(self, target):
        tx = self.state.transaction_id
        return self._call.SetChargingProfile(
            evse_id=1,
            charging_profile={
                "id": 1,
                "stack_level": self.stack_level,
                "charging_profile_purpose": "TxProfile"
                if tx and not self.force_default
                else "TxDefaultProfile",
                "transaction_id": tx if tx and not self.force_default else None,
                "charging_profile_kind": "Relative",
                "charging_schedule": [
                    {
                        "id": 1,
                        "charging_rate_unit": "A",
                        "charging_schedule_period": [
                            {
                                "start_period": 0,
                                "limit": target,
                                "number_phases": self.settings.charger.phases_configured or None,
                            }
                        ],
                    }
                ],
            },
        )


class Ocpp201Handler(Station2, v201.ChargePoint):
    protocol_version = "ocpp2.0.1"


class Ocpp21Handler(Station2, v21.ChargePoint):
    protocol_version = "ocpp2.1"
