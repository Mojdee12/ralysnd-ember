#!/bin/sh
# Build 2172 regression lock (host side): libwarp_jni.so's JNI exports must
# equal the Kotlin `external fun` set declared in WarpNativeCore.kt, 1:1,
# for every shipped ABI. Run from anywhere:
#   sh check-jni-exports.sh [app-dir]     (app-dir defaults to ../../app)
set -eu

APP_DIR="${1:-../../app}"
KOTLIN="$APP_DIR/android/app/src/main/kotlin/com/ralysnd/ember/WarpNativeCore.kt"
JNI_LIBS="$APP_DIR/android/app/src/main/jniLibs"
PREFIX="Java_com_ralysnd_ember_WarpNativeCore_"

# The Kotlin external declarations, as JNI symbol names.
grep -o 'external fun [A-Za-z]*' "$KOTLIN" | awk '{print $3}' | sort > /tmp/warp-kotlin-externals.txt
sed -i "s/^/$PREFIX/" /tmp/warp-kotlin-externals.txt

fail=0
for abi in arm64-v8a armeabi-v7a; do
    so="$JNI_LIBS/$abi/libwarp_jni.so"
    nm -D "$so" | awk '$2=="T" {print $3}' | grep "^$PREFIX" | sort > "/tmp/warp-jni-exports-$abi.txt"
    if diff -u /tmp/warp-kotlin-externals.txt "/tmp/warp-jni-exports-$abi.txt"; then
        echo "OK $abi: $(wc -l < /tmp/warp-kotlin-externals.txt) JNI exports == Kotlin external fun set"
    else
        echo "MISMATCH $abi" >&2
        fail=1
    fi
done
exit $fail
