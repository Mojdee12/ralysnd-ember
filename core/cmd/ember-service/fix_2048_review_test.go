package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// BUILD 2048 adversarial-review fix round — regression locks
// for the review's service-side Blockers:
//
//   A-1  ovpn.start must validate the exe through the root
//        set BEFORE adapter provisioning runs tapctl.exe
//        from beside that unvalidated exe (SYSTEM).
//   A-2  lantern.start must refuse a --data-path outside
//        %ProgramData% BEFORE prepareLanternDataDirFn runs
//        on it (SYSTEM creating/seizing an arbitrary dir).
//   A-3  warp.register must FAIL — storing nothing — when
//        the reply explicitly says warp_enabled=false and
//        carries no id/token to PATCH with; stored() must
//        treat a profile missing Endpoint/AddressV4 as
//        invalid so it self-heals by re-registering.
//   S-5  ovpn teardown stops the daemon FIRST, lets the log
//        tailer drain, and only THEN deletes the log file.
//   A-4  tapctl provisioning must CREATE Ember's own
//        adapter before ever adopting a foreign one
//        (adoption is only the create-failure fallback) —
//        corrected in the mini fix round: real tapctl
//        output has no media-status line, so the earlier
//        "busy foreign adapter" framing was a fiction.
//   A-5  the ovpn daemon log file is pre-created through
//        the protected staging discipline (like the
//        management password file), not left for the
//        daemon to create under inherited temp ACLs.
//   S-8  the Mozilla tailer's start offset is the day
//        file's size when manager.start was CALLED, so
//        lines a fast-failing core writes in the
//        spawn→prime window are emitted, while lines from
//        before the request are not.

// ---- A-1: exe validation precedes adapter provisioning ----

func TestReviewA1OvpnStartValidatesExeBeforeAdapter(t *testing.T) {
	o, launcher, _ := ovpnTestManager(t, func(conn net.Conn) { conn.Close() })

	var adapterCalls int32
	o.ensureAdapter = func(string) (ovpnAdapter, error) {
		atomic.AddInt32(&adapterCalls, 1)
		return ovpnAdapter{Driver: "wintun"}, nil
	}
	var tapCalls int32
	oldTap := tapctlRunner
	tapctlRunner = func(string, ...string) (string, error) {
		atomic.AddInt32(&tapCalls, 1)
		return "", nil
	}
	defer func() { tapctlRunner = oldTap }()

	// An exe outside every registered root (the manager's
	// roots are /apps/ember): the start must fail at
	// validation — adapter provisioning (and with it any
	// tapctl.exe beside the attacker's exe) never runs.
	_, err := o.start(ovpnStartParams{
		Name: "evil", Exe: "/tmp/evil/openvpn/openvpn.exe",
		ConfigPath: "/apps/ember/openvpn/test.ovpn",
	})
	if err == nil {
		t.Fatal("start with an exe outside the roots succeeded — SYSTEM would have run tapctl.exe from the attacker's directory")
	}
	if n := atomic.LoadInt32(&adapterCalls); n != 0 {
		t.Fatalf("adapter provisioning ran %d times for an unvalidated exe, want 0 (validation must precede adapterFor)", n)
	}
	if n := atomic.LoadInt32(&tapCalls); n != 0 {
		t.Fatalf("tapctl ran %d times for an unvalidated exe, want 0", n)
	}
	if launcher.spec.Exe != "" {
		t.Fatalf("a daemon was spawned for an unvalidated exe: %+v", launcher.spec)
	}

	// Positive control: the in-root exe reaches provisioning.
	if _, err := o.start(ovpnStartParams{
		Name: "legit", Exe: "/apps/ember/openvpn/openvpn.exe",
		ConfigPath: "/apps/ember/openvpn/test.ovpn",
	}); err != nil {
		t.Fatalf("in-root start failed: %v", err)
	}
	if n := atomic.LoadInt32(&adapterCalls); n != 1 {
		t.Fatalf("adapter provisioning ran %d times for the in-root exe, want 1", n)
	}
	assertOvpnTornDown(t, o, "legit")
}

// ---- A-2: lantern data path confined to %ProgramData% ----

func TestReviewA2LanternDataPathConfinedToProgramData(t *testing.T) {
	t.Setenv("ProgramData", `C:\ProgramData`)

	orig := prepareLanternDataDirFn
	defer func() { prepareLanternDataDirFn = orig }()
	var prepareCalls int32
	prepareLanternDataDirFn = func(string) error {
		atomic.AddInt32(&prepareCalls, 1)
		return nil
	}

	roots := newRootSet([]string{"/apps/ember"})
	events := newBroadcaster()
	mgr := newManager(fakeLauncher{children: map[string]*fakeChild{
		"lanternd.exe": newFakeChild(557, nil, 0),
	}}, events, roots)
	lm := newLanternManager(mgr)

	for _, bad := range []string{
		`C:\Users\rayan\AppData\Local\Lantern`, // outside ProgramData entirely
		`D:\Lantern`,                           // another drive
		`C:\ProgramData\..\Users\evil`,         // traversal out of ProgramData
		`C:\ProgramData`,                       // the root itself is not a data dir
		`Lantern`,                              // relative — never absolute-under-root
	} {
		if _, err := lm.start(lanternStartParams{
			Exe:  "/apps/ember/lantern/lanternd.exe",
			Args: []string{"run", "--data-path", bad},
		}); err == nil {
			t.Fatalf("lantern start with --data-path %q succeeded — SYSTEM would prepare/seize an arbitrary directory", bad)
		}
	}
	if n := atomic.LoadInt32(&prepareCalls); n != 0 {
		t.Fatalf("prepare ran %d times for refused data paths, want 0 (refusal must precede prepare)", n)
	}
	if st := lm.state(); st.Running {
		t.Fatal("daemon spawned for a refused data path")
	}

	// The shipped shell's path still prepares and spawns.
	st, err := lm.start(lanternStartParams{
		Exe:  "/apps/ember/lantern/lanternd.exe",
		Args: []string{"run", "--data-path", `C:\ProgramData\Lantern`},
	})
	if err != nil {
		t.Fatalf("legit ProgramData start failed: %v", err)
	}
	if !st.Running {
		t.Fatal("daemon not running after the legit start")
	}
	if n := atomic.LoadInt32(&prepareCalls); n != 1 {
		t.Fatalf("prepare ran %d times for the legit path, want 1", n)
	}
}

// ---- A-3: no data-dead WARP identity is ever stored ----

// reviewWarpTransport answers the registration POST with a
// fixed reply body and counts calls.
type reviewWarpTransport struct {
	regReply string
	calls    int32
}

func (f *reviewWarpTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	atomic.AddInt32(&f.calls, 1)
	return &http.Response{
		StatusCode: http.StatusOK,
		Status:     "200 OK",
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(strings.NewReader(f.regReply)),
		Request:    req,
	}, nil
}

// The reply EXPLICITLY says warp_enabled=false and carries
// no device id/token — the enabling PATCH cannot even be
// attempted. Registration must fail and store nothing: the
// old condition silently stored a handshake-yes/data-no
// identity, and register-once made it immortal.
func TestReviewA3RegisterFailsWhenWarpDisabledAndNoToken(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	ft := &reviewWarpTransport{regReply: `{
		"warp_enabled": false,
		"account": {"id": "acct-new", "license": "lic-new"},
		"config": {
			"client_id": "oem=",
			"peers": [{"public_key": "newpeer=", "endpoint": {"host": "engage.cloudflareclient.com:2408"}}],
			"interface": {"addresses": {"v4": "172.16.0.9", "v6": "fd01::9"}}
		}
	}`}
	wm := &warpManager{http: &http.Client{Transport: ft}, store: store}

	if _, err := wm.register(false); err == nil {
		t.Fatal("register stored a warp_enabled=false identity it could not enable — that profile handshakes and carries no traffic, forever (register-once)")
	}
	if _, err := os.Stat(store); !os.IsNotExist(err) {
		t.Fatalf("a data-dead identity was stored (stat err = %v)", err)
	}
}

// stored() validity: a profile missing its Endpoint (or
// AddressV4) is malformed — it must be treated as invalid
// so register() self-heals by re-registering instead of
// serving a profile that can never connect.
func TestReviewA3StoredMissingEndpointReRegisters(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	b, _ := json.Marshal(warpProfile{
		PrivateKey: "storedpriv=", PublicKey: "storedpub=",
		PeerPublicKey: "storedpeer=", AddressV4: "172.16.0.2",
		// Endpoint deliberately empty.
	})
	if err := os.WriteFile(store, b, 0o600); err != nil {
		t.Fatal(err)
	}
	ft := &studyTransport{regEnabled: true}
	wm := studyManager(store, ft)

	if _, err := wm.stored(); err == nil {
		t.Fatal("stored() accepted a profile with no Endpoint — a malformed store must self-heal, not be served")
	}
	p, err := wm.register(false)
	if err != nil {
		t.Fatalf("register with an endpoint-less stored profile failed: %v", err)
	}
	if p.Endpoint != "engage.cloudflareclient.com:2408" {
		t.Fatalf("register returned %+v, want the freshly re-registered identity", p)
	}
	if calls := ft.recorded(); len(calls) != 1 {
		t.Fatalf("register made %d calls, want exactly 1 (the re-registration POST)", len(calls))
	}
}

// ---- S-5: daemon stopped and log drained before deletion ----

// The daemon's final words, written to its log file just
// before the stop, must be EMITTED (the tailer's final
// drain) by the time stop() returns — and the log file
// deleted only after that drain. The old order deleted the
// file first, so the drain opened a path that was already
// gone and the daemon's last lines were lost.
func TestReviewS5StopDrainsDaemonLogBeforeDeleting(t *testing.T) {
	o, launcher, _ := ovpnTestManager(t, func(conn net.Conn) {
		defer conn.Close()
		_, _ = conn.Write([]byte("ENTER PASSWORD:\r\n"))
		sc := bufio.NewScanner(conn)
		for sc.Scan() {
			if sc.Text() == "test-mgmt-pw" {
				_, _ = conn.Write([]byte("SUCCESS: password is correct\r\n"))
			}
		}
	})
	sub := o.events.subscribe()
	defer o.events.unsubscribe(sub)
	if _, err := o.start(ovpnStartParams{
		Name: "drainme", Exe: "/apps/ember/openvpn/openvpn.exe",
		ConfigPath: "/apps/ember/openvpn/test.ovpn",
	}); err != nil {
		t.Fatal(err)
	}
	waitOvpnState(t, o, "drainme", "connecting")
	li := indexOf(launcher.spec.Args, "--log-append")
	if li < 0 {
		t.Fatalf("args %q carry no --log-append", launcher.spec.Args)
	}
	logFile := launcher.spec.Args[li+1]
	f, err := os.OpenFile(logFile, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString("daemon final words before the stop\r\n"); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}

	if _, err := o.stop("drainme"); err != nil {
		t.Fatal(err)
	}
	// By the time stop returns, the drain must already have
	// happened: the line is in the (buffered) event stream…
	drained := false
	for {
		select {
		case ev := <-sub:
			if ev.Event == "proc.output" {
				if line, _ := ev.Data["line"].(string); line == "daemon final words before the stop" {
					drained = true
				}
			}
			continue
		default:
		}
		break
	}
	if !drained {
		t.Fatal("the daemon's final log line was never drained — the log file was deleted before the tailer's final pass")
	}
	// …and only then was the file deleted.
	if _, err := os.Stat(logFile); !os.IsNotExist(err) {
		t.Fatalf("session log file survived the stop (stat err = %v)", err)
	}
}

// ---- A-4: create Ember's own before adopting foreign ----

// Mini fix round correction: real `tapctl list` output is
// exactly THREE lines per adapter (GUID, name, driver
// description) — there is no "Connected" status line. The
// old fixture fabricated a 4th line and locked a Busy
// fiction. With the real shape: a foreign adapter present
// and ours absent → the CREATE path is taken and Ember's
// own adapter is returned. (The create-failure adoption
// fallback is locked in fix_2048_rereview_test.go.)
func TestReviewA4ProvisionCreatesOwnBeforeAdoptingForeign(t *testing.T) {
	foreignTap := "{AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE}\r\nLocal Area Connection 2\r\nTAP-Windows Adapter V9\r\n\r\n"
	own := "{11111111-2222-3333-4444-555555555555}\r\nRalysnd Ember OpenVPN\r\nWintun\r\n\r\n"

	old := tapctlRunner
	defer func() { tapctlRunner = old }()
	lists := []string{foreignTap, foreignTap + own}
	created := false
	tapctlRunner = func(path string, args ...string) (string, error) {
		if len(args) > 0 && args[0] == "create" {
			created = true
			return "", nil
		}
		if len(lists) == 0 {
			return "", nil
		}
		out := lists[0]
		lists = lists[1:]
		return out, nil
	}
	a, err := provisionOvpnAdapter("tapctl.exe")
	if err != nil {
		t.Fatal(err)
	}
	if !created {
		t.Fatalf("provision adopted the foreign adapter %+v instead of creating Ember's own", a)
	}
	if a.Name != ovpnAdapterName {
		t.Fatalf("adapter = %+v, want Ember's own named adapter", a)
	}
}

// The tapctl runner itself must be time-bounded (15 s
// class): an unbounded SYSTEM-side helper call can wedge a
// start forever. Source pin, in the fix_2045 style.
func TestReviewA4TapctlRunnerIsTimeBounded(t *testing.T) {
	src, err := os.ReadFile("ovpn.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(src), "exec.CommandContext") || !strings.Contains(string(src), "tapctlTimeout") {
		t.Fatal("tapctlRunner is not bounded by a context timeout (want exec.CommandContext + tapctlTimeout in ovpn.go)")
	}
}

// ---- A-5: the daemon log file exists, protected, at spawn ----

// ovpn.start hands the daemon a --log-append path that the
// SERVICE has already created through the protected
// staging discipline — the file exists before the daemon
// spawns. Before the fix only the NAME was minted; the
// daemon created the file itself, under the temp
// directory's inherited ACLs, while it carries remote IPs
// and config paths.
func TestReviewA5DaemonLogFilePreCreatedAtStart(t *testing.T) {
	o, launcher, _ := ovpnTestManager(t, func(conn net.Conn) { conn.Close() })
	if _, err := o.start(ovpnStartParams{
		Name: "logfile", Exe: "/apps/ember/openvpn/openvpn.exe",
		ConfigPath: "/apps/ember/openvpn/test.ovpn",
	}); err != nil {
		t.Fatal(err)
	}
	li := indexOf(launcher.spec.Args, "--log-append")
	if li < 0 {
		t.Fatalf("args %q carry no --log-append", launcher.spec.Args)
	}
	logFile := launcher.spec.Args[li+1]
	info, err := os.Stat(logFile)
	if err != nil {
		t.Fatalf("daemon log file %q does not exist at spawn time — it was left for the daemon to create under inherited ACLs: %v", logFile, err)
	}
	if info.Size() != 0 {
		t.Fatalf("pre-created daemon log file has %d bytes, want an empty staged file", info.Size())
	}
	assertOvpnTornDown(t, o, "logfile")
}

// ---- S-8: Mozilla tailer offset captured at start request ----

// launchAppendLauncher appends a line to the core's log
// file DURING Launch — the spawn→prime window in which a
// fast-failing core writes its only diagnosable lines.
type launchAppendLauncher struct {
	child   *fakeChild
	logFile string
	line    string
}

func (l *launchAppendLauncher) Launch(spec procSpec) (child, error) {
	f, err := os.OpenFile(l.logFile, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return nil, err
	}
	if _, err := f.WriteString(l.line); err != nil {
		_ = f.Close()
		return nil, err
	}
	if err := f.Close(); err != nil {
		return nil, err
	}
	return l.child, nil
}

func TestReviewS8MozillaWindowLinesAreEmitted(t *testing.T) {
	events := newBroadcaster()
	sub := events.subscribe()
	defer events.unsubscribe(sub)
	roots := newRootSet([]string{"/apps/ember"})

	dataDir := t.TempDir()
	logDir := filepath.Join(dataDir, "logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	logFile := mozillaDayFile(logDir, time.Now())
	if err := os.WriteFile(logFile, []byte("before the start request\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	child := newFakeChild(888, nil, 0)
	launcher := &launchAppendLauncher{
		child:   child,
		logFile: logFile,
		line:    "written in the spawn window\n",
	}
	mgr := newManager(launcher, events, roots)
	if _, err := mgr.start(procSpec{
		Name: "mozilla",
		Exe:  "/apps/ember/firefox-vpn-core.exe",
		Args: []string{"-app", "-data-dir", dataDir},
	}); err != nil {
		t.Fatalf("mozilla start failed: %v", err)
	}
	defer child.finish()

	deadline := time.Now().Add(5 * time.Second)
	windowSeen := false
	for time.Now().Before(deadline) && !windowSeen {
		select {
		case ev := <-sub:
			if ev.Event != "proc.output" || ev.Data["name"] != "mozilla" {
				continue
			}
			line, _ := ev.Data["line"].(string)
			if line == "before the start request" {
				t.Fatal("a line from BEFORE the start request was emitted — the tailer offset predates the request")
			}
			if line == "written in the spawn window" {
				windowSeen = true
			}
		case <-time.After(100 * time.Millisecond):
		}
	}
	if !windowSeen {
		t.Fatal("the line the core wrote in the spawn→prime window was never emitted — the tailer primed at the post-spawn size and skipped it")
	}
}

// ---- S-7: one panicking event write must not end the stream ----

// The event writer in server.handle used to run under ONE
// callGuarded for the whole loop: the first panic ended
// event flow forever while requests kept answering. The
// guard must be PER EVENT: a writer that panics on event 1
// still delivers event 2, and the panic is logged.
func TestReviewS7EventWriterPanicDoesNotEndStream(t *testing.T) {
	var logBuf bytes.Buffer
	old := log.Writer()
	log.SetOutput(&lockedWriter{mu: &sync.Mutex{}, w: &logBuf})
	defer log.SetOutput(old)

	sub := make(chan event, 4)
	var mu sync.Mutex
	var delivered []string
	done := make(chan struct{})
	go func() {
		defer close(done)
		pumpEvents(sub, func(ev event) {
			if ev.Event == "boom" {
				panic("writer exploded on event 1")
			}
			mu.Lock()
			delivered = append(delivered, ev.Event)
			mu.Unlock()
		})
	}()
	sub <- event{Event: "boom"}
	sub <- event{Event: "second"}
	close(sub)
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("the event pump did not finish after the channel closed")
	}
	mu.Lock()
	got := append([]string(nil), delivered...)
	mu.Unlock()
	if len(got) != 1 || got[0] != "second" {
		t.Fatalf("delivered events = %q, want exactly [second] — one panicking write abandoned the stream", got)
	}
	if !strings.Contains(logBuf.String(), "PANIC recovered") {
		t.Fatalf("the panicking write left no PANIC line in the log:\n%s", logBuf.String())
	}
}

// ---- A-5 (unit): the log file's staged/protected creation ----

// stageOvpnLogFile mirrors stageMgmtPwFile's discipline:
// the protected DACL is pinned on the STAGING file, and
// only then is it renamed to the final log path — a file
// that cannot be protected aborts, leaving nothing behind.
func TestReviewA5LogFileStagedProtectedLikePwFile(t *testing.T) {
	var secured string
	path, err := stageOvpnLogFile(func(p string) error {
		secured = p
		return nil
	})
	if err != nil {
		t.Fatalf("stageOvpnLogFile: %v", err)
	}
	defer os.Remove(path)
	if secured == "" {
		t.Fatal("the protect step never ran on the staging file")
	}
	if secured == path {
		t.Fatal("the protect step ran on the FINAL path — the file sat unprotected at its known-shape name during creation (the S45-1 window)")
	}
	if _, err := os.Stat(secured); !os.IsNotExist(err) {
		t.Fatalf("staging file %q survived the rename (stat err = %v)", secured, err)
	}
	if info, err := os.Stat(path); err != nil || info.Size() != 0 {
		t.Fatalf("final log file = %v (err %v), want an existing empty file", info, err)
	}

	if _, err := stageOvpnLogFile(func(string) error {
		return errTestProtect
	}); err == nil {
		t.Fatal("stageOvpnLogFile succeeded even though the protect step failed — fail-closed discipline broken")
	}
}

var errTestProtect = errorString("protect failed (test)")

type errorString string

func (e errorString) Error() string { return string(e) }

// Compile-time guard: the helpers these locks exercise stay
// referenced even if a case above is trimmed later.
var _ = sync.Once{}
var _ = bufio.NewScanner
