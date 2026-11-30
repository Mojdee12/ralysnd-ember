package main

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// RETIRED — BUILD 2050 (scan 2050 F-04). This file is part
// of the retired ember-service package (see main.go's
// tombstone). Its tests are executed by NO gate:
// build-windows.ps1's Go gate deliberately excludes
// ./cmd/ember-service/ because the binary is not built or
// shipped anymore, and the pipe contract these tests locked
// is retired with it — the successor locks are the 2050 host
// stub suites (foundation2050 / integration2050 /
// harness2050 / installer2050), which DO run in the build.
// Nothing in this file is a live lock; do not quote it as
// one, and do not re-pin its constants (including the
// BuildNumber = 2050 source pin in TestPinBuildSmoke2043 —
// its subject, the build script's stamped default, lives at
// scripts/build-windows.ps1 and is guarded by the shipped
// build itself, not by this file). The file remains as the
// 2043 contract's historical record, verbatim below.
//
// Regression locks for the 2043 pipe-gate fix (the 2042
// install failure on the owner's PC: service RUNNING, hello
// never answered, rollback). Each test was verified to FAIL
// against the pre-fix behaviour where the pre-fix code path
// still exists to run against (critical_fix_regression_lock):
// the source pins below fail on the 2042 tree by construction,
// and the gate tests pin the admission contract the old
// write-timing-dependent identifier could not honour.

const (
	gateOwnerSID = "S-1-5-21-1000-1000-1000-1001"
	gateOtherSID = "S-1-5-21-1000-1000-1000-1002"
)

// The core regression: a client that has connected but has NOT
// written its first frame yet must still be admittable. The
// 2042 identifier (ImpersonateNamedPipeClient at Accept time)
// errored in exactly this state — impersonation needs a first
// message — so every hello from a slow-to-write client was
// refused. The 2043 identifier resolves process identity,
// which exists from connect time; this test models that
// contract: identify() is called while wroteFirstFrame is
// still false, resolves the owner, and admission succeeds.
func TestGateAdmitsOwnerBeforeFirstWrite(t *testing.T) {
	wroteFirstFrame := false
	identify := func() (string, error) {
		if wroteFirstFrame {
			t.Fatal("identify was deferred until after the first write — the 2042 race shape")
		}
		return gateOwnerSID, nil
	}
	ok, reason := admitPipeClient(gateOwnerSID, identify)
	if !ok {
		t.Fatalf("owner refused before its first write: %s", reason)
	}
}

// A different interactive user is still refused (the C2
// boundary itself is unchanged), with a reason that names
// both SIDs for the service log.
func TestGateRefusesSIDMismatchWithReason(t *testing.T) {
	ok, reason := admitPipeClient(gateOwnerSID, func() (string, error) {
		return gateOtherSID, nil
	})
	if ok {
		t.Fatal("a non-owner SID was admitted")
	}
	if !strings.Contains(reason, gateOtherSID) || !strings.Contains(reason, gateOwnerSID) {
		t.Fatalf("refusal reason must name both SIDs, got: %s", reason)
	}
}

// An identifier failure refuses (never admits an unknown
// client) and the reason carries the underlying error.
func TestGateRefusesUnidentifiableClient(t *testing.T) {
	ok, reason := admitPipeClient(gateOwnerSID, func() (string, error) {
		return "", errors.New("kaboom-identify")
	})
	if ok {
		t.Fatal("an unidentifiable client was admitted")
	}
	if !strings.Contains(reason, "kaboom-identify") {
		t.Fatalf("refusal reason must carry the identify error, got: %s", reason)
	}
}

// An empty client SID (identifier resolved nothing) refuses.
func TestGateRefusesEmptyClientSID(t *testing.T) {
	ok, _ := admitPipeClient(gateOwnerSID, func() (string, error) {
		return "", nil
	})
	if ok {
		t.Fatal("an empty client SID was admitted")
	}
}

// No recorded owner disables the gate (dev/console/portable)
// and the identifier is never consulted.
func TestGateDisabledWithoutRecordedOwner(t *testing.T) {
	ok, reason := admitPipeClient("", func() (string, error) {
		t.Fatal("identify consulted with no recorded owner")
		return "", nil
	})
	if !ok || reason != "" {
		t.Fatalf("gate disabled must admit silently, got ok=%v reason=%q", ok, reason)
	}
}

// verifyPipeHello's timeout must distinguish the failure
// classes and carry the last error (2043 requirement): the
// 2042 message was the bare timeout sentence for every cause.
func TestHelloTimeoutErrorDistinguishesClasses(t *testing.T) {
	classes := []struct {
		class   helloAttemptClass
		wantSub string
	}{
		{helloDialFailed, "dial failure"},
		{helloClosedByService, "closed by the service"},
		{helloCallFailed, "hello call failed"},
	}
	for _, tc := range classes {
		err := helloTimeoutError(20*time.Second, 47, tc.class, errors.New("marker-err"))
		msg := err.Error()
		if !strings.HasPrefix(msg, "the service is RUNNING but its pipe did not answer a hello within 20s") {
			t.Fatalf("class %v: historical leading sentence lost: %s", tc.class, msg)
		}
		if !strings.Contains(msg, tc.wantSub) {
			t.Fatalf("class %v: message must name the class (%q): %s", tc.class, tc.wantSub, msg)
		}
		if !strings.Contains(msg, "marker-err") || !strings.Contains(msg, "47 attempts") {
			t.Fatalf("class %v: message must carry the last error and the attempt count: %s", tc.class, msg)
		}
		if !strings.Contains(msg, "service.log") {
			t.Fatalf("class %v: message must point at the service log: %s", tc.class, msg)
		}
	}
}

func TestClassifyHelloError(t *testing.T) {
	if got := classifyHelloError("dial", errors.New("anything")); got != helloDialFailed {
		t.Fatalf("dial stage must classify as dial failure, got %v", got)
	}
	if got := classifyHelloError("call", errors.New("hello: connection closed")); got != helloClosedByService {
		t.Fatalf("closed connection must classify as closed-by-service, got %v", got)
	}
	if got := classifyHelloError("call", io.EOF); got != helloClosedByService {
		t.Fatalf("EOF must classify as closed-by-service, got %v", got)
	}
	// ERROR_PIPE_ENDED's message text (adversarial M3).
	if got := classifyHelloError("call", errors.New("read: The pipe has been ended.")); got != helloClosedByService {
		t.Fatalf("a pipe-ended error must classify as closed-by-service, got %v", got)
	}
	if got := classifyHelloError("call", errors.New("hello: unsupported protocol version")); got != helloCallFailed {
		t.Fatalf("an answered error frame must classify as call failure, got %v", got)
	}
}

// Source pins: the write-timing-dependent identifier must
// never come back, and the install/CI surfaces must keep the
// 2043 diagnostics wired. These fail on the 2042 tree by
// construction.
func TestPinNoImpersonationIdentifier(t *testing.T) {
	b, err := os.ReadFile("serve_windows.go")
	if err != nil {
		t.Fatal(err)
	}
	src := string(b)
	// Code tokens only (the fix's own comments name the API
	// they replaced): a lazy-proc binding or a call through it
	// is the race coming back.
	if strings.Contains(src, `NewProc("ImpersonateNamedPipeClient")`) ||
		strings.Contains(src, "procImpersonateNamedPipeClient") {
		t.Fatal("serve_windows.go binds or calls ImpersonateNamedPipeClient — the 2042 install-failure race is back")
	}
	if !strings.Contains(src, "GetNamedPipeClientProcessId") {
		t.Fatal("serve_windows.go must identify pipe clients by process id (GetNamedPipeClientProcessId)")
	}
	if !strings.Contains(src, "admitPipeClient(") {
		t.Fatal("serve_windows.go Accept must decide through admitPipeClient")
	}
}

func TestPinVerifySurfacesLastError(t *testing.T) {
	b, err := os.ReadFile("install_windows.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), "helloTimeoutError(") {
		t.Fatal("verifyPipeHello must surface the last attempt's error via helloTimeoutError")
	}
}

func TestPinServiceLogWired(t *testing.T) {
	for _, f := range []string{"serve_windows.go", "serve_other.go"} {
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(b), "initServiceLog()") {
			t.Fatalf("%s must initialise the service log file (initServiceLog)", f)
		}
	}
}

func TestPinBuildSmoke2043(t *testing.T) {
	p := filepath.Join("..", "..", "..", "scripts", "build-windows.ps1")
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	src := string(b)
	if !strings.Contains(src, "delayprobe") {
		t.Fatal("build-windows.ps1 smoke must run the delayprobe (2043 regression proof)")
	}
	if !strings.Contains(src, "ea708f2a5f2b466e6e4ea9c06a81957f42ed67bd") {
		t.Fatal("build-windows.ps1 smoke must install the previous shipped service (ea708f2, build 2046 — the build the owner was delivered) before upgrading over it")
	}
	if !strings.Contains(src, "BuildNumber = 2050") {
		t.Fatal("build-windows.ps1 must stamp build 2050")
	}
	// Adversarial fix-round pins: the gate must not be able to
	// skip itself silently on CI, the delayprobe must carry
	// its control, and the smoke must assert the service log
	// exists. Fix round 1 (H2): the positive control alone did
	// not discriminate — a disabled gate also accepts. The
	// smoke must ALSO run a NON-OWNER control against the
	// freshly installed service (rewrite service.json's
	// ownerSid to a foreign SID; the delayprobe must then be
	// REFUSED, then pass again once the real owner SID is
	// restored). These pins are on CODE tokens — the throw
	// string, the bogus SID literal and the ownerSid restore
	// assignment — not on prose: deleting the control's code
	// while keeping its comments must fail this test.
	if !strings.Contains(src, "SMOKE: non-owner control FAILED") {
		t.Fatal("build-windows.ps1 smoke must run the non-owner gate control (its throw string is missing)")
	}
	if !strings.Contains(src, "S-1-5-21-1111111111-2222222222-3333333333-4444") {
		t.Fatal("build-windows.ps1 non-owner control must rewrite ownerSid to the bogus foreign SID literal")
	}
	if !strings.Contains(src, ".ownerSid = $ownerSid") {
		t.Fatal("build-windows.ps1 non-owner control must restore the real ownerSid after the refusal")
	}
	if !strings.Contains(src, "$env:CI") {
		t.Fatal("build-windows.ps1 smoke must fail a non-elevated CI run instead of skipping the gate")
	}
	if !strings.Contains(src, "service.log") {
		t.Fatal("build-windows.ps1 smoke must assert service.log is created")
	}
	// firefox-vpn-tun.exe is built -H windowsgui: a bare `&`
	// invocation neither waits nor sets $LASTEXITCODE, so the
	// TUN-leg install check read a stale code (run 46205078432
	// failed a healthy install on the stub assertion's 2; the
	// run before passed on a stale 0). The waited Start-Process
	// shape is pinned; the bare shape is banned.
	if strings.Contains(src, "& $tunSvcExe2044 install") {
		t.Fatal("build-windows.ps1 must not invoke the GUI-subsystem firefox-vpn-tun install with a bare & (stale $LASTEXITCODE)")
	}
	if !strings.Contains(src, "Start-Process $tunSvcExe2044 -ArgumentList 'install' -Wait -PassThru") {
		t.Fatal("build-windows.ps1 TUN leg must install firefox-vpn-tun via waited Start-Process and check its real exit code")
	}
}

// The service log must reach the file even when stderr is a
// dead handle (adversarial H1): the tee writes both legs
// independently; an order-dependent MultiWriter over stderr
// first is the banned shape.
func TestPinLogTeeIndependentLegs(t *testing.T) {
	b, err := os.ReadFile("logfile.go")
	if err != nil {
		t.Fatal(err)
	}
	src := string(b)
	if !strings.Contains(src, "logTee{") {
		t.Fatal("logfile.go must install the independent-legs logTee")
	}
	if strings.Contains(src, "io.MultiWriter(os.Stderr") {
		t.Fatal("logfile.go must not order stderr first in an io.MultiWriter (H1: a dead stderr starves the file)")
	}
}
