package main

import (
	"errors"
	"fmt"
	"testing"
	"time"
)

// BUILD 2047 regression lock — the Lantern pipe authenticate
// step must ride out transient ERROR_PIPE_BUSY answers instead
// of failing the whole call. CI run 46280481485's Lantern leg
// failed for 25 s of polls on "open the Lantern pipe: All pipe
// instances are busy": the readiness probe's connection closed,
// the one-shot authenticate open landed in the daemon's
// pipe-instance recycle window, and every poll repeated the
// race. These tests go RED if retryOnPipeBusy stops retrying
// busy answers, swallows a real error, or retries a real error.
func TestRetryOnPipeBusy2047(t *testing.T) {
	busy := func() error { return fmt.Errorf("open the Lantern pipe: %w", errLanternPipeBusy) }

	// Busy twice, then success: the call must land.
	attempts := 0
	err := retryOnPipeBusy(func() error {
		attempts++
		if attempts < 3 {
			return busy()
		}
		return nil
	}, 2*time.Second)
	if err != nil {
		t.Fatalf("busy-then-success must succeed, got %v", err)
	}
	if attempts != 3 {
		t.Fatalf("expected 3 attempts, got %d", attempts)
	}

	// Busy forever: the budget expires and the busy error is
	// what surfaces — after more than one attempt.
	attempts = 0
	err = retryOnPipeBusy(func() error {
		attempts++
		return busy()
	}, 300*time.Millisecond)
	if !errors.Is(err, errLanternPipeBusy) {
		t.Fatalf("budget expiry must surface the busy error, got %v", err)
	}
	if attempts < 2 {
		t.Fatalf("expected retries within the budget, got %d attempt(s)", attempts)
	}

	// A real error is returned at once, never retried.
	real := errors.New("the Lantern pipe is answered by an unexpected process")
	attempts = 0
	err = retryOnPipeBusy(func() error {
		attempts++
		return real
	}, 2*time.Second)
	if !errors.Is(err, real) {
		t.Fatalf("non-busy error must pass through, got %v", err)
	}
	if attempts != 1 {
		t.Fatalf("non-busy error must not be retried, got %d attempts", attempts)
	}
}
