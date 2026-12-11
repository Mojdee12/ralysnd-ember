# Mozilla routing lists, bundled (build 2183)

The Mozilla core's routing (`core/internal/routing`) reads
`geosite.dat` and `geoip.dat` — plus `iran.dat` for the default Iran
preset's `ext:iran.dat:ir` rule — out of the core data folder's
`routing/` directory (`files/core/routing/` on Android). The core
otherwise downloads them on first run, from the URLs pinned in the
core itself, but that download fails on networks where the list hosts
are unreachable — the owner's phone journal (2026-12-11) shows the
lists never arriving and routing never activating. These bundled
copies seed the folder at core start (see
`CoreService.seedRoutingLists`), so routing works after install
without any download; the core's own update loop still refreshes
them on its schedule afterwards, and a failed refresh keeps the
seeded copies.

These are NOT the Xray geo files in `assets/geo/`: those are the
v2fly lists, whose `geosite.dat` has no `ir` tag, so the core's
router refuses them (`geosite.dat has no tag "ir"`). The files here
are the lists the core's own defaults name.

## Sources (the URLs pinned in the core tree)

- `geosite.dat`, `geoip.dat`:
  `https://raw.githubusercontent.com/Chocolate4U/Iran-v2ray-rules/release/geosite.dat`
  and `.../release/geoip.dat` — the core's
  `routing.DefaultGeoSiteURL` / `DefaultGeoIPURL`
  (`core/internal/routing/update.go`).
- `iran.dat`:
  `https://github.com/bootmortis/iran-hosted-domains/releases/latest/download/iran.dat`
  — the core's `routing.IranFileURL`
  (`core/internal/routing/region.go`).

## This copy

Fetched 2026-12-11. Verify before replacing: each file must parse
as a v2ray geo list and hold the tags the default Iran preset needs
(`geosite:ir`, `ext:iran.dat:ir`, `geoip:ir`, `geoip:private`); the
core's `routing` package test `TestBundledMozillaGeoLists` checks
exactly that against these files.

| file | bytes | SHA-256 |
| --- | --- | --- |
| geosite.dat | 8391762 | 517bbd0f9136bc3a6dbccab3292cf6b92e00e1e38c594f8eb7b86864615ba65c |
| geoip.dat | 16652205 | c0d28739b9d8f3dc17ed38d340b075e40d586afe20c89638fa652f14d116afe5 |
| iran.dat | 3544781 | bfc270531c9a7ab159fbe4536c23fbeb073454b2cba9c687b34bd81f646e98d4 |

Licence: the lists are the upstreams' data files, used as data;
Chocolate4U/Iran-v2ray-rules and bootmortis/iran-hosted-domains
carry their own licences — see their repositories.
