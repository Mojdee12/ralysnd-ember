#!/usr/bin/env bash
# demoseed proof (BUILD 2045 regression lock, scan F-5):
# launches the REAL shell in shoot mode (--shoot via
# EMBER_SHOOT=1) against a FRESH user-data dir, lets boot()
# run its demo seeding, then inspects the persisted state:
# the real store must contain ZERO demo profiles — the
# seeding is in-memory only and the main process refuses
# profile persistence in shoot mode.
#
# Exit 0 = no demo data persisted (and the app really
# booted: its CDP target appeared). Exit 1 = demo data
# found in the store, or the app never came up.
set -u
cd "$(dirname "$0")/.." || exit 2
ELECTRON_DIR="$PWD"
CDP_PORT=9344
DISP=":$((RANDOM % 200 + 100))"
WORK="$(mktemp -d /tmp/demoseed-XXXXXX)"
XVFB_PID=""; APP_PID=""
cleanup() {
  [ -n "$APP_PID" ] && kill "$APP_PID" 2>/dev/null
  [ -n "$XVFB_PID" ] && kill "$XVFB_PID" 2>/dev/null
  sleep 0.3
  [ -n "$APP_PID" ] && kill -9 "$APP_PID" 2>/dev/null
}
trap cleanup EXIT

Xvfb "$DISP" -screen 0 1280x720x24 > "$WORK/xvfb.log" 2>&1 &
XVFB_PID=$!
export DISPLAY="$DISP"
sleep 0.7

export EMBER_SHOOT=1 EMBER_NO_SANDBOX=1 ELECTRON_DISABLE_SANDBOX=1
export EMBER_SERVICE_ADDR="127.0.0.1:47999"   # service absent; boot must still run

"$ELECTRON_DIR/node_modules/.bin/electron" \
  --no-sandbox --disable-gpu \
  --remote-debugging-port=$CDP_PORT \
  --user-data-dir="$WORK/userdata" \
  "$ELECTRON_DIR" > "$WORK/app.log" 2>&1 &
APP_PID=$!

# Wait for the renderer target (boot is under way), then give
# boot() time to pass the seeding block and settle.
BOOTED=0
for i in $(seq 1 30); do
  if curl -s "http://127.0.0.1:$CDP_PORT/json/list" 2>/dev/null | grep -q '"type": "page"'; then
    BOOTED=1; break
  fi
  sleep 0.5
done
if [ "$BOOTED" != "1" ]; then
  echo "demoseed proof: FAIL — the app never presented a renderer target"
  exit 1
fi
sleep 4
kill "$APP_PID" 2>/dev/null
sleep 0.5
kill -9 "$APP_PID" 2>/dev/null
APP_PID=""

if grep -r -q -e 'demo-' -e 'example\.net' "$WORK/userdata" 2>/dev/null; then
  echo "demoseed proof: FAIL — demo data was persisted into the real store:"
  grep -r -l -e 'demo-' -e 'example\.net' "$WORK/userdata" 2>/dev/null
  exit 1
fi
echo "demoseed proof: PASS — fresh real store holds zero demo profiles after a shoot-mode boot"
rm -rf "$WORK"
exit 0
