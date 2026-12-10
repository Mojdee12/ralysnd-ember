#!/usr/bin/env bash
# Build 2182 — build the libbox plugin dexes.
#
# The libbox bindings must NEVER be compiled into the main
# dex (2182 cause: their go.* killed Mozilla's core at
# startup). They ship as two asset dexes, loaded ONLY in
# the :bridge process by BridgeVpnService's child-first
# DexClassLoader (the Lantern pattern):
#
#   assets/libbox-plugin.dex — go.* + io.nekohasekai.libbox.*
#     (the libbox AAR's classes.jar, converted with d8)
#   assets/libbox-bridge.dex — com.ralysnd.ember.bridgeplugin.*
#     (BridgeCore + BridgePlatformInterface + BridgeEngine,
#     compiled with kotlinc, converted with d8)
#
# Inputs (all pinned, nothing fetched):
#   libs/libbox.aar            — sing-box 1.14.4 libbox AAR
#                                (engines/singbox/PROVENANCE.md)
#   libbox-plugin-src/com/...  — the bridgeplugin sources
#   $ANDROID_HOME/build-tools/*/d8
#   kotlin-compiler-embeddable from the Gradle distribution
#   $ANDROID_HOME/platforms/android-37/android.jar
#
# Usage: ./build-libbox-plugin.sh [--check-only]
#   --check-only rebuilds into a temp dir and compares
#   against the shipped assets instead of overwriting them.
set -eu
cd "$(dirname "$0")"

SRC_DIR="$PWD"
APP_DIR="$SRC_DIR/../app"
LIBS_DIR="$APP_DIR/libs"
ASSETS_DIR="$APP_DIR/src/main/assets"
ANDROID_HOME="${ANDROID_HOME:-/home/hatch/workspace/ember-app/toolchain/android-sdk}"

D8="$(ls -d "$ANDROID_HOME"/build-tools/*/d8 | sort -V | tail -1)"
ANDROID_JAR="$(ls -d "$ANDROID_HOME"/platforms/android-*/android.jar | sort -V | tail -1)"
KOTLIN_JAR="$(find /home/hatch/workspace/ember-app/toolchain/gradle-home/wrapper/dists -name 'kotlin-compiler-embeddable-*.jar' 2>/dev/null | head -1)"
STDLIB_JAR="$(dirname "$KOTLIN_JAR")/kotlin-stdlib-2.2.21.jar"

for f in "$D8" "$ANDROID_JAR" "$KOTLIN_JAR" "$STDLIB_JAR" "$LIBS_DIR/libbox.aar"; do
  [ -f "$f" ] || { echo "MISSING: $f" >&2; exit 1; }
done

CHECK_ONLY=0
[ "${1:-}" = "--check-only" ] && CHECK_ONLY=1

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# -- 1. libbox-plugin.dex: the AAR's classes.jar, whole, via d8 ----------
mkdir -p "$WORK/plugin" "$WORK/plugin/out"
unzip -o -q "$LIBS_DIR/libbox.aar" "classes.jar" -d "$WORK/plugin"
"$D8" --min-api 26 --lib "$ANDROID_JAR" \
  --output "$WORK/plugin/out" "$WORK/plugin/classes.jar"
mv "$WORK/plugin/out/classes.dex" "$WORK/libbox-plugin.dex"

# -- 2. libbox-bridge.dex: the bridgeplugin sources ------------------------
mkdir -p "$WORK/bridge/classes" "$WORK/bridge/out"
GRADLE_LIB="$(dirname "$KOTLIN_JAR")"
# kotlinc needs its whole lib/ dir (stdlib, reflect, script-runtime, trove4j, …).
java -cp "$GRADLE_LIB/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -jvm-target 17 -no-stdlib -no-reflect \
  -cp "$ANDROID_JAR:$WORK/plugin/classes.jar:$STDLIB_JAR" \
  -d "$WORK/bridge/classes" \
  "$SRC_DIR"/com/ralysnd/ember/bridgeplugin/*.kt
# d8 takes jars, not a bare class directory — jar the compiled classes first.
(cd "$WORK/bridge/classes" && jar --create --file "$WORK/bridge/bridge.jar" .)
"$D8" --min-api 26 --lib "$ANDROID_JAR" --lib "$STDLIB_JAR" \
  --lib "$WORK/plugin/classes.jar" \
  --output "$WORK/bridge/out" "$WORK/bridge/bridge.jar"
mv "$WORK/bridge/out/classes.dex" "$WORK/libbox-bridge.dex"

# -- 3. Verify: class counts + package split --------------------------------
# NOTE: dex strings carry a ULEB128 length byte that `strings`
# renders as a leading printable char, so do NOT anchor (^).
count_in_dex() { # $1=dex $2=prefix
  strings "$1" | grep -c "L$2" || true
}
PLUGIN_GO="$(count_in_dex "$WORK/libbox-plugin.dex" 'go/')"
PLUGIN_BOX="$(count_in_dex "$WORK/libbox-plugin.dex" 'io/nekohasekai/libbox/')"
BRIDGE_PKG="$(count_in_dex "$WORK/libbox-bridge.dex" 'com/ralysnd/ember/bridgeplugin/')"
BRIDGE_GO="$(count_in_dex "$WORK/libbox-bridge.dex" 'go/')"
BRIDGE_BOX="$(count_in_dex "$WORK/libbox-bridge.dex" 'io/nekohasekai/libbox/')"
echo "libbox-plugin.dex: go=$PLUGIN_GO libbox=$PLUGIN_BOX"
echo "libbox-bridge.dex: bridgeplugin=$BRIDGE_PKG go=$BRIDGE_GO libbox=$BRIDGE_BOX"
[ "$PLUGIN_GO" -ge 12 ] || { echo "plugin dex is missing go.* classes" >&2; exit 1; }
[ "$PLUGIN_BOX" -ge 200 ] || { echo "plugin dex is missing libbox classes" >&2; exit 1; }
[ "$BRIDGE_PKG" -ge 3 ] || { echo "bridge dex is missing bridgeplugin classes" >&2; exit 1; }
# The bridge dex must DEFINE no go.* / libbox.* class (it may
# REFERENCE them — strings counts references too — so this
# check runs on the compiled class files, not the dex).
if ls "$WORK/bridge/classes"/go "$WORK/bridge/classes"/io 2>/dev/null | grep -q .; then
  echo "bridge classes contain go.* or io.* definitions" >&2; exit 1
fi

# -- 4. Ship (or compare) ----------------------------------------------------
sha256sum "$WORK/libbox-plugin.dex" "$WORK/libbox-bridge.dex"
if [ "$CHECK_ONLY" = 1 ]; then
  cmp "$WORK/libbox-plugin.dex" "$ASSETS_DIR/libbox-plugin.dex" \
    && cmp "$WORK/libbox-bridge.dex" "$ASSETS_DIR/libbox-bridge.dex" \
    && echo "CHECK-ONLY: shipped dexes are byte-identical to a fresh build"
else
  cp "$WORK/libbox-plugin.dex" "$WORK/libbox-bridge.dex" "$ASSETS_DIR/"
  echo "shipped to $ASSETS_DIR"
fi
