#!/usr/bin/env sh
set -eu

# When running as a Home Assistant Add-on, read /data/options.json if present
if [ -f /data/options.json ]; then
    export LATAAMO_HA_OPTIONS_PATH="/data/options.json"
    LOG_LEVEL=$(python3 -c 'import json; d=json.load(open("/data/options.json")); print(d.get("log_level", "INFO"))' 2>/dev/null || echo "INFO")
    export LATAAMO_LOG_LEVEL="${LOG_LEVEL}"
fi

exec uvicorn app.main:app --host "${LATAAMO_HTTP_HOST:-0.0.0.0}" --port "${LATAAMO_HTTP_PORT:-7070}" --proxy-headers --forwarded-allow-ips='*'
