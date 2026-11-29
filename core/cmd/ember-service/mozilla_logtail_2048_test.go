package main

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// BUILD 2048 regression locks — the Mozilla core-log tailer.
// The firefox-vpn core in -app mode logs ONLY to its own daily
// file (<data-dir>/logs/firefox-vpn-YYYY-MM-DD.log, logx in
// src2/core) and produces zero stdout/stderr, so through 2047
// its real failure reasons (server-list fetch failed, sign-in
// failed) existed nowhere the owner or we could see. The
// service now tails that file while the mozilla proc runs and
// re-emits new lines as mozilla proc output. These tests lock
// the tailer's contract portably: pre-existing lines are NOT
// re-emitted, appended lines are, a file created after the
// tailer starts is picked up from offset 0, and a day roll
// moves to the new day's file.

type lineSink struct {
	mu    sync.Mutex
	lines []string
}

func (s *lineSink) emit(stream, line string) {
	s.mu.Lock()
	s.lines = append(s.lines, stream+":"+line)
	s.mu.Unlock()
}

func (s *lineSink) got() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.lines...)
}

func waitForLines(t *testing.T, s *lineSink, want []string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		got := s.got()
		if len(got) == len(want) {
			ok := true
			for i := range want {
				if got[i] != want[i] {
					ok = false
					break
				}
			}
			if ok {
				return
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("emitted lines = %q, want %q", s.got(), want)
}

func appendToFile(t *testing.T, path, text string) {
	t.Helper()
	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString(text); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
}

func newTestTailer(logDir string, sink *lineSink) *mozillaLogTailer {
	tl := newMozillaLogTailer(logDir, sink.emit)
	tl.interval = 10 * time.Millisecond
	return tl
}

// The core's log file pre-exists from an earlier run today:
// its old lines must NOT be replayed; only lines appended
// after the tailer starts are emitted.
func TestMozillaTailerSkipsPreExistingLines(t *testing.T) {
	dataDir := t.TempDir()
	logDir := filepath.Join(dataDir, "logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	day := time.Now()
	file := mozillaDayFile(logDir, day)
	if err := os.WriteFile(file, []byte("old line one\nold line two\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sink := &lineSink{}
	tl := newTestTailer(logDir, sink)
	tl.Start()
	defer tl.Stop()

	// Give the tailer time to (wrongly) replay history.
	time.Sleep(150 * time.Millisecond)
	if got := sink.got(); len(got) != 0 {
		t.Fatalf("tailer replayed pre-existing lines: %q", got)
	}
	appendToFile(t, file, "fresh failure reason\n")
	waitForLines(t, sink, []string{"stdout:fresh failure reason"})
}

// The core creates its log file only after it starts: the
// tailer starts against a missing file, then picks the file
// up and emits its content from offset 0.
func TestMozillaTailerMissingFileThenCreated(t *testing.T) {
	logDir := filepath.Join(t.TempDir(), "logs")
	sink := &lineSink{}
	tl := newTestTailer(logDir, sink)
	tl.Start()
	defer tl.Stop()

	time.Sleep(100 * time.Millisecond) // tailer polls a missing file
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	file := mozillaDayFile(logDir, time.Now())
	if err := os.WriteFile(file, []byte("core booted\nfetching server list failed\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	waitForLines(t, sink, []string{"stdout:core booted", "stdout:fetching server list failed"})
	appendToFile(t, file, "sign-in failed\n")
	waitForLines(t, sink, []string{"stdout:core booted", "stdout:fetching server list failed", "stdout:sign-in failed"})
}

// A partial line (no newline yet) is held until completed.
func TestMozillaTailerHoldsPartialLine(t *testing.T) {
	logDir := filepath.Join(t.TempDir(), "logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	file := mozillaDayFile(logDir, time.Now())
	if err := os.WriteFile(file, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	sink := &lineSink{}
	tl := newTestTailer(logDir, sink)
	tl.Start()
	defer tl.Stop()

	appendToFile(t, file, "partial")
	time.Sleep(150 * time.Millisecond)
	if got := sink.got(); len(got) != 0 {
		t.Fatalf("tailer emitted an unterminated line: %q", got)
	}
	appendToFile(t, file, " line completed\n")
	waitForLines(t, sink, []string{"stdout:partial line completed"})
}

// When the local day flips, the tailer rolls to the new day's
// file (logx names one file per day).
func TestMozillaTailerRollsToNextDay(t *testing.T) {
	logDir := filepath.Join(t.TempDir(), "logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	day1 := time.Date(2026, 11, 29, 23, 59, 0, 0, time.Local)
	day2 := day1.Add(24 * time.Hour)
	var nowMu sync.Mutex
	now := day1
	file1 := mozillaDayFile(logDir, day1)
	if err := os.WriteFile(file1, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	sink := &lineSink{}
	tl := newTestTailer(logDir, sink)
	tl.now = func() time.Time { nowMu.Lock(); defer nowMu.Unlock(); return now }
	tl.Start()
	defer tl.Stop()

	appendToFile(t, file1, "last line of day one\n")
	waitForLines(t, sink, []string{"stdout:last line of day one"})

	nowMu.Lock()
	now = day2
	nowMu.Unlock()
	file2 := mozillaDayFile(logDir, day2)
	if err := os.WriteFile(file2, []byte("first line of day two\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	waitForLines(t, sink, []string{"stdout:last line of day one", "stdout:first line of day two"})
}

// The -data-dir argument parsing the manager hook relies on:
// both the split and the = forms, absent → "".
func TestMozillaDataDirFromArgs(t *testing.T) {
	cases := []struct {
		args []string
		want string
	}{
		{[]string{"-app", "-data-dir", `D:\Ralysnd Emberr\user-data`}, `D:\Ralysnd Emberr\user-data`},
		{[]string{"-app", "-data-dir=/tmp/x"}, "/tmp/x"},
		{[]string{"-app"}, ""},
		{[]string{"-data-dir"}, ""},
		{nil, ""},
	}
	for _, c := range cases {
		if got := mozillaDataDirFromArgs(c.args); got != c.want {
			t.Fatalf("mozillaDataDirFromArgs(%q) = %q, want %q", c.args, got, c.want)
		}
	}
}

// End-to-end through the REAL manager (the fix_2047 recording
// pattern): starting a proc named "mozilla" starts the tailer,
// its lines land as proc.output events named "mozilla", and
// the tailer stops when the proc exits.
func TestManagerMozillaTailerLifecycle(t *testing.T) {
	events := newBroadcaster()
	sub := events.subscribe()
	defer events.unsubscribe(sub)
	roots := newRootSet([]string{"/apps/ember"})
	child := newFakeChild(777, nil, 0)
	launcher := fakeLauncher{children: map[string]*fakeChild{"firefox-vpn-core.exe": child}}
	mgr := newManager(launcher, events, roots)

	dataDir := t.TempDir()
	logDir := filepath.Join(dataDir, "logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	logFile := mozillaDayFile(logDir, time.Now())
	if err := os.WriteFile(logFile, []byte("earlier run noise\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	st, err := mgr.start(procSpec{
		Name: "mozilla",
		Exe:  "/apps/ember/firefox-vpn-core.exe",
		Args: []string{"-app", "-data-dir", dataDir},
	})
	if err != nil {
		t.Fatalf("mozilla start failed: %v", err)
	}
	if !st.Running {
		t.Fatalf("mozilla not running: %+v", st)
	}

	appendToFile(t, logFile, "fetching server list failed\n")

	// Collect proc.output events for mozilla until the tailed
	// line shows up; the pre-existing line must never appear.
	deadline := time.Now().Add(5 * time.Second)
	seen := []string{}
	found := false
	for time.Now().Before(deadline) && !found {
		select {
		case ev := <-sub:
			if ev.Event != "proc.output" {
				continue
			}
			if ev.Data["name"] != "mozilla" {
				continue
			}
			line, _ := ev.Data["line"].(string)
			seen = append(seen, line)
			if line == "fetching server list failed" {
				found = true
			}
		case <-time.After(100 * time.Millisecond):
		}
	}
	if !found {
		t.Fatalf("the core's log line never arrived as a mozilla proc.output event; seen=%q", seen)
	}
	for _, l := range seen {
		if strings.Contains(l, "earlier run noise") {
			t.Fatalf("pre-existing log line was re-emitted through the manager: %q", seen)
		}
	}

	// Proc exit stops the tailer: lines appended afterwards
	// are not emitted.
	child.finish()
	deadline = time.Now().Add(5 * time.Second)
	exited := false
	for time.Now().Before(deadline) && !exited {
		select {
		case ev := <-sub:
			if ev.Event == "proc.exit" && ev.Data["name"] == "mozilla" {
				exited = true
			}
		case <-time.After(100 * time.Millisecond):
		}
	}
	if !exited {
		t.Fatal("mozilla proc.exit event never arrived")
	}
	// Drain anything already queued, then append and confirm
	// silence.
drain:
	for {
		select {
		case <-sub:
		default:
			break drain
		}
	}
	appendToFile(t, logFile, "after exit line\n")
	select {
	case ev := <-sub:
		if ev.Event == "proc.output" {
			t.Fatalf("tailer emitted after the proc exited: %v", ev.Data)
		}
	case <-time.After(600 * time.Millisecond):
	}
}
