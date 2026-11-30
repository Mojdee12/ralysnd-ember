package main

import (
	"errors"
	"net"
	"strings"
	"testing"
	"time"
)

// SCAN 2048 locks — defects found by the independent
// obsessive scan (scan2048-obsessive-progress.md). Each
// lock was RED against the pre-fix tree and must stay
// GREEN; if one goes red again the defect is back.

// F-4 — the CI openvpn leg decides "attach proven" by
// string shape: a session whose terminal message does NOT
// start with "the management channel" is treated as a
// daemon-stated error (ciprobe.go: daemonError →
// attachOK). Every mgmtHandshake failure is a CHANNEL
// failure and must carry that prefix; the password-send
// failure returned "could not answer the management
// channel password prompt" — no prefix — so a session
// whose password was never delivered (hold never
// released) could satisfy the leg's attach proof.
type scan2048FailWriteConn struct{ net.Conn }

func (scan2048FailWriteConn) Write([]byte) (int, error) {
	return 0, errors.New("scan2048: write broken")
}

func TestScan2048OvpnHandshakeSendFailureCarriesChannelPrefix(t *testing.T) {
	o := &ovpnManager{greetTimeout: 2 * time.Second}
	s := &ovpnSession{conn: scan2048FailWriteConn{}, mgmtPw: "test-mgmt-pw"}
	lines := make(chan string, 1)
	lines <- "ENTER PASSWORD:"
	ok, msg := o.mgmtHandshake(s, lines)
	if ok {
		t.Fatal("handshake reported success against a connection whose writes fail")
	}
	if !strings.HasPrefix(msg, "the management channel") {
		t.Fatalf("handshake failure %q escapes the management-channel prefix the CI leg's attach-proof filter relies on", msg)
	}
}
