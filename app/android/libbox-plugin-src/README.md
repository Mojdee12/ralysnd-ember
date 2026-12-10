# libbox plugin dexes — provenance and rebuild (build 2182)

The sing-box libbox L3 bridge ships as two dex assets,
loaded by `BridgeVpnService` (:bridge process) through a
child-first `DexClassLoader` — the Lantern plugin-dex
pattern. A compile-time AAR dependency is NOT possible:
the bindings' `go.*` classes would collide with the
Mozilla `core.aar`'s `go.*` in the main dex — that is
exactly what build 2181 did, and it killed the app at
startup (the main dex's `go.Seq` was libbox's copy,
loading `"box"` instead of `"gojni"`, so
`mobile.Mobile`'s static init threw
`UnsatisfiedLinkError` before the first frame).

## assets/libbox-plugin.dex — the official bindings

Contents: `go.*` + `io.nekohasekai.libbox.*` (223 classes)
— the libbox AAR's `classes.jar` whole, converted with
`d8 --min-api 26`. No patch, no strip: libbox's `go/Seq`
already loads `"box"` (its own `.so`), so no string
patch like Lantern's `"gojni"` → `"lantern_gojni"` is
needed. Source: the AAR built in-repo from pinned
sing-box 1.14.4 (`engines/singbox/PROVENANCE.md`;
`libs/libbox.aar`, 23,741,355 B, sha256
`9a519f119768380794eb30c69bb084df946175867411b30e07030b8850330e1b`).

## assets/libbox-bridge.dex — Ember's own bridge

Contents: `com.ralysnd.ember.bridgeplugin.*` —
`BridgeCore`, `BridgePlatformInterface`, `BridgeEngine`
(sources in this directory). `BridgeEngine` is the only
entry point the main dex touches, and only through
reflection: it owns the held TUN dup + shape fingerprint,
`openTun`, and the libbox lifecycle. It references NO
main-dex class (the TUN-reuse consent arrives per
`start()` call, the session label in the constructor,
listener events cross back via a `java.lang.reflect.Proxy`
over the child-loaded `BridgeCore.Listener` interface);
only JDK/Android types cross the reflective boundary.

## Native libraries (jniLibs/arm64-v8a)

- `libbox.so` — from the same libbox AAR
  (`jni/arm64-v8a/libbox.so`, 68,105,320 B, sha256
  `e9eee7ff23a2cfe9a349156c6200114fd02279ab6f3bfc1ee4f01303998a8b58`,
  already stripped, needs only liblog/libdl/libc).
  The AAR is arm64-only and the APK ships arm64-only
  libs (as the 2181 APK did) — no other ABI is packaged.
  `BridgeEngine.initialize()` binds it explicitly with
  `System.load(nativeLibraryDir + "/libbox.so")` from the
  child-loaded class, then asserts `go.Seq` resolved to
  the same child loader, before any libbox call.

## Rebuild

`./build-libbox-plugin.sh` — d8 (build-tools 36.0.0) +
kotlinc via the Gradle distribution's
kotlin-compiler-embeddable jar + android.jar (highest
installed API platform).
No network. `--check-only` rebuilds into a temp dir and
compares against the shipped assets instead of
overwriting them. The script prints both dexes' sha256
and asserts the package split (plugin dex: go.* +
libbox.*; bridge dex: bridgeplugin only, no go.* /
libbox.* definitions).
