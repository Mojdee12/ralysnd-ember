package main

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"
)

// 2044 Workstream A regression locks: full lifecycle logging
// shapes + TUN diagnosability. The behavioural core: a bridge
// that fails must leave a tun.state whose message names the
// bridge's exit code AND its last ERROR/stderr line — the
// exact evidence that was missing on the owner's PC, where a
// Psiphon TUN connect died with only "(last state: idle)".

func pollTun(t *testing.T, c *pipeClient, want string, d time.Duration) tunState {
	t.Helper()
	deadline := time.Now().Add(d)
	var ts tunState
	for {
		st, err := c.call("tun.state", nil)
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(st, &ts); err != nil {
			t.Fatal(err)
		}
		if ts.State == want || time.Now().After(deadline) {
			return ts
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestTunBridgeErrorCarriesExitCodeAndLine(t *testing.T) {
	bridge := newFakeChild(888, []childLine{
		{Stream: "stderr", Line: "ember-tun-bridge: start proxy=127.0.0.1:10811"},
		{Stream: "stdout", Line: "ERROR service-missing the TUN service is not installed"},
	}, 1)
	_, ln := testServer(t, map[string]*fakeChild{"ember-tun-bridge.exe": bridge})
	c := dial(t, ln)
	if _, err := c.call("tun.start", map[string]interface{}{
		"name": "psiphon", "exe": "/apps/ember/core/ember-tun-bridge.exe", "socksPort": 10811,
	}); err != nil {
		t.Fatal(err)
	}
	go bridge.finish()
	ts := pollTun(t, c, "failed", 5*time.Second)
	if ts.State != "failed" && ts.State != "down" {
		t.Fatalf("state = %q, want failed/down", ts.State)
	}
	// After the exit is recorded the message must carry BOTH
	// the exit code and the bridge's own error text.
	deadline := time.Now().Add(5 * time.Second)
	for {
		st, _ := c.call("tun.state", nil)
		_ = json.Unmarshal(st, &ts)
		if strings.Contains(ts.Message, "code 1") && strings.Contains(ts.Message, "service-missing") {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("message %q does not carry exit code + error line (exitCode=%d lastError=%q)", ts.Message, ts.ExitCode, ts.LastError)
		}
		time.Sleep(20 * time.Millisecond)
	}
	if ts.ExitCode != 1 {
		t.Fatalf("exitCode = %d, want 1", ts.ExitCode)
	}
	if ts.LastError == "" {
		t.Fatal("lastError is empty")
	}
}

func TestTunBridgeSilentDeathCarriesStderrLine(t *testing.T) {
	// A bridge that dies WITHOUT its ERROR protocol — only a
	// stderr stage line — must still be diagnosable: the
	// stderr line is the last error.
	bridge := newFakeChild(889, []childLine{
		{Stream: "stderr", Line: "hello ok: service=2.2.0 protocol=2"},
		{Stream: "stderr", Line: "open failed: wintun adapter in use"},
	}, 1)
	_, ln := testServer(t, map[string]*fakeChild{"ember-tun-bridge.exe": bridge})
	c := dial(t, ln)
	if _, err := c.call("tun.start", map[string]interface{}{
		"name": "xray", "exe": "/apps/ember/core/ember-tun-bridge.exe", "socksPort": 10808,
	}); err != nil {
		t.Fatal(err)
	}
	go bridge.finish()
	ts := pollTun(t, c, "down", 5*time.Second)
	if ts.State != "down" {
		t.Fatalf("state = %q, want down", ts.State)
	}
	if !strings.Contains(ts.Message, "code 1") || !strings.Contains(ts.Message, "wintun adapter in use") {
		t.Fatalf("message %q does not carry exit code + stderr line", ts.Message)
	}
	if ts.ExitCode != 1 {
		t.Fatalf("exitCode = %d, want 1", ts.ExitCode)
	}
}

func TestManagerRecordsLastErrorLine(t *testing.T) {
	child := newFakeChild(777, []childLine{
		{Stream: "stdout", Line: "ready"},
		{Stream: "stderr", Line: "bind: address already in use"},
	}, 3)
	_, ln := testServer(t, map[string]*fakeChild{"aether.exe": child})
	c := dial(t, ln)
	if _, err := c.call("proc.start", map[string]interface{}{
		"name": "aether-masque", "exe": "/apps/ember/aether/aether.exe",
	}); err != nil {
		t.Fatal(err)
	}
	go child.finish()
	if _, ok := c.waitExit("aether-masque", 5*time.Second); !ok {
		t.Fatal("no exit event")
	}
	st, err := c.call("proc.state", map[string]interface{}{"name": "aether-masque"})
	if err != nil {
		t.Fatal(err)
	}
	var ps procState
	if err := json.Unmarshal(st, &ps); err != nil {
		t.Fatal(err)
	}
	if ps.LastErrorLine != "bind: address already in use" {
		t.Fatalf("lastErrorLine = %q", ps.LastErrorLine)
	}
}

// Source pins: the lifecycle logging must not silently
// disappear in a later refactor (the 2043 lesson — a gate
// that can vanish is not a gate).
func TestLifecycleLoggingPins2044(t *testing.T) {
	mgr, err := os.ReadFile("manager.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		"proc.start name=",
		"proc.started name=",
		"proc.exit name=",
		"proc.stop name=",
		"isTunProc",
	} {
		if !strings.Contains(string(mgr), want) {
			t.Fatalf("manager.go lost the 2044 lifecycle log %q", want)
		}
	}
	tun, err := os.ReadFile("tun.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		"tun.start request",
		"tun.state %s %s -> %s",
		"bridgeFailureMessage",
		"lastStderrLine",
		"lastErrorLine",
	} {
		if !strings.Contains(string(tun), want) {
			t.Fatalf("tun.go lost the 2044 diagnosability piece %q", want)
		}
	}
	ci, err := os.ReadFile("ciprobe.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"runTunProbe", "runBridgeProbe", "runMatrixProbe", "runSocksServe"} {
		if !strings.Contains(string(ci), want) {
			t.Fatalf("ciprobe.go lost %q", want)
		}
	}
}
