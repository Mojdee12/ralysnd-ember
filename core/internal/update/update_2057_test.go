package update

import (
	"os"
	"path/filepath"
	"sync"
	"testing"
)

// BUILD 2057 regression locks for the updater findings L-10 and
// L-11.

// TestFindReadyKeepsTheNewestVersionThatChecksOut (L-10): a
// corrupt NEWEST download must not cause findReady to delete an
// older VALID one unchecked — the walk goes newest to oldest,
// keeps the first version that passes checkPackage, and removes
// only the failed and superseded ones.
func TestFindReadyKeepsTheNewestVersionThatChecksOut(t *testing.T) {
	r := newRelease(t, "1.1.0") // a valid, signed 1.1.0; makes its key the build's
	appDir, dataDir := appFolder(t, "1.0.0", false)
	m := &Manager{
		opts:   Options{DataDir: dataDir, AppDir: appDir, Current: "1.0.0"},
		dir:    filepath.Join(dataDir, "update"),
		status: Status{State: StateIdle},
	}
	// The older, valid download, exactly as fetch would leave it.
	older := m.versionDir("1.1.0")
	if err := os.MkdirAll(older, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{SumsFile, SigFile, AssetName("1.1.0")} {
		if err := os.WriteFile(filepath.Join(older, name), r.files[name], 0o644); err != nil {
			t.Fatal(err)
		}
	}
	// The newer, corrupt download: its sums do not match its
	// signature, so checkPackage must refuse it.
	newer := m.versionDir("1.2.0")
	if err := os.MkdirAll(newer, 0o755); err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string][]byte{
		SumsFile:           []byte("0000  bogus\n"),
		SigFile:            []byte("bogus\n"),
		AssetName("1.2.0"): []byte("not the signed package"),
	} {
		if err := os.WriteFile(filepath.Join(newer, name), data, 0o644); err != nil {
			t.Fatal(err)
		}
	}

	m.findReady()

	if s := m.Status(); s.State != StateReady || s.Version != "1.1.0" {
		t.Fatalf("findReady state = %+v, want ready 1.1.0 (the newest version that checks out)", s)
	}
	if _, err := os.Stat(older); err != nil {
		t.Fatalf("the valid older version was removed: %v", err)
	}
	if _, err := os.Stat(newer); !os.IsNotExist(err) {
		t.Fatalf("the corrupt newer version is still on disk (stat err=%v)", err)
	}
}

// TestDownloadBusyPathDoesNotRaceStatus (L-11): the busy branch
// of Download used to read m.status.State after m.mu.Unlock,
// racing goroutines that replace the whole status under the
// lock. Run with -race: the busy path must stay clean while the
// status is being replaced concurrently, and the busy error must
// still name the version and the state captured under the lock.
func TestDownloadBusyPathDoesNotRaceStatus(t *testing.T) {
	m := &Manager{
		opts:   Options{Current: "1.0.0"},
		status: Status{State: StateDownloading, Version: "1.2.3"},
	}
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 200; j++ {
				_ = m.Download("1.2.4") // always the busy path
			}
		}()
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		for j := 0; j < 200; j++ {
			// Replace the whole status, as the download/install
			// completions do — this is the write the unlocked
			// read used to race.
			m.setStatus(func(s *Status) {
				*s = Status{State: StateDownloading, Version: "1.2.3", Done: int64(j)}
			})
		}
	}()
	wg.Wait()

	err := m.Download("1.2.4")
	if err == nil || err.Error() != "version 1.2.3 is downloading" {
		t.Fatalf("busy Download error = %v, want \"version 1.2.3 is downloading\"", err)
	}
	if err := m.Download("1.2.3"); err != nil {
		t.Fatalf("Download of the busy version itself = %v, want nil (already downloading)", err)
	}
}
