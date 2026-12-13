from __future__ import annotations

import math
from datetime import datetime

from app.core.models import ChargerState


def timestamp(value: str) -> float | None:
    try:
        dt = datetime.fromisoformat(value)
        return dt.timestamp() if dt.tzinfo else None
    except (ValueError, TypeError, OverflowError):
        return None


_UNITS = {
    "Energy.Active.Import.Register": ("Wh", 1e12),
    "Power.Active.Import": ("W", 1e6),
    "Current.Import": ("A", 1000),
    "Current.Offered": ("A", 1000),
    "Voltage": ("V", 270),
}


def sample_value(sample: dict, name: str) -> float | None:
    if name not in _UNITS or sample.get("format") == "SignedData":
        return None
    base, maximum = _UNITS[name]
    spec = sample.get("unit_of_measure") or {}
    unit = spec.get("unit") or sample.get("unit") or base
    factor = {base: 1, "k" + base: 1000, "m" + base: 0.001}.get(unit)
    if factor is None:
        return None
    try:
        value = float(sample["value"]) * factor * 10.0 ** spec.get("multiplier", 0)
    except (ValueError, TypeError, OverflowError, KeyError):
        return None
    return value if math.isfinite(value) and 0 <= value <= maximum else None


def normalize(
    samples: list[dict], state: ChargerState, voltage: float
) -> tuple[bool, float | None]:
    currents = {}
    watts = {}
    registers = {}
    amps = power = energy = None
    for sample in samples:
        name = sample.get("measurand", "Energy.Active.Import.Register")
        value = sample_value(sample, name)
        if value is None:
            continue
        phase = sample.get("phase", "").removesuffix("-N")
        if phase not in ("", "L1", "L2", "L3"):
            continue
        if name == "Current.Import":
            if phase:
                currents[phase] = value
            else:
                amps = value
        elif name == "Power.Active.Import":
            if phase:
                watts[phase] = value
            else:
                power = value
        elif name == "Energy.Active.Import.Register":
            if phase:
                registers[phase] = value
            else:
                energy = value
        elif name == "Current.Offered":
            state.offered_current_a = round(value)
        elif name == "Voltage" and value >= 100:
            voltage = value

    if energy is None and len(registers) == 3:
        energy = sum(registers.values())
    if watts:
        if power is None:
            power = sum(watts.values())
        for phase, value in watts.items():
            currents.setdefault(phase, value / voltage)
    if currents:
        state.phase_currents_a = tuple(
            round(currents.get(p, 0), 2) for p in ("L1", "L2", "L3")
        )
        state.active_phases = (
            sum(v > 0.5 for v in currents.values()) or state.active_phases
        )
        amps = max(currents.values())
        if power is None:
            power = sum(currents.values()) * voltage
    elif power is not None or amps is not None:
        state.phase_currents_a = None
    else:
        return False, energy
    scale = voltage * state.active_phases
    state.measured_current_a = round(amps if amps is not None else power / scale, 2)
    state.power_w = round(power if power is not None else amps * scale, 1)
    return True, energy
