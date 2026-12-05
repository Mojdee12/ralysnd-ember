# Engine provenance — build 2172 adoptions

This directory is the in-repo provenance record for the engines copied
into Ember in build 2172 (engine-adoption-plan.md §0). For the AGPL-3.0
Warp core and the GPL-3.0-covered Lyrebird component, this directory —
in Ember's public repository, together with the source links on the
app's Licenses page — is the corresponding-source offer: the pinned
sources, patches and build scripts below reproduce (or identify) the
exact binaries the app ships.

## Warp core — `warp/`

- **Source repos:** Freeport by mhammaddawudi
  (https://github.com/mhammaddawudi/freeport), whose core is Aether by
  CluvexStudio (https://github.com/CluvexStudio/Aether) rebranded plus
  5 patches. hev-socks5-tunnel by heiher appears in Freeport's build
  scripts as provenance only — hev itself was **not** newly adopted and
  no new hev binary ships with this core.
- **Pin:** Freeport **v3.2.21**. The 5 core patches
  (`warp/core-patches/001..005`) were trial-applied at pre-flight to
  Aether commit **ef06971101ba3d4b30f0bb317a2bba81c9b55ca2** (recorded by
  PF-B as the patch target). Freeport ships its core unpinned against
  Aether `main`, so **the shipped binary is the provenance anchor** for
  2172: `libwarp.so` arm64-v8a 10,623,848 B sha256
  `2bc8fe0d81b5e98b34075c73a9add8f75196201baee5291e69ad4c6f6d125908`;
  armeabi-v7a 7,102,328 B sha256
  `87edd9f5643e371b580380a5feff9dc56292027bd4f5a193b73fa81322d812b1`.
- **Copied verbatim:** the two `libwarp.so` prebuilts; the 5 patches;
  `build-core.sh` / `rebrand-core.sh` (Freeport's own scripts, kept for
  reproducibility).
- **Adapted:** `warp_jni.c` recompiled with exactly 2 changed lines
  (the JNI class retargeted to `com.ralysnd.ember.WarpNativeCore` and
  the log-sink FindClass path) — see `warp/build-shim.sh` and
  `warp/check-jni-exports.sh`. On the Kotlin side, Freeport's
  NativeWarpCore/CorePayloads/SocksProbe were ported as
  WarpNativeCore/WarpPayloads/WarpSocksProbe behind Ember's existing
  `app/android` channel contract (W-1; packet mode and the hev TUN path
  were **not** adopted — Ember's tunlink bridge is unchanged).
- **Licence:** AGPL-3.0. Full text ships in the app
  (`assets/licenses/agpl-3.0.txt`, Licenses page → Warp core entry).
- **Credit (Licenses page + WARP/MASQUE About):** "Aether by
  CluvexStudio, as adopted in Freeport by mhammaddawudi".

## Tor — `tor/`

Full record: `tor/README.md` (artifact hashes, the AAR trim, and the
IPtProxy `go` → `tg` shade). Summary:

- **Source repos / pins:** tor-android by Guardian Project
  (https://github.com/guardianproject/tor-android) **0.4.9.18.1**
  (tor 0.4.9.18); IPtProxy by Guardian Project
  (https://github.com/tladesignz/IPtProxy) **5.9.0**, bundling Lyrebird
  0.10.0, Snowflake 2.15.4 and WebTunnel 0.0.7 (Tor Project
  anti-censorship team; Lyrebird builds on obfs4proxy by Yawning
  Angel).
- **Copied:** the two pinned AARs, trimmed by
  `tor/tools/repack_tor_aars.py` (x86_64 jni dropped from both,
  `res/raw/geoip6` dropped from tor-android) and with IPtProxy's
  gomobile runtime shaded `go` → `tg` so it can coexist with the
  Mozilla core's gomobile runtime. No Tor/IPtProxy source code was
  modified.
- **Adapted:** Ember's own Kotlin/Dart host code around the artifacts
  (TorHostService in the `:tor` process, torrc generation, bridge
  handling) is Ember code, not copied.
- **Licences:** Tor + tor-android BSD-3-Clause; IPtProxy MIT;
  Snowflake BSD-3-Clause; WebTunnel MIT; Lyrebird multi-licensed
  (BSD-2-Clause obfs4 core; **GPL-3.0 for compliance** per the IPtProxy
  5.9.0 POM). All full texts ship in the app under
  `assets/licenses/` (tor-bsd-3-clause, tor-upstream-composite-license,
  iptproxy-mit, webtunnel-mit, snowflake-bsd-3-clause,
  lyrebird-bsd-2-clause, lyrebird-gpl-3.0, and the shared gpl-3.0 text
  page) and are reachable from the Licenses page Tor entry, which also
  carries the corresponding-source pointer to the IPtProxy and
  Lyrebird repositories.
- **Credit (Licenses page + Tor About):** "Tor by The Tor Project;
  Android packaging tor-android by Guardian Project; pluggable
  transports via IPtProxy by Guardian Project (Lyrebird and Snowflake
  by The Tor Project's anti-censorship team; Lyrebird builds on
  obfs4proxy by Yawning Angel)".

## Not adopted in 2172

AWGBox (hoaxisr/amnezia-box) was skipped at pre-flight — nothing from
it ships, there is no AWGBox credit, and the WG Tunnel Licenses entry
is unchanged because the wgtunnel backend still ships.
