import secrets

from ocpp import v21, v201
from ocpp.routing import on

from app.core.models import ChargerHardwareStatus as Status
from app.drivers.ocpp.common import Station
from app.drivers.ocpp.metering import timestamp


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
        self.touch("Authorize", "Accepted")
        return self._call_result.Authorize(id_token_info={"status": "Accepted"})

    @on("StatusNotification")
    async def status_notification(
        self, evse_id, connector_id, connector_status, **kwargs
    ):
        self.touch("StatusNotification", connector_status)
        stamp = timestamp(kwargs["timestamp"])
        row = self.transactions.active
        if (
            evse_id == connector_id == 1
            and stamp
            and stamp >= self.last_status
            and (not row or stamp >= max(row.updated, row.meter_at or 0))
        ):
            self.last_status = stamp
            if connector_status == "Available":
                await self.end(Status.AVAILABLE, stamp)
            elif connector_status == "Occupied":
                if self.state.status != Status.CHARGING:
                    self.set_status(Status.PREPARING)
            else:
                self.set_status(Status(connector_status))
        return self._call_result.StatusNotification()

    @on("MeterValues")
    async def meter_values(self, evse_id, meter_value, **kwargs):
        if evse_id == 1:
            self.meter(meter_value)
            await self.transactions.save()
        return self._call_result.MeterValues()

    @on("TransactionEvent")
    async def transaction_event(self, event_type, seq_no, transaction_info, **kwargs):
        self.touch("TransactionEvent", f"{event_type} #{seq_no}")
        result = self._call_result.TransactionEvent(
            id_token_info={"status": "Accepted"} if kwargs.get("id_token") else None
        )
        tx = transaction_info["transaction_id"]
        stamp = timestamp(kwargs["timestamp"])
        evse = kwargs.get("evse", {})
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
            or stamp < row.updated
            or (event_type == "Started" and row.sequence >= 0)
        ):
            return result
        row.sequence, row.updated = seq_no, stamp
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
            await self.end(Status.FINISHING, stamp)
        else:
            await self.transactions.save()
        return result

    def trigger_status_request(self):
        return self._call.TriggerMessage(
            requested_message="StatusNotification", evse={"id": 1, "connector_id": 1}
        )

    def config_requests(self):
        yield [self._call.SetVariables(
            set_variable_data=[
                {
                    "component": {"name": "SampledDataCtrlr"},
                    "variable": {"name": key},
                    "attribute_value": value,
                }
                for key, value in (
                    (
                        "TxUpdatedInterval",
                        str(self.settings.charger.ocpp_meter_interval_s),
                    ),
                    (
                        "TxUpdatedMeasurands",
                        "Energy.Active.Import.Register,Power.Active.Import,Current.Import,Voltage",
                    ),
                )
            ]
        )]

    def start_request(self):
        return self._call.RequestStartTransaction(
            evse_id=1,
            remote_start_id=secrets.randbelow(2**31),
            id_token={"id_token": self.settings.charger.ocpp_id_tag, "type": "Local"},
        )

    def availability_request(self):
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
                                "number_phases": self.settings.charger.phases_configured
                                or self.settings.charger.default_phases,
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
