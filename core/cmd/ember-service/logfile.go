package main

import (
	"io"
	"log"
	"os"
	"path/filepath"
	"sync"
)

// serviceLogMaxBytes caps the service log file at startup;
// when the file at startup is already past the cap it is
// renamed to service.log.old (one generation kept) and a
// fresh file starts.
const serviceLogMaxBytes = 1 << 20

// serviceLogRotateBytes is the MID-LIFE cap (H1, fix round 1):
// the rotating writer rolls service.log to service.log.old
// whenever the active file passes this size, within the same
// service lifetime. 2044 made the log chatty (every engine's
// stderr is mirrored into it) and the service runs for weeks
// between restarts, so the startup-only check left growth
// unbounded until the disk filled.
const serviceLogRotateBytes = 4 << 20

var serviceLogOnce sync.Once

// initServiceLog points the standard logger at service.log in
// the folder that already holds service.json and
// install-result.json (%ProgramData%\Ralysnd Ember), tee'd
// with stderr. Under the SCM the service's stderr goes
// nowhere, which made 2042's pipe refusals undiagnosable on a
// real machine — every refusal reason was logged into the
// void. Best-effort by design: any failure here leaves
// stderr-only logging and never blocks the service starting.
func initServiceLog() {
	serviceLogOnce.Do(func() {
		dir := filepath.Dir(configPath())
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return
		}
		p := filepath.Join(dir, "service.log")
		if st, err := os.Stat(p); err == nil && st.Size() >= serviceLogMaxBytes {
			_ = os.Rename(p, p+".old")
		}
		w, err := newRotatingLogWriter(p, serviceLogRotateBytes)
		if err != nil {
			return
		}
		log.SetOutput(logTee{os.Stderr, w})
		log.Printf("ember-service: logging to %s", p)
	})
}

// rotatingLogWriter appends to a log file and rotates it
// mid-life: when the active file passes maxBytes, it is closed,
// renamed to <path>.old (replacing any previous generation),
// and a fresh file is opened. The size check runs on Write
// under a mutex, amortised by tracking the bytes written
// (seeded from the file's size at open) instead of stat-ing
// per record. A rotation failure never blocks logging: the
// write falls through to the current file.
type rotatingLogWriter struct {
	mu      sync.Mutex
	path    string
	max     int64
	f       *os.File
	written int64
}

func newRotatingLogWriter(path string, maxBytes int64) (*rotatingLogWriter, error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return nil, err
	}
	w := &rotatingLogWriter{path: path, max: maxBytes, f: f}
	if st, err := f.Stat(); err == nil {
		w.written = st.Size()
	}
	return w, nil
}

func (w *rotatingLogWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.f == nil {
		// A previous rotation could not reopen any file and
		// dropped the handle (rotateLocked): retry the open
		// here so logging resumes on its own once the failure
		// clears, instead of dropping records forever. A
		// still-failing open drops THIS record silently, as
		// before.
		f, err := os.OpenFile(w.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
		if err != nil {
			return len(p), nil
		}
		w.f = f
		if st, err := f.Stat(); err == nil {
			w.written = st.Size()
		}
	}
	if w.written > 0 && w.written+int64(len(p)) > w.max {
		w.rotateLocked()
	}
	if w.f == nil {
		return len(p), nil
	}
	n, err := w.f.Write(p)
	w.written += int64(n)
	return n, err
}

// rotateLocked rolls the active file to <path>.old (one
// generation, replacing) and opens a fresh file. Best-effort:
// on any failure the writer falls back to a live handle —
// the original file, or the rotated generation in append
// mode — rather than being lost. H1 Low residual (fix round
// 2): the round-1 failure paths could leave w.f pointing at
// the CLOSED handle, so every later write errored against a
// dead file until a later rotation happened to self-heal;
// now, if no reopen succeeds at all, the handle is dropped
// (nil) and the next Write retries opening.
func (w *rotatingLogWriter) rotateLocked() {
	old := w.path + ".old"
	_ = w.f.Close()
	w.f = nil
	_ = os.Remove(old) // rename cannot replace an existing file on Windows
	if err := os.Rename(w.path, old); err != nil {
		// Reopen the original file and keep writing to it.
		if f, err := os.OpenFile(w.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644); err == nil {
			w.f = f
			return
		}
		// The original is unreachable too: append to the
		// generation path rather than hold a closed handle.
		if f, err := os.OpenFile(old, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644); err == nil {
			w.f = f
			if st, err := f.Stat(); err == nil {
				w.written = st.Size()
			}
		}
		return
	}
	f, err := os.OpenFile(w.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		// The fresh file cannot be opened: fall back to
		// appending to the generation just rotated, so the
		// writer never holds the closed handle. written is
		// reset so rotation is not retried on every write
		// while in this degraded state.
		if f2, err2 := os.OpenFile(old, os.O_APPEND|os.O_WRONLY, 0o644); err2 == nil {
			w.f = f2
			w.written = 0
		}
		return
	}
	w.f = f
	w.written = 0
}

// Close releases the writer's current handle and drops it
// to nil — the same state rotateLocked leaves after a total
// reopen failure — so a later Write reopens the file on
// demand rather than erroring. Production never calls it
// (the writer is a process-lifetime singleton behind
// serviceLogOnce), but a file-owning writer must offer the
// release: on Windows an open handle blocks deletion of the
// file, and before this method existed a test (or any other
// embedder) holding a writer over a temp file could not
// let the file go at all (2048 CI run 4: TempDir cleanup
// failed on both rotating-writer tests).
func (w *rotatingLogWriter) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.f == nil {
		return nil
	}
	err := w.f.Close()
	w.f = nil
	return err
}

// logTee writes every record to BOTH writers, independently.
// io.MultiWriter returns on the first writer's error without
// writing to the remaining writers — and a service launched
// by the SCM may hold an invalid stderr handle, so with
// stderr first every log call could have died before reaching
// the file, silently emptying the very log this file exists
// to guarantee (2043 adversarial H1). The log package ignores
// write errors anyway; what matters is that the file leg is
// always attempted.
type logTee struct{ a, b io.Writer }

func (t logTee) Write(p []byte) (int, error) {
	_, _ = t.a.Write(p)
	_, _ = t.b.Write(p)
	return len(p), nil
}
