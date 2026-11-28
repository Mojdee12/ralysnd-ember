package main

import (
	"io"
	"log"
	"os"
	"path/filepath"
	"sync"
)

// serviceLogMaxBytes caps the service log file; when the file
// at startup is already past the cap it is renamed to
// service.log.old (one generation kept) and a fresh file
// starts. The service's log volume is small (refusals,
// panics, lifecycle notes), so start-time rotation suffices.
const serviceLogMaxBytes = 1 << 20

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
		f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
		if err != nil {
			return
		}
		log.SetOutput(logTee{os.Stderr, f})
		log.Printf("ember-service: logging to %s", p)
	})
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
