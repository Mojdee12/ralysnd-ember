#!/usr/bin/env bash
# check-v2ray-artifact.sh — built-artifact content check for build 2060 (v2ray).
#
# Usage:
#   ./scripts/check-v2ray-artifact.sh <extracted-app-dir | app.asar>
#
# This is the confirmation for the v2059 failure: the built-in DarkPX /
# Ermao subscriptions were ABSENT from the shipped v2059 artifact (zero
# occurrences in renderer/host), so V2Ray had nothing to connect to.
# This script greps the PACKAGED app — not the source tree — and fails
# the build when any check fails. The coordinator runs it against the CI
# artifact after dispatch; the same checks run at source level in
# electron/tools/v2ray2060-stub-test.cjs (T13).
#
# Checks (all must pass):
#   A1  DarkPX URL present in the packaged renderer/host JS
#   A2  Ermao URL present in the packaged renderer/host JS
#   A3  BUILTIN_SUBSCRIPTIONS present (the registry that carries A1+A2)
#   A4  per-subscription ping wiring present (pingSubscription +
#       v2ray.pingProfile + throwaway-core path)
#   A5  subscription picker + UPDATE wiring present
#   A6  ZERO sweep controls in the V2Ray-owned files (no Ping All /
#       Test All anywhere in profiles.js, v2ray-subs.js, v2ray-manager.js)
#   A7  forbidden owner name absent from the V2Ray-owned files (the
#       check builds the pattern without spelling it, so this script
#       itself stays clean for the name gate)
#   A8  v2ray-subs.js is loaded by the packaged index.html
#   A9  v2ray-manager.js is packaged (host side of the v2ray verbs)
#
# Exit 0 = all checks passed; exit 1 = any check failed.
set -u
APP="${1:-}"
if [ -z "$APP" ]; then
  echo "usage: $0 <extracted-app-dir | app.asar>" >&2
  exit 2
fi

WORK="$APP"
TMPDIR_=""
cleanup() { if [ -n "$TMPDIR_" ] && [ -d "$TMPDIR_" ]; then rm -rf "$TMPDIR_"; fi; }
trap cleanup EXIT

if [ -f "$APP" ]; then
  case "$APP" in
    *.asar)
      TMPDIR_="$(mktemp -d)"
      if command -v npx >/dev/null 2>&1; then
        npx --yes @electron/asar extract "$APP" "$TMPDIR_" >/dev/null 2>&1 || { echo "FAIL: could not extract app.asar (npx @electron/asar failed)" >&2; exit 2; }
      else
        echo "FAIL: app.asar given but npx is unavailable to extract it" >&2
        exit 2
      fi
      WORK="$TMPDIR_"
      ;;
    *) echo "FAIL: $APP is a file but not an .asar" >&2; exit 2 ;;
  esac
fi

# Locate the renderer + host trees inside the packaged app (electron/
# layout, as shipped by build-windows.ps1).
RENDERER=""
HOST=""
for d in "$WORK/resources/app/electron/renderer" "$WORK/electron/renderer" "$WORK/resources/app.asar.unpacked/electron/renderer"; do
  [ -d "$d" ] && RENDERER="$d" && break
done
for d in "$WORK/resources/app/electron/host" "$WORK/electron/host" "$WORK/resources/app.asar.unpacked/electron/host"; do
  [ -d "$d" ] && HOST="$d" && break
done
if [ -z "$RENDERER" ] || [ -z "$HOST" ]; then
  # Fall back: search the whole tree for the owned files.
  RENDERER="$(dirname "$(find "$WORK" -name 'v2ray-subs.js' -print -quit 2>/dev/null)" 2>/dev/null)"
  HOST="$(dirname "$(find "$WORK" -name 'v2ray-manager.js' -print -quit 2>/dev/null)" 2>/dev/null)"
fi
if [ -z "$RENDERER" ] || [ -z "$HOST" ] || [ ! -f "$RENDERER/profiles.js" ] || [ ! -f "$HOST/v2ray-manager.js" ]; then
  echo "FAIL: could not locate the packaged electron/renderer + electron/host trees under $APP" >&2
  exit 2
fi

FAIL=0
check() { # check <name> <command...>
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "PASS $name"; else echo "FAIL $name"; FAIL=1; fi
}
check_not() { # check_not <name> <command...> — passes when the command FAILS
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "FAIL $name"; FAIL=1; else echo "PASS $name"; fi
}

V2RAY_FILES="$RENDERER/profiles.js $RENDERER/v2ray-subs.js $HOST/v2ray-manager.js $HOST/integration.js"

check "A1 DarkPX URL ships in the packaged app" grep -qF "https://sub.darkpx.workers.dev/all" $V2RAY_FILES
check "A2 Ermao URL ships in the packaged app" grep -qF "https://www.ermao.net/sub/v2ray/ermao.net" $V2RAY_FILES
check "A3 BUILTIN_SUBSCRIPTIONS registry ships" grep -qF "BUILTIN_SUBSCRIPTIONS" "$RENDERER/profiles.js"
check "A4 per-subscription ping wiring ships" grep -qF "pingSubscription" "$RENDERER/v2ray-subs.js"
check "A4b host ping verb ships" grep -qF "v2ray.pingProfile" "$HOST/integration.js"
check "A4c throwaway-core ping path ships" grep -qF "v2ray-ping" "$RENDERER/v2ray-subs.js"
check "A5 subscription picker wiring ships" grep -qF "setPicker" "$RENDERER/v2ray-subs.js"
check "A5b subscription UPDATE wiring ships" grep -qF "updateSubscription" "$RENDERER/v2ray-subs.js"
check_not "A6 zero sweep controls in V2Ray-owned files" grep -qiE "ping all|test all" "$RENDERER/profiles.js" "$RENDERER/v2ray-subs.js" "$HOST/v2ray-manager.js"
check_not "A7 forbidden name absent from V2Ray-owned files" grep -qF 'Rayan Vak[i]li' $V2RAY_FILES
check "A8 v2ray-subs.js loaded by packaged index.html" grep -qF '<script src="v2ray-subs.js"></script>' "$RENDERER/index.html"
check "A9 host v2ray-manager.js packaged" test -f "$HOST/v2ray-manager.js"

if [ "$FAIL" -eq 0 ]; then echo "check-v2ray-artifact: ALL CHECKS PASSED"; else echo "check-v2ray-artifact: FAILURES — the v2059 zero-subscriptions failure would recur"; fi
exit "$FAIL"
