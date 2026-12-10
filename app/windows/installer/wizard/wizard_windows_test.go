//go:build windows

// BUILD 2061 (GATE) — Windows-only behavioural locks for the
// ready watchdog (H1 epoch, L2 stale ready). These run only on
// Windows (`go test` on a Windows machine): the Locks stage
// does not run the wizard suite in CI, so the human Windows
// run is their venue; the portable source pins in
// wizard_test.go run everywhere and pin the same discipline.
// They use a bare &wizard{}: no WebView is created. The stale
// paths under test return before any UI call (no MessageBox,
// no Terminate), so if the guard ever regresses the test
// panics on the nil WebView instead of hanging on a dialog —
// a loud failure, never a silent pass.
package main

import "testing"

// TestReadyWatchdogStaleTimerIsNoop (H1): a timer whose
// callback is already running when showPage re-arms the
// watchdog must be a no-op. The re-arm bumps the epoch; the
// stale callback carries the old epoch and must return without
// showing an error, terminating the wizard, or niling the
// re-armed timer.
func TestReadyWatchdogStaleTimerIsNoop(t *testing.T) {
	wz := &wizard{}
	wz.armReadyWatchdog("welcome")
	staleEpoch := wz.readyEpoch
	// Re-arm for the next page: the first timer is now stale.
	wz.armReadyWatchdog("folder")
	// Invoke the stale callback directly: it must return
	// without any side effect.
	wz.onPageReadyTimeout("welcome", staleEpoch)
	wz.readyMu.Lock()
	timerArmed := wz.readyTimer != nil
	seen := wz.readySeen
	wz.readyMu.Unlock()
	wz.mu.Lock()
	closed := wz.closed
	wz.mu.Unlock()
	if timerArmed == false {
		t.Fatal("stale watchdog timer nilled the re-armed timer (H1)")
	}
	if closed {
		t.Fatal("stale watchdog timer terminated the wizard (H1)")
	}
	if seen {
		t.Fatal("stale watchdog timer touched readySeen (H1)")
	}
}

// TestStaleReadyIgnored (L2): a ready from a page that is not
// current must be ignored — it must not disarm the current
// page's watchdog and must not set readySeen — while the
// current page's own ready still disarms it.
func TestStaleReadyIgnored(t *testing.T) {
	wz := &wizard{}
	wz.page = "welcome"
	wz.armReadyWatchdog("welcome")
	if _, err := wz.call("ready", "folder"); err != nil {
		t.Fatalf("stale ready returned an error: %v", err)
	}
	wz.readyMu.Lock()
	armed := wz.readyTimer != nil
	seen := wz.readySeen
	wz.readyMu.Unlock()
	if !armed {
		t.Fatal("stale ready disarmed the current page's watchdog (L2)")
	}
	if seen {
		t.Fatal("stale ready set readySeen for the wrong page (L2)")
	}
	if _, err := wz.call("ready", "welcome"); err != nil {
		t.Fatalf("current ready returned an error: %v", err)
	}
	wz.readyMu.Lock()
	armed = wz.readyTimer != nil
	seen = wz.readySeen
	wz.readyMu.Unlock()
	if armed {
		t.Fatal("current ready did not disarm the watchdog (L2)")
	}
	if !seen {
		t.Fatal("current ready did not set readySeen (L2)")
	}
}
