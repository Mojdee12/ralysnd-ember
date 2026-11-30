package main

import (
	"errors"
	"net"
	"strings"
	"testing"
	"time"
)

// BUILD 2048 CI fix round — OpenVPN attach budget locks.
//
// The dial retry loop in attach() was ~50 × 200 ms ≈ 10 s,
// too short when the daemon's management socket is slow to
// appear behind a cold first adapter-open (CI evidence: the
// daemon alive and logging, its management channel never
// opened inside 10 s). The production budget is ~30 s at the
// same cadence; the attachBudget field is the seam that lets
// tests pin it short, exactly like greetTimeout — the
// never-greets fake-mgmt case in ovpn_2048_test.go keeps
// failing fast through greetTimeout, and a channel that
// never OPENS fails fast here through the shortened budget,
// still naming the true reason.

func TestOvpnAttachBudgetDefault2048(t *testing.T) {
	o, _, _ := ovpnTestManager(t, func(conn net.Conn) { conn.Close() })
	if o.attachBudget != 30*time.Second {
		t.Fatalf("production attachBudget = %v, want 30s", o.attachBudget)
	}
	if o.greetTimeout != 15*time.Second {
		t.Fatalf("greetTimeout = %v, want the unchanged 15s", o.greetTimeout)
	}
}

func TestOvpnAttachNeverOpensFailsFast2048(t *testing.T) {
	o, _, _ := ovpnTestManager(t, func(conn net.Conn) { conn.Close() })
	o.dial = func(string) (net.Conn, error) {
		return nil, errors.New("connection refused")
	}
	o.attachBudget = 300 * time.Millisecond
	start := time.Now()
	startTestSession(t, o, "never-opens")
	st := waitOvpnState(t, o, "never-opens", "failed")
	if elapsed := time.Since(start); elapsed > 5*time.Second {
		t.Fatalf("never-opening channel took %v to fail — the attach budget seam did not bound it", elapsed)
	}
	if !strings.Contains(st.Message, "management channel never opened") {
		t.Fatalf("failure message %q does not name the true reason", st.Message)
	}
	assertOvpnTornDown(t, o, "never-opens")
}
