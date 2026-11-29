package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// BUILD 2047 regression locks — the fresh-install directory
// class. On the owner's PC (virgin user-data), usque's
// register spawn died with "chdir …\user-data\usque: The
// system cannot find the file specified" because per-engine
// directories were only created when the shell happened to
// write a file into them first. These tests drive the REAL
// manager.start (fake launcher) with directories that do not
// exist and require the service to have created them before
// the launch. On the 2046 tree both fail: nothing ever
// created the directories.

// recordingLauncher stats the spawn directories AT LAUNCH
// TIME (adversarial fix, 2047 review H4): the original locks
// asserted the dirs existed after start, which a regression
// that created them after Launch (or in a deferred cleanup)
// would also satisfy — while the real child still died in
// chdir. This launcher records what the launcher itself saw.
type recordingLauncher struct {
	workDirExistedAtLaunch bool
	argDirsExistedAtLaunch map[string]bool
}

func (r *recordingLauncher) Launch(spec procSpec) (child, error) {
	if spec.WorkDir != "" {
		if info, err := os.Stat(spec.WorkDir); err == nil && info.IsDir() {
			r.workDirExistedAtLaunch = true
		}
	}
	r.argDirsExistedAtLaunch = map[string]bool{}
	for i, a := range spec.Args {
		if (a == "--data-path" || a == "--log-path") && i+1 < len(spec.Args) {
			d := spec.Args[i+1]
			if info, err := os.Stat(d); err == nil && info.IsDir() {
				r.argDirsExistedAtLaunch[d] = true
			} else {
				r.argDirsExistedAtLaunch[d] = false
			}
		}
	}
	c := newFakeChild(4243, nil, 0)
	go func() { time.Sleep(10 * time.Millisecond); c.finish() }()
	return c, nil
}

func TestStartCreatesMissingWorkDir(t *testing.T) {
	events := newBroadcaster()
	roots := newRootSet([]string{"/apps/ember"})
	launcher := &recordingLauncher{}
	mgr := newManager(launcher, events, roots)

	workDir := filepath.Join(t.TempDir(), "user-data", "usque")
	if _, err := os.Stat(workDir); !os.IsNotExist(err) {
		t.Fatalf("precondition: %s must not exist yet", workDir)
	}
	st, err := mgr.start(procSpec{
		Name:    "usque-register",
		Exe:     "/apps/ember/usque/usque.exe",
		Args:    []string{"-c", filepath.Join(workDir, "config.json"), "register", "--accept-tos"},
		WorkDir: workDir,
	})
	if err != nil {
		t.Fatalf("start with a fresh-install workDir failed: %v", err)
	}
	if !st.Running {
		t.Fatalf("start did not report running: %+v", st)
	}
	if !launcher.workDirExistedAtLaunch {
		t.Fatal("the workDir did NOT exist when the launcher was invoked — the child would die in chdir exactly as on the owner's PC")
	}
	if info, err := os.Stat(workDir); err != nil || !info.IsDir() {
		t.Fatalf("the service did not create the spawn workDir %s (err=%v)", workDir, err)
	}
	_, _ = mgr.stop("usque-register")
}

func TestStartCreatesLanternDataDirs(t *testing.T) {
	events := newBroadcaster()
	roots := newRootSet([]string{"/apps/ember"})
	launcher := &recordingLauncher{}
	mgr := newManager(launcher, events, roots)

	base := filepath.Join(t.TempDir(), "user-data", "lantern")
	logDir := filepath.Join(base, "logs")
	st, err := mgr.start(procSpec{
		Name: "lanternd",
		Exe:  "/apps/ember/lantern/lanternd.exe",
		Args: []string{"run", "--data-path", base, "--log-path", logDir},
		// The daemon's cwd is the install folder in the real
		// spawn; the dirs at risk are the arg-named ones.
		WorkDir: t.TempDir(),
		Stdin:   true,
	})
	if err != nil {
		t.Fatalf("lanternd start failed: %v", err)
	}
	if !st.Running {
		t.Fatalf("start did not report running: %+v", st)
	}
	for _, d := range []string{base, logDir} {
		if info, err := os.Stat(d); err != nil || !info.IsDir() {
			t.Fatalf("the service did not create the daemon directory %s (err=%v)", d, err)
		}
		if !launcher.argDirsExistedAtLaunch[d] {
			t.Fatalf("the daemon directory %s did NOT exist when the launcher was invoked", d)
		}
	}
	_, _ = mgr.stop("lanternd")
}

func TestStartFailsHonestlyWhenDirCannotBeCreated(t *testing.T) {
	events := newBroadcaster()
	roots := newRootSet([]string{"/apps/ember"})
	mgr := newManager(fakeLauncher{children: map[string]*fakeChild{}}, events, roots)

	// A regular file where a parent directory must be: the
	// spawn directory can never be created under it, and the
	// start must fail HERE with the reason — not as a bare
	// child chdir error with no context.
	blocker := filepath.Join(t.TempDir(), "blocker")
	if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err := mgr.start(procSpec{
		Name:    "usque-register",
		Exe:     "/apps/ember/usque/usque.exe",
		WorkDir: filepath.Join(blocker, "usque"),
	})
	if err == nil {
		t.Fatal("start succeeded with an uncreatable workDir — the failure must surface at the service")
	}
	if !strings.Contains(err.Error(), "spawn directory") {
		t.Fatalf("error does not name the directory cause: %v", err)
	}
}
