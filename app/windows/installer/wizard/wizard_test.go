package main

import (
	"encoding/base64"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSetupVersionFromName(t *testing.T) {
	for _, c := range []struct {
		name string
		want string
	}{
		{`C:\x\Ralysnd-Ember-2.2.0-Windows-Setup-x64.exe`, "2.2.0"},
		{`Ralysnd-Ember-2.2.0-Windows-Setup-x64.exe`, "2.2.0"},
		{`Ralysnd-Ember-10.0.1-Windows-Setup-x64.exe`, "10.0.1"},
		{`Ralysnd-Ember-Windows-Setup-x64.exe`, ""},
		{`Ralysnd-Ember-2.2.0-Windows-Setup.exe`, ""},
		{`Other-2.2.0-Windows-Setup-x64.exe`, ""},
		{``, ""},
		// BUILD 2060: the inner Inno setup exe (the primary
		// Setup exe is the wizard with the payload embedded)
		// carries the same version under the -inner suffix.
		{`Ralysnd-Ember-2.2.0-Windows-Setup-x64-inner.exe`, "2.2.0"},
		{`C:\x\Ralysnd-Ember-10.0.1-Windows-Setup-x64-inner.exe`, "10.0.1"},
		{`Ralysnd-Ember-Windows-Setup-x64-inner.exe`, ""},
	} {
		if got := setupVersionFromName(c.name); got != c.want {
			t.Fatalf("setupVersionFromName(%q) = %q, want %q", c.name, got, c.want)
		}
	}
}

// BUILD 2060 regression lock — the v2059 defect, prime suspect for
// the owner's "wizard same as before" verdict: when the WebView2
// runtime was missing, main() silently ran the STOCK Inno wizard
// (runSetupInteractiveFallback / runSetupInteractive). That path is
// DELETED. This lock fails if any stock-Inno launch returns in
// either Windows file, and pins the replacement: the Evergreen
// bootstrapper recovery (newWebView -> installWebView2Runtime,
// one retry) and the explicit error screen (msgBox + exit 1) when
// recovery fails. A wizard that silently becomes the old wizard
// is worse than a wizard that says it cannot run.
func TestNoStockInnoFallback(t *testing.T) {
	for _, f := range []string{"main_windows.go", "host_windows.go", "webview2_setup_windows.go"} {
		src, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		s := string(src)
		for _, banned := range []string{
			"runSetupInteractiveFallback",
			"runSetupInteractive",
			"falling back to the stock Inno wizard",
			"stock Inno wizard is the resilience path",
		} {
			if strings.Contains(s, banned) {
				t.Fatalf("%s must not contain %q — the stock-Inno fallback is deleted in BUILD 2060", f, banned)
			}
		}
	}
	main, err := os.ReadFile("main_windows.go")
	if err != nil {
		t.Fatal(err)
	}
	m := string(main)
	if !strings.Contains(m, "newWebView(webview2.WebViewOptions{") {
		t.Fatal("main() must create its view through newWebView (bootstrapper recovery + retry), not NewWithOptions directly")
	}
	if !strings.Contains(m, "WebView2 runtime, and it could not be installed") {
		t.Fatal("main() must show the explicit WebView2-missing error screen when recovery fails")
	}
	recovery, err := os.ReadFile("webview2_setup_windows.go")
	if err != nil {
		t.Fatal(err)
	}
	r := string(recovery)
	for _, need := range []string{
		"func newWebView(opts webview2.WebViewOptions) (webview2.WebView, string)",
		"func installWebView2Runtime() (bool, string)",
		"func downloadWebView2Bootstrapper(",
		"webView2BootstrapperURL", "/silent", "/install",
		"NewWithOptions(opts); wv != nil", // the retry after the install
		`return false, "download"`, `return false, "install"`, `return nil, "missing"`,
	} {
		if !strings.Contains(r, need) {
			t.Fatalf("webview2_setup_windows.go must contain %q (bootstrapper recovery + one retry + distinct failure stages)", need)
		}
	}
	// The recovery must be attempted BEFORE the error screen: the
	// newWebView call precedes the msgBox in main().
	if strings.Index(m, "newWebView(webview2.WebViewOptions{") > strings.Index(m, "WebView2 runtime, and it could not be installed") {
		t.Fatal("main() must attempt recovery (newWebView) before showing the WebView2-missing error")
	}
}

// BUILD 2060 regression lock — the primary Setup exe IS the wizard
// with the Inno setup.exe embedded (build tag ember_embed_setup).
// Without the tag the stub must return nil (tree builds never
// carry a payload), and the payload file must never be checked
// into the tree (a ~180 MB blob in the repo).
func TestEmbeddedPayloadStub(t *testing.T) {
	if p := embeddedSetupPayload(); len(p) != 0 {
		t.Fatalf("embeddedSetupPayload() without the ember_embed_setup tag must be nil, got %d bytes", len(p))
	}
}

func TestEmbeddedPayloadNotInTree(t *testing.T) {
	if _, err := os.Stat("setup_payload.exe"); err == nil {
		t.Fatal("setup_payload.exe must never be in the tree — it lives only in the Package stage's staging copy")
	}
}

// BUILD 2060 source lock (GLM second opinion): the embedded
// setup payload is ~180 MB, so main() must check free disk space
// BEFORE extracting it (256 MB margin) and refuse with an
// explicit error — never a half-written setup file.
func TestEmbeddedPayloadDiskCheck(t *testing.T) {
	src, err := os.ReadFile("main_windows.go")
	if err != nil {
		t.Fatal(err)
	}
	m := string(src)
	extract := strings.Index(m, "os.WriteFile(payloadPath, payload, 0o600)")
	check := strings.Index(m, "freeDiskBytes(os.TempDir())")
	if extract < 0 || check < 0 {
		t.Fatal("main() must check freeDiskBytes(TempDir) before writing the embedded payload")
	}
	if check > extract {
		t.Fatal("the free-disk check must precede the payload write")
	}
	if !strings.Contains(m, "uint64(len(payload))+256<<20") {
		t.Fatal("the free-disk check must cover the payload plus a 256 MB margin")
	}
	host, err := os.ReadFile("host_windows.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(host), "func freeDiskBytes(dir string) (uint64, error)") {
		t.Fatal("host_windows.go must provide freeDiskBytes (GetDiskFreeSpaceExW)")
	}
}

// beside-exe names (the plain setup exe and the -inner exe the
// 2060 bundle ships), with the exact-name check first and the
// version-pinned glob fallback covering the -inner shape too.
// findSetupExe is Windows-only, so this is a source lock.
// BUILD 2060 source lock — findSetupExe must resolve BOTH
// beside-exe names (the plain setup exe and the -inner exe the
// 2060 bundle ships), with the exact-name check first and the
// version-pinned glob fallback covering the -inner shape too.
// findSetupExe is Windows-only, so this is a source lock.
func TestFindSetupExeInnerName(t *testing.T) {
	src, err := os.ReadFile("host_windows.go")
	if err != nil {
		t.Fatal(err)
	}
	s := string(src)
	if !strings.Contains(s, `fmt.Sprintf("Ralysnd-Ember-%s-Windows-Setup-x64-inner.exe", version)`) {
		t.Fatal("findSetupExe must try the exact -inner beside-exe name")
	}
	if !strings.Contains(s, `filepath.Glob(filepath.Join(exeDir, "Ralysnd-Ember-*-Windows-Setup-x64*.exe"))`) {
		t.Fatal("findSetupExe glob fallback must cover the -inner shape (Ralysnd-Ember-*-Windows-Setup-x64*.exe)")
	}
	if !strings.Contains(s, `no Ralysnd-Ember-*-Windows-Setup-x64*.exe beside the wizard in %s`) {
		t.Fatal("findSetupExe missing-file error must name the -inner-capable glob")
	}
}

// G6-1 regression lock (BUILD 2059 Phase 6 scan): closeSetupGracefully
// must ENUMERATE top-level windows and match the setup PID — never a
// first-match lookup, which returns the first TMainForm system-wide.
// With another Inno installer running concurrently, the first-match
// form made the PID check fail closed and skipped the graceful
// cancel (WM_CLOSE + rollback) even though OUR setup had its own
// TMainForm — the cancel path then went straight to a forced kill.
// Windows-only code, so this is a source lock (N3 shape): it reads
// host_windows.go and pins the enumeration + PID match + class check.
func TestCloseSetupGracefullyEnumeratesWindows(t *testing.T) {
	src, err := os.ReadFile("host_windows.go")
	if err != nil {
		t.Fatal(err)
	}
	hs := string(src)
	if strings.Contains(hs, "FindWindowW") {
		t.Fatal("host_windows.go must not use a first-match window lookup (FindWindowW) — enumerate and match the PID instead")
	}
	if !strings.Contains(hs, "procEnumWindows") || !strings.Contains(hs, "EnumWindows") {
		t.Fatal("host_windows.go must enumerate top-level windows (EnumWindows)")
	}
	start := strings.Index(hs, "func findSetupWindow(")
	if start < 0 {
		t.Fatal("findSetupWindow not found in host_windows.go")
	}
	fn := hs[start:]
	end := strings.Index(fn, "\n}\n")
	if end < 0 {
		t.Fatal("findSetupWindow body not found")
	}
	fn = fn[:end]
	if !strings.Contains(fn, "wpid") || !strings.Contains(fn, "!= pid") {
		t.Fatal("findSetupWindow must match the window PID against the setup PID")
	}
	if !strings.Contains(fn, `"TMainForm"`) {
		t.Fatal("findSetupWindow must check the TMainForm class")
	}
	if !strings.Contains(fn, "return 0") {
		t.Fatal("findSetupWindow must stop enumerating once its window is found")
	}
	graceful := hs[strings.Index(hs, "func closeSetupGracefully("):]
	if !strings.Contains(graceful, "findSetupWindow(ph.cmd.Process.Pid)") {
		t.Fatal("closeSetupGracefully must resolve its window through findSetupWindow(setup PID)")
	}
	if !strings.Contains(graceful, "procPostMessageW.Call(hwnd, uintptr(wmClose)") {
		t.Fatal("closeSetupGracefully must post WM_CLOSE to the enumerated window")
	}
}

func TestParseManifest(t *testing.T) {
	m, err := ParseManifest([]byte(`{"version":"2.2.0","totalFiles":214}`))
	if err != nil {
		t.Fatal(err)
	}
	if m.Version != "2.2.0" || m.TotalFiles != 214 || !m.Installable() {
		t.Fatalf("bad manifest: %+v", m)
	}
	// Dev placeholder: legal, but not installable (no real total).
	m, err = ParseManifest([]byte(`{"version":"0.0.0-dev","totalFiles":0}`))
	if err != nil || m.Installable() {
		t.Fatalf("placeholder must parse but not be installable: %+v %v", m, err)
	}
	for _, bad := range []string{
		`{"version":"","totalFiles":1}`,
		`{"version":"2.2.0","totalFiles":-1}`,
		`not json`,
	} {
		if _, err := ParseManifest([]byte(bad)); err == nil {
			t.Fatalf("manifest %q must fail", bad)
		}
	}
	// The checked-in placeholder parses.
	if _, err := ParseManifest(manifestJSON); err != nil {
		t.Fatalf("embedded manifest.json must parse: %v", err)
	}
}

func TestProgressDisplay(t *testing.T) {
	// F2 regression lock: on an in-place upgrade the count starts
	// near the total (the old tree is still there), so ANY percent
	// would be fake-high — indeterminate, even at count == total.
	if pct, ind := ProgressDisplay(214, 214, 214); !ind || pct != -1 {
		t.Fatalf("upgrade baseline>0 at full count = (%d,%v), want (-1,true)", pct, ind)
	}
	if pct, ind := ProgressDisplay(1, 0, 214); !ind || pct != -1 {
		t.Fatalf("upgrade baseline>0 before any new file = (%d,%v), want (-1,true)", pct, ind)
	}
	// Fresh install / migration into a fresh folder: the real percent.
	if pct, ind := ProgressDisplay(0, 50, 100); ind || pct != 50 {
		t.Fatalf("fresh 50/100 = (%d,%v), want (50,false)", pct, ind)
	}
	if pct, ind := ProgressDisplay(0, 0, 100); ind || pct != 0 {
		t.Fatalf("fresh 0/100 = (%d,%v), want (0,false)", pct, ind)
	}
	if pct, ind := ProgressDisplay(0, 100, 100); ind || pct != 100 {
		t.Fatalf("fresh 100/100 = (%d,%v), want (100,false)", pct, ind)
	}
}

// F1 regression lock: the done-state branch requestCancel depends
// on. An open done channel must read "still running"; a closed one
// must read "exited" — this is the predicate that keeps a Finished
// / failure-state close from driving the graceful-cancel path
// against a dead process.
func TestProcHandleExited(t *testing.T) {
	done := make(chan struct{})
	p := &procHandle{done: done, code: -1}
	if p.exited() {
		t.Fatal("open done must not read exited")
	}
	close(done)
	if !p.exited() {
		t.Fatal("closed done must read exited")
	}
	// result() on an already-closed done returns the stored code
	// immediately, never a timeout.
	if code, ok := p.result(time.Second); !ok || code != -1 {
		t.Fatalf("result on exited proc = (%d,%v), want (-1,true)", code, ok)
	}
}

// N3 regression lock: requestCancel's cancel goroutine must
// re-check proc.exited() after closeSetupGracefully returns
// false and BEFORE setting forcedKill / issuing Kill(). Without
// the re-check, a setup that exits non-zero on its own in that
// window is mislabelled "partial install" by the progress loop
// (case forced) instead of surfacing its real exit code. The
// wizard is Windows-only, so this is a source lock (same shape
// as the stub suite's F1/F9 locks): it reads main_windows.go
// and asserts the ordering inside the requestCancel goroutine,
// and that the progress loop still reports the real exit code
// on its default branch.
func TestRequestCancelRechecksExitedBeforeForcedKill(t *testing.T) {
	src, err := os.ReadFile("main_windows.go")
	if err != nil {
		t.Fatal(err)
	}
	fn := string(src)
	start := strings.Index(fn, "func (wz *wizard) requestCancel()")
	end := strings.Index(fn[start:], "func (wz *wizard) terminate()")
	if start < 0 || end < 0 {
		t.Fatal("requestCancel / terminate not found in main_windows.go")
	}
	cancelFn := fn[start : start+end]
	goStart := strings.Index(cancelFn, "go func() {")
	if goStart < 0 {
		t.Fatal("cancel goroutine not found in requestCancel")
	}
	goroutine := cancelFn[goStart:]
	graceful := strings.Index(goroutine, "closeSetupGracefully(proc)")
	recheck := strings.Index(goroutine, "proc.exited()")
	forced := strings.Index(goroutine, "wz.forcedKill = true")
	kill := strings.Index(goroutine, "proc.cmd.Process.Kill()")
	if graceful < 0 || recheck < 0 || forced < 0 || kill < 0 {
		t.Fatalf("cancel goroutine must contain closeSetupGracefully + exited() re-check + forcedKill + Kill (graceful=%d recheck=%d forced=%d kill=%d)",
			graceful, recheck, forced, kill)
	}
	if !(graceful < recheck && recheck < forced && forced < kill) {
		t.Fatalf("cancel goroutine order must be graceful-close -> exited() re-check -> forcedKill -> Kill (got %d %d %d %d)",
			graceful, recheck, forced, kill)
	}
	// The re-check must bail out WITHOUT setting forcedKill: the
	// statement after it (before forcedKill) must return.
	if !strings.Contains(goroutine[recheck:forced], "return") {
		t.Fatal("exited() re-check must return early (no forcedKill) when setup already exited")
	}
	// The progress loop must still surface the real exit code for
	// a self-failed install: its default branch reports
	// "exit code %d", and the forced (partial-install) branch
	// must sit after the exit-0 branch, so a forcedKill=false
	// proc never lands on the partial message.
	loop := fn[strings.Index(fn, "func (wz *wizard) progressLoop"):]
	if !strings.Contains(loop, "Setup did not finish (exit code %d)") {
		t.Fatal("progress loop must report the real exit code on its default branch")
	}
	if !strings.Contains(loop, "Setup was stopped before it could clean up by itself") {
		t.Fatal("progress loop must keep the partial-install message for a real forced kill")
	}
	if strings.Index(loop, "case code == 0:") < 0 ||
		strings.Index(loop, "case code == 0:") > strings.Index(loop, "case forced:") {
		t.Fatal("progress loop must check exit 0 before the forced branch")
	}
}

func TestProgressPercent(t *testing.T) {
	if got := ProgressPercent(0, 100); got != 0 {
		t.Fatalf("0/100 = %d", got)
	}
	if got := ProgressPercent(50, 100); got != 50 {
		t.Fatalf("50/100 = %d", got)
	}
	if got := ProgressPercent(100, 100); got != 100 {
		t.Fatalf("100/100 = %d", got)
	}
	if got := ProgressPercent(150, 100); got != 100 {
		t.Fatalf("over-total must clamp to 100, got %d", got)
	}
	if got := ProgressPercent(5, 0); got != -1 {
		t.Fatalf("unstamped total must be -1, got %d", got)
	}
}

func TestInspectDir(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "core"), 0o755); err != nil {
		t.Fatal(err)
	}
	old := filepath.Join(root, "a.txt")
	newest := filepath.Join(root, "core", "b.exe")
	if err := os.WriteFile(old, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(newest, []byte("yy"), 0o644); err != nil {
		t.Fatal(err)
	}
	past := time.Now().Add(-time.Hour)
	if err := os.Chtimes(old, past, past); err != nil {
		t.Fatal(err)
	}
	count, newestPath, _, err := InspectDir(root)
	if err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("count = %d, want 2", count)
	}
	if newestPath != newest {
		t.Fatalf("newest = %q, want %q", newestPath, newest)
	}
	if _, _, _, err := InspectDir(filepath.Join(root, "missing")); err == nil {
		t.Fatal("missing dir must error, never silently count 0")
	}
}

// Regression lock (model review, 2026-12-10): the count must cover
// exactly the manifest's population. A migrated user-data folder,
// the portable dir, and Inno's own uninstaller files live in {app}
// but are never in the staged tree, so they must not inflate the
// count (or the arc would hit 100% before the files were in).
// A nested "user-data" deeper in the tree is NOT excluded — only
// the top-level dirs the [Files] wildcard excludes.
func TestInspectDirExcludesNonManifest(t *testing.T) {
	root := t.TempDir()
	for _, p := range []string{
		"app.exe",
		"user-data/ember-state.json",
		"user-data/logs/service.log",
		"portable/keep.txt",
		"unins000.exe",
		"unins000.dat",
		"core/user-data/nested.txt",
	} {
		full := filepath.Join(root, filepath.FromSlash(p))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	count, newestPath, _, err := InspectDir(root)
	if err != nil {
		t.Fatal(err)
	}
	// app.exe + core/user-data/nested.txt only.
	if count != 2 {
		t.Fatalf("count = %d, want 2 (app.exe + nested user-data file)", count)
	}
	if newestPath == filepath.Join(root, "unins000.exe") || newestPath == filepath.Join(root, "unins000.dat") {
		t.Fatalf("newest must never be Inno's uninstaller: %q", newestPath)
	}
}

func TestProjectPins(t *testing.T) {
	// Spec §1.1: Tehran ≈ (569,200), Frankfurt ≈ (432,128) at 800x560.
	x, y := TehranPin()
	if math.Abs(x-569) > 1.5 || math.Abs(y-200) > 1.5 {
		t.Fatalf("Tehran = (%v,%v), want ≈ (569,200)", x, y)
	}
	x, y = FrankfurtPin()
	if math.Abs(x-432) > 1.5 || math.Abs(y-128) > 1.5 {
		t.Fatalf("Frankfurt = (%v,%v), want ≈ (432,128)", x, y)
	}
}

func TestArcDots(t *testing.T) {
	p0 := [2]float64{569, 200}
	p2 := [2]float64{432, 128}
	dots := ArcDots(p0, p2, ArcDotCount)
	if len(dots) != 56 {
		t.Fatalf("dots = %d, want 56", len(dots))
	}
	if dots[0] != p0 || dots[55] != p2 {
		t.Fatalf("endpoints wrong: %v .. %v", dots[0], dots[55])
	}
	// Curve midpoint (t=0.5, dot 27/28 region) lifts 0.22*dist above
	// the chord midpoint, towards smaller y.
	dist := math.Hypot(p2[0]-p0[0], p2[1]-p0[1])
	mid := dots[27]
	midx, midy := (p0[0]+p2[0])/2, (p0[1]+p2[1])/2
	lift := math.Hypot(mid[0]-midx, mid[1]-midy)
	if math.Abs(lift-ArcLift*dist) > 2 {
		t.Fatalf("mid lift = %v, want ≈ %v", lift, ArcLift*dist)
	}
	if mid[1] >= midy {
		t.Fatalf("arc must rise above the chord (smaller y), mid y=%v chord y=%v", mid[1], midy)
	}
	// The arc stays inside the stage.
	for i, d := range dots {
		if d[0] < 0 || d[0] > 800 || d[1] < 0 || d[1] > 560 {
			t.Fatalf("dot %d %v outside the stage", i, d)
		}
	}
}

func TestLangCodeForPrimary(t *testing.T) {
	want := map[uint16]string{
		0x09: "en", 0x29: "fa", 0x01: "ar", 0x19: "ru", 0x1F: "tr",
		0x2C: "az", 0x21: "id", 0x0A: "es", 0x0C: "fr", 0x0E: "hu",
		0x16: "pt", 0x2A: "vi", 0x45: "bn",
	}
	if len(want) != 13 {
		t.Fatalf("want 13 .iss languages, table has %d", len(want))
	}
	for id, code := range want {
		if got := LangCodeForPrimary(id); got != code {
			t.Fatalf("LANGID %#x = %q, want %q", id, got, code)
		}
	}
	if got := LangCodeForPrimary(0x0407); got != "en" { // de-DE: not shipped
		t.Fatalf("unknown language must fall back to en, got %q", got)
	}
}

func TestValidateDir(t *testing.T) {
	if err := ValidateDir(""); err == nil {
		t.Fatal("empty dir must fail")
	}
	if err := ValidateDir("relative\\path"); err == nil {
		t.Fatal("relative dir must fail")
	}
	f := filepath.Join(t.TempDir(), "file.txt")
	if err := os.WriteFile(f, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := ValidateDir(f); err == nil {
		t.Fatal("existing file must fail")
	}
	// An absolute, non-existent dir is fine (Inno creates it).
	if err := ValidateDir(filepath.Join(t.TempDir(), "Ralysnd Ember")); err != nil {
		t.Fatalf("absent dir must pass: %v", err)
	}
}

func TestSetupArgs(t *testing.T) {
	args := SetupArgs("fa", `C:\Program Files\Ralysnd Ember`, true, `C:\Temp\ember-setup.log`)
	joined := strings.Join(args, " ")
	for _, want := range []string{
		"/VERYSILENT", "/SUPPRESSMSGBOXES", "/LANG=fa",
		`/DIR=C:\Program Files\Ralysnd Ember`, "/TASKS=desktopicon",
		`/LOG=C:\Temp\ember-setup.log`,
	} {
		if !strings.Contains(joined, want) {
			t.Fatalf("args %q missing %q", joined, want)
		}
	}
	// No quotes INSIDE any argv element: Go re-quotes the whole
	// element for CreateProcess, and inner quotes would reach
	// Inno backslash-escaped (Delphi treats '\' as literal).
	for _, a := range args {
		if strings.Contains(a, `"`) {
			t.Fatalf("no argv element may carry inner quotes: %q", a)
		}
	}
	// Unchecked shortcut: NO /TASKS switch at all (the .iss default
	// is unchecked, so omitting it really means no shortcut).
	args = SetupArgs("en", `C:\Program Files\Ralysnd Ember`, false, `C:\Temp\x.log`)
	if strings.Contains(strings.Join(args, " "), "TASKS") {
		t.Fatalf("unchecked shortcut must pass no /TASKS: %q", args)
	}
	// No launch/connect verb anywhere in the install command line.
	for _, a := range args {
		if strings.Contains(strings.ToLower(a), "launch") ||
			strings.Contains(strings.ToLower(a), "run") {
			t.Fatalf("install args must never launch anything: %q", a)
		}
	}
}

// BUILD 2061 regression locks — the v2060 white-wizard defect:
// every rendered page is ~2.87 MB, over WebView2 NavigateToString's
// 2 MB ceiling, and the pinned go-webview2 discards the E_INVALIDARG
// HRESULT — so SetHtml failed silently and the wizard stayed white
// forever. The fix delivers pages as file:// URLs (no size limit)
// with a ready watchdog. These locks fail if the host ever goes
// back to NavigateToString, if the watchdog disappears, or if the
// page temp files are not cleaned up on exit.

// TestRenderedPagesExceedNavigateToStringLimit measures the four
// rendered pages exactly the way renderPage builds them (same
// data-URI substitutions, same version stamp) and asserts each one
// EXCEEDS navigateToStringLimit (2 MiB, pinned in pagefile.go from
// Microsoft Learn: "The htmlContent parameter may not be larger
// than 2 MB"). This is the proof the old SetHtml path could never
// show any page — and the reason the file:// delivery must stay.
// Sizes are logged so the before/after record survives in test
// output: before the fix these same bytes were passed to
// NavigateToString; after it they travel as files.
func TestRenderedPagesExceedNavigateToStringLimit(t *testing.T) {
	if navigateToStringLimit != 2<<20 {
		t.Fatalf("navigateToStringLimit = %d, want 2 MiB (2097152)", navigateToStringLimit)
	}
	dataURI := func(p string) string {
		b, err := os.ReadFile(filepath.Join("web", p))
		if err != nil {
			t.Fatal(err)
		}
		return "data:image/png;base64," + base64.StdEncoding.EncodeToString(b)
	}
	mapURI := dataURI("map_backdrop_home.png")
	shieldURI := dataURI("ember-icon-shield-transparent-2026-12-09.png")
	iconURI := dataURI("ember-icon-shield-16.png")
	for _, page := range []string{"welcome", "folder", "installing", "finished"} {
		raw, err := os.ReadFile(filepath.Join("web", page+".html"))
		if err != nil {
			t.Fatal(err)
		}
		rendered := string(raw)
		rendered = strings.ReplaceAll(rendered, "__MAP_URI__", mapURI)
		rendered = strings.ReplaceAll(rendered, "__SHIELD_URI__", shieldURI)
		rendered = strings.ReplaceAll(rendered, "__ICON16_URI__", iconURI)
		rendered = strings.ReplaceAll(rendered, "__EMBER_VERSION__", "2.2.0")
		t.Logf("rendered %s page: %d bytes (NavigateToString limit %d)", page, len(rendered), navigateToStringLimit)
		if len(rendered) <= navigateToStringLimit {
			t.Fatalf("rendered %s page is %d bytes, not over the %d-byte NavigateToString limit — the lock no longer proves the old path was broken", page, len(rendered), navigateToStringLimit)
		}
		if strings.Contains(rendered, "__MAP_URI__") || strings.Contains(rendered, "__SHIELD_URI__") ||
			strings.Contains(rendered, "__ICON16_URI__") || strings.Contains(rendered, "__EMBER_VERSION__") {
			t.Fatalf("rendered %s page still has an unsubstituted placeholder", page)
		}
	}
}

func TestPageFileURL(t *testing.T) {
	for _, c := range []struct {
		in, want string
	}{
		{`C:\Users\Test User\ember-wizard-pages-123\welcome.html`, "file:///C:/Users/Test%20User/ember-wizard-pages-123/welcome.html"},
		{`C:\Temp\ember-wizard-pages-1\folder.html`, "file:///C:/Temp/ember-wizard-pages-1/folder.html"},
		{"/tmp/ember-wizard-pages-1/welcome.html", "file:///tmp/ember-wizard-pages-1/welcome.html"},
	} {
		if got := pageFileURL(c.in); got != c.want {
			t.Fatalf("pageFileURL(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestWritePageFile(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "ember-wizard-pages-1")
	path, err := writePageFile(dir, "welcome", "<html>hello</html>")
	if err != nil {
		t.Fatal(err)
	}
	if path != filepath.Join(dir, "welcome.html") {
		t.Fatalf("path = %q, want %q", path, filepath.Join(dir, "welcome.html"))
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(b) != "<html>hello</html>" {
		t.Fatalf("round-trip = %q", b)
	}
	// Rewriting the same page replaces it (showPage re-renders on
	// every navigation, including back-navigation).
	if _, err := writePageFile(dir, "welcome", "<html>again</html>"); err != nil {
		t.Fatal(err)
	}
	b, err = os.ReadFile(path)
	if err != nil || string(b) != "<html>again</html>" {
		t.Fatalf("rewrite = %q, %v", b, err)
	}
	if st, err := os.Stat(path); err != nil || st.Mode().Perm() != 0o600 {
		t.Fatalf("page file must be 0600, got %v, %v", st.Mode(), err)
	}
}

// TestShowPageUsesFileNavigation pins the BUILD 2061 delivery path
// in source: showPage must write the rendered page to a file and
// Navigate to its file:// URL, must arm the ready watchdog, the
// ready callback must disarm it, the timeout must name the page and
// the timeout in an explicit error (never a bare "failed"), and
// main() must remove the page temp dir on exit (the wizard already
// cleans its Temp files — the page files are no exception). Any
// SetHtml / NavigateToString anywhere in the host fails the lock.
func TestShowPageUsesFileNavigation(t *testing.T) {
	src, err := os.ReadFile("main_windows.go")
	if err != nil {
		t.Fatal(err)
	}
	m := string(src)
	// Ban the CALL forms only (comments may name NavigateToString
	// while explaining why it is gone — the showPage header does).
	for _, banned := range []string{"SetHtml(", "NavigateToString("} {
		if strings.Contains(m, banned) {
			t.Fatalf("main_windows.go must not contain %q — pages go via file:// navigation (BUILD 2061), never NavigateToString", banned)
		}
	}
	// BUILD 2061 (GATE, M6): the ban covers EVERY non-test .go
	// file in the wizard dir, not just main_windows.go — a
	// revert reintroducing SetHtml in host_windows.go or
	// webview2_setup_windows.go used to pass the lock. Test
	// files are excluded: this test itself names the banned
	// call forms.
	entries, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) == 0 {
		t.Fatal("no .go files found in the wizard dir")
	}
	for _, f := range entries {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, banned := range []string{"SetHtml(", "NavigateToString("} {
			if strings.Contains(string(b), banned) {
				t.Fatalf("%s must not contain %q — pages go via file:// navigation (BUILD 2061), never NavigateToString", f, banned)
			}
		}
	}
	for _, need := range []string{
		"func (wz *wizard) showPage(name string, html []byte)",
		"wz.wv.Navigate(pageFileURL(path))",
		"writePageFile(wz.pageDir, name, rendered)",
		"pageReadyTimeout = 10 * time.Second",
		"func (wz *wizard) armReadyWatchdog(page string)",
		"func (wz *wizard) disarmReadyWatchdog()",
		"func (wz *wizard) onPageReadyTimeout(page string, epoch uint64)",
		"wz.disarmReadyWatchdog()",             // the ready callback cancels the watchdog
		"wz.readySeen = true",                  // ... and records the ready under the timeout mutex
		"could not show the %s page within %s", // the timeout error names the page AND the timeout
		"os.RemoveAll(wz.pageDir)",             // page temp files cleaned on exit
		"ember-wizard-pages-%d",                // per-process temp dir
		// BUILD 2061 (GATE, H1): the watchdog epoch — a timer
		// whose callback is already running must not act after
		// a re-arm.
		"readyEpoch uint64",
		"wz.readyEpoch++",
		"if epoch != wz.readyEpoch {",
		// BUILD 2061 (GATE, L2): a ready from a page that is
		// not current is ignored, never disarms the watchdog.
		"if page != wz.page {",
	} {
		if !strings.Contains(m, need) {
			t.Fatalf("main_windows.go must contain %q (BUILD 2061 file:// delivery + ready watchdog + cleanup)", need)
		}
	}
	// The watchdog must be armed by showPage itself (not left to a
	// caller), and the timeout error must be raised by the watchdog
	// handler — a bare failure string anywhere near the timeout
	// path would defeat the "name the page and the timeout" rule.
	show := m[strings.Index(m, "func (wz *wizard) showPage("):]
	if !strings.Contains(show[:strings.Index(show, "\n}\n")], "wz.armReadyWatchdog(name)") {
		t.Fatal("showPage must arm the ready watchdog for the page it shows")
	}
	timeout := m[strings.Index(m, "func (wz *wizard) onPageReadyTimeout("):]
	if strings.Contains(timeout, "SetHtml(") || strings.Contains(timeout, "NavigateToString(") {
		t.Fatal("the watchdog handler must not fall back to NavigateToString")
	}
	// The cleanup must sit beside the existing dataDir cleanup in
	// main()'s post-Run block, so it runs on every exit path that
	// reaches it (Finish / Cancel / close).
	if strings.Index(m, "os.RemoveAll(wz.dataDir)") < 0 ||
		strings.Index(m, "os.RemoveAll(wz.pageDir)") < strings.Index(m, "os.RemoveAll(wz.dataDir)") {
		t.Fatal("pageDir cleanup must follow the dataDir cleanup in main()'s post-Run block")
	}
}
