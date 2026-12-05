#!/usr/bin/env bash
# Cross-check genuine canonical production worker runs against independently
# native-GCC-compiled application ELFs, same pinned selected kernel/emulator.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
base="${1:-$root/site}"
cache="${2:-$root/.cache/browser}"
work="$(mktemp -d)"
server=""
cleanup() {
    if [[ -n "$server" ]]; then kill "$server" 2>/dev/null || true; fi
    rm -rf "$work"
}
trap cleanup EXIT
# Independent prepare verifies the read-only production assets and recompiled
# memory objects. It preserves the complete generated manifest/worker bytes.
bash "$here/prepare.sh" "$base" "$cache" "$work/reference"
# Use an ephemeral loopback port; signal readiness before running Chromium.
python3 - "$base" "$work/port" >"$work/http.log" 2>&1 <<'PY' &
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
server = ThreadingHTTPServer(("127.0.0.1", 0),
    partial(SimpleHTTPRequestHandler, directory=sys.argv[1]))
Path(sys.argv[2]).write_text(str(server.server_port))
server.serve_forever()
PY
server=$!
for attempt in $(seq 1 100); do
    [[ -s "$work/port" ]] && break
    kill -0 "$server"
    sleep .1
done
test -s "$work/port"
PROBE_SOURCE_EVIDENCE="$work/receipts" node "$here/run.mjs" "http://127.0.0.1:$(cat "$work/port")/"
bash "$here/run-gcc.sh" "$work/reference" "$work/receipts" "$work/gcc"
