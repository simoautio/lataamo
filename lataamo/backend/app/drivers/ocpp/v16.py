from ocpp.routing import on
from ocpp.v16 import ChargePoint, call, call_result

from app.core.models import ChargerHardwareStatus as Status
from app.drivers.ocpp.common import Station
from app.drivers.ocpp.metering import timestamp


class WallboxOcpp16Handler(Station, ChargePoint):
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
        self.touch("Authorize", "Accepted")
        return call_result.Authorize(id_tag_info={"status": "Accepted"})

    @on("StatusNotification")
    async def status_notification(self, connector_id, status, **kwargs):
        self.touch("StatusNotification", status)
        stamp = timestamp(kwargs.get("timestamp"))
        if connector_id in (0, 1):
            row = self.transactions.active
            if stamp and (
                stamp < self.last_status
                or (row and stamp < max(row.started, row.meter_at or 0))
            ):
                return call_result.StatusNotification()
            self.last_status = stamp or self.last_status
            if connector_id == 0:
                # A station-level fault overrides connector 1 until the station recovers.
                self.station_fault = (
                    Status(status) if status in ("Faulted", "Unavailable") else None
                )
            elif status == "Available":
                await self.end(Status.AVAILABLE, stamp)
            else:
                self.set_status(Status(status))
        return call_result.StatusNotification()

    @on("StartTransaction")
    async def start_transaction(self, connector_id, meter_start, **kwargs):
        self.touch("StartTransaction")
        stamp = timestamp(kwargs["timestamp"])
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
        stamp = timestamp(kwargs["timestamp"])
        row = self.transactions.active
        if (
            row
            and row.numeric_id == transaction_id
            and stamp
            and stamp >= max(row.started, row.meter_at or 0)
        ):
            if meter_stop >= self.state.meter_total_wh:
                row.total_wh = self.state.meter_total_wh = meter_stop
                self.state.meter_available = True
            await self.end(Status.FINISHING, stamp)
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
                    (timestamp(m["timestamp"]) or 0 for m in meter_value), default=0
                )
                if stamp and await self.transactions.begin(stamp, tx=transaction_id):
                    self.attach()
                    self.state.status_known = True
            if self.state.transaction_id != transaction_id:
                return call_result.MeterValues()
        self.meter(meter_value)
        await self.transactions.save()
        return call_result.MeterValues()

    def config_requests(self):
        for key, value in (
            (
                "MeterValueSampleInterval",
                str(self.settings.charger.ocpp_meter_interval_s),
            ),
            (
                "MeterValuesSampledData",
                "Energy.Active.Import.Register,Power.Active.Import,Current.Import,Current.Offered,Voltage",
            ),
            ("ClockAlignedDataInterval", "0"),
        ):
            yield call.ChangeConfiguration(key=key, value=value)

    def start_request(self):
        return call.RemoteStartTransaction(
            connector_id=1, id_tag=self.settings.charger.ocpp_id_tag
        )

    def availability_request(self):
        return call.ChangeAvailability(connector_id=1, type="Operative")

    def stop_request(self, tx):
        return call.RemoteStopTransaction(transaction_id=tx)

    def trigger_request(self):
        return call.TriggerMessage(requested_message="MeterValues", connector_id=1)

    def profile(self, target):
        tx = self.state.transaction_id
        return call.SetChargingProfile(
            connector_id=1,
            cs_charging_profiles={
                "charging_profile_id": 100 if tx is not None else 10,
                "stack_level": 1,
                "charging_profile_purpose": "TxProfile"
                if tx is not None
                else "TxDefaultProfile",
                "transaction_id": tx,
                "charging_profile_kind": "Relative",
                "charging_schedule": {
                    "charging_rate_unit": "A",
                    "charging_schedule_period": [
                        {
                            "start_period": 0,
                            "limit": target,
                            "number_phases": self.settings.charger.phases_configured
                            or self.settings.charger.default_phases,
                        }
                    ],
                },
            },
        )
