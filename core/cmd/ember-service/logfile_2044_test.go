package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// H1 (fix round 1): the log writer must bound service.log
// WITHIN one service lifetime — drive it past its cap in
// several writes and assert a rotation happened: the active
// file is back under the cap and exactly one generation
// (service.log.old) exists.
func TestRotatingLogWriterRotatesMidLife(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "service.log")
	const capBytes = 1024
	w, err := newRotatingLogWriter(path, capBytes)
	if err != nil {
		t.Fatal(err)
	}
	chunk := strings.Repeat("x", 300) + "\n"
	for i := 0; i < 12; i++ { // 3612 bytes total, well past the cap
		if _, err := w.Write([]byte(chunk)); err != nil {
			t.Fatal(err)
		}
	}
	st, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if st.Size() > capBytes {
		t.Fatalf("active log is %d bytes after rotation, want <= cap %d", st.Size(), capBytes)
	}
	old, err := os.Stat(path + ".old")
	if err != nil {
		t.Fatalf("rotated generation missing: %v", err)
	}
	if old.Size() == 0 || old.Size() > capBytes {
		t.Fatalf("rotated generation size = %d, want 0 < size <= cap %d", old.Size(), capBytes)
	}
	// A second rotation replaces the generation, never piles up.
	for i := 0; i < 12; i++ {
		if _, err := w.Write([]byte(chunk)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := os.Stat(path + ".old.old"); !os.IsNotExist(err) {
		t.Fatal("a second generation appeared — rotation must keep exactly one .old")
	}
}

// L6 (fix round 1) source pin: the CI probe verbs live behind
// the ci build tag, and the shipped (default-tag) binary gets
// the stub instead. Deleting the tag would silently ship the
// unauthenticated SOCKS relay again.
func TestPinCiProbeBuildTag(t *testing.T) {
	b, err := os.ReadFile("ciprobe.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), "//go:build ci") {
		t.Fatal("ciprobe.go must carry the //go:build ci tag (L6: CI verbs out of the shipped binary)")
	}
	b, err = os.ReadFile("ciprobe_stub.go")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), "//go:build !ci") {
		t.Fatal("ciprobe_stub.go must carry the //go:build !ci tag")
	}
	for _, want := range []string{"runSocksServe", "runTunProbe", "runBridgeProbe", "runMatrixProbe"} {
		if !strings.Contains(string(b), want) {
			t.Fatalf("ciprobe_stub.go lost the %s stub", want)
		}
	}
}
