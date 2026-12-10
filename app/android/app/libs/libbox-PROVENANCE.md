# libbox.aar — provenance (build 2181, F9 L3 bridge)

Built 2026-12-10 in-repo from the pinned sing-box 1.14.4 source
tarball (SagerNet/sing-box, sha256
0958ccd23b1ea9a141d715d15478b1e040fd04bcca19d8ff5529636b1b753e18),
NOT downloaded prebuilt. Full recipe + deviations:
`~/workspace/ember-app/engines/singbox/PROVENANCE.md` (§ libbox AAR)
and `~/workspace/ember-app/build2181-wf9-log.md`.

- Toolchain: Go 1.27.4, JDK 21, NDK 28.2.13676358.
- `gomobile bind -v -o libbox.aar -target android/arm64 -androidapi 24
  -javapkg=io.nekohasekai -libname=box -trimpath -buildvcs=false
  -ldflags "-X github.com/sagernet/sing-box/constant.Version=1.14.4 ..."
  -tags <sharedTags> ./experimental/libbox`
  (direct `gomobile bind`, not upstream `build_libbox`; arm64-only;
  `with_naive_outbound` dropped — libcronet.a unavailable outside
  upstream CI; the bridge serves WireGuard/Tailscale only.)
- Artifact: 23,741,355 bytes, sha256
  9a519f119768380794eb30c69bb084df946175867411b30e07030b8850330e1b.
- Contents: classes.jar (`io.nekohasekai.libbox.*`, 210 classes),
  jni/arm64-v8a/libbox.so (ELF 64-bit ARM aarch64, stripped),
  AndroidManifest.xml, proguard.txt.
- Consumed by `app/android/app/build.gradle.kts`
  (`implementation(files("libs/libbox.aar"))`); runs in the `:bridge`
  process (BridgeVpnService). Committed like core.aar/psiphon.aar/
  urnetwork.aar despite the `app/android/app/libs/` gitignore —
  CI does NOT rebuild AARs.
