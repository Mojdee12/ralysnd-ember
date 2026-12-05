#!/bin/sh
# Build 2172: compile Ember's retargeted warp JNI shim (warp_jni.c,
# Freeport's shim with ONLY the JNI class binding and the log-sink class
# retargeted to com.ralysnd.ember) into jniLibs/<abi>/libwarp_jni.so.
#
# Flags are Freeport's own (scripts/build-core.sh, the shim compile line):
#   -shared -fPIC -O2 -Wl,-z,max-page-size=16384 -Wl,--no-undefined
#   -L jniLibs/<abi> -lwarp -llog
# API level 26 = Ember's minSdk floor (and the core's own build API).
#
# Usage: ANDROID_NDK_HOME=<ndk> sh build-shim.sh [repo-app-dir]
#   repo-app-dir defaults to ../../app (src2/app relative to this script).
set -eu

API=26
NDK="${ANDROID_NDK_HOME:?set ANDROID_NDK_HOME (Ember toolchain: ndk/30.0.16248370)}"
APP_DIR="${1:-../../app}"
JNI_LIBS="$APP_DIR/android/app/src/main/jniLibs"
CPP="$APP_DIR/android/app/src/main/cpp/warp_jni.c"
BIN="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin"

build() {
    abi="$1"; cc="$2"
    "$BIN/$cc" -shared -fPIC -O2 \
        -Wl,-z,max-page-size=16384 -Wl,--no-undefined \
        -o "$JNI_LIBS/$abi/libwarp_jni.so" "$CPP" \
        -L "$JNI_LIBS/$abi" -lwarp -llog
    echo "built $JNI_LIBS/$abi/libwarp_jni.so"
}

build arm64-v8a "aarch64-linux-android${API}-clang"
build armeabi-v7a "armv7a-linux-androideabi${API}-clang"
