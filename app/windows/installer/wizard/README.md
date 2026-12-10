# Ember installer wizard — Phase 5 (build 2059), BUILD 2060 packaging + recovery

Route F: a Go + WebView2 front-end that renders the 4 approved
wizard pages and runs the proven Inno `firefox-vpn.iss` setup.exe
silently underneath. The host owns NO install logic — the `.iss`
does. What it owns: the page flow, the folder/shortcut choices,
real file progress from the build-time manifest, Cancel (graceful
Inno cancel first, forced kill only after a timeout — and then it
says so), the Finished gate (only on a real exit 0), and the
WebView2-missing recovery (Evergreen bootstrapper install + one
retry, then an explicit error — BUILD 2060 DELETED the v2059
silent fallback to the stock Inno wizard; see
webview2_setup_windows.go and the TestNoStockInnoFallback lock).

BUILD 2060 packaging: the PRIMARY Setup exe IS this wizard with
the Inno setup.exe embedded (build tag ember_embed_setup; the
payload lives only in the Package stage's staging copy, never in
the tree). The plain Install-Ralysnd-Ember.exe (zip bundle) drives
the setup exe beside it; the primary Setup exe extracts its
embedded payload to Temp first (free-disk check before the write,
payload removed on exit).

## Layout

- `main_windows.go` — page flow, the `ember` JS bridge, install
  orchestration, the progress loop, the cancel path, the embedded
  payload extraction, and the WebView2-missing error screen.
- `webview2_setup_windows.go` — the WebView2-missing recovery:
  Evergreen bootstrapper download + silent install behind a small
  native progress window, one retry of the view creation, distinct
  download/install/missing failure stages. The stock Inno wizard
  is NEVER launched from here or anywhere else.
- `host_windows.go` — the only Win32 surface: DPI awareness, the
  frameless window, drag, the native folder picker, the OS
  language, the previous-install lookup, setup.exe location, the
  graceful/forced setup shutdown.
- `manifest.go`, `progress.go`, `arc.go`, `lang.go` — portable
  logic (Linux-testable): manifest parsing, directory inspection,
  the MapViewTransform arc projection, language codes, dir
  validation, the exact Inno argv.
- `web/` — the 4 pages (embedded) + the baked assets. Each page
  carries a header comment listing what is verbatim from the
  approved samples and what was adapted, with the reason.
- `web/manifest.json` — the DEV placeholder (0.0.0-dev, 0 files).
  An unstamped wizard refuses to start an install. The real
  manifest is stamped by `scripts/build-windows.ps1` into a
  staging copy at build time — never into the tree.

## Build

`scripts/build-windows.ps1` (Package stage) copies this module to
a staging dir, stamps `web/manifest.json` (version + the file
count under the staged app — the same tree the `[Files]`
wildcard installs), then:

    GOOS=windows go build -trimpath -ldflags "-H=windowsgui" -o dist\Install-Ralysnd-Ember.exe .

The wizard exe also carries the shield icon embedded: the Package
stage copies `app/windows/installer/app_icon.ico` into the staging
copy as `ember-icon.ico` and runs `go-winres simply --arch amd64
--manifest none --icon ember-icon.ico --out rsrc.syso --no-suffix`
(go-winres v0.3.3 — a pre-installed binary is version-checked
with `go version -m` first and reinstalled when absent or not
v0.3.3) before `go build`,
which links the generated `rsrc.syso` automatically. `--manifest
none` is load-bearing: `simply` embeds a default manifest otherwise,
and a manifest declaring "system" DPI awareness would defeat the
wizard's own Per-Monitor V2 call — the wizard stays manifest-free
on purpose. No `.syso` ever enters the tree.

The exe is `windowsgui` (no console flash) and ships beside the
Inno setup exe in `dist\Ralysnd-Ember-<version>-Windows-Setup.zip`.

BUILD 2060 — the primary Setup exe: the Package stage builds a
SECOND wizard binary from a second staging copy with the Inno
setup exe embedded as `setup_payload.exe`
(`go build -tags ember_embed_setup`), named
`Ralysnd-Ember-<version>-Windows-Setup-x64.exe`. Three gates prove
it is the wizard, not the Inno binary: `go version -m` reports
the ember-wizard module, it is larger than the inner setup exe,
and its SHA-256 differs. The Inno setup exe is renamed
`-inner` at build time and ships only inside the zip; the CI
upload excludes it (windows.yml). The install-over smoke drives
the -inner exe directly (the wizard GUI cannot run headless).

Local checks (Linux):

    go test ./...
    GOOS=windows go vet ./...
    GOOS=windows go build -ldflags -H=windowsgui -o /tmp/Install-Ralysnd-Ember.exe .
    # tagged (payload) build, from a staging copy with a payload file:
    #   cp -r . /tmp/wiz-stage && cp <setup.exe> /tmp/wiz-stage/setup_payload.exe
    #   GOOS=windows go build -tags ember_embed_setup -o /tmp/Setup.exe /tmp/wiz-stage
    #   go version -m /tmp/Setup.exe   # must report ember-wizard

## Behaviour contract

- Desktop shortcut UNCHECKED by default, in the wizard and in the
  `.iss` (`[Tasks] desktopicon`, `Flags: unchecked` — a task
  without the flag defaults CHECKED). `/TASKS=desktopicon` is
  passed only when the box is checked; otherwise `/TASKS` is
  omitted entirely.
- BROWSE opens the real Windows folder picker (native dialog).
  Cancel leaves the path unchanged.
- Arc percent = real file progress: files present in the
  destination / manifest total. Status line = the newest file.
  Percent never decreases on screen. At 100% the status reads
  "Finishing installation…" while the TUN service installs.
  IN-PLACE UPGRADE: when the destination already held files at
  start (a previous install, or a partial one from a failed /
  cancelled run), no percent is shown at all — the page sweeps
  an indeterminate "Replacing files…" state, since the old tree
  would fake the percent (~100% from the first poll).
- Finished only on a real Inno exit 0. Exit 2/5 after a user
  Cancel closes silently; any other non-zero exit shows the
  failure state with the real exit code. A forced kill (Inno did
  not exit on WM_CLOSE within 45 s) shows the failure state and
  says the installation is partial.
- Cancel / x mid-install asks Inno to cancel itself first
  (WM_CLOSE, its own rollback, exit 5); the forced kill is only
  the 45 s fallback. After the install ends (Finished page, or
  the failure state) the x / CLOSE pill just closes the wizard —
  there is no live process left to cancel (F1: the old code drove
  the graceful-cancel path against the dead process and nothing
  closed). An OS-close mid-install (Alt+F4 / taskbar-close)
  gets the same graceful cancel first in the post-Run cleanup,
  then the forced kill; no message can be shown — the window is
  already gone — so the outcome is logged (F9).
- No launch path anywhere: no `[Run]` entry, no launch checkbox
  on Finished, no connect call. Nothing launches, nothing
  connects after install.
- The wizard writes a diagnostics log to
  `%TEMP%\ember-wizard-<pid>.log` (lifecycle + exit codes only;
  never uploaded, never a user-data record) and Inno writes its
  own `/LOG` to `%TEMP%\ember-setup-<pid>.log`.
- The WebView2 profile dir (`%TEMP%\ember-wizard-<pid>`) is
  removed best-effort when the wizard exits. What the wizard
  leaves behind after quit/reboot: nothing — no service, no
  firewall/WFP rule, no tunnel, no auto-start. The INSTALL it
  drives leaves exactly what the `.iss` leaves (per-machine app
  + demand-start `FirefoxVPNTun` service, Phase 4). The primary
  Setup exe additionally extracts its embedded Inno setup.exe to
  `%TEMP%\ember-setup-payload-<pid>.exe` at startup (after a free
  disk-space check: payload + 256 MB) and removes it best-effort
  on exit — including on the WebView2-missing error path — so no
  ~180 MB temp file lingers. A bootstrapper download leaves
  `%TEMP%\ember-webview2-bootstrapper-<pid>.exe` only if the
  wizard is killed mid-install; it is removed after the install
  attempt. The bootstrapper itself, when it runs, installs the
  Microsoft Edge WebView2 runtime machine-wide (Microsoft's own
  installer, its own UAC prompt) — the one thing this wizard ever
  installs besides the app, and only when the runtime is missing.

## UNTESTED on Linux (PC verification required)

- The wizard running on Windows; WebView2 rendering of the 4
  pages; a real install / upgrade / abort on a PC.
- The graceful Cancel path (`TMainForm` window class, WM_CLOSE
  behaviour in `/VERYSILENT`, exit code 5). UNTESTED whether
  `/VERYSILENT` even shows a `TMainForm` window — if it never
  does, every cancel (button, x, or OS-close) falls to the 45 s
  forced kill; PC verification must cover cancel-in-silent-mode.
- The OS-close graceful path (Alt+F4 / taskbar-close mid-install):
  the cleanup attempts WM_CLOSE before the kill, but no message
  can be shown after the window is gone.
- The `SetupArgs` no-inner-quotes form against Inno's real
  parser (safe under both Delphi ParamStr-style and
  CommandLineToArgvW-style parsing by construction — see
  `lang.go` — but never observed against a real setup.exe).
- Drag on the frameless window; DPI scaling at 125%/150%.
- The WebView2-missing recovery on a PC with no runtime: the
  bootstrapper download + silent install behind the native
  progress window, the one retry, the explicit error screen on
  failure (offline machine, declined UAC, still-missing runtime),
  and the native progress window itself at 125%/150%.
- The primary Setup exe on a PC: it IS the wizard (no stock Inno
  UI at any point), the embedded payload extracts and installs,
  the payload temp file is gone afterwards.
- Inno 6.7.4 compiling the edited `.iss` with the dark directives
  + art files; the bundle zip contents; `includetitlebar`
  rendering on Windows 11.

## Known limitations

- The small wizard image ships as a single 58×58 file. Inno
  scales a single file; the 6.7 small-image DPI table could not
  be verified, so the DPI list is for quality, not correctness.
- The uninstaller's back image (`WizardBackImageOpacity=150`)
  now carries an alpha channel (RGBA, pixels unchanged) — the
  7.1.1 history documents the no-alpha blend as broken since
  introduction — but whether pinned 6.7.4 applies the blend is
  still unverified: PC verification must confirm the back image
  blends instead of rendering fully opaque.
- The exe's embedded shield icon is proven only as far as Linux
  can prove it (go-winres round-trip: the 5 icon images survive
  the link byte-identical); Explorer/taskbar rendering on a PC
  is still to be confirmed.
