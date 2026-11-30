<p align="center">
  <img src="assets/banner.png" alt="Ralysnd Ember — multi-engine VPN client for Android and Windows">
</p>

<h1 align="center">Ralysnd Ember</h1>

<p align="center">
  <b>Many engines. One map. Your exit, lit.</b><br>
  A multi-engine VPN client for <b>Android</b> and <b>Windows</b> with a signature <b>Map Control</b> design —
  black glass panels over a living dotted world map, one ember-orange accent, a glowing arc to your exit.
  No Ember account. Your configs, your servers, your keys — stored on your device.
</p>

<p align="center">
  <a href="https://github.com/Mojdee12/ralysnd-ember/releases/latest"><img src="https://img.shields.io/github/v/release/Mojdee12/ralysnd-ember?label=latest%20release&color=f97316" alt="Latest release"></a>
  <a href="https://github.com/Mojdee12/ralysnd-ember/releases"><img src="https://img.shields.io/github/downloads/Mojdee12/ralysnd-ember/total?color=f97316" alt="Downloads"></a>
  <img src="https://img.shields.io/badge/platform-Android%20%7C%20Windows-f97316" alt="Platforms: Android and Windows">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Mojdee12/ralysnd-ember?color=f97316" alt="License: GPL-3.0"></a>
</p>

<p align="center">
  <a href="#download"><b>⬇ Download</b></a>
  &nbsp;·&nbsp; <a href="README.fa.md">🇮🇷 فارسی</a>
  &nbsp;·&nbsp; Android 2.2.0 (build 2158) &nbsp;·&nbsp; Windows 2.2.0 (build 2044)
</p>

---

## What is it?

Ralysnd Ember is not one VPN protocol — it is a **whole rack of engines in one app**, sharing one
design language and one home screen: a dotted world map that lights up with your home marker, the
exit pin, and a glowing arc while you are connected. Pick the engine that works on your network;
Ember keeps your configs, subscriptions and per-config traffic stats, can chain engines
(for example V2Ray over Psiphon), and can fall back across configs and engines automatically.
Exactly one tunnel is ever up: starting any engine cleanly stops the others first.

Ember's extras follow one house rule: **every added feature ships OFF by default**, and the
defaults you already know from v2rayNG — including its DNS — stay verbatim until you change them.

## Download

| Platform | Get it | Notes |
|---|---|---|
| **Android** | [**RalysndEmber2.apk**](https://github.com/Mojdee12/ralysnd-ember/releases/download/v2160/RalysndEmber2.apk) (build 2160) | Android 8.0+, arm64. The in-app updater follows the [latest release](https://github.com/Mojdee12/ralysnd-ember/releases/latest). |
| **Windows** | [**Ralysnd-Ember-2.2.0-Windows-Setup-x64.exe**](https://github.com/Mojdee12/ralysnd-ember/releases/download/v2048-windows/Ralysnd-Ember-2.2.0-Windows-Setup-x64.exe) (build 2048) | Windows 10/11 x64 installer — no extraction needed, just run it. Installs the app plus the Ember engine service. |

All releases: [github.com/Mojdee12/ralysnd-ember/releases](https://github.com/Mojdee12/ralysnd-ember/releases)

## Screenshots

### Android — the actual app (build 2150 screens)

<p align="center">
  <img src="assets/screenshots/home.png" width="270" alt="Home — Map Control over the dotted world map, engine chips, connect pill">
  <img src="assets/screenshots/v2ray-configs.png" width="270" alt="V2Ray configurations with per-config ping and speed-test results">
  <img src="assets/screenshots/subscriptions.png" width="270" alt="Subscriptions with traffic quota and expiry">
</p>
<p align="center">
  <img src="assets/screenshots/dpi-lab.png" width="270" alt="DPI Strategy Lab — per-config strategy discovery with honest verdicts">
  <img src="assets/screenshots/dns-presets.png" width="270" alt="DNS presets — global resolvers and Iran anti-sanctions resolvers">
</p>

### Windows — the actual packaged app (build 2044)

<p align="center">
  <img src="assets/screenshots-win/home-connected.png" width="620" alt="Windows — Map Control home, connected, engine dock">
</p>
<p align="center">
  <img src="assets/screenshots-win/v2ray.png" width="620" alt="Windows — V2Ray engine page with per-config traffic counters">
  <img src="assets/screenshots-win/settings.png" width="620" alt="Windows — full Settings; the engine section follows the selected engine">
</p>

## Engines

| Engine | What it is |
|---|---|
| **Mozilla** | Firefox IP Protection (Guardian) — Firefox Account sign-in, locations fetched live from Mozilla with real through-tunnel delay tests, multi-account quota failover, Guardian pass renewal through the live tunnel |
| **V2Ray** | Full Xray-core client: VLESS / VMess / Trojan / Shadowsocks / WireGuard / Hysteria2 / SOCKS5 / HTTP, REALITY (incl. `mldsa65Verify`), XHTTP, gRPC, WebSocket, HTTPUpgrade, mKCP, QUIC, ECH, uTLS fingerprints, fragment, mux, fakeDNS. On Android the TUN bridge is **hev-socks5-tunnel** (legacy tunlink kept as an option); on Windows a system TUN service owns the adapter |
| **Sidecar (sing-box / Mieru)** | TUIC, Hysteria2, AnyTLS, Snell, NaiveProxy and Mieru profiles connect through the bundled sing-box sidecar instead of being refused |
| **WireGuard** | WireGuard + AmneziaWG obfuscation (Jc/Jmin/Jmax, S1/S2, H1–H4, I1), per-peer handshake/traffic stats, profile MTU honoured, endpoint scanner |
| **OpenVPN** | .ovpn profiles (file, paste, or `ovpn://` links) with real LZO compression and an encrypted credential vault |
| **Lantern** | Lantern (Radiance): on Android with CDN-fronted server list, cached-list fallback and private-server import; on Windows the full-VPN Radiance daemon supervised by the Ember service |
| **Psiphon** | Psiphon in its own process: exit regions, transports, paired/fronted connection methods, bridge mode, custom CDN edges, per-network winner memory |
| **RegionHop** | Client for self-hosted RegionHop panels: locations with per-location delay, one-tap connect through per-location bridge relays, TLS-pinned panel connection |
| **WARP** | Cloudflare WARP — on Android via warp-plus (EmberWarp) as a local SOCKS tunnel with endpoint scanning; on Windows as a service-registered WireGuard profile running on the WG engine |
| **MASQUE (EmberWarp)** | Cloudflare MASQUE — on Android via the Aether core (WireGuard and MASQUE modes, multi-rung registration ladder, per-network memory, HTTP/3 ↔ HTTP/2 learning); on Windows via **usque** (Connect-IP) with Aether as fallback |
| **URnetwork** | A real engine, not just profiles: the URnetwork SDK runs in-process on Android and inside the Windows service — one-tap **Best Available** connect or a country pick across 90+ locations, with your own URnetwork account key kept in the encrypted vault. Managed SOCKS/WireGuard profiles from the same account are also supported |
| **Underlays & chains** | DNSTT (DNS tunnel) and wstunnel (WireGuard-over-WebSocket) underlays, V2Ray-over-underlay chaining, and a chain builder for named custom multi-hop chains |

## Feature matrix

| Capability | Android | Windows |
|---|:---:|:---:|
| Map Control UI (dotted world map, exit arc) | ✅ | ✅ |
| V2Ray / Xray · Mozilla · Lantern · Psiphon | ✅ | ✅ |
| OpenVPN · WireGuard / AmneziaWG | ✅ | ✅ |
| WARP · MASQUE (EmberWarp) | ✅ | ✅ |
| URnetwork engine + managed profiles | ✅ | ✅ |
| RegionHop client | ✅ | ✅ |
| sing-box sidecar protocols (TUIC, AnyTLS, Snell, NaiveProxy, Mieru…) | ✅ | ✅ |
| Subscriptions (auto-update, quota & expiry) | ✅ | ✅ |
| Per-config traffic stats (persisted) | ✅ | ✅ |
| Real delay test, speed test, per-config diagnostics | ✅ | ✅ |
| QR import | ✅ scan + image | ✅ image / paste |
| App lock | ✅ | ✅ |
| Kill switch | ✅ | ✅ (Xray + EmberWarp) |
| DPI Strategy Lab | ✅ | — |
| Per-app routing | ✅ | — (no Windows equivalent) |
| UI languages | 15 | English |

## Features

*(default OFF)* marks toggles that ship off — Ember's extras never change v2rayNG-parity defaults behind your back.

### Connection & verification
- **Honest "Connected"** — a session is adopted when its core is up; a background exit lookup through the tunnel then stamps it **verified**, and if the trace never lands the connection stands labelled **"exit unverified"** (persisted across restarts) instead of being torn down
- **Connected-but-blocked alert** — if the tunnel is up but no traffic is getting through, the journal says so plainly instead of leaving a silent "connected" (on by default; toggle in V2Ray settings)
- **Real delay test & Test All** — measured proxied requests through throwaway cores (not bare TCP ping), bulk runs with adjustable parallelism and timeout
- **Per-config diagnostics** — every V2Ray config carries its own measured ping, a full speed test, and a per-DNS ping run *through that config*, persisted on its row; ping colour follows health everywhere
- **Ping sweep & auto-quarantine** — one sweep pings *every* config; configs that stay dead are disabled and quarantined — restorable, never hard-deleted
- **Sandbox config test** — dry-run a config before trusting it, without touching the live tunnel
- **Exit IP / endpoint display, leak test, filtering probe, service reachability checks** (Google, YouTube, Instagram, Telegram, X)
- **Emergency connect & quick presets** — one tap walks the engines until one proves a working connection
- **Endpoint scanners** — WireGuard endpoint scanner and Cloudflare clean-IP scanner; scanned endpoints can be pinned
- **Fallback groups, cross-engine fallback chain, auto-reconnect, stall watchdog** *(all default OFF)*
- **Scheduled config health tests, auto-connect triggers** (reboot / untrusted Wi-Fi / network change) *(default OFF)*
- **Session data budget** and a **tunnel MTU setting** (1280–1500) for every engine

### Subscriptions & config management
- **Subscriptions with auto-update** (adjustable interval, on-launch refresh), traffic quota and expiry from provider headers, per-subscription custom headers and TLS certificate pinning
- **Built-in starter subscriptions** ship with the app, so a fresh install has something to test immediately
- **Import everywhere** — paste, clipboard, file, QR; share links for every supported protocol, raw JSON, and Clash YAML conversion
- **Share back out** as share link or QR; **full profile editor** for every field
- **Search, protocol filter, sort** (incl. by country and measured delay); **fastest prune** keeps a subscription's fastest N
- **Per-config traffic accounting** — persisted per config, shown on the row, resettable per config

### Routing & DNS
- **V2Ray routing presets + your own custom rules**, **per-app proxy / bypass list** (Android)
- **Remote DNS over DoH** — the default is v2rayNG's own Cloudflare DoH value, verbatim; **DoQ, DNS-over-TCP and DNSCrypt** transports also available
- **DNS preset catalogue** — one tap fills the remote DNS field: global resolvers (Cloudflare, Google, Quad9, AdGuard, Control D) plus Iran anti-sanctions resolvers (Shecan, Electro, 403.online, RadarGame, Begzar), each probeable before you commit
- **fakeDNS** *(default OFF)*, per-protocol **sniffing controls** (HTTP / TLS / QUIC), **Block QUIC** *(default OFF)*, IPv6 route and domain strategy at v2rayNG parity, **Mux** *(default OFF)*

### DPI Lab & anti-filter (Android)
- **DPI Strategy Lab** *(master toggle default OFF)* — discovers which traffic-shaping strategy defeats your network's DPI for a chosen config, with real requests on your network
- **Full-sweep discovery with honest verdicts** — works / answers-then-freezes / answered-but-unconfirmed / blocked; a strategy that freezes is never called a winner
- **13 built-in strategies** — TLS fragment, fingerprint + cipher shaping, ClientHello split, Zapret desync shapes, mixed-case SNI, ECH, TCP noise and more
- **Per-network memory + manual pick**, and a **ByeDPI desync hop** for ordinary V2Ray connections *(default OFF)*

### Privacy & security
- **No Ember account, no telemetry** — the app talks to the servers *you* configure (some engines use their own providers' accounts: a Firefox Account for Mozilla, your URnetwork key for URnetwork)
- **Encrypted secret vault** — engine credentials and API keys live in the platform vault (Android Keystore / Windows DPAPI-backed storage), not in plain settings
- **Kill switch** — blocks traffic while the tunnel is down, including during reconnect waits
- **App lock (PIN)** with biometric unlock on top (Android); failed attempts hit a lockout cooldown
- **Not-secure badge** — configs with weak or missing transport security are labelled, never silently trusted
- **Daily problem report** *(default OFF)* — a 7-day on-device log of connection problems (names and event types only — never credentials or configs) that you share out yourself; nothing leaves the device on its own

### Interface & platform
- **Map Control home** — black glass over a living dotted world map, home marker, exit pin, glowing arc; one ember-orange accent
- **15 UI languages** on Android — Persian and Arabic render right-to-left
- **In-app updater** — checks this repo's Releases, verifies the downloaded release's digest before installing
- **Backup & restore** — one file, transactional; covers configs, subscriptions and settings
- **Quick Settings tile**, **LAN proxy sharing** *(default OFF)*, **launcher shortcuts** (Android)

## Build from source

- **Android** (this branch, `main`): Flutter app in `app/`, Go core in `core/` (gomobile-bound).
  ```sh
  cd app && flutter build apk --release
  ```
  Release builds are produced by the `ember-android` GitHub Actions workflow.
- **Windows**: Electron shell + Go system service, developed on the `parity-220` branch and built by the
  `ember-windows` workflow. The installer registers the `RalysndEmberService` system service.

## Project structure

```
app/        Flutter application (Android UI + engine glue)
core/       Go core (Mozilla/Guardian lineage) bound via gomobile
assets/     README media (banner, screenshots)
images/     App artwork
scripts/    Build & packaging helpers
docs/       Design and engineering notes
```

## Honest notes

- Ember is under **active development**. New features always arrive behind an OFF-by-default
  toggle, and a build is only called ready after it passes the project's release gates —
  real-device and real-PC verdicts are what count, not CI alone.
- Some engines need **your own accounts**: Mozilla needs a Firefox Account, URnetwork needs
  your URnetwork key, Lantern private servers are bring-your-own.
- A Windows fix build (2045) is in progress; it will appear in Releases when it ships —
  this page only advertises shipped builds.

## License

GPL-3.0 — see [LICENSE](LICENSE). Ember builds on many open-source projects (Xray-core,
sing-box, Radiance/Lantern, Psiphon, AmneziaWG, usque, the URnetwork SDK and others);
their licenses and attributions travel with the app.
