package main

import (
	"bufio"
	"bytes"
	"fmt"
	"log"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// BUILD 2048 (workstream D) OpenVPN locks:
//
//   - the daemon's voice: ovpn.start injects --log-append
//     (a per-session log file staged beside the management
//     password file) and --verb 3 when the config sets no
//     verb, plus --windows-driver wintun (the adapter the
//     package can actually supply — see the 2048 adapter
//     inventory); the daemon log is tailed into the
//     proc.output event path under the proc's name.
//   - the management-hold handshake, proven against a REAL
//     TCP fake daemon (net.Listener): greeting → password →
//     SUCCESS → state on / bytecount 1 / hold release →
//     >STATE reaches connected; a daemon that never greets
//     fails with the greeting reason inside its timeout; a
//     daemon that refuses the password surfaces the refusal.
//   - stop is idempotent: a second ovpn.stop is a no-op and
//     the process manager is asked to stop the daemon
//     exactly once (one proc.stop / proc.stopped pair).

// realMgmtDaemon is a fake openvpn management endpoint on a
// real loopback listener. script runs per accepted conn.
func realMgmtDaemon(t *testing.T, script func(w *bufio.Writer, r *bufio.Reader)) int {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				script(bufio.NewWriter(conn), bufio.NewReader(conn))
			}()
		}
	}()
	return ln.Addr().(*net.TCPAddr).Port
}

// realDialManager builds an ovpnManager whose dial is the
// production TCP dial (no net.Pipe shortcut), with the
// management password pinned for the handshake scripts.
func realDialManager(t *testing.T, port int) *ovpnManager {
	t.Helper()
	roots := newRootSet([]string{"/apps/ember"})
	events := newBroadcaster()
	mgr := newManager(fakeLauncher{children: map[string]*fakeChild{
		"openvpn.exe": newFakeChild(999, nil, 0),
	}}, events, roots)
	o := newOvpnManager(mgr, events)
	// Same adapter-seam pin as ovpnTestManager: the
	// non-Windows production default, so start() never runs
	// real Windows tapctl provisioning against the fake exe
	// (2048 CI run-4 wall).
	o.ensureAdapter = func(string) (ovpnAdapter, error) {
		return ovpnAdapter{Driver: "wintun"}, nil
	}
	o.portPicker = func() (int, error) { return port, nil }
	o.pwGen = func() (string, error) { return "test-mgmt-pw", nil }
	return o
}

func startTestSession(t *testing.T, o *ovpnManager, name string) {
	t.Helper()
	if _, err := o.start(ovpnStartParams{
		Name: name, Exe: "/apps/ember/openvpn/openvpn.exe",
		ConfigPath: "/apps/ember/profiles/a.ovpn",
	}); err != nil {
		t.Fatal(err)
	}
}

// (a) Full hold handshake over a real TCP channel: the
// daemon greets with the password prompt, checks the
// password, answers SUCCESS, expects the three enable
// lines in order (hold release LAST), then its >STATE /
// >BYTECOUNT notifications drive the session to connected
// with the daemon's own counters.
func TestOvpn2048HandshakeRealDaemonConnected(t *testing.T) {
	got := make(chan string, 16)
	port := realMgmtDaemon(t, func(w *bufio.Writer, r *bufio.Reader) {
		// The REAL daemon's greeting (2048 CI fix round 4,
		// wire capture): exactly "ENTER PASSWORD:" — no
		// CRLF, nothing before it.
		fmt.Fprintf(w, "ENTER PASSWORD:")
		w.Flush()
		pw, err := r.ReadString('\n')
		if err != nil {
			return
		}
		got <- "pw:" + strings.TrimSpace(pw)
		// Captured verdict order: SUCCESS first, then
		// >INFO, then >HOLD.
		fmt.Fprintf(w, "SUCCESS: password is correct\r\n>INFO:OpenVPN Management Interface Version 5 -- type 'help' for more info\r\n>HOLD:Waiting for hold release:0\r\n")
		w.Flush()
		for i := 0; i < 3; i++ {
			line, err := r.ReadString('\n')
			if err != nil {
				return
			}
			got <- strings.TrimSpace(line)
		}
		fmt.Fprintf(w, ">STATE:1700000000,CONNECTED,SUCCESS,10.8.0.2,203.0.113.7,443,,\r\n")
		fmt.Fprintf(w, ">BYTECOUNT:2222,1111\r\n")
		w.Flush()
		for {
			if _, err := r.ReadString('\n'); err != nil {
				return
			}
		}
	})
	o := realDialManager(t, port)
	startTestSession(t, o, "hs-ok")

	st := waitOvpnState(t, o, "hs-ok", "connected")
	if st.Down != 2222 || st.Up != 1111 {
		t.Fatalf("byte counters = up %d down %d, want the daemon's 1111/2222", st.Up, st.Down)
	}
	var seq []string
	for len(seq) < 4 {
		select {
		case line := <-got:
			seq = append(seq, line)
		case <-time.After(5 * time.Second):
			t.Fatalf("daemon received %q, want password + state/bytecount/hold lines", seq)
		}
	}
	if strings.Join(seq, "|") != "pw:test-mgmt-pw|state on|bytecount 1|hold release" {
		t.Fatalf("handshake sequence = %q", seq)
	}
	if _, err := o.stop("hs-ok"); err != nil {
		t.Fatal(err)
	}
}

// (b) A daemon that accepts the channel but never greets
// must fail the session with the greeting reason inside
// the greeting timeout — no hang, daemon torn down.
func TestOvpn2048SilentDaemonFailsWithGreetingReason(t *testing.T) {
	port := realMgmtDaemon(t, func(w *bufio.Writer, r *bufio.Reader) {
		for {
			if _, err := r.ReadString('\n'); err != nil {
				return
			}
		}
	})
	o := realDialManager(t, port)
	o.greetTimeout = 300 * time.Millisecond
	start := time.Now()
	startTestSession(t, o, "hs-silent")
	st := waitOvpnState(t, o, "hs-silent", "failed")
	if elapsed := time.Since(start); elapsed > 5*time.Second {
		t.Fatalf("silent daemon took %v to fail — the greeting timeout did not bound it", elapsed)
	}
	if !strings.Contains(st.Message, "greet") {
		t.Fatalf("failure message %q does not name the greeting failure", st.Message)
	}
	assertOvpnTornDown(t, o, "hs-silent")
}

// (c) A daemon that greets but refuses the password: per
// the wire capture a wrong password is answered by
// RE-SENDING "ENTER PASSWORD:" (a re-prompt, no FAILURE
// line), and the refusal reason surfaces as the session's
// failure via the verdict phase's default branch.
func TestOvpn2048RefusedPasswordSurfaces(t *testing.T) {
	port := realMgmtDaemon(t, func(w *bufio.Writer, r *bufio.Reader) {
		fmt.Fprintf(w, "ENTER PASSWORD:")
		w.Flush()
		if _, err := r.ReadString('\n'); err != nil {
			return
		}
		fmt.Fprintf(w, "ENTER PASSWORD:")
		w.Flush()
	})
	o := realDialManager(t, port)
	startTestSession(t, o, "hs-refused")
	st := waitOvpnState(t, o, "hs-refused", "failed")
	if !strings.Contains(st.Message, "refused") || !strings.Contains(st.Message, "password") {
		t.Fatalf("failure message %q does not surface the password refusal", st.Message)
	}
	assertOvpnTornDown(t, o, "hs-refused")
}

// Daemon voice: the spawn args carry OUR --log-append
// (per-session file in the temp dir, beside the password
// file's pattern), --verb 3 only when the config sets no
// verb of its own, and --windows-driver wintun.
func TestOvpn2048SpawnArgsCarryDaemonVoice(t *testing.T) {
	for _, tc := range []struct {
		name     string
		config   string
		wantVerb bool
	}{
		{"noverb", "client\nremote 203.0.113.7 1194\n", true},
		{"ownverb", "client\nverb 5\nremote 203.0.113.7 1194\n", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			o, launcher, _ := ovpnTestManager(t, func(conn net.Conn) { conn.Close() })
			o.ensureAdapter = func(string) (ovpnAdapter, error) {
				return ovpnAdapter{Name: "Ralysnd Ember OpenVPN", Driver: "wintun"}, nil
			}
			cfg := filepath.Join(t.TempDir(), "p.ovpn")
			if err := os.WriteFile(cfg, []byte(tc.config), 0o600); err != nil {
				t.Fatal(err)
			}
			if _, err := o.start(ovpnStartParams{
				Name: "voice", Exe: "/apps/ember/openvpn/openvpn.exe", ConfigPath: cfg,
			}); err != nil {
				t.Fatal(err)
			}
			args := launcher.spec.Args
			joined := strings.Join(args, " ")
			li := indexOf(args, "--log-append")
			if li < 0 || li+1 >= len(args) {
				t.Fatalf("args %q carry no --log-append <file>", joined)
			}
			logFile := args[li+1]
			if filepath.Dir(logFile) != os.TempDir() || !strings.HasSuffix(logFile, ".log") ||
				!strings.Contains(filepath.Base(logFile), "ember-ovpn-") {
				t.Fatalf("--log-append target %q is not a per-session ember-ovpn log in the temp dir", logFile)
			}
			// Our injected args must come AFTER the config,
			// so they win over anything the config carried.
			if ci := indexOf(args, "--config"); li < ci {
				t.Fatalf("--log-append must follow --config in args %q", joined)
			}
			if got := indexOf(args, "--verb"); tc.wantVerb && (got < 0 || args[got+1] != "3") {
				t.Fatalf("args %q: want --verb 3 (config sets no verb)", joined)
			} else if !tc.wantVerb && got >= 0 {
				t.Fatalf("args %q: config sets its own verb — ours must not override it", joined)
			}
			if wi := indexOf(args, "--windows-driver"); wi < 0 || args[wi+1] != "wintun" {
				t.Fatalf("args %q: want --windows-driver wintun (the provisioned adapter's driver)", joined)
			}
			if di := indexOf(args, "--dev-node"); di < 0 || args[di+1] != "Ralysnd Ember OpenVPN" {
				t.Fatalf("args %q: want --dev-node \"Ralysnd Ember OpenVPN\" (the provisioned adapter, by name)", joined)
			}
			// The session log file is cleaned up when the
			// (immediately closed) session tears down.
			assertOvpnTornDown(t, o, "voice")
			deadline := time.Now().Add(5 * time.Second)
			for {
				if _, err := os.Stat(logFile); os.IsNotExist(err) {
					break
				}
				if time.Now().After(deadline) {
					t.Fatalf("session log file %q not cleaned up at session end", logFile)
				}
				time.Sleep(10 * time.Millisecond)
			}
		})
	}
}

// Adapter provisioning (MLMVPN §6): a provisioning
// failure is the honest START error — no daemon is
// spawned to die mutely at open_tun.
func TestOvpn2048AdapterProvisionFailureIsStartError(t *testing.T) {
	o, launcher, _ := ovpnTestManager(t, func(conn net.Conn) { conn.Close() })
	o.ensureAdapter = func(string) (ovpnAdapter, error) {
		return ovpnAdapter{}, fmt.Errorf("tapctl.exe is not shipped beside openvpn.exe")
	}
	_, err := o.start(ovpnStartParams{
		Name: "noadapter", Exe: "/apps/ember/openvpn/openvpn.exe",
		ConfigPath: "/apps/ember/openvpn/test.ovpn",
	})
	if err == nil || !strings.Contains(err.Error(), "adapter") {
		t.Fatalf("start error = %v, want the adapter provisioning failure", err)
	}
	if launcher.spec.Exe != "" {
		t.Fatalf("a daemon was spawned despite the provisioning failure: %+v", launcher.spec)
	}
	if st := o.state("noadapter"); st.State != "idle" {
		t.Fatalf("session state = %+v, want idle (no session may exist)", st)
	}
}

// The spawn pins the MATCHED driver: an adopted
// TAP-Windows adapter is driven as tap-windows6, by name —
// never assumed to be wintun.
func TestOvpn2048SpawnPinsMatchedAdapterDriver(t *testing.T) {
	o, launcher, _ := ovpnTestManager(t, func(conn net.Conn) { conn.Close() })
	o.ensureAdapter = func(string) (ovpnAdapter, error) {
		return ovpnAdapter{Name: "Local Area Connection 2", Driver: "tap-windows6"}, nil
	}
	if _, err := o.start(ovpnStartParams{
		Name: "tap", Exe: "/apps/ember/openvpn/openvpn.exe",
		ConfigPath: "/apps/ember/openvpn/test.ovpn",
	}); err != nil {
		t.Fatal(err)
	}
	args := launcher.spec.Args
	if wi := indexOf(args, "--windows-driver"); wi < 0 || args[wi+1] != "tap-windows6" {
		t.Fatalf("args %q: want --windows-driver tap-windows6 (the adopted adapter's own driver)", args)
	}
	if di := indexOf(args, "--dev-node"); di < 0 || args[di+1] != "Local Area Connection 2" {
		t.Fatalf("args %q: want --dev-node \"Local Area Connection 2\"", args)
	}
	assertOvpnTornDown(t, o, "tap")
}

// The tapctl sequence itself, scripted: reuse ours →
// create ours as wintun when the machine has none of ours
// (a foreign adapter present does NOT short-circuit the
// create — adoption is only the create-failure fallback,
// locked in fix_2048_rereview_test.go; mini fix round A-4
// corrected this table, which encoded the superseded
// adopt-before-create order).
func TestOvpn2048ProvisionSequence(t *testing.T) {
	listOwn := "{11111111-2222-3333-4444-555555555555}\r\nRalysnd Ember OpenVPN\r\nWintun\r\n\r\n"
	listTap := "{AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE}\r\nLocal Area Connection 2\r\nTAP-Windows Adapter V9\r\n\r\n"
	for _, tc := range []struct {
		name      string
		lists     []string // successive `tapctl list` outputs
		wantName  string
		wantDrv   string
		wantCreat bool
	}{
		{"reuse own", []string{listTap + listOwn}, "Ralysnd Ember OpenVPN", "wintun", false},
		{"create own before adopting foreign", []string{listTap, listOwn}, "Ralysnd Ember OpenVPN", "wintun", true},
		{"create wintun", []string{"", listOwn}, "Ralysnd Ember OpenVPN", "wintun", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			old := tapctlRunner
			defer func() { tapctlRunner = old }()
			lists := append([]string(nil), tc.lists...)
			created := false
			tapctlRunner = func(path string, args ...string) (string, error) {
				if len(args) > 0 && args[0] == "create" {
					created = true
					joined := strings.Join(args, " ")
					if !strings.Contains(joined, "--hwid wintun") || !strings.Contains(joined, "--name Ralysnd Ember OpenVPN") {
						t.Errorf("create args = %q, want --hwid wintun --name \"Ralysnd Ember OpenVPN\"", joined)
					}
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
			if a.Name != tc.wantName || a.Driver != tc.wantDrv {
				t.Fatalf("adapter = %+v, want {%s %s}", a, tc.wantName, tc.wantDrv)
			}
			if created != tc.wantCreat {
				t.Fatalf("tapctl create called = %v, want %v", created, tc.wantCreat)
			}
		})
	}
	// A tapctl failure surfaces, wrapped with its output.
	old := tapctlRunner
	defer func() { tapctlRunner = old }()
	tapctlRunner = func(string, ...string) (string, error) {
		return "tapctl exploded", fmt.Errorf("exit status 1")
	}
	if _, err := provisionOvpnAdapter("tapctl.exe"); err == nil || !strings.Contains(err.Error(), "tapctl list") {
		t.Fatalf("provision error = %v, want the tapctl list failure", err)
	}
}

func indexOf(args []string, want string) int {
	for i, a := range args {
		if a == want {
			return i
		}
	}
	return -1
}

// The tailer: lines the daemon writes to its --log-append
// file are re-emitted on the manager's proc-output event
// path under the proc's name (ovpn-<session>) — the same
// events service.log and the app Logs view consume.
func TestOvpn2048DaemonLogTailedToProcOutput(t *testing.T) {
	o, launcher, _ := ovpnTestManager(t, func(conn net.Conn) {
		defer conn.Close()
		_, _ = conn.Write([]byte("ENTER PASSWORD:"))
		sc := bufio.NewScanner(conn)
		for sc.Scan() {
			if sc.Text() == "test-mgmt-pw" {
				_, _ = conn.Write([]byte("SUCCESS: password is correct\r\n>INFO:OpenVPN Management Interface Version 5 -- type 'help' for more info\r\n>HOLD:Waiting for hold release:0\r\n"))
			}
		}
	})
	sub := o.events.subscribe()
	defer o.events.unsubscribe(sub)
	if _, err := o.start(ovpnStartParams{
		Name: "voice", Exe: "/apps/ember/openvpn/openvpn.exe",
		ConfigPath: "/apps/ember/openvpn/test.ovpn",
	}); err != nil {
		t.Fatal(err)
	}
	li := indexOf(launcher.spec.Args, "--log-append")
	if li < 0 {
		t.Fatalf("args %q carry no --log-append", launcher.spec.Args)
	}
	logFile := launcher.spec.Args[li+1]
	f, err := os.OpenFile(logFile, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	fmt.Fprintf(f, "2026-11-30 openvpn daemon voice line one\r\n")
	fmt.Fprintf(f, "NOTE: TLS handshake would be diagnosed here\r\n")
	f.Close()
	want := map[string]bool{"2026-11-30 openvpn daemon voice line one": false, "NOTE: TLS handshake would be diagnosed here": false}
	deadline := time.After(5 * time.Second)
	for {
		remaining := false
		for _, v := range want {
			if !v {
				remaining = true
			}
		}
		if !remaining {
			break
		}
		select {
		case ev := <-sub:
			if ev.Event != "proc.output" {
				continue
			}
			name, _ := ev.Data["name"].(string)
			line, _ := ev.Data["line"].(string)
			if _, ok := want[line]; ok {
				if name != "ovpn-voice" {
					t.Fatalf("tailed line carried proc name %q, want ovpn-voice", name)
				}
				want[line] = true
			}
		case <-deadline:
			t.Fatalf("daemon log lines not tailed into proc.output (got %v)", want)
		}
	}
	if _, err := o.stop("voice"); err != nil {
		t.Fatal(err)
	}
}

// Stop idempotency: repeated (and racing) ovpn.stop calls
// are no-ops after the first — the process manager is
// asked to stop the daemon exactly once, so service.log
// carries a single proc.stop / proc.stopped pair.
func TestOvpn2048StopIsIdempotent(t *testing.T) {
	o, _, _ := ovpnTestManager(t, func(conn net.Conn) {
		defer conn.Close()
		_, _ = conn.Write([]byte("ENTER PASSWORD:"))
		sc := bufio.NewScanner(conn)
		for sc.Scan() {
			if sc.Text() == "test-mgmt-pw" {
				_, _ = conn.Write([]byte("SUCCESS: password is correct\r\n>INFO:OpenVPN Management Interface Version 5 -- type 'help' for more info\r\n>HOLD:Waiting for hold release:0\r\n"))
			}
		}
	})
	if _, err := o.start(ovpnStartParams{
		Name: "stopme", Exe: "/apps/ember/openvpn/openvpn.exe",
		ConfigPath: "/apps/ember/openvpn/test.ovpn",
	}); err != nil {
		t.Fatal(err)
	}
	waitOvpnState(t, o, "stopme", "connecting")

	var buf bytes.Buffer
	var mu sync.Mutex
	old := log.Writer()
	log.SetOutput(&lockedWriter{mu: &mu, w: &buf})
	defer log.SetOutput(old)

	if _, err := o.stop("stopme"); err != nil {
		t.Fatal(err)
	}
	// Racing repeats: none may re-stop the daemon.
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _ = o.stop("stopme")
		}()
	}
	wg.Wait()
	if st := o.state("stopme"); st.State != "exited" {
		t.Fatalf("state after repeated stops = %+v, want exited", st)
	}
	mu.Lock()
	out := buf.String()
	mu.Unlock()
	if n := strings.Count(out, "proc.stop name=ovpn-stopme"); n != 1 {
		t.Fatalf("manager asked to stop the daemon %d times (log:\n%s), want exactly 1", n, out)
	}
	if n := strings.Count(out, "proc.stopped name=ovpn-stopme"); n != 1 {
		t.Fatalf("proc.stopped lines = %d (log:\n%s), want exactly 1", n, out)
	}
}

type lockedWriter struct {
	mu *sync.Mutex
	w  *bytes.Buffer
}

func (l *lockedWriter) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.w.Write(p)
}
