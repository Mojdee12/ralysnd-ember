package main

import (
	"bufio"
	"net"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// BUILD 2045 regression locks (scan-2044 findings F-3/F-4):
// M-2 OpenVPN management password, M-4 Job Object (pin),
// L-1 tun.stop on DOWN/ERROR bridges, L-3 unsubscribe close,
// L-6 scoped uninstall (pin), L-7 WARP store DACL (pin).

// ---- M-2: the management channel is password-protected ----

type captureLauncher struct {
	spec  procSpec
	child *fakeChild
}

func (c *captureLauncher) Launch(spec procSpec) (child, error) {
	c.spec = spec
	return c.child, nil
}

func ovpnTestManager(t *testing.T, daemon func(net.Conn)) (*ovpnManager, *captureLauncher, chan struct{}) {
	t.Helper()
	launcher := &captureLauncher{child: newFakeChild(4243, nil, 0)}
	roots := newRootSet([]string{"/apps/ember"})
	events := newBroadcaster()
	mgr := newManager(launcher, events, roots)
	o := newOvpnManager(mgr, events)
	// Pin the adapter seam to the non-Windows production
	// default (ensureOvpnAdapter off Windows: unpinned
	// wintun). Without this, start() runs the REAL Windows
	// provisioning on a Windows host and honestly refuses
	// when tapctl.exe is not staged beside the fake exe —
	// the 2048 CI run-4 wall that failed every start-driving
	// test built on this helper. Tests that exercise
	// provisioning itself override this after construction.
	o.ensureAdapter = func(string) (ovpnAdapter, error) {
		return ovpnAdapter{Driver: "wintun"}, nil
	}
	o.portPicker = func() (int, error) { return 19877, nil }
	o.pwGen = func() (string, error) { return "test-mgmt-pw", nil }
	daemonDone := make(chan struct{})
	o.dial = func(addr string) (net.Conn, error) {
		client, server := net.Pipe()
		go func() {
			defer close(daemonDone)
			daemon(server)
		}()
		return client, nil
	}
	return o, launcher, daemonDone
}

func waitOvpnState(t *testing.T, o *ovpnManager, name, want string) ovpnState {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		st := o.state(name)
		if st.State == want {
			return st
		}
		if time.Now().After(deadline) {
			t.Fatalf("ovpn state = %q, want %q (message %q)", st.State, want, st.Message)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestOvpnManagementPasswordHandshake(t *testing.T) {
	received := make(chan string, 8)
	o, launcher, _ := ovpnTestManager(t, func(conn net.Conn) {
		defer conn.Close()
		_, _ = conn.Write([]byte("ENTER PASSWORD:\r\n"))
		sc := bufio.NewScanner(conn)
		for sc.Scan() {
			line := sc.Text()
			received <- line
			if line == "test-mgmt-pw" {
				_, _ = conn.Write([]byte("SUCCESS: password is correct\r\n"))
			}
		}
	})
	if _, err := o.start(ovpnStartParams{
		Name: "test", Exe: "/apps/ember/openvpn/openvpn.exe",
		ConfigPath: "/apps/ember/openvpn/test.ovpn",
	}); err != nil {
		t.Fatal(err)
	}
	// The daemon spawn must carry the password FILE as the
	// 4th --management argument — never the password itself.
	args := launcher.spec.Args
	mi := -1
	for i, a := range args {
		if a == "--management" {
			mi = i
		}
		if a == "test-mgmt-pw" {
			t.Fatal("the management password appears as a process argument")
		}
	}
	if mi < 0 || mi+3 >= len(args) {
		t.Fatalf("args %q carry no complete --management triple", args)
	}
	if args[mi+1] != "127.0.0.1" || args[mi+2] != "19877" {
		t.Fatalf("--management address/port = %q %q", args[mi+1], args[mi+2])
	}
	pwFile := args[mi+3]
	b, err := os.ReadFile(pwFile)
	if err != nil {
		t.Fatalf("password file unreadable: %v", err)
	}
	if strings.TrimSpace(string(b)) != "test-mgmt-pw" {
		t.Fatalf("password file content = %q, want the session password", strings.TrimSpace(string(b)))
	}
	// The handshake completes and the session proceeds.
	waitOvpnState(t, o, "test", "connecting")
	// The command lines follow the password, in order.
	var seq []string
	for len(seq) < 3 {
		select {
		case line := <-received:
			if line != "test-mgmt-pw" {
				seq = append(seq, line)
			}
		case <-time.After(5 * time.Second):
			t.Fatalf("daemon received %q, want the state/bytecount/hold commands", seq)
		}
	}
	if strings.Join(seq, "|") != "state on|bytecount 1|hold release" {
		t.Fatalf("management commands = %q", seq)
	}
	// Stop ends the session and deletes the password file.
	if _, err := o.stop("test"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(pwFile); !os.IsNotExist(err) {
		t.Fatalf("password file still exists after stop (stat err = %v)", err)
	}
}

func TestOvpnManagementPasswordRefused(t *testing.T) {
	o, launcher, _ := ovpnTestManager(t, func(conn net.Conn) {
		_, _ = conn.Write([]byte("ENTER PASSWORD:\r\n"))
		sc := bufio.NewScanner(conn)
		_ = sc.Scan() // the password line
		conn.Close()  // the daemon refuses by dropping the channel
	})
	if _, err := o.start(ovpnStartParams{
		Name: "test", Exe: "/apps/ember/openvpn/openvpn.exe",
		ConfigPath: "/apps/ember/openvpn/test.ovpn",
	}); err != nil {
		t.Fatal(err)
	}
	st := waitOvpnState(t, o, "test", "failed")
	if !strings.Contains(st.Message, "password") {
		t.Fatalf("failure message %q does not name the password handshake", st.Message)
	}
	// Adversarial fix round (B-2): the failed handshake tears
	// the whole session down — done closed and the DAEMON
	// STOPPED, not left running behind a "failed" state the
	// user's retry would collide with.
	assertOvpnTornDown(t, o, "test")
	args := launcher.spec.Args
	pwFile := args[len(args)-4] // --management 127.0.0.1 <port> <pwFile> --management-hold …
	// Find it robustly instead: the only arg ending in .pw.
	for _, a := range args {
		if strings.HasSuffix(a, ".pw") {
			pwFile = a
		}
	}
	if _, err := os.Stat(pwFile); !os.IsNotExist(err) {
		t.Fatalf("password file not cleaned up after a refused handshake (stat err = %v)", err)
	}
}

// assertOvpnTornDown proves a failed attach left nothing
// behind: the session's done channel is closed and the
// daemon process record is no longer running.
func assertOvpnTornDown(t *testing.T, o *ovpnManager, name string) {
	t.Helper()
	o.mu.Lock()
	s := o.sessions[name]
	o.mu.Unlock()
	if s == nil {
		t.Fatalf("no session %q recorded", name)
	}
	select {
	case <-s.done:
	case <-time.After(2 * time.Second):
		t.Fatal("session done channel not closed after the failed attach (B-2)")
	}
	deadline := time.Now().Add(5 * time.Second)
	for o.mgr.state("ovpn-" + name).Running {
		if time.Now().After(deadline) {
			t.Fatal("daemon still running after the failed attach — orphaned openvpn.exe (B-2)")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// A daemon that accepts the management connection but never
// greets must fail the session at the greeting deadline and
// be torn down — the first version proceeded on a poisoned
// scanner and stranded the session at "connecting" forever.
func TestOvpnSilentDaemonFailsAndTearsDown(t *testing.T) {
	o, launcher, _ := ovpnTestManager(t, func(conn net.Conn) {
		sc := bufio.NewScanner(conn)
		for sc.Scan() { // swallow anything; never write
		}
	})
	o.greetTimeout = 300 * time.Millisecond
	if _, err := o.start(ovpnStartParams{
		Name: "test", Exe: "/apps/ember/openvpn/openvpn.exe",
		ConfigPath: "/apps/ember/openvpn/test.ovpn",
	}); err != nil {
		t.Fatal(err)
	}
	st := waitOvpnState(t, o, "test", "failed")
	if !strings.Contains(st.Message, "greet") {
		t.Fatalf("failure message %q does not name the greeting failure", st.Message)
	}
	assertOvpnTornDown(t, o, "test")
	for _, a := range launcher.spec.Args {
		if strings.HasSuffix(a, ".pw") {
			if _, err := os.Stat(a); !os.IsNotExist(err) {
				t.Fatalf("password file %q survived the silent-daemon teardown", a)
			}
		}
	}
}

// ---- N-1: closeOnce is once-safe under concurrency ----

func TestCloseOnceConcurrent(t *testing.T) {
	// Barrier-started goroutines pile onto closeOnce in the
	// same instant — the interleave that panicked the old
	// check-then-close shape (re-review N-1 demonstrated it
	// against the shipped code). With sync.Once this can
	// never panic and the channel always ends closed.
	for iter := 0; iter < 300; iter++ {
		s := &ovpnSession{done: make(chan struct{})}
		start := make(chan struct{})
		var wg sync.WaitGroup
		for g := 0; g < 16; g++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				closeOnce(s)
			}()
		}
		close(start)
		wg.Wait()
		select {
		case <-s.done:
		default:
			t.Fatal("done channel not closed")
		}
	}
}

// ---- L-1: tun.stop stops DOWN / ERROR bridges too ----

func TestTunStopStopsDownAndFailedBridges(t *testing.T) {
	for _, tc := range []struct {
		name string
		line string
		want string
	}{
		{"down", "DOWN adapter lost", "down"},
		{"error", "ERROR wintun-missing no adapter", "failed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			bridge := newFakeChild(777, []childLine{{Stream: "stdout", Line: tc.line}}, 0)
			roots := newRootSet([]string{"/apps/ember"})
			events := newBroadcaster()
			mgr := newManager(fakeLauncher{children: map[string]*fakeChild{"ember-tun-bridge.exe": bridge}}, events, roots)
			tun := newTunManager(mgr, events)
			if _, err := tun.start(tunStartParams{
				Name: "xray", Exe: "/apps/ember/core/ember-tun-bridge.exe", SocksPort: 10808,
			}); err != nil {
				t.Fatal(err)
			}
			deadline := time.Now().Add(5 * time.Second)
			for tun.state().State != tc.want {
				if time.Now().After(deadline) {
					t.Fatalf("tun state = %q, want %q", tun.state().State, tc.want)
				}
				time.Sleep(10 * time.Millisecond)
			}
			if ps := mgr.state("tun-xray"); !ps.Running {
				t.Fatal("bridge proc is not running — the test no longer exercises a live DOWN/ERROR bridge")
			}
			st, err := tun.stop()
			if err != nil {
				t.Fatal(err)
			}
			if st.State != "idle" {
				t.Fatalf("state after stop = %q, want idle", st.State)
			}
			select {
			case <-bridge.done:
			case <-time.After(5 * time.Second):
				t.Fatal("the live bridge was NOT stopped by tun.stop (L-1 regression)")
			}
		})
	}
}

// ---- L-3: unsubscribe closes the subscriber channel ----

func TestUnsubscribeClosesChannel(t *testing.T) {
	b := newBroadcaster()
	ch := b.subscribe()
	b.unsubscribe(ch)
	select {
	case _, ok := <-ch:
		if ok {
			t.Fatal("received a value on an unsubscribed channel")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("unsubscribed channel was not closed (subscriber goroutine would leak)")
	}
	// Emitting after the unsubscribe must not panic (no send
	// on a closed channel: the channel left the subs map
	// under the same lock before the close).
	b.emit(event{V: protocolVersion, Event: "test"})
	// Adversarial fix round (H-1): unsubscribe is idempotent
	// — a second call, and a call for a channel that was
	// never subscribed, must not panic (the unconditional
	// close in the first version panicked with "close of
	// closed channel", taking the whole service down).
	b.unsubscribe(ch)
	foreign := make(chan event, 1)
	b.unsubscribe(foreign)
	select {
	case _, ok := <-foreign:
		if !ok {
			t.Fatal("a never-subscribed channel was closed by unsubscribe")
		}
	default:
	}
}

// ---- Pins: M-4 job object, L-6 scoped uninstall, L-7 DACL ----

func readSrc(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestPinJobObjectKillOnClose(t *testing.T) {
	job := readSrc(t, "job_windows.go")
	if !strings.Contains(job, "AssignProcessToJobObject") ||
		!strings.Contains(job, "JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE") {
		t.Fatal("job_windows.go must assign children to a KILL_ON_JOB_CLOSE job object (M-4)")
	}
	launcher := readSrc(t, "exec_launcher.go")
	start := strings.Index(launcher, "cmd.Start()")
	assign := strings.Index(launcher, "assignChildToJob(cmd.Process)")
	if start < 0 || assign < 0 || assign < start {
		t.Fatal("exec_launcher.go must call assignChildToJob after cmd.Start() (M-4)")
	}
}

func TestPinUninstallScoped(t *testing.T) {
	src := readSrc(t, "install_windows.go")
	if strings.Contains(src, "RemoveAll(filepath.Dir(configPath()))") {
		t.Fatal("the uninstall must not RemoveAll the data directory (L-6: it wiped WARP/WG identities)")
	}
	i := strings.Index(src, "func uninstallElevated(deleteData bool)")
	if i < 0 {
		t.Fatal("uninstallElevated not found")
	}
	body := src[i:]
	if j := strings.Index(body[len("func uninstallElevated(deleteData bool)"):], "\nfunc "); j >= 0 {
		body = body[:len("func uninstallElevated(deleteData bool)")+j]
	}
	if !strings.Contains(body, "os.Remove(configPath())") ||
		!strings.Contains(body, "os.Remove(installResultPath())") {
		t.Fatal("uninstallElevated must remove only service.json + install-result.json (L-6)")
	}
	// SCAN 2048 (F-14): the ONLY wholesale data removal is
	// the explicit-delete path — the RemoveAll must sit
	// behind the deleteData gate and go through the
	// host-locked uninstallDataDirs selection.
	gate := strings.Index(body, "if deleteData {")
	rm := strings.Index(body, "os.RemoveAll")
	if gate < 0 || rm < 0 || rm < gate ||
		!strings.Contains(body, "uninstallDataDirs(true,") {
		t.Fatal("uninstallElevated may RemoveAll data dirs only on the explicit-delete path, via uninstallDataDirs (F-14)")
	}
}

func TestPinWarpStoreDACL(t *testing.T) {
	warp := readSrc(t, "warp.go")
	// Adversarial fix round: the key is staged to a temp
	// file, tightened THERE, then renamed over the store —
	// never written to its real path under inherited ACLs.
	if !strings.Contains(warp, "secureWarpStoreFile(tmp)") ||
		!strings.Contains(warp, "os.Rename(tmp, w.store)") {
		t.Fatal("warp.go must stage + tighten + rename the identity store (L-7 fix round)")
	}
	// Re-review N-5/N-6: register is mutex-serialized with a
	// unique staging name, construction sweeps stale staging
	// files, and the heal applies unconditionally.
	if !strings.Contains(warp, "w.mu.Lock()") ||
		!strings.Contains(warp, `".tmp-"`) ||
		!strings.Contains(warp, `filepath.Glob(w.store + ".tmp*")`) {
		t.Fatal("warp register must be serialized, uniquely staged, and swept at construction (N-5)")
	}
	dacl := readSrc(t, "warp_dacl_windows.go")
	if !strings.Contains(dacl, "PROTECTED_DACL_SECURITY_INFORMATION") ||
		!strings.Contains(dacl, "SetNamedSecurityInfo") {
		t.Fatal("warp_dacl_windows.go must apply a protected DACL via SetNamedSecurityInfo (L-7)")
	}
}

func TestPinOvpnPwFileProtection(t *testing.T) {
	ovpn := readSrc(t, "ovpn.go")
	// 2046 (S45-1): the protection moved INSIDE
	// writeMgmtPwFile — staged, tightened while staged,
	// renamed into place — so the pin follows the stronger
	// shape: the file is protected before the daemon starts
	// AND never exists at its final path unprotected. The
	// ordering itself is locked by fix_2046_test.go.
	if !strings.Contains(ovpn, "stageMgmtPwFile(pw, secureOvpnPwFile)") {
		t.Fatal("ovpn.go must protect the management password file before the daemon starts (H-2, staged shape per S45-1)")
	}
	if !strings.Contains(ovpn, "sweepOvpnPwResidue()") {
		t.Fatal("newOvpnManager must sweep stale password files at construction (H-2 crash residue)")
	}
	pw := readSrc(t, "ovpn_pwfile_windows.go")
	if !strings.Contains(pw, "applyProtectedDACL(path)") {
		t.Fatal("ovpn_pwfile_windows.go must apply the shared protected DACL (H-2)")
	}
}

func TestPinTunStopGenerationGuard(t *testing.T) {
	tun := readSrc(t, "tun.go")
	if !strings.Contains(tun, "t.mgr.stopPID(procName, pid)") ||
		!strings.Contains(tun, "t.gen != gen") {
		t.Fatal("tun.stop must stop via stopPID and reset state only for its own generation (H-3)")
	}
	job := readSrc(t, "job_windows.go")
	// The defect shape was a sync.Once + cached error: both
	// identifiers must be gone (the fix's comments may still
	// NAME sync.Once while explaining why it left).
	if strings.Contains(job, "childJobOnce") || strings.Contains(job, "childJobErr") {
		t.Fatal("job_windows.go must not cache a job-creation failure forever via sync.Once (M-4 fix round)")
	}
}
