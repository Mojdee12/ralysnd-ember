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
//   (password file configured), per the round-4 WIRE
//   CAPTURE (OpenVPN 2.6.19), which overrides the round-3
//   assumption above: on connect the daemon sends exactly
//   "ENTER PASSWORD:" — 15 bytes, NO trailing CRLF,
//   NOTHING before it (no >INFO line precedes the prompt).
//   After the correct password: "SUCCESS: password is
//   correct" FIRST, then the >INFO line, then >HOLD.
//   After a WRONG password: no FAILURE line — the daemon
//   re-sends "ENTER PASSWORD:".
//
//   Round 3's handshake read lines until the landmarks,
//   which is correct in shape, but its fake sent
//   newline-terminated prompt lines and round 3's pump
//   was a line Scanner: against the real daemon the
//   UNTERMINATED prompt never scanned, the pump blocked
//   forever, and the session died at the greeting deadline
//   ("the management channel did not greet in time", CI
//   run 46333032859). The fake below greets EXACTLY like
//   the captured daemon, answers the password in the
//   captured order, then expects state on / bytecount 1 /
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
		// The real daemon's greeting, captured on the wire
		// (2048 fix round 4): exactly "ENTER PASSWORD:" —
		// 15 bytes, NO trailing CRLF, nothing before it.
		fmt.Fprintf(w, "ENTER PASSWORD:")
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
		// Captured verdict order: SUCCESS FIRST, then the
		// >INFO greeting line and the >HOLD notification
		// arrive AFTER it.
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
	o.greetTimeout = 2 * time.Second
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
// per the wire capture the daemon answers a wrong password
// by RE-SENDING "ENTER PASSWORD:" (a re-prompt; there is
// no FAILURE line), and the refusal must surface — the
// re-prompt lands in the verdict phase's default branch,
// not mistaken for a completed handshake.
func TestOvpn2048HandshakeRealGreetingRefused(t *testing.T) {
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
