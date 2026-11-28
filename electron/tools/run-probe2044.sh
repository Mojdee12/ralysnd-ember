#!/usr/bin/env bash
# probe2044 runner — launches the REAL shell under Xvfb at an exact
# display size, against the scripted stub service (or no service),
# and drives it with probe2044.js over CDP.
#
#   run-probe2044.sh <W>x<H> <service:up|absent> <tun:up|idle> \
#                    <proc:ok|die300> <scenario> <tag>
#
# Results land in ~/workspace/ember-app/windows-parity/scan2044/
# as <tag>.json (+ <tag>-shots/*.png for the 1280x720 pages run).
set -u
cd "$(dirname "$0")/.." || exit 2
ELECTRON_DIR="$PWD"
SCAN="$HOME/workspace/ember-app/windows-parity/scan2044"
mkdir -p "$SCAN"

SIZE="${1:-1280x720}"; SERVICE="${2:-up}"; TUN="${3:-up}"; PROC="${4:-ok}"
SCENARIO="${5:-pages}"; TAG="${6:-probe}"
W="${SIZE%x*}"; H="${SIZE#*x}"
STUB_PORT=47844; CDP_PORT=9333
DISP=":$((RANDOM % 200 + 100))"

WORK="$(mktemp -d /tmp/probe2044-XXXXXX)"
XVFB_PID=""; STUB_PID=""; APP_PID=""
cleanup() {
  [ -n "$APP_PID" ] && kill "$APP_PID" 2>/dev/null
  [ -n "$STUB_PID" ] && kill "$STUB_PID" 2>/dev/null
  [ -n "$XVFB_PID" ] && kill "$XVFB_PID" 2>/dev/null
  sleep 0.3
  [ -n "$APP_PID" ] && kill -9 "$APP_PID" 2>/dev/null
  rm -rf "$WORK"
}
trap cleanup EXIT

Xvfb "$DISP" -screen 0 "${W}x${H}x24" > "$WORK/xvfb.log" 2>&1 &
XVFB_PID=$!
export DISPLAY="$DISP"
sleep 0.7

if [ "$SERVICE" = "up" ]; then
  PROBE_TUN="$TUN" PROBE_PROC="$PROC" PROBE_STUB_PORT=$STUB_PORT \
    node tools/probe2044-stub.cjs > "$WORK/stub.log" 2>&1 &
  STUB_PID=$!
  sleep 0.4
  export EMBER_SERVICE_ADDR="127.0.0.1:$STUB_PORT"
else
  # Nothing listens here: the shell's ServiceClient is refused and
  # the tri-state must settle on 'absent'.
  export EMBER_SERVICE_ADDR="127.0.0.1:47999"
fi
export EMBER_NO_SANDBOX=1 ELECTRON_DISABLE_SANDBOX=1

SHOTS="none"
if [ "$SCENARIO" = "pages" ] && [ "$SIZE" = "1280x720" ]; then
  SHOTS="$SCAN/$TAG-shots"
fi

"$ELECTRON_DIR/node_modules/.bin/electron" \
  --no-sandbox --disable-gpu \
  --remote-debugging-port=$CDP_PORT \
  --user-data-dir="$WORK/userdata" \
  "$ELECTRON_DIR" > "$WORK/app.log" 2>&1 &
APP_PID=$!

node tools/probe2044.js --port $CDP_PORT --scenario "$SCENARIO" \
  --size "$SIZE" --shots "$SHOTS" --out "$SCAN/$TAG.json"
RC=$?

if [ "$SCENARIO" = "close" ]; then
  # The app should already be gone; give it a moment, then check.
  sleep 1
  if kill -0 "$APP_PID" 2>/dev/null; then
    echo "probe2044: electron still running after win-close click" >&2
    echo '"appExitedAfterClose": false' >> "$SCAN/$TAG.json"
    RC=1
  else
    echo "probe2044: electron exited after win-close click"
  fi
fi
exit $RC
