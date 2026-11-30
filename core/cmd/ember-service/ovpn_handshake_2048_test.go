package main

import (
	"bufio"
	"fmt"
	"strings"
	"testing"
	"time"
)

// BUILD 2048 CI fix round 3 locks — the REAL daemon shapes
// that CI run 46329143149 proved the fake-mgmt locks missed:
//
//   DEFECT 1 — the real OpenVPN 2.6 management interface
//   (password file configured) greets with a >INFO line
//   FIRST and only then "ENTER PASSWORD:":
//
//       >INFO:OpenVPN Management Interface Version 5 -- type 'help' for more info
//       ENTER PASSWORD:
//
//   The shipped mgmtHandshake read exactly ONE line and
//   treated any non-"ENTER PASSWORD:" line as a
//   no-password greeting, so it consumed the >INFO line,
//   declared the handshake done, and never answered the
//   password prompt: the daemon waited for the password,
//   the driver waited for the daemon, and the session died
//   at the greeting deadline ("the management channel
//   closed during its password handshake"). The fake below
//   greets EXACTLY like the real daemon, answers the
//   password with an async >STATE line interleaved BEFORE
//   "SUCCESS:" (the SUCCESS check must tolerate >-prefixed
//   lines too), then expects state on / bytecount 1 /
//   hold release in the driver's established order and
//   emits >STATE.
//
//   DEFECT 2 — real `tapctl list` on the shipped 2.6.23
//   build prints ONE line per adapter, tab-separated:
//
//       {GUID}\t{name}
//
//   with NO separate driver line. parseTapctlList was
//   fixture-built for 3-line blocks and parsed ZERO
//   adapters from the real output. Both formats must
//   parse; an adapter listed in the one-line form has an
//   UNKNOWN driver — Ember's OWN named adapter is wintun
//   by construction (provisioning creates it with
//   --hwid wintun) and reuses as wintun, while a FOREIGN
//   adapter with an unknown driver must never be adopted.

// ---- DEFECT 1: the real greeting shape ----

func TestOvpn2048HandshakeRealGreetingShape(t *testing.T) {
	got := make(chan string, 16)
	port := realMgmtDaemon(t, func(w *bufio.Writer, r *bufio.Reader) {
		// The real daemon's greeting, verbatim shape:
		// >INFO first, ENTER PASSWORD: second.
		fmt.Fprintf(w, ">INFO:OpenVPN Management Interface Version 5 -- type 'help' for more info\r\nENTER PASSWORD:\r\n")
		w.Flush()
		pw, err := r.ReadString('\n')
		if err != nil {
			return
		}
		got <- "pw:" + strings.TrimSpace(pw)
		if strings.TrimSpace(pw) != "test-mgmt-pw" {
			// The real daemon accepts no command before
			// the password: a non-password line is a
			// failed password attempt and the channel
			// dies — it is NOT a successful handshake.
			return
		}
		// An async notification interleaved BEFORE the
		// SUCCESS line: the password verdict reader must
		// tolerate >-prefixed lines, not refuse on them.
		fmt.Fprintf(w, ">STATE:1700000000,WAIT,,,\r\n")
		fmt.Fprintf(w, "SUCCESS: password is correct\r\n")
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
	startTestSession(t, o, "hs-real")

	st := waitOvpnState(t, o, "hs-real", "connected")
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
		t.Fatalf("handshake sequence = %q, want the password answered BEFORE the enable lines", seq)
	}
	if _, err := o.stop("hs-real"); err != nil {
		t.Fatal(err)
	}
}

// The real greeting shape with a WRONG-password verdict:
// the daemon answers FAILURE after the password, and the
// refusal must surface — with the >INFO line consumed as
// part of the greeting, not mistaken for the prompt's
// answer or for a completed handshake.
func TestOvpn2048HandshakeRealGreetingRefused(t *testing.T) {
	port := realMgmtDaemon(t, func(w *bufio.Writer, r *bufio.Reader) {
		fmt.Fprintf(w, ">INFO:OpenVPN Management Interface Version 5 -- type 'help' for more info\r\nENTER PASSWORD:\r\n")
		w.Flush()
		if _, err := r.ReadString('\n'); err != nil {
			return
		}
		fmt.Fprintf(w, "FAILURE: password check failed\r\n")
		w.Flush()
	})
	o := realDialManager(t, port)
	startTestSession(t, o, "hs-real-refused")
	st := waitOvpnState(t, o, "hs-real-refused", "failed")
	if !strings.Contains(st.Message, "refused") || !strings.Contains(st.Message, "password") {
		t.Fatalf("failure message %q does not surface the password refusal", st.Message)
	}
	assertOvpnTornDown(t, o, "hs-real-refused")
}

// ---- DEFECT 2: the real tapctl list shape ----

// The REAL captured one-line form (CI run 46329143149,
// shipped 2.6.23 build): "{GUID}\t{name}" per adapter, CRLF.
const tapctlOneLineOwn = "{8E6B5A41-3F2C-4D7E-9A01-5C4B8D2E6F70}\tRalysnd Ember OpenVPN\r\n"
const tapctlOneLineForeign = "{F1A2B3C4-D5E6-47A8-B9C0-1D2E3F4A5B6C}\tLocal Area Connection 2\r\n"

// The 3-line block form the parser was built for.
const tapctlThreeLineOwn = "{11111111-2222-3333-4444-555555555555}\r\nRalysnd Ember OpenVPN\r\nWintun\r\n\r\n"
const tapctlThreeLineTap = "{AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE}\r\nLocal Area Connection 2\r\nTAP-Windows Adapter V9\r\n\r\n"

func TestOvpn2048ParseTapctlRealOneLineOwnIsWintun(t *testing.T) {
	adapters := parseTapctlList(tapctlOneLineForeign + tapctlOneLineOwn)
	if len(adapters) != 2 {
		t.Fatalf("parsed %d adapters from the real one-line tapctl output, want 2: %+v", len(adapters), adapters)
	}
	own := adapters[1]
	if own.Name != ovpnAdapterName {
		t.Fatalf("adapter[1] = %+v, want Ember's own adapter %q", own, ovpnAdapterName)
	}
	// Our own adapter carries NO driver line in this
	// format, but it is wintun BY CONSTRUCTION — Ember
	// creates it with `tapctl create --hwid wintun` — so
	// it must reuse as wintun, never with an empty pin.
	if own.Driver != "wintun" {
		t.Fatalf("own adapter driver = %q, want \"wintun\" (by construction)", own.Driver)
	}
	// The foreign adapter's driver is genuinely unknown
	// in this format: it must NOT gain an invented one.
	if adapters[0].Driver != "" {
		t.Fatalf("foreign one-line adapter driver = %q, want \"\" (unknown — not adoptable)", adapters[0].Driver)
	}
}

func TestOvpn2048ParseTapctlThreeLineUnchanged(t *testing.T) {
	adapters := parseTapctlList(tapctlThreeLineTap + tapctlThreeLineOwn)
	if len(adapters) != 2 {
		t.Fatalf("parsed %d adapters from the 3-line tapctl output, want 2: %+v", len(adapters), adapters)
	}
	if adapters[0].Name != "Local Area Connection 2" || adapters[0].Driver != "tap-windows6" {
		t.Fatalf("adapter[0] = %+v, want {Local Area Connection 2 tap-windows6}", adapters[0])
	}
	if adapters[1].Name != ovpnAdapterName || adapters[1].Driver != "wintun" {
		t.Fatalf("adapter[1] = %+v, want {%s wintun}", adapters[1], ovpnAdapterName)
	}
}

// Provisioning over the REAL one-line listing: Ember's
// own adapter is FOUND and reused as wintun — no create
// is issued (the old parser found zero adapters, so reuse
// never happened in production).
func TestOvpn2048ProvisionReusesOwnFromRealOneLine(t *testing.T) {
	old := tapctlRunner
	defer func() { tapctlRunner = old }()
	created := false
	tapctlRunner = func(path string, args ...string) (string, error) {
		if len(args) > 0 && args[0] == "create" {
			created = true
			return "", nil
		}
		return tapctlOneLineForeign + tapctlOneLineOwn, nil
	}
	a, err := provisionOvpnAdapter("tapctl.exe")
	if err != nil {
		t.Fatal(err)
	}
	if created {
		t.Fatal("tapctl create was issued even though Ember's own adapter is in the one-line listing — reuse was not found")
	}
	if a.Name != ovpnAdapterName || a.Driver != "wintun" {
		t.Fatalf("adapter = %+v, want Ember's own {%s wintun} reused", a, ovpnAdapterName)
	}
}

// A foreign-only one-line listing: the foreign adapter's
// driver is unknown, so it must NOT be adopted —
// provisioning CREATES Ember's own adapter instead, and
// if creation fails the create failure is the honest
// error (still no adoption).
func TestOvpn2048ProvisionForeignOneLineNeverAdopted(t *testing.T) {
	old := tapctlRunner
	defer func() { tapctlRunner = old }()

	// Create succeeds: the create path is taken and the
	// adapter returned is Ember's OWN, never the foreign
	// one.
	lists := []string{tapctlOneLineForeign, tapctlOneLineForeign + tapctlOneLineOwn}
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
		t.Fatal("provisioning adopted (or skipped past) the foreign one-line adapter without creating Ember's own")
	}
	if a.Name != ovpnAdapterName || a.Driver != "wintun" {
		t.Fatalf("adapter = %+v, want Ember's own {%s wintun} from the create path", a, ovpnAdapterName)
	}

	// Create FAILS: still no adoption of the
	// unknown-driver foreign adapter — the create
	// failure surfaces.
	tapctlRunner = func(path string, args ...string) (string, error) {
		if len(args) > 0 && args[0] == "create" {
			return "tapctl: cannot create", fmt.Errorf("exit status 1")
		}
		return tapctlOneLineForeign, nil
	}
	if _, err := provisionOvpnAdapter("tapctl.exe"); err == nil {
		t.Fatal("provisioning succeeded by adopting a foreign adapter whose driver is unknown (one-line form) after create failed")
	}
}
