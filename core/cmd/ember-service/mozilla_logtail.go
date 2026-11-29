package main

import (
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// BUILD 2048 — the Mozilla core-log tailer. This mounts the
// core's OWN logging facility (no new capture invention): in
// -app mode firefox-vpn-core deliberately writes NOTHING to
// stdout/stderr ("Standard output and error are pipes the app
// may never read; a full pipe would block logging, so the log
// goes to the file only" — src2/core cmd/firefox-vpn-core
// main.go) and logs to a daily file instead:
//
//	<data-dir>/logs/firefox-vpn-YYYY-MM-DD.log
//
// (logx.DayFile under service.DataPaths.LogDir =
// <data-dir>/logs, src2/core internal/service/paths.go +
// internal/logx/file.go). Through 2047 the service pumped the
// core's pipes and heard silence while its real failure
// reasons — server-list fetch failed, sign-in failed — sat in
// that file. While the mozilla proc runs, this tailer follows
// the current day's file and hands every NEW line to the
// manager's emit path, so the lines land in service.log and
// the app Logs view as mozilla proc output, exactly as if the
// core had printed them.
//
// Contract:
//   - A file that already exists when the tailer starts is
//     entered at its start offset: history from an earlier run
//     today is NOT replayed, only lines written afterwards.
//     Through the manager that offset is the file's size when
//     the start was REQUESTED (S-8), so lines written during
//     the spawn itself are included; a directly constructed
//     tailer primes at the size it finds at Start.
//   - A file that does not exist yet (the core creates it
//     after spawn) is picked up when it appears, from offset 0.
//   - When the local day flips, the tailer rolls to the new
//     day's file, mirroring logx's own daily rotation.
//   - A trailing partial line is held until its newline
//     arrives; a truncated/replaced file restarts at offset 0.

const mozillaLogPollInterval = 200 * time.Millisecond

// mozillaDayFile mirrors logx.DayFile: the core's log file
// for the local day of t inside its log folder.
func mozillaDayFile(logDir string, t time.Time) string {
	return filepath.Join(logDir, "firefox-vpn-"+t.Format("2006-01-02")+".log")
}

// mozillaLogDir is the core's log folder under its data dir
// (service.DataPaths.LogDir in src2/core).
func mozillaLogDir(dataDir string) string {
	return filepath.Join(dataDir, "logs")
}

// mozillaDataDirFromArgs extracts the -data-dir value from a
// mozilla spawn's argument list (split and = forms).
func mozillaDataDirFromArgs(args []string) string {
	for i, a := range args {
		if a == "-data-dir" && i+1 < len(args) {
			return args[i+1]
		}
		if strings.HasPrefix(a, "-data-dir=") {
			return strings.TrimPrefix(a, "-data-dir=")
		}
	}
	return ""
}

type mozillaLogTailer struct {
	logDir   string
	emit     func(stream, line string)
	now      func() time.Time
	interval time.Duration

	stopCh chan struct{}
	doneCh chan struct{}
	once   sync.Once

	// Follow state, owned by the run goroutine (Stop's final
	// drain runs there too, before doneCh closes).
	file    *os.File
	day     string // the day string of the open file
	offset  int64
	partial []byte
	// primed records that the start-of-tail offset decision
	// for the first file has been made: a file present at
	// Start is entered at its size; any file opened later
	// (created after Start, or the next day's) starts at 0.
	primed bool
	// primeOffset/primeSet carry a start offset captured by
	// the CALLER before the core was launched (adversarial
	// fix round, 2048 review S-8 — see
	// newMozillaLogTailerFrom). When set, prime() enters the
	// first file at primeOffset instead of at the size it
	// has reached by the time the tailer starts.
	primeOffset int64
	primeSet    bool
}

func newMozillaLogTailer(logDir string, emit func(stream, line string)) *mozillaLogTailer {
	return &mozillaLogTailer{
		logDir:   logDir,
		emit:     emit,
		now:      time.Now,
		interval: mozillaLogPollInterval,
		stopCh:   make(chan struct{}),
		doneCh:   make(chan struct{}),
	}
}

// newMozillaLogTailerFrom is newMozillaLogTailer with the
// start offset supplied by the caller (adversarial fix
// round, 2048 review S-8). The offset must be the day
// file's size captured BEFORE the core was launched — the
// moment the start was requested — because the tailer is
// only constructed after the launch returns: priming at
// the then-current size (the old behaviour) silently
// skipped exactly the lines a fast-failing core writes in
// the spawn→prime window, which are its most diagnosable
// ones ("fetching server list failed" during a core that
// dies at startup). A file absent at capture time is
// passed as offset 0.
func newMozillaLogTailerFrom(logDir string, emit func(stream, line string), offset int64) *mozillaLogTailer {
	t := newMozillaLogTailer(logDir, emit)
	t.primeOffset = offset
	t.primeSet = true
	return t
}

// mozillaDayFileSize returns the current size of the core's
// log file for the local day of t — 0 when the file does
// not exist yet (or cannot be stat'ed), which is exactly
// the offset a tailer for a not-yet-created file must
// start from.
func mozillaDayFileSize(logDir string, t time.Time) int64 {
	if info, err := os.Stat(mozillaDayFile(logDir, t)); err == nil {
		return info.Size()
	}
	return 0
}

// Start begins following. If today's file already exists it
// is opened NOW and entered at its current size, so the
// "only new lines" boundary is the tailer's start, not the
// first poll tick.
func (t *mozillaLogTailer) Start() {
	t.prime()
	go t.run()
}

func (t *mozillaLogTailer) prime() {
	now := t.now()
	path := mozillaDayFile(t.logDir, now)
	if t.primeSet {
		// S-8: the boundary is the caller-captured offset,
		// not the size the file has reached by now — lines
		// past it were written after the start request and
		// must be emitted even though they predate the
		// tailer itself.
		t.offset = t.primeOffset
	}
	f, err := os.Open(path)
	if err != nil {
		// Not created yet: the first poll that finds it opens
		// it at offset 0 — everything in it was written after
		// this tailer started.
		t.primed = true
		return
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		t.primed = true
		return
	}
	t.file = f
	t.day = now.Format("2006-01-02")
	if t.primeSet {
		if t.primeOffset > info.Size() {
			// The file shrank or was replaced between the
			// caller's capture and now: everything in it
			// postdates the capture, so start at 0 rather
			// than seek past its end.
			t.offset = 0
		}
	} else {
		t.offset = info.Size()
	}
	t.primed = true
}

// Stop ends the tailer: one final drain (lines the core wrote
// just before exiting are its most diagnosable) and then the
// goroutine ends. Safe to call more than once.
func (t *mozillaLogTailer) Stop() {
	t.once.Do(func() { close(t.stopCh) })
	<-t.doneCh
}

func (t *mozillaLogTailer) run() {
	defer close(t.doneCh)
	tick := time.NewTicker(t.interval)
	defer tick.Stop()
	for {
		select {
		case <-t.stopCh:
			t.drain()
			t.closeFile()
			return
		case <-tick.C:
			t.drain()
		}
	}
}

func (t *mozillaLogTailer) closeFile() {
	if t.file != nil {
		_ = t.file.Close()
		t.file = nil
	}
}

// drain reads whatever is newly available in the current
// day's file and emits complete lines. It never blocks for
// long and never fails the caller: a missing file is the
// normal pre-creation state, and any read problem simply
// retries on the next tick.
func (t *mozillaLogTailer) drain() {
	now := t.now()
	day := now.Format("2006-01-02")
	path := mozillaDayFile(t.logDir, now)

	if t.file != nil && t.day != day {
		// Day roll: logx moves to a new file; so do we. The
		// new day's file starts at offset 0.
		t.closeFile()
		t.offset = 0
		t.partial = nil
	}
	if t.file == nil {
		f, err := os.Open(path)
		if err != nil {
			return // not created yet
		}
		t.file = f
		t.day = day
		if !t.primed {
			// Start raced us (prime found nothing, then the
			// file appeared before Start returned): anything
			// already in it predates the tailer — skip it.
			if info, err := f.Stat(); err == nil {
				t.offset = info.Size()
			}
			t.primed = true
		}
	}
	// A file replaced under us (deleted and recreated, or
	// truncated) shows up as a size below our offset or a
	// different identity at the same path: restart at 0,
	// because everything in the new file is new.
	if info, err := os.Stat(path); err == nil {
		if cur, cerr := t.file.Stat(); cerr == nil && !os.SameFile(cur, info) {
			t.closeFile()
			f, err := os.Open(path)
			if err != nil {
				return
			}
			t.file = f
			t.day = day
			t.offset = 0
			t.partial = nil
		} else if info.Size() < t.offset {
			t.offset = 0
			t.partial = nil
			if _, err := t.file.Seek(0, io.SeekStart); err != nil {
				return
			}
		}
	}
	if _, err := t.file.Seek(t.offset, io.SeekStart); err != nil {
		return
	}
	data, err := io.ReadAll(t.file)
	if err != nil || len(data) == 0 {
		return
	}
	t.offset += int64(len(data))
	t.partial = append(t.partial, data...)
	for {
		i := indexByte(t.partial, '\n')
		if i < 0 {
			break
		}
		line := strings.TrimRight(string(t.partial[:i]), "\r")
		t.partial = t.partial[i+1:]
		t.emit("stdout", line)
	}
	// A runaway partial (a writer that never terminates a
	// line) must not grow memory without bound; the core's
	// lines are short log records, so anything past the
	// pump's own line cap is dropped as one line.
	if len(t.partial) > maxLine {
		t.emit("stdout", string(t.partial[:maxLine])+"…")
		t.partial = nil
	}
}

func indexByte(b []byte, c byte) int {
	for i, x := range b {
		if x == c {
			return i
		}
	}
	return -1
}
