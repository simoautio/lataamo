#!/usr/bin/env sh
# Start the app image the way Home Assistant does and check that it serves the UI.
set -eu
image=$1
data=$(mktemp -d)
printf '{"log_level":"INFO","auto_configure_ha":false}' > "$data/options.json"
container=$(docker run -d --memory 256m -e LATAAMO_PASSWORD=image-test -v "$data:/data" "$image")
trap 'docker rm -f "$container" > /dev/null' EXIT
docker exec -i "$container" python3 - <<'PY' || { docker logs "$container"; exit 1; }
import base64
import platform
import re
import time
from urllib.request import Request, urlopen

base = "http://127.0.0.1:7070"
login = {"Authorization": "Basic " + base64.b64encode(b"lataamo:image-test").decode()}


def read(path):
    return urlopen(Request(base + path, headers=login), timeout=3).read()


for attempt in range(60):
    try:
        assert b"ok" in read("/api/health")
        break
    except OSError:
        time.sleep(1)
else:
    raise SystemExit("Lataamo did not start")
page = read("/").decode()
script = re.search(r'src="\.?/?(assets/[^"]+\.js)"', page)[1]
size = len(read(f"/{script}"))
assert size > 100_000, size
print(f"Lataamo started on {platform.machine()} and served its interface.")
PY
docker stats --no-stream --format 'Memory in use: {{.MemUsage}}' "$container"
