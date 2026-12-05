package main

import (
	"os"
	"path/filepath"
	"testing"
)

// BUILD 2058 (L-6): cleanupPwFile/cleanupLogFile only clear
// the session field when the remove succeeded (or the file
// is already gone); a failed remove keeps the path tracked.
func TestOvpnCleanup2058KeepsPathOnRemoveFailure(t *testing.T) {
	dir := t.TempDir()
	// A non-empty directory cannot be removed by os.Remove —
	// a deterministic remove failure.
	blocked := filepath.Join(dir, "blocked")
	if err := os.Mkdir(blocked, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(blocked, "child"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	s := &ovpnSession{pwFile: blocked, logFile: blocked}
	s.cleanupPwFile()
	if s.pwFile == "" {
		t.Fatal("pwFile was cleared even though os.Remove failed")
	}
	s.cleanupLogFile()
	if s.logFile == "" {
		t.Fatal("logFile was cleared even though os.Remove failed")
	}
}

func TestOvpnCleanup2058ClearsPathOnSuccess(t *testing.T) {
	dir := t.TempDir()
	f := filepath.Join(dir, "gone")
	if err := os.WriteFile(f, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	s := &ovpnSession{pwFile: f}
	s.cleanupPwFile()
	if s.pwFile != "" {
		t.Fatal("pwFile was not cleared after a successful remove")
	}
	if _, err := os.Stat(f); !os.IsNotExist(err) {
		t.Fatalf("file should be gone, stat err=%v", err)
	}
	// Already-gone is the goal state: also clears.
	s2 := &ovpnSession{logFile: filepath.Join(dir, "never-existed")}
	s2.cleanupLogFile()
	if s2.logFile != "" {
		t.Fatal("logFile was not cleared when the file was already gone")
	}
}
