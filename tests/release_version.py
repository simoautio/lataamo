"""Check release versions or update them together with --set X.Y.Z."""
import argparse
import json
import re
from pathlib import Path

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--set", dest="version")
args = parser.parse_args()
files = {
    "custom_components/lataamo/frontend/lataamo-card.js": r'(?m)^const CARD_VERSION = "([^"]+)";',
    "lataamo/config.yaml": r'(?m)^version: "([^"]+)"',
    "lataamo/backend/pyproject.toml": r'(?m)^version = "([^"]+)"',
    "lataamo/frontend/package.json": r'(?m)^  "version": "([^"]+)"',
    "custom_components/lataamo/manifest.json": r'(?m)^  "version": "([^"]+)"',
}
lock_path = "lataamo/frontend/package-lock.json"
lock = json.loads((root / lock_path).read_text())
updates = {}
version = args.version
for name, pattern in files.items():
    text = (root / name).read_text()
    match = re.search(pattern, text)
    if not match:
        raise SystemExit(f"Missing version in {name}")
    version = version or match[1]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise SystemExit("Expected X.Y.Z")
    if version != match[1]:
        updates[name] = text[:match.start(1)] + version + text[match.end(1):]
if lock["version"] != version or lock["packages"][""]["version"] != version:
    lock["version"] = lock["packages"][""]["version"] = version
    updates[lock_path] = json.dumps(lock, indent=2, ensure_ascii=False) + "\n"
if updates and not args.version:
    raise SystemExit(f"Expected {version} in {', '.join(updates)}")
for name, text in updates.items():
    (root / name).write_text(text)
print(version)
