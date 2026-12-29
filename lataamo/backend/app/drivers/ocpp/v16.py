import asyncio
from time import monotonic

from ocpp.routing import on
from ocpp.v16 import ChargePoint, call, call_result

from app.core.models import ChargerHardwareStatus as Status
from app.core.models import PauseReason
from app.drivers.ocpp.common import Station


class WallboxOcpp16Handler(Station, ChargePoint):
    last_station_status = 0.0
    protocol_version = "ocpp1.6"

    @on("BootNotification")
    async def on_boot(self, charge_point_vendor, charge_point_model, **kwargs):
        return self.boot(
            charge_point_vendor,
            charge_point_model,
            kwargs.get("charge_point_serial_number")
            or kwargs.get("charge_box_serial_number"),
            kwargs.get("firmware_version"),
        )

    @on("Authorize")
    async def authorize(self, **kwargs):
        status = "Accepted" if self.accepts_token(kwargs.get("id_tag")) else "Invalid"
        self.touch("Authorize", status)
        return call_result.Authorize(id_tag_info={"status": status})

    @on("StatusNotification")
    async def status_notification(self, connector_id, status, **kwargs):
        error_code = kwargs.get("error_code") or "NoError"
        summary = (
            f"{status} (c{connector_id}, {error_code})"
            if error_code != "NoError"
            else f"{status} (c{connector_id})"
        )
        reason = None
        if connector_id == 1 and status == "SuspendedEVSE":
            # Keep only recognized labels. Free-form vendor text may contain private data.
            reason = (PauseReason.OTHER if error_code != "NoError" else
                      PauseReason.parse(kwargs.get("info")) or PauseReason.parse(kwargs.get("vendor_error_code")))
            if reason:
                summary += f" · {reason.value}"
        self.touch("StatusNotification", summary)
        if connector_id == 1:
            self.status_event = dict(status=status, at=self.status_event["at"])
        stamp = self.bounded_stamp(kwargs.get("timestamp"))
        if connector_id in (0, 1):
            row = self.transactions.active
            tolerance = 5 if status == "Available" else 0
            # Station and connector reports can arrive in either order.
            previous = self.last_station_status if connector_id == 0 else self.last_status
            if stamp and (
                stamp < previous - tolerance
                or (row and stamp < max(row.started, row.meter_at or 0) - tolerance)
            ):
                self.log.add("sys", "StatusIgnored", f"Older report for connector {connector_id}")
                return call_result.StatusNotification()
            if connector_id == 0:
                if stamp:
                    self.last_station_status = max(self.last_station_status, stamp)
                # A station-level fault overrides connector 1 until the station recovers.
                fault = (
                    Status(status) if status in ("Faulted", "Unavailable") else None
                )
                if fault != self.station_fault:
                    self.unlock_blocked = False
                self.station_fault = fault
                if fault:
                    self.access.reset()
            else:
                if stamp:
                    self.last_status = max(self.last_status, stamp)
                # Wallbox and similar 1.6 chargers report boot Faulted on both c0 and c1,
                # then signal recovery on c1 alone without a follow-up c0 Available.
                if status not in ("Faulted", "Unavailable") and (
                    not stamp or stamp >= self.last_station_status
                ):
                    self.station_fault = None
                if status == "Available":
                    await self.end(Status.AVAILABLE, stamp)
                elif (
                    status == "Finishing"
                    and self.state.transaction_id is None
                    and monotonic() - self._remote_stopped_at < 60
                ):
                    self.set_status(Status.SUSPENDED_EVSE)
                else:
                    self.set_status(Status(status))
                    self.state.pause_reason = reason
        return call_result.StatusNotification()

    @on("StartTransaction")
    async def start_transaction(self, connector_id, meter_start, **kwargs):
        if not self.accepts_token(kwargs.get("id_tag")):
            self.touch("StartTransaction", "Invalid")
            return call_result.StartTransaction(transaction_id=-1, id_tag_info={"status": "Invalid"})
        self.touch("StartTransaction")
        stamp = self.bounded_stamp(kwargs["timestamp"])
        row = None
        if connector_id == 1 and stamp and meter_start >= 0:
            row = await self.transactions.begin(stamp, start_wh=meter_start)
        if row is self.transactions.active and row is not None:
            self.attach()
            self.state.status_known = True
        return call_result.StartTransaction(
            transaction_id=row.numeric_id if row else -1,
            id_tag_info={"status": "Accepted" if row else "Invalid"},
        )

    @on("StopTransaction")
    async def stop_transaction(self, transaction_id, meter_stop, **kwargs):
        self.touch("StopTransaction")
        stamp = self.bounded_stamp(kwargs["timestamp"])
        row = self.transactions.active
        if (
            row
            and row.numeric_id == transaction_id
            and stamp
            and stamp >= max(row.started, row.meter_at or 0) - 5
        ):
            if meter_stop >= self.state.meter_total_wh:
                row.total_wh = self.state.meter_total_wh = meter_stop
                self.state.meter_available = True
            await self.end(Status.FINISHING, stamp, remote=kwargs.get("reason") == "Remote")
        return call_result.StopTransaction(id_tag_info={"status": "Accepted"})

    @on("MeterValues")
    async def meter_values(
        self, connector_id, meter_value, transaction_id=None, **kwargs
    ):
        if connector_id != 1:
            self.touch("MeterValues", f"connector {connector_id}")
            return call_result.MeterValues()
        if transaction_id is not None:
            if not self.transactions.active:
                stamp = min(
                    (
                        t
                        for m in meter_value
                        if (t := self.bounded_stamp(m.get("timestamp")))
                    ),
                    default=0,
                )
                if stamp and await self.transactions.begin(stamp, tx=transaction_id):
                    self.attach()
                    self.state.status_known = True
            if self.state.transaction_id != transaction_id:
                self.seen = monotonic()
                return call_result.MeterValues()
        self.meter(meter_value)
        if self.transactions.active is not None:
            await self.transactions.save()
        return call_result.MeterValues()

    @on("DataTransfer")
    async def data_transfer(self, vendor_id="", **kwargs):
        self.touch("DataTransfer", str(vendor_id)[:40])
        return call_result.DataTransfer(status="UnknownVendorId")

    @on("DiagnosticsStatusNotification")
    async def diagnostics_status(self, status="", **kwargs):
        self.touch("DiagnosticsStatusNotification", str(status)[:40])
        return call_result.DiagnosticsStatusNotification()

    @on("FirmwareStatusNotification")
    async def firmware_status(self, status="", **kwargs):
        self.touch("FirmwareStatusNotification", str(status)[:40])
        return call_result.FirmwareStatusNotification()

    def config_requests(self):
        yield [
            call.ChangeConfiguration(
                key="MeterValueSampleInterval",
                value=str(self.settings.charger.ocpp_meter_interval_s),
            )
        ]
        # Some stations reject the whole list for a single unsupported measurand.
        # Keep a live power or current reading even on devices without a register.
        energy = "Energy.Active.Import.Register"
        power = "Power.Active.Import"
        current = "Current.Import"
        yield [
            call.ChangeConfiguration(key="MeterValuesSampledData", value=",".join(fields))
            for fields in (
                (energy, power, current, "Current.Offered", "Voltage"),
                (energy, power, current, "Voltage"),
                (energy, power, current),
                (energy, power),
                (energy, current),
                (power, current),
                (power,),
                (current,),
            )
        ]
        yield [call.ChangeConfiguration(key="ClockAlignedDataInterval", value="0")]
        yield [call.ChangeConfiguration(key="HeartbeatInterval", value="60")]

    def trigger_status_request(self):
        # Alternate with a request for all connectors if the targeted request
        # did not yield connector 1. Only a connector report confirms its state.
        if self.status_requests % 2 == 0:
            return call.TriggerMessage(requested_message="StatusNotification")
        return call.TriggerMessage(requested_message="StatusNotification", connector_id=1)

    def availability_request(self, whole_station=False):
        return call.ChangeAvailability(
            connector_id=0 if whole_station else 1, type="Operative"
        )

    def start_request(self):
        return call.RemoteStartTransaction(
            connector_id=1, id_tag=self.settings.charger.ocpp_id_tag
        )

    def stop_request(self, tx):
        return call.RemoteStopTransaction(transaction_id=tx)

    def trigger_request(self):
        return call.TriggerMessage(requested_message="MeterValues", connector_id=1)

    async def probe_phase_switch(self):
        key = "ConnectorSwitch3to1PhaseSupported"
        self.state.phase_switch_supported = False
        try:
            async with asyncio.timeout(self.commands.timeout):
                result = await self.call(call.GetConfiguration(key=[key]), suppress=False)
                self.state.phase_switch_supported = any(
                    row.get("key") == key and str(row.get("value")).lower() == "true"
                    for row in result.configuration_key or []
                )
        except Exception:
            # Optional capability. Missing or unanswered means fixed phases.
            return False
        return self.state.phase_switch_supported

    def profile(self, target):
        tx = self.state.transaction_id
        tx_profile = tx is not None and not self.force_default
        return call.SetChargingProfile(
            connector_id=1,
            cs_charging_profiles={
                # One id for both purposes: a charger that holds a single profile replaces it
                # instead of refusing the second one.
                "charging_profile_id": 1,
                "stack_level": self.stack_level,
                "charging_profile_purpose": "TxProfile"
                if tx_profile
                else "TxDefaultProfile",
                "transaction_id": tx if tx_profile else None,
                "charging_profile_kind": "Relative",
                "charging_schedule": {
                    "charging_rate_unit": "A",
                    "charging_schedule_period": [
                        {
                            "start_period": 0,
                            "limit": target,
                            # Left out unless set: a charger that cannot switch phases may
                            # not understand the field.
                            "number_phases": self.settings.charger.phases_configured
                            or (self.state.requested_phases if target else None),
                        }
                    ],
                },
            },
        )
