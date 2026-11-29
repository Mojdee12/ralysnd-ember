package main

import (
	"bytes"
	"errors"
	"log"
	"strings"
	"testing"
)

// BUILD 2048 regression locks — workstream A: Lantern data-dir
// prepare/repair + service panic-reason logging. The portable
// halves (data-path extraction, owner-trust predicate, SDDL
// shape, the start hook, the panic guard) are locked here on
// every platform; the Windows behavioural half (a foreign-owned
// dir is REPAIRED to SYSTEM ownership) lives in
// lantern_dir_windows_2048_test.go behind the windows tag, so
// the CI runner executes it.

func TestLanternDataPathFromArgs2048(t *testing.T) {
	cases := []struct {
		name string
		args []string
		want string
	}{
		{"space form", []string{"run", "--data-path", `C:\ProgramData\Lantern`, "--log-path", `C:\ProgramData\Lantern\logs`}, `C:\ProgramData\Lantern`},
		{"equals form", []string{"run", `--data-path=C:\ProgramData\Lantern`}, `C:\ProgramData\Lantern`},
		{"absent", []string{"run"}, ""},
		{"no args", nil, ""},
		{"trailing flag without value", []string{"run", "--data-path"}, ""},
		{"empty equals value", []string{"run", "--data-path="}, ""},
		{"similar flag is not a match", []string{"run", "--data-pathology", `C:\nope`}, ""},
	}
	for _, c := range cases {
		if got := lanternDataPathFromArgs(c.args); got != c.want {
			t.Errorf("%s: lanternDataPathFromArgs(%q) = %q, want %q", c.name, c.args, got, c.want)
		}
	}
}

// radiance's dirsecurity trusts ONLY SYSTEM and Administrators
// as a Lantern dir owner when the daemon runs as SYSTEM
// (protect_windows.go trusts() with a SYSTEM principal). The
// owner's PC proved the cost of any wider trust: the dir owned
// by his user SID made lanternd exit code 1 instantly.
func TestTrustedLanternOwner2048(t *testing.T) {
	for _, sid := range []string{"S-1-5-18", "S-1-5-32-544"} {
		if !trustedLanternOwner(sid) {
			t.Errorf("trustedLanternOwner(%q) = false, want true", sid)
		}
	}
	for _, sid := range []string{
		"S-1-5-21-1112132875-3896472481-2420202292-1000", // the owner's SID, service__3.log
		"S-1-5-32-545", // BUILTIN\Users
		"S-1-5-11",     // Authenticated Users
		"",
	} {
		if trustedLanternOwner(sid) {
			t.Errorf("trustedLanternOwner(%q) = true, want false", sid)
		}
	}
}

// The SDDL is radiance's OWN security shape for a SYSTEM
// principal (protect_windows.go directorySecurity():
// O:<owner>D:P(A;OICI;FA;;;<grantee>)(A;OICI;FA;;;BA) with
// owner=grantee=S-1-5-18) — mounted, not reinvented. Any drift
// from this exact string is a divergence from the daemon's
// own trust contract and must fail here first.
func TestLanternDirSDDL2048(t *testing.T) {
	const want = `O:S-1-5-18D:P(A;OICI;FA;;;S-1-5-18)(A;OICI;FA;;;BA)`
	if got := lanternDirSDDL(); got != want {
		t.Fatalf("lanternDirSDDL() = %q, want %q", got, want)
	}
}

// The hook in lanternManager.start: the data dir is prepared
// from the --data-path arg BEFORE the daemon is spawned, and a
// prepare failure fails the start — the daemon must never be
// spawned against an unprepared dir to die with radiance's
// bare "unsafe path" as the first explanation.
func TestLanternStartPreparesDataDirBeforeSpawn2048(t *testing.T) {
	orig := prepareLanternDataDirFn
	defer func() { prepareLanternDataDirFn = orig }()

	roots := newRootSet([]string{"/apps/ember"})
	events := newBroadcaster()
	mgr := newManager(fakeLauncher{children: map[string]*fakeChild{
		"lanternd.exe": newFakeChild(556, nil, 0),
	}}, events, roots)
	lm := newLanternManager(mgr)

	var prepared string
	prepareLanternDataDirFn = func(path string) error {
		prepared = path
		return errors.New("dir is a file, not a directory")
	}
	_, err := lm.start(lanternStartParams{
		Exe:  "/apps/ember/lantern/lanternd.exe",
		Args: []string{"run", "--data-path", `C:\ProgramData\Lantern`},
	})
	if err == nil || !strings.Contains(err.Error(), "dir is a file") {
		t.Fatalf("start with failing prepare = %v, want the prepare reason", err)
	}
	if prepared != `C:\ProgramData\Lantern` {
		t.Fatalf("prepare called with %q, want the --data-path value", prepared)
	}
	if st := lm.state(); st.Running {
		t.Fatal("daemon was spawned against an unprepared data dir")
	}

	prepareLanternDataDirFn = func(path string) error { prepared = path; return nil }
	st, err := lm.start(lanternStartParams{
		Exe:  "/apps/ember/lantern/lanternd.exe",
		Args: []string{"run", `--data-path=C:\ProgramData\Lantern`},
	})
	if err != nil {
		t.Fatalf("start with prepared dir: %v", err)
	}
	if !st.Running {
		t.Fatal("daemon not running after a prepared start")
	}
	if prepared != `C:\ProgramData\Lantern` {
		t.Fatalf("prepare called with %q for the equals form", prepared)
	}
}

// The panic guard (server.go): a panic anywhere in per-connection
// handling is recovered and lands in service.log in the 2048
// format — value AND stack — instead of taking the SYSTEM
// service down silently.
func TestPanicGuard2048LogsValueAndStack(t *testing.T) {
	var buf bytes.Buffer
	old := log.Writer()
	log.SetOutput(&buf)
	defer log.SetOutput(old)

	if got := callGuarded(func() {}); got != nil {
		t.Fatalf("callGuarded(no panic) = %v, want nil", got)
	}
	got := callGuarded(func() { panic("kaboom-2048") })
	if got != "kaboom-2048" {
		t.Fatalf("callGuarded(panic) = %v, want the panic value", got)
	}
	out := buf.String()
	if !strings.Contains(out, "ember-service: PANIC recovered: kaboom-2048") {
		t.Fatalf("panic log line missing/wrong format:\n%s", out)
	}
	if !strings.Contains(out, "goroutine ") {
		t.Fatalf("panic log carries no stack:\n%s", out)
	}
}

// The dispatch-level lock for the same format: the pre-2048 line
// ("dispatch %s panicked: %v", no stack) is exactly the silent
// death this build removes. A panicking handler must produce the
// PANIC line with a stack AND still answer an error frame.
func TestDispatchPanicLogFormat2048(t *testing.T) {
	var buf bytes.Buffer
	old := log.Writer()
	log.SetOutput(&buf)
	defer log.SetOutput(old)

	srv := newServer(newRootSet([]string{"/apps/ember"}))
	srv.dispatchHook = func(method string) { panic("boom-2048") }
	resp := srv.dispatch(request{V: protocolVersion, ID: 7, Method: "service.status"})
	if resp.OK || !strings.Contains(resp.Error, "internal error") {
		t.Fatalf("dispatch after panic = %+v, want an internal-error frame", resp)
	}
	out := buf.String()
	if !strings.Contains(out, "ember-service: PANIC recovered: boom-2048") {
		t.Fatalf("dispatch panic not logged in the 2048 format:\n%s", out)
	}
	if !strings.Contains(out, "goroutine ") {
		t.Fatalf("dispatch panic log carries no stack:\n%s", out)
	}
}
