package main

import (
	"os/exec"
	"sync"
	"time"
)

// procHandle is the single waiter for the setup.exe process: exactly
// one goroutine calls Wait (the OS forbids a second one), and every
// other waiter observes the result through done. Portable on purpose
// (no Win32 in this file) so the done-state branch the cancel path
// depends on is unit-testable on Linux: requestCancel must treat an
// already-exited process as "just close" instead of driving the
// graceful-cancel path against a dead process (F1, BUILD 2059
// Phase 5 scan fix).
type procHandle struct {
	cmd     *exec.Cmd
	done    chan struct{}
	mu      sync.Mutex
	code    int // -1: killed / never started / wait error
	waitErr error
}

func newProcHandle(cmd *exec.Cmd) *procHandle {
	p := &procHandle{cmd: cmd, done: make(chan struct{}), code: -1}
	go func() {
		code := 0
		err := cmd.Wait()
		if err != nil {
			if ee, ok := err.(*exec.ExitError); ok {
				code = ee.ExitCode()
			} else {
				code = -1
			}
		}
		p.mu.Lock()
		p.code = code
		p.waitErr = err
		p.mu.Unlock()
		close(p.done)
	}()
	return p
}

// exited reports whether the process has already finished, without
// blocking: done is closed exactly once, by the waiter goroutine,
// the moment Wait returns.
func (p *procHandle) exited() bool {
	select {
	case <-p.done:
		return true
	default:
		return false
	}
}

// result waits up to timeout for the process to exit.
func (p *procHandle) result(timeout time.Duration) (int, bool) {
	select {
	case <-p.done:
		p.mu.Lock()
		defer p.mu.Unlock()
		return p.code, true
	case <-time.After(timeout):
		return 0, false
	}
}
