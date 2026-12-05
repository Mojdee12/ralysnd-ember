# Tor engine — provenance (build 2172)

Pinned artifacts (pre-flight verified in `~/workspace/ember-app/pf2172/tor/RESULT.md`):

| Artifact | Version | Original size | Original sha256 |
|---|---|---|---|
| tor-android (Guardian Project) | 0.4.9.18.1 (tor 0.4.9.18, OpenSSL 3.5.10, libevent 2.1.13) | 14,510,763 B | `85083f2e4dcffdda46849b10cda81cbfaf7e484fb0fad3c23b91ee5f7c9ab061` |
| IPtProxy | 5.9.0 (Lyrebird 0.10.0, Snowflake 2.15.4, WebTunnel 0.0.7) | 28,753,260 B | `cf2e33983d80f3d731c1257540f9ca4a70b841781ac41adc6cbf500f2362c1a3` |

## Trimmed local AARs (in `src2/app/android/app/libs/`)

Rebuilt by `tools/repack_tor_aars.py` (run it to reproduce; zip entry
timestamps make the container bytes differ run to run — the entry
contents are byte-stable).

| Shipped file | Size | sha256 (this run) |
|---|---|---|
| `tor-android.aar` | 9,091,885 B | `3513d596edaf9e5323869d378e4a6fc248b40eeb8cc4d8cbbaf1b026cc0e9700` |
| `iptproxy.aar` | 17,642,966 B | `5f4e123ea84febee255a3897c0675c0661b829f1be5c4cde9fe8cff7071c8d13` |

### Trim rationale (plan §3.6)

- **jni/x86_64 dropped from BOTH AARs** (libtor.so 8,360,448 B;
  libgojni.so 28,373,792 B): today's x86_64 splits carry no non-Xray
  engine; the Tor start path fails honestly there ("core is missing"
  class) instead of shipping 36.7 MB that cannot be the owner's device.
- **res/raw/geoip6 dropped from tor-android** (16,784,893 B): plan
  §3.6 / Tor Browser precedent. The generated torrc carries a
  `GeoIPFile` line only, never `GeoIPv6File`. `res/raw/geoip`
  (9,955,331 B) is KEPT.
- Kept ABIs: arm64-v8a + armeabi-v7a (libtor.so 7,508,592 / 6,747,876 B;
  libtgjni.so 25,461,088 / 24,762,676 B).

### IPtProxy shade (go -> tg) — the duplicate-class resolution

Inspection (javap/unzip of the exact AARs) found the real conflict the
plan anticipated, and it is NOT AndroidX (neither AAR bundles any
AndroidX class — tor-android's classes.jar is only
`org.torproject.jni.*` + bundled jtorctl `net.freehaven.tor.control.*`;
IPtProxy's is only `IPtProxy.*` + the gomobile runtime):

- IPtProxy bundles the gomobile runtime package **`go`** (`go/Seq`,
  `go/Universe`, `go/error`) and a native library named
  **libgojni.so** — the identical package and library name as the
  Mozilla core AAR (`libs/core.aar`, `go/*` + its own libgojni.so).
  Unshaded, the build fails with duplicate classes and a duplicate
  jniLibs entry, and at runtime the two Go runtimes' `Java_go_*`
  exports clash (IPtProxy's own README states two gomobile frameworks
  cannot coexist for exactly this reason).
- Fix = the tree's proven shading (URnetwork build 2156, Psiphon
  build 2008): package `go` -> `tg`, library `gojni` -> `tgjni`
  (both same-length). Class constant pools rewritten (indices never
  move), `jni/<abi>/libgojni.so` renamed `libtgjni.so`, the 6
  `Java_go_Seq/Java_go_Universe` dynamic exports renamed
  `Java_tg_*`, FindClass strings patched, and `.gnu.hash` rebuilt
  with a faithful lookup simulation proving every defined named
  symbol resolves (310 arm64 / 307 v7a symbols; the natural bucket
  layout left symbols unreachable, so the proven nbuckets=1 fallback
  layout is used, as in fix_shade_so.py). IPtProxy's own
  `Java_IPtProxy_*` exports are untouched.
- tor-android needed no shade: no `go/*`, no AndroidX, its manifest
  only declares `org.torproject.jni.TorService` (Ember subclasses it
  as TorHostService in the `:tor` process and never starts the
  AAR's own declaration directly).

### Licences

Per pf2172/tor/RESULT.md §2: Tor + tor-android BSD-3-Clause;
IPtProxy MIT; Lyrebird multi-licensed (BSD-2 core + GPL-3.0 aggregate
per the artifact's own POM); Snowflake BSD-3-Clause; WebTunnel MIT.
Full texts staged at `~/workspace/ember-app/pf2172/tor/licenses/`.
Credit line (RESULT.md §3, verbatim): "Tor by The Tor Project;
Android packaging tor-android by Guardian Project; pluggable
transports via IPtProxy by Guardian Project (Lyrebird and Snowflake
by The Tor Project's anti-censorship team; Lyrebird builds on
obfs4proxy by Yawning Angel)".
