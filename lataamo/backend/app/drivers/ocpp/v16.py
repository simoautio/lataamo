from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from ocpp.routing import on
from ocpp.v16 import ChargePoint as BaseChargePoint16
from ocpp.v16 import call, call_result
from ocpp.v16.enums import (
    Action,
    AuthorizationStatus,
    ChargingProfileKindType,
    ChargingProfilePurposeType,
    ChargingRateUnitType,
    MessageTrigger,
    RegistrationStatus,
)

from app.core.models import (
    AppSettings,
    ChargerHardwareStatus,
    ChargerState,
    OcppPauseStrategy,
)
from app.drivers.ocpp.protocol import OcppLogBuffer

logger = logging.getLogger(__name__)

_STATUS_MAP: dict[str, ChargerHardwareStatus] = {
    "Available": ChargerHardwareStatus.AVAILABLE,
    "Preparing": ChargerHardwareStatus.PREPARING,
    "Charging": ChargerHardwareStatus.CHARGING,
    "SuspendedEV": ChargerHardwareStatus.SUSPENDED_EV,
    "SuspendedEVSE": ChargerHardwareStatus.SUSPENDED_EVSE,
    "Finishing": ChargerHardwareStatus.FINISHING,
    "Reserved": ChargerHardwareStatus.RESERVED,
    "Unavailable": ChargerHardwareStatus.UNAVAILABLE,
    "Faulted": ChargerHardwareStatus.FAULTED,
}

_PLUGGED_STATUSES = {
    ChargerHardwareStatus.PREPARING,
    ChargerHardwareStatus.CHARGING,
    ChargerHardwareStatus.SUSPENDED_EV,
    ChargerHardwareStatus.SUSPENDED_EVSE,
    ChargerHardwareStatus.FINISHING,
}


def _now_iso() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


class WallboxOcpp16Handler(BaseChargePoint16):
    """
    OCPP 1.6J ChargePoint handler built on mobilityhouse/ocpp, tuned for Wallbox Pulsar Plus:
    - Auto-configures MeterValueSampleInterval & measurands on BootNotification
    - Supports both 0A SetChargingProfile pausing (keeps tx alive) and RemoteStop fallback
    - Dynamically detects 1-phase vs 3-phase vehicle draw from MeterValues
    - Adopts active transactionId automatically after container restarts
    """

    protocol_version = "ocpp1.6"

    def __init__(
        self,
        cp_id: str,
        connection: Any,
        get_settings: Callable[[], AppSettings],
        log_buffer: OcppLogBuffer,
    ) -> None:
        super().__init__(cp_id, connection)
        self.charge_point_id = cp_id
        self._get_settings = get_settings
        self._log = log_buffer

        self.vendor: str | None = None
        self.model: str | None = None
        self.firmware_version: str | None = None
        self.last_seen_at: datetime = datetime.now(UTC)

        self.status: ChargerHardwareStatus = ChargerHardwareStatus.AVAILABLE
        self.power_w: float = 0.0
        self.phase_currents_a: tuple[float, float, float] | None = None
        self.active_phases: int | None = None
        self.voltage_v: float = 230.0
        self.offered_current_a: int = 0
        self.meter_total_wh: float = 0.0
        self.meter_start_wh: float = 0.0
        self.transaction_id: int | None = None

        self._tx_counter: int = int(datetime.now(UTC).timestamp()) % 1000000
        self._last_sent_amps: int | None = None
        self._last_profile_sent_at: datetime | None = None
        self._cmd_lock = asyncio.Lock()

    def _touch(self) -> None:
        self.last_seen_at = datetime.now(UTC)

    # ------------------------------------------------------------------
    # Inbound OCPP 1.6J Handlers (ChargePoint -> CSMS)
    # ------------------------------------------------------------------

    @on(Action.boot_notification)
    async def on_boot_notification(
        self,
        charge_point_model: str = "",
        charge_point_vendor: str = "",
        firmware_version: str | None = None,
        **kwargs: Any,
    ) -> call_result.BootNotification:
        self._touch()
        self.vendor = charge_point_vendor
        self.model = charge_point_model
        self.firmware_version = firmware_version
        self._log.add(
            "in",
            "BootNotification",
            f"{charge_point_vendor} {charge_point_model} (fw={firmware_version or 'unknown'})",
        )
        asyncio.create_task(self._post_boot_configure())
        return call_result.BootNotification(
            current_time=_now_iso(),
            interval=60,
            status=RegistrationStatus.accepted,
        )

    async def _post_boot_configure(self) -> None:
        """Configure meter sampling interval & measurands; gracefully ignore unsupported keys."""
        await asyncio.sleep(1.0)
        settings = self._get_settings()
        configs = [
            ("MeterValueSampleInterval", str(settings.charger.ocpp_meter_interval_s)),
            (
                "MeterValuesSampledData",
                "Energy.Active.Import.Register,Power.Active.Import,Current.Import,Current.Offered,Voltage",
            ),
            ("ClockAlignedDataInterval", "0"),
        ]
        for key, value in configs:
            try:
                resp = await self.call(call.ChangeConfiguration(key=key, value=value))
                self._log.add("out", "ChangeConfiguration", f"{key}={value} -> {resp.status}")
            except Exception as exc:
                self._log.add("sys", "ChangeConfiguration", f"{key} skipped ({exc})")

    @on(Action.heartbeat)
    async def on_heartbeat(self, **kwargs: Any) -> call_result.Heartbeat:
        self._touch()
        return call_result.Heartbeat(current_time=_now_iso())

    @on(Action.authorize)
    async def on_authorize(self, id_tag: str = "", **kwargs: Any) -> call_result.Authorize:
        self._touch()
        self._log.add("in", "Authorize", f"idTag={id_tag} -> Accepted")
        return call_result.Authorize(id_tag_info={"status": AuthorizationStatus.accepted})

    @on(Action.status_notification)
    async def on_status_notification(
        self,
        connector_id: int = 1,
        error_code: str = "NoError",
        status: str = "Available",
        **kwargs: Any,
    ) -> call_result.StatusNotification:
        self._touch()
        # Ignore connector 0 (charge point itself) unless Faulted/Unavailable
        if connector_id == 0 and status not in ("Faulted", "Unavailable"):
            return call_result.StatusNotification()

        mapped = _STATUS_MAP.get(status, ChargerHardwareStatus.UNAVAILABLE)
        self.status = mapped
        self._log.add(
            "in",
            "StatusNotification",
            f"conn={connector_id} status={status} err={error_code}",
        )

        if mapped != ChargerHardwareStatus.CHARGING:
            self.power_w = 0.0
            self.phase_currents_a = (0.0, 0.0, 0.0)
        if mapped in (ChargerHardwareStatus.AVAILABLE, ChargerHardwareStatus.FINISHING):
            self.active_phases = None
            if mapped == ChargerHardwareStatus.AVAILABLE:
                self.transaction_id = None
                self.meter_start_wh = self.meter_total_wh
                self._last_sent_amps = None

        return call_result.StatusNotification()

    @on(Action.start_transaction)
    async def on_start_transaction(
        self,
        connector_id: int = 1,
        id_tag: str = "",
        meter_start: int = 0,
        timestamp: str = "",
        **kwargs: Any,
    ) -> call_result.StartTransaction:
        self._touch()
        self._tx_counter += 1
        self.transaction_id = self._tx_counter
        self.meter_start_wh = float(meter_start)
        self.meter_total_wh = max(self.meter_total_wh, float(meter_start))
        if self.status == ChargerHardwareStatus.AVAILABLE:
            self.status = ChargerHardwareStatus.PREPARING
        self._log.add(
            "in",
            "StartTransaction",
            f"tx={self.transaction_id} idTag={id_tag} meterStart={meter_start}Wh",
        )
        return call_result.StartTransaction(
            transaction_id=self.transaction_id,
            id_tag_info={"status": AuthorizationStatus.accepted},
        )

    @on(Action.stop_transaction)
    async def on_stop_transaction(
        self,
        meter_stop: int = 0,
        timestamp: str = "",
        transaction_id: int = 0,
        reason: str | None = None,
        **kwargs: Any,
    ) -> call_result.StopTransaction:
        self._touch()
        self.meter_total_wh = max(self.meter_total_wh, float(meter_stop))
        self.power_w = 0.0
        self.phase_currents_a = (0.0, 0.0, 0.0)
        self.transaction_id = None
        self._last_sent_amps = None
        self._log.add(
            "in",
            "StopTransaction",
            f"tx={transaction_id} meterStop={meter_stop}Wh reason={reason or 'Local'}",
        )
        return call_result.StopTransaction(
            id_tag_info={"status": AuthorizationStatus.accepted}
        )

    @on(Action.meter_values)
    async def on_meter_values(
        self,
        connector_id: int = 1,
        meter_value: list[dict[str, Any]] | None = None,
        transaction_id: int | None = None,
        **kwargs: Any,
    ) -> call_result.MeterValues:
        self._touch()
        # Seamless container restart recovery: adopt active transaction_id
        if transaction_id is not None and self.transaction_id is None:
            self.transaction_id = transaction_id
            self._log.add("sys", "AdoptTransaction", f"Adopted active tx={transaction_id}")

        phases_i: dict[str, float] = {}
        total_current_a: float | None = None
        power_reported_w: float | None = None

        for mv in meter_value or []:
            for sample in mv.get("sampled_value") or mv.get("sampledValue") or []:
                measurand = sample.get("measurand") or "Energy.Active.Import.Register"
                unit = (sample.get("unit") or "").lower()
                phase = sample.get("phase") or ""
                try:
                    val = float(sample.get("value"))
                except (TypeError, ValueError):
                    continue

                if measurand == "Energy.Active.Import.Register":
                    wh = val * 1000.0 if unit == "kwh" else val
                    if self.meter_start_wh == 0.0 and self.meter_total_wh == 0.0:
                        self.meter_start_wh = wh
                    self.meter_total_wh = max(self.meter_total_wh, wh)
                elif measurand == "Power.Active.Import":
                    power_reported_w = val * 1000.0 if unit == "kw" else val
                elif measurand == "Current.Import":
                    if phase in ("L1", "L2", "L3"):
                        phases_i[phase] = val
                    elif phase == "":
                        total_current_a = val
                elif measurand == "Current.Offered":
                    self.offered_current_a = int(round(val))
                elif measurand == "Voltage":
                    if 100.0 <= val <= 270.0:
                        self.voltage_v = val

        if phases_i:
            i1 = phases_i.get("L1", 0.0)
            i2 = phases_i.get("L2", 0.0)
            i3 = phases_i.get("L3", 0.0)
            self.phase_currents_a = (round(i1, 2), round(i2, 2), round(i3, 2))
            if self.status == ChargerHardwareStatus.CHARGING:
                drawing = sum(1 for x in (i1, i2, i3) if x > 0.5)
                if drawing >= 1:
                    self.active_phases = drawing

        if self.status != ChargerHardwareStatus.CHARGING:
            self.power_w = 0.0
        elif power_reported_w is not None:
            self.power_w = max(0.0, round(power_reported_w, 1))
        elif phases_i:
            self.power_w = round(sum(phases_i.values()) * self.voltage_v, 1)
        elif total_current_a is not None:
            p = self.active_phases or self._get_settings().charger.default_phases
            self.power_w = round(total_current_a * self.voltage_v * p, 1)

        return call_result.MeterValues()

    # ------------------------------------------------------------------
    # Outbound Control Commands (CSMS -> Wallbox Pulsar Plus)
    # ------------------------------------------------------------------

    async def apply_current_limit(self, amps: int, urgent: bool = False) -> bool:
        settings = self._get_settings()
        target_a = 0 if amps < settings.charger.min_current_a else min(amps, settings.charger.max_current_a)

        now = datetime.now(UTC)
        async with self._cmd_lock:
            # Rate limit non-urgent identical or rapid updates to protect Wallbox flash/relays
            if not urgent and self._last_sent_amps == target_a and self.offered_current_a == target_a:
                return True
            if (
                not urgent
                and self._last_profile_sent_at is not None
                and (now - self._last_profile_sent_at).total_seconds()
                < settings.control.min_profile_interval_s
                and self._last_sent_amps is not None
                and 0 < self._last_sent_amps < target_a
            ):
                return True

            strategy = settings.charger.ocpp_pause_strategy

            # Option B: RemoteStopTransaction pause strategy (for older Wallbox firmware)
            if strategy == OcppPauseStrategy.REMOTE_STOP and target_a == 0:
                if self.transaction_id is not None:
                    try:
                        resp = await self.call(
                            call.RemoteStopTransaction(transaction_id=self.transaction_id)
                        )
                        self._log.add(
                            "out",
                            "RemoteStopTransaction",
                            f"tx={self.transaction_id} -> {resp.status}",
                        )
                        if str(resp.status).lower() != "accepted":
                            return False
                        self._last_sent_amps = 0
                        self._last_profile_sent_at = now
                        self.offered_current_a = 0
                        return str(resp.status).lower() == "accepted"
                    except Exception as exc:
                        self._log.add("sys", "RemoteStopTransaction", f"error: {exc}")
                        return False
                self._last_sent_amps = 0
                self.offered_current_a = 0
                return True

            # If car is plugged in & Preparing without an active transaction, start one
            if (
                target_a >= settings.charger.min_current_a
                and self.transaction_id is None
                and self.status in (ChargerHardwareStatus.PREPARING, ChargerHardwareStatus.SUSPENDED_EVSE)
            ):
                try:
                    start_resp = await self.call(
                        call.RemoteStartTransaction(
                            connector_id=1,
                            id_tag=settings.charger.ocpp_id_tag,
                        )
                    )
                    self._log.add(
                        "out",
                        "RemoteStartTransaction",
                        f"idTag={settings.charger.ocpp_id_tag} -> {start_resp.status}",
                    )
                    if str(start_resp.status).lower() != "accepted":
                        return False
                except Exception as exc:
                    self._log.add("sys", "RemoteStartTransaction", f"error: {exc}")
                    return False

            # Primary Wallbox Pulsar Plus current limiting: SetChargingProfile
            use_tx_profile = self.transaction_id is not None
            purpose = (
                ChargingProfilePurposeType.tx_profile
                if use_tx_profile
                else ChargingProfilePurposeType.tx_default_profile
            )
            profile: dict[str, Any] = {
                "charging_profile_id": 100 if use_tx_profile else 10,
                "stack_level": 1,
                "charging_profile_purpose": purpose.value,
                "charging_profile_kind": ChargingProfileKindType.relative.value,
                "charging_schedule": {
                    "charging_rate_unit": ChargingRateUnitType.amps.value,
                    "charging_schedule_period": [
                        {
                            "start_period": 0,
                            "limit": float(target_a),
                            "number_phases": self.active_phases or settings.charger.default_phases,
                        }
                    ],
                },
            }
            if use_tx_profile:
                profile["transaction_id"] = self.transaction_id

            try:
                resp = await self.call(
                    call.SetChargingProfile(connector_id=1, cs_charging_profiles=profile)
                )
                self._log.add(
                    "out",
                    "SetChargingProfile",
                    f"limit={target_a}A purpose={purpose.value} urgent={urgent} -> {resp.status}",
                )
                if str(resp.status).lower() == "accepted":
                    self._last_sent_amps = target_a
                    self._last_profile_sent_at = now
                    self.offered_current_a = target_a
                    return True
                return False
            except Exception as exc:
                self._log.add("sys", "SetChargingProfile", f"error: {exc}")
                return False

    async def run_diagnostic_command(self, action: str) -> dict[str, Any]:
        settings = self._get_settings()
        try:
            if action == "test_6a":
                ok = await self.apply_current_limit(6, urgent=True)
                return {"ok": ok, "message": "Sent 6A charging profile" if ok else "Rejected"}
            if action == "test_pause":
                ok = await self.apply_current_limit(0, urgent=True)
                return {"ok": ok, "message": "Sent 0A pause profile" if ok else "Rejected"}
            if action == "clear_profile":
                resp = await self.call(call.ClearChargingProfile(connector_id=1))
                self._last_sent_amps = None
                self._log.add("out", "ClearChargingProfile", f"-> {resp.status}")
                return {"ok": True, "message": f"ClearChargingProfile: {resp.status}"}
            if action == "trigger_meter":
                resp = await self.call(
                    call.TriggerMessage(
                        requested_message=MessageTrigger.meter_values, connector_id=1
                    )
                )
                self._log.add("out", "TriggerMessage", f"MeterValues -> {resp.status}")
                return {"ok": True, "message": f"TriggerMessage(MeterValues): {resp.status}"}
            if action == "remote_start":
                resp = await self.call(
                    call.RemoteStartTransaction(
                        connector_id=1, id_tag=settings.charger.ocpp_id_tag
                    )
                )
                self._log.add("out", "RemoteStartTransaction", f"-> {resp.status}")
                return {"ok": True, "message": f"RemoteStartTransaction: {resp.status}"}
            if action == "remote_stop":
                if self.transaction_id is None:
                    return {"ok": False, "message": "No active transaction to stop"}
                resp = await self.call(
                    call.RemoteStopTransaction(transaction_id=self.transaction_id)
                )
                self._log.add("out", "RemoteStopTransaction", f"-> {resp.status}")
                return {"ok": True, "message": f"RemoteStopTransaction: {resp.status}"}
            return {"ok": False, "message": f"Unknown diagnostic action: {action}"}
        except Exception as exc:
            return {"ok": False, "message": f"OCPP command failed: {exc}"}

    def build_charger_state(self, default_phases: int) -> ChargerState:
        session_wh = max(0.0, self.meter_total_wh - self.meter_start_wh)
        return ChargerState(
            connected=True,
            vehicle_plugged=self.status in _PLUGGED_STATUSES or self.transaction_id is not None,
            status=self.status,
            power_w=self.power_w,
            phase_currents_a=self.phase_currents_a,
            active_phases=self.active_phases or default_phases,
            offered_current_a=self.offered_current_a,
            energy_session_wh=round(session_wh, 2),
            meter_total_wh=round(self.meter_total_wh, 2),
            transaction_id=self.transaction_id,
            charge_point_id=self.charge_point_id,
            vendor=self.vendor,
            model=self.model,
            firmware_version=self.firmware_version,
            protocol_version=self.protocol_version,
            last_seen_at=self.last_seen_at,
        )
