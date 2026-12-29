from __future__ import annotations

import asyncio
import itertools
from datetime import UTC, datetime
from time import monotonic

from ocpp.exceptions import NotImplementedError as ActionNotImplemented
from ocpp.exceptions import NotSupportedError

from app.core.models import ChargerHardwareStatus as Status
from app.core.models import OcppPauseStrategy


class Commands:
    """A single worker owns all outbound calls, including boot configuration."""

    # A slow charger can take several seconds to answer; giving up early only stacks up retries.
    timeout = 10.0
    # A second try only pays off when the first wait was short.
    retry_below_s = 5.0

    def __init__(self, handler):
        self.handler = handler
        self.queue = asyncio.PriorityQueue()
        self.order = itertools.count()
        self.pending = {}
        self.capabilities = dict.fromkeys(
            ("profile", "start", "stop", "trigger_meter", "configure", "availability")
        )
        self.last_result = None
        self.failures = 0
        self.profile_status = None
        self.ack_at = 0.0
        self.wait_since = None
        self.profile_retried = False
        self.start_until = self.stop_until = self.unlock_until = 0.0
        self.start_ok_at = 0.0
        self.profile_timeouts = 0
        self.backoff_until = 0.0
        self.results = {}
        self.closed = False
        self.generation = 0
        self.uncertain = False

    def reset_wait(self):
        self.wait_since = None
        self.profile_retried = False

    def waiting_seconds(self):
        return None if self.wait_since is None else int(monotonic() - self.wait_since)

    def on_attach(self):
        self.reset_wait()
        self.handler.state.acknowledged_current_a = None
        self.profile_status = None
        self.start_until = self.stop_until = 0.0
        self.start_ok_at = 0.0

    def reset(self):
        self.generation += 1
        self.on_attach()

    def close(self):
        self.closed = True
        for future in self.pending.values():
            if not future.done():
                future.set_result(False)

    async def submit(self, key: str, operation, priority=2):
        if self.closed or self.handler.settings.smart.shadow_mode:
            return False
        if key not in self.pending:
            future = asyncio.get_running_loop().create_future()
            self.pending[key] = future
            self.queue.put_nowait((priority, next(self.order), key, operation))
        return await asyncio.shield(self.pending[key])

    async def run(self):
        while True:
            _, _, key, operation = await self.queue.get()
            try:
                ok = await operation()
            except Exception as exc:
                self.handler.log.add("sys", "Command", type(exc).__name__)
                self.failures += 1
                ok = False
            future = self.pending.pop(key)
            if not future.done():
                future.set_result(ok)

    async def send(
        self, capability, payload, valid=lambda: True, update_capability=True, *, amps=None, retry=True
    ):
        action = type(payload).__name__
        if self.capabilities[capability] is False and capability != "configure":
            return False
        for attempt in range(2):
            if self.closed or not valid() or self.handler.settings.smart.shadow_mode:
                return False
            before = monotonic()
            try:
                async with asyncio.timeout(self.timeout):
                    response = await self.handler.call(payload, suppress=False)
                if action == "SetVariables":
                    results = response.set_variable_result
                    status = next(
                        (
                            r["attribute_status"]
                            for r in results
                            if r["attribute_status"] not in ("Accepted", "RebootRequired")
                        ),
                        "RebootRequired"
                        if any(r["attribute_status"] == "RebootRequired" for r in results)
                        else ("Accepted" if results else "Rejected"),
                    )
                else:
                    status = str(response.status)
            except TimeoutError:
                status = "Timeout"
            except (ActionNotImplemented, NotSupportedError):
                status = "NotSupported"
            except Exception as exc:
                status = type(exc).__name__
            elapsed = round((monotonic() - before) * 1000)
            ok = (
                status == "Accepted"
                or (
                    action in ("ChangeConfiguration", "SetVariables")
                    and status == "RebootRequired"
                )
                or (action == "ChangeAvailability" and status == "Scheduled")
            )
            if update_capability and (
                ok
                or status
                in (
                    "NotSupported",
                    "NotImplemented",
                    "UnknownComponent",
                    "UnknownVariable",
                )
            ):
                self.capabilities[capability] = ok
            if not ok:
                self.failures += 1
            if capability == "profile":
                self.profile_status = status
                self.profile_timeouts = self.profile_timeouts + 1 if status == "Timeout" else 0
                if self.profile_timeouts >= 3:
                    # The charger is not answering: ask less often instead of every few seconds.
                    self.backoff_until = monotonic() + 30
            self.results[action] = dict(
                status=status, latency_ms=elapsed, at=datetime.now(UTC).isoformat()
            )
            self.last_result = dict(
                action=action, status=status, latency_ms=elapsed, ok=ok
            )
            summary = status if amps is None else f"{status} · {amps} A"
            self.handler.log.add("out", action, f"{summary} · {elapsed} ms", key=summary)
            # A lost reply to a start/stop doesn't mean the station didn't act.
            if (
                not retry
                or status != "Timeout"
                or attempt
                or capability in ("start", "stop")
                or self.timeout >= self.retry_below_s
                or not self.queue.empty()
            ):
                return ok
            await asyncio.sleep(0.25)

    async def limit(self, amps, urgent=False, phases=None):
        h = self.handler
        state = h.state
        config = h.settings.charger
        vehicle = h.settings.get_active_vehicle()
        target = min(
            amps, config.max_current_a, vehicle.max_current_a or config.max_current_a
        )
        if target < max(config.min_current_a, vehicle.min_current_a or 0):
            target = 0
        connection_id = h.access.connection_id
        if target and (not h.permitted or state.meter_stale or state.current_mismatch):
            return False
        if target and not urgent and monotonic() < self.backoff_until:
            return False
        if not target and state.transaction_id is None and (
            not state.status_known
            or state.status in (Status.UNAVAILABLE, Status.AVAILABLE)
            or config.ocpp_pause_strategy == OcppPauseStrategy.REMOTE_STOP
        ):
            # Nothing is running, so there is nothing to pause; a 0 A profile to a charger
            # that is unplugged, not ready, or configured for remote-stop only fails or times out.
            return True
        previous = state.requested_current_a
        if (
            previous is not None
            and target > previous
            and f"limit-{self.generation}" in self.pending
        ):
            return False
        phase_change = target and phases != state.requested_phases
        switching = phases != (state.requested_phases or state.active_phases)

        def phase_allowed():
            return phases is None or (
                phases in (1, 3) and state.solar_switch_enabled(h.settings)
                and (not switching or state.at_rest())
            )

        if target and not phase_allowed():
            return False
        if phase_change:
            state.requested_phases = phases
            state.acknowledged_current_a = None
        if previous != target or phase_change:
            state.reported_offer_a = None
            self.reset_wait()
            self.generation += 1
        state.requested_current_a = target
        generation = self.generation
        reduction = target == 0 or (previous is not None and target < previous)
        if (
            urgent
            and state.acknowledged_current_a is not None
            and target < state.acknowledged_current_a
        ):
            reduction = True

        def valid():
            return generation == self.generation and (not target or (
                h.permitted and phase_allowed() and not h.check_meter()
                and (not h.settings.smart.require_approval or h.access.connection_id == connection_id)
            ))

        async def apply():
            if not valid():
                return False
            now = monotonic()
            ack = state.acknowledged_current_a
            pending_stop = now < self.stop_until
            # An unanswered stop must not block reductions; only a raise waits for it.
            if pending_stop and ack is not None and target >= ack:
                return target == 0 and ack == 0
            tx = state.transaction_id
            start = (
                target
                and not pending_stop
                and tx is None
                and state.status in (Status.PREPARING, Status.SUSPENDED_EVSE)
            )
            remote_pause = (
                not target
                and config.ocpp_pause_strategy == OcppPauseStrategy.REMOTE_STOP
            )
            if start and now < self.start_until and ack is None:
                return False
            mismatch_unheeded = state.current_mismatch and (
                h._last_meter_mono > self.ack_at or now - self.ack_at >= 5
            )
            if (
                ack == target
                and not self.uncertain
                and not mismatch_unheeded
                and not (start and now >= self.start_until)
            ):
                # A profile acknowledgement does not guarantee power delivery. Reapply only
                # that same limit, once, without restarting or unlocking the transaction.
                if (
                    self.wait_since is not None and now - self.wait_since >= 180
                    and target > 0 and not self.profile_retried and tx is not None
                    and state.status == Status.SUSPENDED_EVSE and state.status_known
                    and state.vehicle_plugged and state.measured_current_a == 0
                    and state.power_w == 0 and h._last_meter_mono > self.wait_since
                    and not pending_stop and not h.station_fault
                ):
                    self.profile_retried = True
                    await self.send("profile", h.profile(target), valid, update_capability=False,
                                    amps=target, retry=False)
                return True
            if (
                not urgent
                and not self.uncertain
                and ack
                and target > ack
                and now - self.ack_at < h.settings.control.min_profile_interval_s
            ):
                return True
            # For a phase change the new profile must precede remote start.
            auto_start = config.ocpp_auto_start and not (phases and switching)
            if start and auto_start and now >= self.start_until:
                # An unlock must not depend on the current limit being accepted first: a
                # charger that waits for authorization rejects the limit until it starts.
                self.start_until = monotonic() + 60
                started = await self.send("start", h.start_request(), valid)
                if started:
                    self.start_ok_at = monotonic()
                elif self.last_result and self.last_result["status"] != "Timeout":
                    self.start_until = 0
                if not valid():
                    return False
                tx = state.transaction_id
            stop_instead = remote_pause or (ack == 0 and mismatch_unheeded)
            profile_tx = state.transaction_id
            if (
                not target
                and tx is not None
                and stop_instead
                and not pending_stop
                and self.capabilities["stop"] is not False
            ):
                ok = await self.stop(tx, valid)
            else:
                ok = await self.send_profile(target, valid)
                if not ok and not target and tx is not None and not pending_stop and valid():
                    ok = await self.stop(tx, valid)
            if not ok:
                self.uncertain = True
                if phases and generation == self.generation:
                    # Do not retry a refused phase profile as an ordinary start.
                    state.phase_switch_supported = False
                    state.requested_phases = None
                    state.active_phases = config.default_phases
                return False
            # The station can resume drawing before its acknowledgement arrives.
            # Only sending the phase profile requires it to be at rest.
            if state.transaction_id == profile_tx:
                state.acknowledged_current_a = target
                self.uncertain = False
                self.ack_at = monotonic()
                if target and state.status == Status.SUSPENDED_EVSE and state.power_w == 0:
                    self.wait_since = self.ack_at
            if generation != self.generation or (target and h.check_meter()):
                return False
            if start and not auto_start and state.transaction_id is None and monotonic() >= self.start_until:
                self.start_until = monotonic() + 60
                if not await self.send("start", h.start_request(), valid):
                    state.acknowledged_current_a = None
                    if self.last_result and self.last_result["status"] != "Timeout":
                        self.start_until = 0
                    return False
            return True

        return await self.submit(f"limit-{generation}", apply, 0 if reduction else 1)

    async def unlock(self, whole_station=False):
        """Ask a charger that is out of service to come back into service."""
        h = self.handler

        async def operate():
            ok = await self.send(
                "availability", h.availability_request(whole_station=whole_station), lambda: h.permitted
            )
            if not ok and self.last_result and self.last_result["status"] == "Rejected":
                # Locked at the charger itself; asking again cannot help.
                h.unlock_blocked = True
            return ok

        return await self.submit("unlock", operate)

    async def send_profile(self, target, valid):
        h = self.handler
        ok = await self.send(
            "profile", h.profile(target), valid, update_capability=False, amps=target
        )
        if ok:
            self.capabilities["profile"] = True
            h.profile_variants_failed = False
            return True
        initial_status = (self.last_result or {}).get("status")
        if initial_status not in ("Rejected", "NotSupported") or h.profile_variants_failed:
            if initial_status in ("NotSupported", "NotImplemented"):
                self.capabilities["profile"] = False
            return False
        failures = self.failures
        all_not_supported = initial_status == "NotSupported"
        for level, default in list(h.profile_fallbacks()):
            before = h.stack_level, h.force_default
            h.stack_level, h.force_default = level, default
            if await self.send(
                "profile", h.profile(target), valid, update_capability=False, amps=target
            ):
                self.capabilities["profile"] = True
                h.profile_variants_failed = False
                h.log.add("sys", "Profile", f"Accepted at stack level {level}")
                return True
            status = (self.last_result or {}).get("status")
            if status != "NotSupported":
                all_not_supported = False
            h.stack_level, h.force_default = before
            if status == "Timeout":
                break
        # Every shape was refused: keep it at one failure and stop trying variants until
        # the charger accepts a profile again.
        self.failures = failures
        h.profile_variants_failed = True
        if all_not_supported:
            self.capabilities["profile"] = False
        return False

    async def stop(self, tx, valid):
        self.stop_until = monotonic() + 60
        ok = await self.send("stop", self.handler.stop_request(tx), valid)
        if not ok and self.last_result and self.last_result["status"] != "Timeout":
            self.stop_until = 0
        return ok
