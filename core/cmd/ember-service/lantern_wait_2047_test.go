package main

import (
	"context"
	"errors"
	"net"
	"strings"
	"testing"
	"time"
)

// BUILD 2047 regression lock — Lantern pipe readiness. On the
// owner's PC the daemon was spawned on first use and the ONE
// lantern.call fired ~1 s later met "open the Lantern pipe:
// The system cannot find the file specified"; nothing retried
// while the daemon ran healthily for 72 s. httpClient must
// now WAIT for the pipe (dial with backoff) before it
// authenticates. These tests drive the real httpClient with
// stub dial/authenticate: a pipe that appears on the third
// dial must be waited out; a pipe that never appears must
// fail with the readiness error, not the old one-shot
// authenticate error.

type stubConn struct{ net.Conn }

func (stubConn) Close() error                       { return nil }
func (stubConn) Read(b []byte) (int, error)         { return 0, errors.New("stub") }
func (stubConn) Write(b []byte) (int, error)        { return len(b), nil }
func (stubConn) LocalAddr() net.Addr                { return nil }
func (stubConn) RemoteAddr() net.Addr               { return nil }
func (stubConn) SetDeadline(t time.Time) error      { return nil }
func (stubConn) SetReadDeadline(t time.Time) error  { return nil }
func (stubConn) SetWriteDeadline(t time.Time) error { return nil }

func lanternWithStubs(t *testing.T, dial func(ctx context.Context) (net.Conn, error)) *lanternManager {
	t.Helper()
	events := newBroadcaster()
	roots := newRootSet([]string{"/apps/ember"})
	// A daemon child that stays alive until stopped (the
	// fakeLauncher fallback child exits on its own after
	// ~10 ms, which would trip the exited-daemon branch).
	daemon := newFakeChild(777, nil, 0)
	mgr := newManager(fakeLauncher{children: map[string]*fakeChild{"lanternd.exe": daemon}}, events, roots)
	if _, err := mgr.start(procSpec{Name: lanternProcName, Exe: "/apps/ember/lantern/lanternd.exe"}); err != nil {
		t.Fatalf("start stub daemon: %v", err)
	}
	t.Cleanup(func() { _, _ = mgr.stop(lanternProcName) })
	l := newLanternManager(mgr)
	l.authenticate = func(pid int, exePath string) error { return nil }
	l.dial = dial
	l.exePath = "/apps/ember/lantern/lanternd.exe"
	return l
}

func TestLanternClientWaitsForPipeToAppear(t *testing.T) {
	attempts := 0
	l := lanternWithStubs(t, func(ctx context.Context) (net.Conn, error) {
		attempts++
		if attempts < 3 {
			return nil, errors.New("pipe not found")
		}
		return stubConn{}, nil
	})
	l.waitPipe = func() error { return l.waitForPipe(5 * time.Second) }
	if _, err := l.httpClient(); err != nil {
		t.Fatalf("httpClient failed although the pipe appeared on dial 3: %v", err)
	}
	if attempts < 3 {
		t.Fatalf("httpClient did not wait for the pipe (dial attempts=%d)", attempts)
	}
}

func TestLanternClientFailsWhenPipeNeverAppears(t *testing.T) {
	l := lanternWithStubs(t, func(ctx context.Context) (net.Conn, error) {
		return nil, errors.New("pipe not found")
	})
	l.waitPipe = func() error { return l.waitForPipe(600 * time.Millisecond) }
	_, err := l.httpClient()
	if err == nil {
		t.Fatal("httpClient succeeded with no pipe — readiness is not being waited on")
	}
	if got := err.Error(); !strings.Contains(got, "did not appear") {
		t.Fatalf("error does not name the readiness failure: %q", got)
	}
}
