//go:build windows

package main

import (
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	webview2 "github.com/jchv/go-webview2"
)

// Route F host: renders the 4 approved pages (web/, embedded) in a
// frameless 800x560 WebView2 window and runs the proven Inno setup.exe
// silently underneath. The host owns NO install logic — the .iss does.
// What it owns: the page flow, the folder/shortcut choices, real file
// progress from the build-time manifest, Cancel (graceful Inno cancel
// first, forced kill only after a timeout — and then it says so),
// the Finished gate (only on a real exit 0), and the WebView2-missing
// recovery (Evergreen bootstrapper install + retry, then an explicit
// error — the stock Inno wizard is NEVER shown; see
// webview2_setup_windows.go and the TestNoStockInnoFallback lock).
// The setup.exe it drives is either embedded in this binary (the
// primary Setup exe, build tag ember_embed_setup — see
// payload_embed.go), the --setup override, or the setup exe beside
// the wizard exe (the zip bundle).

const (
	winWidth  = 800
	winHeight = 560
	// How long the graceful Inno cancel (WM_CLOSE to its main window,
	// which runs Inno's own rollback) gets before the host falls back
	// to TerminateProcess — and says so on the failure state. 45 s,
	// not 15: rolling back a ~178 MB install (thousands of files)
	// takes longer than a small one, and a forced kill skips the
	// rollback entirely.
	gracefulCloseTimeout = 45 * time.Second
	progressPoll         = 150 * time.Millisecond
	// BUILD 2061 — page-ready watchdog: how long a shown page gets
	// to call back window.ember('ready', page) before the wizard
	// shows an explicit error instead of sitting white forever
	// (the v2060 failure mode). 10 s because a page is a local
	// file: navigation + inline script normally completes in well
	// under a second, and 10 s still covers a cold WebView2 start,
	// a slow disk, or an AV scan on first run — while failing fast
	// enough that no user is left staring at a white window.
	pageReadyTimeout = 10 * time.Second
)

//go:embed web/welcome.html
var pageWelcome []byte

//go:embed web/folder.html
var pageFolder []byte

//go:embed web/installing.html
var pageInstalling []byte

//go:embed web/finished.html
var pageFinished []byte

//go:embed web/map_backdrop_home.png
var assetMap []byte

//go:embed web/ember-icon-shield-transparent-2026-12-09.png
var assetShield []byte

//go:embed web/ember-icon-shield-16.png
var assetIcon16 []byte

// procHandle lives in proc.go (portable): the single waiter for the
// setup.exe process, with the done-state branch requestCancel
// depends on.
func newCmd(name string, args ...string) *exec.Cmd { return exec.Command(name, args...) }

type wizard struct {
	wv       webview2.WebView
	hwnd     uintptr
	manifest Manifest
	setupExe string
	lang     string
	dir      string
	shortcut bool
	page     string
	dataDir  string

	mu         sync.Mutex
	proc       *procHandle
	installing bool
	baseline   int // files already in the destination when the install started (> 0 = in-place upgrade: progress is indeterminate, never a percent)
	cancelling bool
	cancelReq  bool
	forcedKill bool
	closed     bool // terminate() was called; startInstall must not start setup after this
	maxPct     int

	mapURI    string
	shieldURI string
	iconURI   string

	// BUILD 2061 — file:// page delivery (see showPage): the
	// per-process temp dir holding the rendered page files, removed
	// in main() after the message loop ends.
	pageDir string
	// BUILD 2061 — ready watchdog state: the timer armed by
	// showPage and cancelled by the page's ready callback.
	// readySeen is set by the ready callback under the same mutex
	// the timeout handler reads, so a ready that lands in the same
	// instant as the timeout cannot be misreported as a failure.
	// readyEpoch (BUILD 2061 GATE, H1) is the re-arm generation:
	// a timer whose callback is already running and blocked on
	// readyMu must not act after a re-arm — the callback
	// captures its epoch and returns unless it is still current.
	readyMu    sync.Mutex
	readyTimer *time.Timer
	readySeen  bool
	readyEpoch uint64
}

func (wz *wizard) logf(format string, args ...any) {
	log.Printf(format, args...)
}

// showPage renders a page and navigates to it.
//
// BUILD 2061 (v2060 white-wizard fix): pages are delivered as
// file:// URLs, NEVER via SetHtml/NavigateToString.
// ICoreWebView2::NavigateToString refuses HTML over 2 MB and the
// pinned go-webview2 discards the E_INVALIDARG HRESULT, so the old
// path failed silently and the window stayed white forever — every
// rendered page is ~2.87 MB (the map PNG alone is 2,804,812 B as
// base64). ICoreWebView2::Navigate has no such limit, so the page
// is written to a per-process temp file and navigated to by URL.
// No recompression, no visual change: the file holds the exact
// rendered bytes the old path tried to pass as a string.
// The temp dir is removed in main() after the message loop ends.
//
// showPage also arms the ready watchdog (pageReadyTimeout): if the
// page's JS never calls back window.ember('ready', page) — a page
// that never loads, a broken bridge, a hung WebView2 — the
// watchdog shows an explicit error naming the page and the
// timeout instead of leaving a white window.
func (wz *wizard) showPage(name string, html []byte) {
	wz.page = name
	rendered := wz.renderPage(html)
	wz.armReadyWatchdog(name)
	if wz.pageDir == "" {
		wz.pageDir = filepath.Join(os.TempDir(), fmt.Sprintf("ember-wizard-pages-%d", os.Getpid()))
	}
	path, err := writePageFile(wz.pageDir, name, rendered)
	if err != nil {
		// The page cannot even be staged: say so explicitly and
		// close, never sit on a white window pretending to load.
		wz.disarmReadyWatchdog()
		wz.logf("page %s: cannot write page file: %v", name, err)
		msgBox(fmt.Sprintf("The installer wizard could not show the %s page (it could not write its page file: %v). Run Setup again.", name, err), "Ralysnd Ember Setup")
		wz.terminate()
		return
	}
	wz.wv.Navigate(pageFileURL(path))
}

// armReadyWatchdog (re)arms the ready watchdog for page: a timer
// that fires onPageReadyTimeout unless the page's ready callback
// disarms it first. The previous page's timer, if any, is stopped:
// only the current page is ever watched.
// BUILD 2061 (GATE, H1): the arm bumps readyEpoch and the timer
// closure captures it. Stop() cannot recall a callback that is
// already running (blocked on readyMu while showPage re-arms),
// so the epoch — not the pointer — is what makes a stale
// callback a no-op; onPageReadyTimeout returns unless its epoch
// is still current, and never nils a timer that is not its own.
func (wz *wizard) armReadyWatchdog(page string) {
	wz.readyMu.Lock()
	defer wz.readyMu.Unlock()
	if wz.readyTimer != nil {
		wz.readyTimer.Stop()
	}
	wz.readySeen = false
	wz.readyEpoch++
	epoch := wz.readyEpoch
	wz.readyTimer = time.AfterFunc(pageReadyTimeout, func() { wz.onPageReadyTimeout(page, epoch) })
}

// disarmReadyWatchdog cancels the armed watchdog: the current page
// reported ready, so there is nothing to watch for.
func (wz *wizard) disarmReadyWatchdog() {
	wz.readyMu.Lock()
	defer wz.readyMu.Unlock()
	if wz.readyTimer != nil {
		wz.readyTimer.Stop()
		wz.readyTimer = nil
	}
}

// onPageReadyTimeout is the watchdog firing: the page did not call
// back within pageReadyTimeout. It shows an explicit native error
// naming the page and the timeout — never a bare "failed", never a
// white window — and then closes the wizard. A white wizard that
// pretends to load is worse than a wizard that says it cannot run.
// Terminate is safe to call from this background goroutine (the
// go-webview2 WebView interface documents it so).
func (wz *wizard) onPageReadyTimeout(page string, epoch uint64) {
	wz.readyMu.Lock()
	if epoch != wz.readyEpoch {
		// Stale timer: showPage re-armed the watchdog after
		// this timer fired — the current page has its own
		// timer now. Do nothing, and never nil a timer
		// pointer that is not this callback's own (H1).
		wz.readyMu.Unlock()
		return
	}
	seen := wz.readySeen
	wz.readyTimer = nil
	wz.readyMu.Unlock()
	if seen {
		// The ready callback landed in the same instant as the
		// timer: the page did load — do not report a failure.
		return
	}
	wz.logf("page %s: no ready callback within %s — showing an explicit error instead of a white window", page, pageReadyTimeout)
	msgBox(fmt.Sprintf("The installer wizard could not show the %s page within %s. The page did not load — run Setup again. If the problem continues, install \"Microsoft Edge WebView2 Runtime\" from Microsoft and run Setup again.", page, pageReadyTimeout), "Ralysnd Ember Setup")
	wz.terminate()
}

func (wz *wizard) renderPage(html []byte) string {
	s := string(html)
	s = strings.ReplaceAll(s, "__MAP_URI__", wz.mapURI)
	s = strings.ReplaceAll(s, "__SHIELD_URI__", wz.shieldURI)
	s = strings.ReplaceAll(s, "__ICON16_URI__", wz.iconURI)
	s = strings.ReplaceAll(s, "__EMBER_VERSION__", wz.manifest.Version)
	return s
}

func dataURI(png []byte) string {
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)
}

func (wz *wizard) eval(js string) {
	wz.wv.Dispatch(func() { wz.wv.Eval(js) })
}

func jsString(v string) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// call is the single JS->Go bridge (window.ember). It runs on the
// WebView2 UI thread; long work (process waits, polling) always
// happens in goroutines, never here.
func (wz *wizard) call(args ...string) (string, error) {
	if len(args) == 0 {
		return "", fmt.Errorf("ember: empty call")
	}
	switch args[0] {
	case "ready":
		page := ""
		if len(args) > 1 {
			page = args[1]
		}
		// BUILD 2061 (GATE, L2): ignore a ready from a page
		// that is not current — a late ready from a previous
		// page must not cancel the current page's watchdog
		// (and must not re-run its side effects: the folder
		// setState eval, the installing startInstall).
		if page != wz.page {
			wz.logf("ignoring stale ready: %s (current page %s)", page, wz.page)
			return "", nil
		}
		// BUILD 2061: the page loaded and its script ran — cancel
		// the ready watchdog before doing anything else. The
		// readySeen flag (same mutex the timeout handler reads)
		// covers a ready landing in the same instant as the timer.
		wz.readyMu.Lock()
		wz.readySeen = true
		wz.readyMu.Unlock()
		wz.disarmReadyWatchdog()
		wz.logf("page ready: %s", page)
		switch page {
		case "folder":
			wz.eval("window.__ember && window.__ember.setState(" +
				jsString(wz.dir) + "," + fmt.Sprint(wz.shortcut) + ")")
		case "installing":
			go wz.startInstall()
		}
		return "", nil
	case "next":
		switch wz.page {
		case "welcome":
			wz.showPage("folder", pageFolder)
		case "folder":
			if err := ValidateDir(wz.dir); err != nil {
				wz.eval("window.__ember && window.__ember.setError(" + jsString(err.Error()) + ")")
				return "", nil
			}
			if !wz.manifest.Installable() {
				wz.eval("window.__ember && window.__ember.setError(" +
					jsString("This wizard build has no install manifest — rebuild it with scripts/build-windows.ps1.") + ")")
				return "", nil
			}
			wz.showPage("installing", pageInstalling)
		}
		return "", nil
	case "back":
		if wz.page == "folder" {
			wz.showPage("welcome", pageWelcome)
		}
		return "", nil
	case "browse":
		picked, err := pickFolder(wz.hwnd, wz.dir)
		if err != nil {
			return "", err
		}
		if picked != "" {
			wz.dir = picked
			wz.logf("folder picked: %s", picked)
		}
		return picked, nil
	case "toggleShortcut":
		wz.shortcut = len(args) > 1 && args[1] == "true"
		return "", nil
	case "drag":
		beginDrag(wz.hwnd)
		return "", nil
	case "cancel", "close":
		wz.requestCancel()
		return "", nil
	case "finish":
		wz.terminate()
		return "", nil
	}
	return "", fmt.Errorf("ember: unknown action %q", args[0])
}

// requestCancel: with no live setup process there is nothing to
// cancel — just close (this also covers a failed startInstall: the
// failure state stays closable). The same holds for a process that
// ALREADY exited (F1): after exit 0 (Finished page) or a non-zero
// exit (failure state) the X / CLOSE pill must close the wizard,
// not drive the graceful-cancel path against a dead process —
// closeSetupGracefully would find no TMainForm and Kill() on a
// dead process is a no-op, leaving the window unclosable except by
// FINISH / Alt+F4. During an install it asks Inno to cancel itself
// (graceful, rollback, exit 5); only if Inno does not exit in time
// is the process killed — and then the failure state says so
// instead of closing silently.
func (wz *wizard) requestCancel() {
	wz.mu.Lock()
	proc := wz.proc
	if proc == nil {
		wz.mu.Unlock()
		wz.terminate()
		return
	}
	if proc.exited() {
		wz.mu.Unlock()
		wz.terminate()
		return
	}
	if wz.cancelling {
		wz.mu.Unlock()
		return
	}
	wz.cancelling = true
	wz.cancelReq = true
	wz.mu.Unlock()
	wz.eval("document.getElementById('statusLine') && " +
		"(document.getElementById('statusLine').textContent='Cancelling\u2026')")
	go func() {
		if closeSetupGracefully(proc) {
			wz.logf("cancel: Inno exited on its own (graceful cancel)")
			return // the progress loop sees the exit and closes
		}
		// N3 (Phase 5 scan fix, round 2): re-check — setup may
		// have exited on its own (non-zero) in the window
		// between the exited() check above and this point. A
		// dead process must NOT be labelled a forced kill: the
		// progress loop would report "partial install" instead
		// of the real exit code. Only a process still alive
		// here is killed; a self-exited one is left for the
		// progress loop, which reports the real code (or closes
		// on Inno's own 2/5).
		if proc.exited() {
			wz.logf("cancel: setup exited on its own while cancelling (no forced kill)")
			return
		}
		wz.mu.Lock()
		wz.forcedKill = true
		wz.mu.Unlock()
		if proc.cmd.Process != nil {
			_ = proc.cmd.Process.Kill()
		}
		wz.logf("cancel: Inno did not exit on WM_CLOSE — forced kill")
	}()
}

func (wz *wizard) terminate() {
	// Idempotent (model review, 2026-12-10): X / CLOSE / FINISH can
	// race each other on the Finished / failure pages, and a second
	// Terminate() must be a no-op, never a second quit post. The
	// closed flag is also what startInstall reads, so the first
	// call is the only one that arms it.
	wz.mu.Lock()
	if wz.closed {
		wz.mu.Unlock()
		return
	}
	wz.closed = true
	wz.mu.Unlock()
	wz.wv.Terminate()
}

func (wz *wizard) startInstall() {
	wz.mu.Lock()
	if wz.installing || wz.closed {
		wz.mu.Unlock()
		return
	}
	wz.installing = true
	wz.mu.Unlock()

	lang := wz.lang
	dir := wz.dir
	shortcut := wz.shortcut
	logPath := filepath.Join(os.TempDir(), fmt.Sprintf("ember-setup-%d.log", os.Getpid()))
	args := SetupArgs(lang, dir, shortcut, logPath)
	wz.logf("install start: %s %v", wz.setupExe, args)
	// F2: snapshot the destination BEFORE setup.exe starts. On a
	// same-folder in-place upgrade the previous install's files are
	// still there (nothing empties {app} — the .iss only DelTrees
	// the old per-user tree, staging trees, and uninstall data), so
	// a file-count percent would read ~100% from the first poll
	// while Inno is still replacing files. baseline > 0 makes the
	// progress loop show the indeterminate "Replacing files…"
	// state instead (ProgressDisplay). A missing destination is
	// baseline 0, never an error: a fresh install has no files yet.
	baseline := 0
	if b, _, _, err := InspectDir(dir); err == nil {
		baseline = b
	}
	wz.mu.Lock()
	wz.baseline = baseline
	wz.mu.Unlock()
	wz.logf("install baseline: %d files already in %s", baseline, dir)
	cmd := newCmd(wz.setupExe, args...)
	if err := cmd.Start(); err != nil {
		wz.failInstall(fmt.Sprintf("Setup could not be started: %v. Run the setup file directly to see the error.", err))
		return
	}
	ph := newProcHandle(cmd)
	wz.mu.Lock()
	wz.proc = ph
	closed := wz.closed
	wz.mu.Unlock()
	if closed {
		// The wizard was closed while setup.exe was starting: never
		// leave a silent install running orphaned behind it.
		_ = cmd.Process.Kill()
		_, _ = ph.result(5 * time.Second)
		return
	}
	go wz.progressLoop(ph)
}

// progressLoop is the only reader of real progress: every poll it
// counts the files in the destination against the manifest total and
// takes the newest file for the status line — except on an in-place
// upgrade (baseline > 0, snapshotted in startInstall), where the
// old tree would fake the percent and the page shows the
// indeterminate "Replacing files…" state instead (ProgressDisplay).
// It owns the install outcome: exit 0 -> Finished; a requested
// cancel (exit 2/5, Inno's own cancel codes) -> close; a forced kill
// -> the failure state says the install is partial; anything else ->
// the failure state with the real exit code.
func (wz *wizard) progressLoop(ph *procHandle) {
	ticker := time.NewTicker(progressPoll)
	defer ticker.Stop()
	for {
		select {
		case <-ph.done:
			wz.mu.Lock()
			code := ph.code
			cancelReq := wz.cancelReq
			forced := wz.forcedKill
			wz.mu.Unlock()
			switch {
			case code == 0:
				wz.logf("install done: exit 0")
				wz.wv.Dispatch(func() { wz.showPage("finished", pageFinished) })
			case forced:
				wz.failInstall("Setup was stopped before it could clean up by itself. " +
					"The installation is partial — run Setup again; it repairs a partial installation.")
			case cancelReq && (code == 2 || code == 5):
				wz.logf("install cancelled by the user (Inno exit %d)", code)
				wz.terminate()
			default:
				wz.failInstall(fmt.Sprintf("Setup did not finish (exit code %d). "+
					"Run Setup again; the setup log is in your Temp folder (ember-setup-%d.log).",
					code, os.Getpid()))
			}
			return
		case <-ticker.C:
			wz.mu.Lock()
			baseline := wz.baseline
			wz.mu.Unlock()
			count, newest, _, err := InspectDir(wz.dir)
			if err != nil {
				// The destination does not exist yet (Inno is still
				// in PrepareToInstall) — not an error, just 0%.
				if !os.IsNotExist(err) {
					wz.logf("progress inspect error: %v", err)
				}
				continue
			}
			if _, indeterminate := ProgressDisplay(baseline, count, wz.manifest.TotalFiles); indeterminate {
				// In-place upgrade: no percent is shown at all —
				// the page sweeps an indeterminate arc and names
				// the newest file. A percent here would be fake
				// (the old tree counts toward the total).
				wz.eval("window.__ember && window.__ember.setIndeterminate(" + jsString(newest) + ")")
				continue
			}
			pct := ProgressPercent(count, wz.manifest.TotalFiles)
			if pct < 0 {
				continue
			}
			wz.mu.Lock()
			if pct < wz.maxPct {
				pct = wz.maxPct
			} else {
				wz.maxPct = pct
			}
			wz.mu.Unlock()
			file := newest
			if pct >= 100 {
				// Files are all in; the TUN service install runs
				// now. The page reads an empty file as
				// "Finishing installation…".
				file = ""
			}
			wz.eval("window.__ember && window.__ember.setProgress(" +
				fmt.Sprint(pct) + "," + jsString(file) + ")")
		}
	}
}

func (wz *wizard) failInstall(reason string) {
	wz.logf("install failed: %s", reason)
	wz.eval("window.__ember && window.__ember.setFailed(" + jsString(reason) + ")")
}

func main() {
	setupOverride := ""
	for i, a := range os.Args[1:] {
		if a == "--setup" && i+1 < len(os.Args[1:]) {
			setupOverride = os.Args[1:][i+1]
		}
	}

	// Diagnostics log (local Temp file only, lifecycle + exit codes;
	// never a user-data record, never uploaded anywhere).
	logPath := filepath.Join(os.TempDir(), fmt.Sprintf("ember-wizard-%d.log", os.Getpid()))
	lf, _ := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if lf != nil {
		// No defer: main ends in os.Exit, which never runs defers.
		// The log package writes unbuffered, so nothing is lost
		// when the OS closes the handle at process exit.
		log.SetOutput(lf)
	}

	manifest, err := ParseManifest(manifestJSON)
	if err != nil {
		msgBox("The installer wizard is broken: "+err.Error(), "Ralysnd Ember Setup")
		os.Exit(1)
	}
	log.Printf("wizard start: version %s totalFiles %d", manifest.Version, manifest.TotalFiles)

	// BUILD 2060: the primary Setup exe IS this wizard with the
	// Inno setup.exe embedded (build tag ember_embed_setup — the
	// payload lives in setup_payload.exe at build time, never in
	// the tree). Extract it to Temp and drive it; the extracted
	// file is removed in the post-Run cleanup below. A --setup
	// override outranks the payload (explicit beats embedded);
	// without either, the setup exe beside the wizard exe is
	// used (the zip bundle).
	payloadPath := ""
	if payload := embeddedSetupPayload(); len(payload) > 0 {
		// BUILD 2060 (GLM second opinion): a ~180 MB payload
		// needs room — refuse with an explicit error instead of
		// a half-written file. The 256 MB margin covers the
		// payload plus Inno's own temp use. A free-space query
		// failure is NOT fatal here: the write below then fails
		// loudly instead.
		if free, ferr := freeDiskBytes(os.TempDir()); ferr == nil && free < uint64(len(payload))+256<<20 {
			msgBox("There is not enough free disk space to run Setup (the installer needs room for its setup file in the Temp folder). Free some space and run Setup again.", "Ralysnd Ember Setup")
			os.Exit(1)
		}
		payloadPath = filepath.Join(os.TempDir(), fmt.Sprintf("ember-setup-payload-%d.exe", os.Getpid()))
		if err := os.WriteFile(payloadPath, payload, 0o600); err != nil {
			msgBox("The installer wizard could not prepare its setup file: "+err.Error(), "Ralysnd Ember Setup")
			os.Exit(1)
		}
		log.Printf("embedded setup payload extracted: %s (%d bytes)", payloadPath, len(payload))
	}

	exeDir := exeDir()
	var setupExe string
	switch {
	case setupOverride != "":
		setupExe, err = findSetupExe(exeDir, manifest.Version, setupOverride)
	case payloadPath != "":
		setupExe = payloadPath
	default:
		setupExe, err = findSetupExe(exeDir, manifest.Version, "")
	}
	if err != nil {
		if payloadPath != "" {
			_ = os.Remove(payloadPath)
		}
		msgBox("The installer wizard cannot find its setup file:\n"+err.Error(), "Ralysnd Ember Setup")
		os.Exit(1)
	}
	lang := osUILanguage()
	dir := previousInstallDir()
	if dir == "" {
		dir = defaultInstallDir()
	}
	log.Printf("setup=%s lang=%s dir=%s", setupExe, lang, dir)

	ensureDPIAware()

	wz := &wizard{
		manifest: manifest,
		setupExe: setupExe,
		lang:     lang,
		dir:      dir,
		shortcut: false, // unchecked by default, in the wizard and in the .iss
	}
	wz.mapURI = dataURI(assetMap)
	wz.shieldURI = dataURI(assetShield)
	wz.iconURI = dataURI(assetIcon16)

	wv, failStage := newWebView(webview2.WebViewOptions{
		Debug:     false,
		AutoFocus: true,
		DataPath:  filepath.Join(os.TempDir(), fmt.Sprintf("ember-wizard-%d", os.Getpid())),
		WindowOptions: webview2.WindowOptions{
			Title:  "Ralysnd Ember Setup",
			Width:  winWidth,
			Height: winHeight,
			Center: true,
		},
	})
	if wv == nil {
		// BUILD 2060: the WebView2 runtime is still missing after
		// the Evergreen bootstrapper recovery (see
		// webview2_setup_windows.go). Show an explicit Ember
		// error and exit non-zero. The stock Inno wizard is
		// NEVER launched — not silently, not as a fallback:
		// the v2059 silent fallback is the prime suspect for
		// the owner's "wizard same as before" verdict, and a
		// wizard that silently becomes the old wizard is worse
		// than a wizard that says it cannot run.
		if payloadPath != "" {
			_ = os.Remove(payloadPath)
		}
		var detail string
		switch failStage {
		case "download":
			// The bootstrapper is a web stub: it fetches the
			// ~150 MB runtime at install time, so an offline
			// machine cannot recover.
			detail = "The WebView2 runtime could not be downloaded. Check your internet connection and run Setup again."
		case "install":
			// Most often a declined UAC prompt from the
			// bootstrapper's own elevation request.
			detail = "The WebView2 runtime could not be installed. If you declined the permission prompt, run Setup again and accept it."
		default:
			detail = "The WebView2 runtime is still not available after installing it."
		}
		msgBox("Ralysnd Ember Setup needs the Microsoft Edge WebView2 runtime, and it could not be installed on this computer.\n\n"+detail+"\n\nIf the problem continues, install \"Microsoft Edge WebView2 Runtime\" from Microsoft and run Setup again.", "Ralysnd Ember Setup")
		os.Exit(1)
	}
	wz.wv = wv
	wz.dataDir = filepath.Join(os.TempDir(), fmt.Sprintf("ember-wizard-%d", os.Getpid()))
	hwnd := uintptr(wv.Window())
	wz.hwnd = hwnd
	makeFrameless(hwnd, winWidth, winHeight)
	wv.SetTitle("Ralysnd Ember Setup")
	if err := wv.Bind("ember", wz.call); err != nil {
		msgBox("The installer wizard could not start its front-end: "+err.Error(), "Ralysnd Ember Setup")
		os.Exit(1)
	}
	wz.showPage("welcome", pageWelcome)
	wv.Run()

	// The message loop ended (Finish / Cancel / close): never leave a
	// setup.exe running behind the wizard, and never leave the
	// WebView2 profile dir behind.
	wz.mu.Lock()
	proc := wz.proc
	installing := wz.installing
	wz.mu.Unlock()
	if installing && proc != nil {
		select {
		case <-proc.done:
		default:
			// F9: an OS-close (Alt+F4 / taskbar-close) bypassed
			// requestCancel, so the old cleanup killed setup via
			// TerminateProcess with no WM_CLOSE/rollback and no
			// message — a partial install, silently. Route it
			// through the same graceful cancel a Cancel press
			// gets: WM_CLOSE first (Inno's own rollback, exit 5),
			// forced kill only if Inno does not exit in time.
			// No message can be shown — the window is already
			// gone — so the outcome is logged; the forced-kill
			// case leaves the partial install for the next run
			// of Setup to repair, as the failure state says.
			// A Cancel already in flight owns the graceful
			// close; wait for it instead of posting WM_CLOSE
			// a second time.
			wz.mu.Lock()
			alreadyCancelling := wz.cancelling
			wz.mu.Unlock()
			if !alreadyCancelling {
				if closeSetupGracefully(proc) {
					wz.logf("os-close: Inno exited on its own (graceful cancel)")
				} else {
					wz.logf("os-close: Inno did not exit on WM_CLOSE — forced kill")
				}
			} else {
				_, _ = proc.result(gracefulCloseTimeout)
			}
			select {
			case <-proc.done:
			default:
				_ = proc.cmd.Process.Kill()
				_, _ = proc.result(5 * time.Second)
			}
		}
	}
	if wz.dataDir != "" {
		_ = os.RemoveAll(wz.dataDir)
	}
	// BUILD 2061: the rendered page files (file:// delivery) are
	// per-process temp files and must not linger in Temp — the
	// wizard already cleans its Temp files, and these are no
	// exception. No user data is ever in them (public page markup
	// only), and no other process reads them after this point.
	if wz.pageDir != "" {
		_ = os.RemoveAll(wz.pageDir)
	}
	// The embedded setup payload (primary Setup exe only) is
	// removed best-effort now that no setup.exe is running: it
	// is a ~180 MB temp file and must not linger in Temp.
	if payloadPath != "" {
		_ = os.Remove(payloadPath)
	}
	os.Exit(0)
}
