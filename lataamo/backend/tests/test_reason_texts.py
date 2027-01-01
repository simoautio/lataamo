"""Everything the controller records must have a plain-language text in the app."""

import ast
import re
from pathlib import Path

from app.core.journal import _flatten
from app.core.models import AppSettings, ControlState

CORE = Path(__file__).parents[1] / "app/core"
I18N = Path(__file__).parents[2] / "frontend/src/i18n"
# Set by the app itself and never edited by a user.
INTERNAL = {
    "control.tick_interval_s", "control.min_profile_interval_s", "home_assistant.poll_fallback_s",
    "battery.discharge_lock_owned", "site.setup_complete", "smart.vehicle_battery_kwh",
}


def strings(node):
    return {n.value for n in ast.walk(node) if isinstance(n, ast.Constant) and isinstance(n.value, str)}


def reason_codes():
    """Codes are written as plain strings, either in the call or in a variable that holds the code."""
    codes = set()
    for name in ("state_machine.py", "controller.py"):
        for node in ast.walk(ast.parse((CORE / name).read_text())):
            if isinstance(node, ast.Call):
                if getattr(node.func, "id", "") == "make_decision":
                    codes |= strings(node.args[3]) - {"mode"}
                for keyword in node.keywords:
                    if keyword.arg == "reason_code" and isinstance(keyword.value, ast.Constant):
                        codes.add(keyword.value.value)
            elif isinstance(node, ast.Assign) and getattr(node.targets[0], "id", "") == "immediate_code":
                codes |= strings(node.value)
    return codes


def keys(name):
    return set(re.findall(r'^ {2}"?([\w.]+)"?: ', (I18N / name).read_text(encoding="utf8"), re.M))


def test_every_reason_code_has_a_text():
    codes = reason_codes()
    assert {"charging_now", "mode_off", "command_failed", "ocpp_offline", "standby_schedule"} <= codes
    assert len(codes) > 30
    assert codes - keys("reasons.ts") == set()


def test_every_control_state_has_a_name():
    assert {state.value for state in ControlState} - keys("reasons.ts") == set()


def test_every_setting_has_a_name():
    paths = {re.sub(r"\[[^]]*\]", "", path) for path in _flatten(AppSettings().model_dump(mode="json"))}
    named = {p for p in paths if not p.startswith("smart.repeating_plans")} - INTERNAL
    assert named - keys("settingNames.ts") == set()
