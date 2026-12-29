from __future__ import annotations

import asyncio
import logging
from collections import deque
from datetime import UTC, datetime
from time import monotonic, time

from ocpp.exceptions import OCPPError
from ocpp.messages import unpack
from ocpp.routing import on

from app.core.charging_access import ChargingAccess
from app.core.models import ChargeMode, ChargerDriverType, ChargerState
from app.core.models import ChargerHardwareStatus as Status
from app.drivers.ocpp.commands import Commands
from app.drivers.ocpp.metering import normalize, timestamp
from app.drivers.ocpp.transactions import Transactions

logger = logging.getLogger(__name__)

# The library logs entire frames, including authorization tokens and CALL errors.
wire_logger = logging.Logger("ocpp.wire")
wire_logger.addHandler(logging.NullHandler())


def now_iso():
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


class OcppLogBuffer:
    def __init__(self) -> None:
        self.entries: deque[dict[str, str]] = deque(maxlen=300)
        self._repeats = 0

    def add(self, direction: str, action: str, summary: str, key: str | None = None) -> None:
        # direction: "in" | "out" | "sys"
        dedup_key = summary if key is None else key
        last = self.entries[0] if self.entries else None
        if (
            last
            and last["direction"] == direction
            and last["action"] == action
            and last["_key"] == dedup_key
        ):
            # A failing command is retried every few seconds; show it once with a count.
            self._repeats += 1
            last["timestamp"] = now_iso()
            last["summary"] = f"{summary} ×{self._repeats + 1}"
            return
        self._repeats = 0
        self.entries.appendleft(
            {
                "timestamp": now_iso(),
                "direction": direction,
                "action": action,
                "summary": summary,
                "_key": dedup_key,
            }
        )

    def to_list(self) -> list[dict[str, str]]:
        return [
            {k: v for k, v in e.items() if not k.startswith("_")}
            for e in self.entries
        ]


class Station:
    def __init__(self, cp_id, connection, get_settings, log_buffer, db):
        super().__init__(cp_id, connection, logger=wire_logger)
        self.charge_point_id = cp_id
        self._get_settings = get_settings
        self.log = log_buffer
        self.transactions = Transactions(db, cp_id, self.protocol_version)
        self.connected_at = monotonic()
        self.seen = self.connected_at
        self.draw_since = None
        self.last_sample = 0.0
        self.last_status = 0.0
        self.state = ChargerState(
            connected=True,
            status_known=False,
            meter_available=False,
            charge_point_id=cp_id,
            protocol_version=self.protocol_version,
            active_phases=self.settings.charger.default_phases,
        )
        self.access = ChargingAccess()
        self.commands = Commands(self)
        # Profile variants that worked on this charger; see profile_fallbacks().
        self.stack_level = 1
        self.force_default = False
        self.profile_variants_failed = False
        self.unlock_blocked = False
        self.trigger_status_supported: bool | None = None
        self.status_requests = 0
        self.last_status_request = None
        self.status_event = None
        self.status_poll_at = self.connected_at + 30
        self._last_meter_mono = 0.0
        self._remote_stopped_at = 0.0
        self._last_call_id: str | None = None
        self.incoming = {}
        self.background = set()
        self.configuration = None
        self.first_exchange = asyncio.Event()
        self.station_fault = None
        self.finished = asyncio.Event()

    @property
    def settings(self):
        return self._get_settings()

    @property
    def freshness(self):
        return max(30, 3 * self.settings.charger.ocpp_meter_interval_s)

    async def restore(self):
        await self.transactions.restore()
        row = self.transactions.latest
        if row:
            self.last_status = row.updated
            self.last_sample = row.meter_at or 0
            self.state.meter_total_wh = row.total_wh or 0
            self.state.meter_available = row.total_wh is not None
            if not row.ended:
                self.attach()
                # A restored register is useful for accounting, never proof of live draw.
                self.state.meter_stale = True

    async def start(self):
        worker = asyncio.create_task(self.commands.run())
        watchdog = asyncio.create_task(self.watch())
        # A charger that was already registered often skips the BootNotification after a
        # reconnect, so the setup must not wait for one.
        self.configuration = asyncio.create_task(self.configure())
        try:
            await super().start()
        finally:
            self.commands.close()
            tasks = [worker, watchdog, *self.background]
            if self.configuration:
                tasks.append(self.configuration)
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            self.finished.set()

    async def route_message(self, raw_msg):
        # The library ignores invalid envelopes and queues unsolicited replies.
        try:
            if not isinstance(raw_msg, str):
                raise ValueError
            message = unpack(raw_msg)
            if message.message_type_id != 2:
                if not self._call_lock.locked() or self._response_queue.qsize() >= 4:
                    if message.message_type_id == 4:
                        code = getattr(message, "error_code", "")
                        desc = getattr(message, "error_description", "")[:80]
                        self.log.add("in", "CallError", f"Late {code} {desc}".strip())
                    else:
                        self.log.add("in", "LateReply", f"id {str(message.unique_id)[:12]}")
                    return
                if message.message_type_id == 4:
                    code = getattr(message, "error_code", "")
                    desc = getattr(message, "error_description", "")[:80]
                    self.log.add("in", "CallError", f"{code} {desc}".strip())
                elif (
                    self._last_call_id is not None
                    and message.unique_id != self._last_call_id
                ):
                    self.log.add("in", "MismatchReply", f"got {str(message.unique_id)[:12]}")
        except (OCPPError, ValueError, TypeError, IndexError):
            self.log.add("sys", "Reject", "Malformed OCPP frame")
            await self._connection.close(code=1002)
            return
        if message.message_type_id == 2:
            self.incoming[message.action] = self.incoming.get(message.action, 0) + 1
        await super().route_message(raw_msg)
        if message.message_type_id == 2 and self.state.last_seen_at is not None:
            self.first_exchange.set()

    async def _send(self, message):
        if isinstance(message, str):
            if message.startswith("[2,"):
                try:
                    self._last_call_id = unpack(message).unique_id
                except Exception:
                    pass
            elif message.startswith("[4,"):
                # The charger's message was refused; the library keeps this out of our log.
                self.log.add("out", "CallError", message[:200])
        await super()._send(message)

    def touch(self, action, summary=""):
        if action == "StatusNotification":
            self.status_event = dict(status=summary, at=now_iso())
        self.seen = monotonic()
        self.state.last_seen_at = datetime.now(UTC)
        self.log.add("in", action, summary)

    def bounded_stamp(self, value: str | None) -> float | None:
        stamp = timestamp(value)
        if stamp is None:
            return None
        now = time()
        if stamp > now + 5:
            self.log.add("sys", "Clock", f"Timestamp {stamp - now:.0f} s in the future clamped")
            return now
        return stamp

    def schedule_configure(self):
        if self.configuration is None or self.configuration.done():
            self.configuration = asyncio.create_task(self.configure())

    @property
    def permitted(self):
        return not self.settings.smart.require_approval or (
            self.settings.charger.driver == ChargerDriverType.OCPP
            and self.access.approved and not self.station_fault
        )

    def accepts_token(self, token):
        if not self.settings.smart.require_approval:
            return True
        return self.permitted and token == self.settings.charger.ocpp_id_tag

    def boot(self, vendor, model, serial, firmware):
        self.access.reset()
        self.touch("BootNotification", "Accepted")
        s = self.state
        s.vendor, s.model, s.serial_number, s.firmware_version = (
            vendor,
            model,
            serial,
            firmware,
        )
        self.commands.reset()
        self.profile_variants_failed = False
        self.unlock_blocked = False
        if self.transactions.active:
            s.meter_stale = True
        self.schedule_configure()
        return self._call_result.BootNotification(
            current_time=now_iso(), interval=60, status="Accepted"
        )

    async def request_status(self, *, manual=False):
        async def send():
            if self.state.status_known and not manual:
                return True
            self.status_requests += 1
            request = self.trigger_status_request()
            ok = await self.commands.send("configure", request, update_capability=False)
            result = self.commands.last_result or {}
            self.last_status_request = result.get("status")
            if ok:
                self.trigger_status_supported = True
            elif self.last_status_request in ("NotSupported", "NotImplemented"):
                self.trigger_status_supported = False
            # Back off even when a charger accepts requests but never sends the
            # separate notification. Heartbeats alone do not confirm a cable.
            self.status_poll_at = monotonic() + (120 if self.status_requests >= 3 else 30)
            return ok

        return await self.commands.submit("TriggerStatus", send)

    async def configure(self):
        # A Wallbox may open the socket several seconds before boot. Let the
        # first inbound call finish first. Reconnects can skip boot entirely.
        try:
            await asyncio.wait_for(self.first_exchange.wait(), timeout=10)
        except TimeoutError:
            pass
        await asyncio.sleep(1)

        if not self.state.status_known and self.trigger_status_supported is not False:
            await self.request_status()
            if self.last_status_request == "Timeout":
                # Avoid queuing a chain of 10 s config timeouts on an unresponsive charger.
                return
        for alternatives in self.config_requests():
            # A charger rejects a whole setting if one value in it is unknown to it, so each
            # setting comes with shorter lists to fall back on.
            failures_before = self.commands.failures
            accepted = False
            timed_out = False
            for payload in alternatives:
                if self.settings.charger.driver != ChargerDriverType.OCPP:
                    return

                async def configure_key(request=payload):
                    return await self.commands.send("configure", request)

                if await self.commands.submit(type(payload).__name__, configure_key):
                    accepted = True
                    break
                if (
                    self.commands.last_result
                    and self.commands.last_result["status"] == "Timeout"
                ):
                    timed_out = True
                    break
            if accepted:
                self.commands.failures = failures_before
            if timed_out:
                return

        if self.settings.charger.solar_phase_switch and hasattr(self, "probe_phase_switch"):
            await self.commands.submit("phase-switch", self.probe_phase_switch)

    @on("Heartbeat")
    async def heartbeat(self, **kwargs):
        self.touch("Heartbeat")
        self.state.last_heartbeat_at = self.state.last_seen_at
        return self._call_result.Heartbeat(current_time=now_iso())

    def attach(self):
        row = self.transactions.active
        self.commands.on_attach()
        self.profile_variants_failed = False
        self._remote_stopped_at = 0.0
        s = self.state
        s.reported_offer_a = None
        s.pause_reason = None
        s.transaction_id = row.numeric_id if row.numeric_id is not None else row.tx
        s.meter_start_wh = row.start_wh
        s.meter_total_wh = row.total_wh or 0
        s.meter_available = row.total_wh is not None
        s.vehicle_plugged = True
        if s.status in (Status.AVAILABLE, Status.FINISHING, Status.UNAVAILABLE):
            s.status = Status.PREPARING
        self.last_sample = row.meter_at or 0
        self.draw_since = monotonic()

    def profile_fallbacks(self):
        """Other profile shapes to try when the charger rejects the current one.

        Some chargers refuse stack level 1 and a TxProfile, and accept stack level 0 and a
        TxDefaultProfile instead. The shape that works is remembered for the connection.
        """
        tx = self.state.transaction_id is not None
        seen = {(self.stack_level, self.force_default if tx else False)}
        for level, default in (
            (0, self.force_default),
            (self.stack_level, True),
            (0, True),
        ):
            key = (level, default if tx else False)
            if key not in seen:
                seen.add(key)
                yield level, default

    def set_status(self, status: Status):
        s = self.state
        s.pause_reason = None
        if s.status != status:
            if status != Status.CHARGING:
                s.reported_offer_a = None
            self.unlock_blocked = False
            # A station may alternate SuspendedEV / SuspendedEVSE after a profile.
            # Do not rearm the retry until actual draw resumes or the target changes.
            self.commands.wait_since = (
                monotonic() if status == Status.SUSPENDED_EVSE and s.acknowledged_current_a else None
            )
        s.status_known = True
        s.status = status
        s.vehicle_plugged = s.transaction_id is not None or status in (
            Status.PREPARING,
            Status.CHARGING,
            Status.SUSPENDED_EV,
            Status.SUSPENDED_EVSE,
            Status.FINISHING,
        )
        self.access.observe(s)
        if status == Status.CHARGING:
            self.draw_since = self.draw_since or monotonic()
        else:
            s.power_w = 0
            s.phase_currents_a = None
            s.measured_current_a = None
            s.current_mismatch = False
        if status == Status.AVAILABLE:
            s.meter_start_wh = None
            s.last_meter_at = None
            s.offered_current_a = 0
            s.requested_phases = None
            s.active_phases = self.settings.charger.default_phases
            s.meter_stale = False
            self.draw_since = None

    async def end(self, status, stamp=None, *, remote=False):
        # A local unplug may coincide with our pause command. Only an explicit
        # remote stop confirms that a protected session can resume without a new grant.
        paused = (
            status == Status.FINISHING and self.commands.stop_until > monotonic()
            and (remote or not self.settings.smart.require_approval)
        )
        if not paused:
            self.access.reset()
        row = self.transactions.active
        if row is None and status == Status.AVAILABLE:
            row = self.transactions.latest
        if row:
            row.ended = True
            row.updated = max(stamp or row.updated, row.updated, row.meter_at or 0)
            row.stale = self.state.meter_stale and status != Status.AVAILABLE
            await self.transactions.save()
        if paused:
            status = Status.SUSPENDED_EVSE
            self._remote_stopped_at = monotonic()
        else:
            self._remote_stopped_at = 0.0
        self.state.transaction_id = None
        # Staleness describes the ended transaction's telemetry, not the next one.
        self.state.meter_stale = False
        self.commands.reset()
        self.draw_since = None
        self.set_status(status)

    def meter(self, readings):
        s = self.state
        row = self.transactions.active
        now = time()
        grouped: dict[float, list[dict]] = {}
        for reading in readings:
            stamp = timestamp(reading.get("timestamp"))
            if stamp and stamp > now + 5:
                self.log.add("sys", "Clock", f"Sample {stamp - now:.0f} s in the future ignored")
            if (
                not stamp
                or stamp <= self.last_sample
                or stamp > now + 5
                or (row and stamp < row.started - 5)
            ):
                continue
            grouped.setdefault(stamp, []).extend(reading.get("sampled_value") or [])
        for stamp in sorted(grouped):
            live, energy = normalize(
                grouped[stamp], s, self.settings.site.nominal_voltage_v
            )
            if energy is not None and (
                not s.meter_available or energy >= s.meter_total_wh
            ):
                if s.meter_start_wh is None:
                    s.meter_start_wh = energy
                s.meter_total_wh = energy
                s.meter_available = True
                if row:
                    row.total_wh, row.start_wh = energy, s.meter_start_wh
            elif not live:
                continue
            self.last_sample = stamp
            if row:
                row.meter_at = stamp
            if live:
                if row:
                    s.status_known = True
                s.last_meter_at = datetime.fromtimestamp(stamp, UTC)
                self._last_meter_mono = monotonic()
                s.meter_stale = now - stamp > self.freshness
                if row:
                    row.stale = s.meter_stale
                if (
                    s.power_w > 50
                    and s.status != Status.FAULTED
                    and not (s.status_known and s.status == Status.UNAVAILABLE)
                ):
                    self.commands.reset_wait()
                    self.set_status(Status.CHARGING)
                ack = s.acknowledged_current_a
                s.current_mismatch = (
                    ack is not None
                    and s.measured_current_a > ack + 1
                    and monotonic() - self.commands.ack_at >= 5
                )
        self.touch("MeterValues", f"{s.power_w:g} W")

    def check_meter(self):
        s = self.state
        if s.status == Status.CHARGING or self.transactions.active:
            self.draw_since = self.draw_since or monotonic()
            age = (
                time() - s.last_meter_at.timestamp()
                if s.last_meter_at
                else monotonic() - self.draw_since
            )
            if age > self.freshness:
                s.meter_stale = True
        return s.meter_stale or s.current_mismatch

    async def watch(self):
        while True:
            await asyncio.sleep(1)
            try:
                self.poll()
                if (
                    self.check_meter()
                    and self.settings.charger.driver == ChargerDriverType.OCPP
                ):
                    await self.apply_current_limit(0, urgent=True)
            except Exception:
                logger.exception("OCPP stale-meter watchdog failed; retrying")
            if monotonic() - self.seen > 180:
                self.log.add("sys", "Timeout", "No OCPP activity")
                await self._connection.close(code=1001)
                return

    def poll(self):
        """Things to ask the charger for on its behalf while nothing else is going on."""
        if self.settings.charger.driver != ChargerDriverType.OCPP:
            return
        s, now = self.state, monotonic()
        if (
            not s.status_known
            and self.trigger_status_supported is not False
            and now >= self.status_poll_at
            and "TriggerStatus" not in self.commands.pending
        ):
            self.spawn(self.request_status())
        station_unavailable = self.station_fault == Status.UNAVAILABLE
        connector_unavailable = s.status_known and s.status == Status.UNAVAILABLE
        if (
            self.settings.charger.ocpp_auto_start
            and self.permitted
            and self.settings.smart.active_mode != ChargeMode.OFF
            and (connector_unavailable or station_unavailable)
            and s.transaction_id is None
            and not self.unlock_blocked
            and now >= self.commands.unlock_until
        ):
            # "Unavailable" means out of service, and the charger takes no start or current
            # commands in that state. Do not wait for a charge target: there is none yet.
            self.commands.unlock_until = now + 60
            self.spawn(
                self.commands.unlock(
                    whole_station=station_unavailable and not connector_unavailable
                )
            )

    def spawn(self, coro):
        task = asyncio.create_task(coro)
        self.background.add(task)
        task.add_done_callback(self.background.discard)

    def build_charger_state(self, default_phases):
        self.check_meter()
        # A station may accept a profile but keep drawing on multiple phases.
        if self.state.requested_phases == 1:
            currents = self.state.phase_currents_a or ()
            max_w = self.settings.charger.max_current_a * self.settings.site.nominal_voltage_v
            above_single_phase = self.state.power_w > 1.5 * max_w
            if sum(a > 0.5 for a in currents) > 1 or above_single_phase:
                self.state.phase_switch_supported = False
                self.state.active_phases = default_phases
        s = self.state.model_copy()
        s.waiting_for_power_s = self.commands.waiting_seconds()
        s.profile_retried = self.commands.profile_retried
        if self.station_fault:
            s.status = self.station_fault
        if s.meter_start_wh is not None:
            s.energy_session_wh = max(0, round(s.meter_total_wh - s.meter_start_wh, 2))
        if s.meter_stale:
            s.reported_offer_a = None
            s.power_w = 0
            s.phase_currents_a = None
            s.measured_current_a = None
        if not s.offered_current_a:
            s.offered_current_a = s.acknowledged_current_a or 0
        return s

    async def apply_current_limit(self, amps, urgent=False, phases=None):
        self.check_meter()
        return await self.commands.limit(amps, urgent, phases=phases)

    async def run_diagnostic_command(self, action):
        c = self.commands
        previous = c.last_result
        if action == "trigger_status":
            ok = await self.request_status(manual=True)
        elif action == "trigger_meter":
            ok = await c.submit(
                action, lambda: c.send("trigger_meter", self.trigger_request())
            )
        elif action == "ping":
            try:
                async with asyncio.timeout(c.timeout):
                    pong = await self._connection.ping()
                    latency = await pong
                return dict(ok=True, message="Pong", latency_ms=round(latency * 1000))
            except Exception:
                ok = False
        elif action in ("test_pause", "test_6a"):
            target = 6 if action == "test_6a" else 0
            if target and (
                self.state.transaction_id is None
                or not self.state.vehicle_plugged
                or (self.state.requested_current_a or 0) < target
                or (self.state.acknowledged_current_a or 0) < target
                or self.settings.charger.min_current_a > target
                or (self.settings.get_active_vehicle().min_current_a or 0) > target
            ):
                return dict(ok=False, message="Blocked by charging limits")
            ok = await self.apply_current_limit(target, True)
        else:
            return dict(ok=False, message="Unsupported command")
        return dict(
            ok=ok,
            message="Accepted" if ok else "Failed",
            result=c.last_result if c.last_result is not previous else None,
        )

    def advice(self):
        """A short code the dashboard turns into a plain-language hint, or None."""
        s, c = self.state, self.commands
        if (
            s.status == Status.UNAVAILABLE or self.station_fault == Status.UNAVAILABLE
        ) and self.unlock_blocked:
            return "locked"
        if not s.status_known and monotonic() - self.connected_at >= 30:
            return "status_missing"
        if c.profile_timeouts >= 3:
            return "no_reply"
        if (
            c.start_ok_at
            and s.transaction_id is None
            and s.status in (Status.PREPARING, Status.SUSPENDED_EVSE)
            and monotonic() - c.start_ok_at > 30
        ):
            return "replug"
        return None

    def diagnostics(self):
        c = self.commands
        return dict(
            advice=self.advice(),
            status_requests=self.status_requests,
            last_status_request=self.last_status_request,
            last_status=self.status_event,
            command_results=c.results,
            incoming=dict(self.incoming),
            uptime_s=int(monotonic() - self.connected_at),
            capabilities=c.capabilities.copy(),
            command_failures=c.failures,
            last_command=c.last_result,
            profile_status=c.profile_status,
            pending_commands=len(c.pending),
        )
