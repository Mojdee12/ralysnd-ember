package main

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// pinTempDir points os.TempDir() at dir on BOTH
// platforms. TMPDIR is a Unix-only knob: Go's Windows
// TempDir goes through GetTempPath, which consults TMP,
// then TEMP, and never TMPDIR — the 2048 CI run-4 failure
// where the residue sweep globbed the real %TEMP% while
// the test's files sat in its own dir. (The sweep itself
// is consistent with production: CreateTemp stages into
// os.TempDir() and the sweep globs os.TempDir().)
func pinTempDir(t *testing.T, dir string) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Setenv("TMP", dir)
		t.Setenv("TEMP", dir)
		return
	}
	t.Setenv("TMPDIR", dir)
}

// BUILD 2046 regression lock (scan-2045 finding S45-1):
// the OpenVPN management password file was created under
// its FINAL name and DACL-tightened afterwards — a
// write→tighten window at the final path, the exact class
// the WARP identity store's N-5 fix eliminated. The file
// must be staged under an unpredictable sibling name,
// tightened THERE (fail-closed), and only then renamed to
// its final name; the daemon starts after that.

// TestPinOvpnPwFileStagedPublish pins the creation ORDER
// in ovpn.go: staging CreateTemp → secure the STAGING file
// → rename to the final name, and the old caller-side
// write-then-tighten shape (secureOvpnPwFile(pwFile) in
// start) is gone.
func TestPinOvpnPwFileStagedPublish(t *testing.T) {
	ovpn := readSrc(t, "ovpn.go")
	if strings.Contains(ovpn, "secureOvpnPwFile(pwFile)") {
		t.Fatal("ovpn.go still tightens the password file under its final name in start (S45-1 write→tighten window)")
	}
	i := strings.Index(ovpn, "func stageMgmtPwFile")
	if i < 0 {
		t.Fatal("ovpn.go has no stageMgmtPwFile: the password file is not staged before publishing (S45-1)")
	}
	body := ovpn[i:]
	if j := strings.Index(body, "\nfunc "); j >= 0 {
		body = body[:j]
	}
	if !strings.Contains(body, `os.CreateTemp("", "ember-ovpn-mgmt-*.stage")`) {
		t.Fatal("stageMgmtPwFile must create the password under an unpredictable staging name (S45-1)")
	}
	sec := strings.Index(body, "secure(stage)")
	ren := strings.Index(body, "os.Rename(stage,")
	if sec < 0 {
		t.Fatal("stageMgmtPwFile must apply the protected DACL to the staging file (S45-1)")
	}
	if ren < 0 {
		t.Fatal("stageMgmtPwFile must rename the tightened staging file to its final name (S45-1)")
	}
	if sec > ren {
		t.Fatal("stageMgmtPwFile tightens AFTER the rename — the write→tighten window is still open (S45-1)")
	}
	if !strings.Contains(ovpn, "stageMgmtPwFile(pw, secureOvpnPwFile)") {
		t.Fatal("writeMgmtPwFile must publish through stageMgmtPwFile with the real DACL step (S45-1)")
	}
}

// TestStageMgmtPwFileOrderAndResidue drives the real
// creation path with a recording DACL step and proves the
// S45-1 order behaviourally: the step runs exactly once,
// on the STAGING file; the final path does not exist at
// any point before the step has run; afterwards the
// staging name is gone (renamed, not copied) and the final
// file carries the password with the staging protection
// intact (0600 on Unix, the pinned DACL on Windows).
func TestStageMgmtPwFileOrderAndResidue(t *testing.T) {
	dir := t.TempDir()
	pinTempDir(t, dir)
	var securedPath string
	var atSecureTime []string
	secure := func(path string) error {
		securedPath = path
		entries, err := os.ReadDir(dir)
		if err != nil {
			return err
		}
		for _, e := range entries {
			atSecureTime = append(atSecureTime, e.Name())
		}
		return nil
	}
	final, err := stageMgmtPwFile("s45-1-test-pw", secure)
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(final)
	if securedPath == "" {
		t.Fatal("the DACL step never ran")
	}
	if !strings.HasSuffix(securedPath, ".stage") {
		t.Fatalf("the DACL step ran on %q — not a staging file", filepath.Base(securedPath))
	}
	if securedPath == final {
		t.Fatal("the DACL step ran on the final path itself (write→tighten window)")
	}
	if !strings.HasSuffix(final, ".pw") || !strings.Contains(filepath.Base(final), "ember-ovpn-mgmt-") {
		t.Fatalf("final path %q is not a management password file name", filepath.Base(final))
	}
	// While the password sat unprotected, only the staging
	// name existed — the final name was not among them.
	for _, name := range atSecureTime {
		if name == filepath.Base(final) {
			t.Fatal("the final path existed before the DACL step ran (write→tighten window)")
		}
	}
	if _, err := os.Stat(securedPath); !os.IsNotExist(err) {
		t.Fatalf("staging file still exists after publish (stat err = %v)", err)
	}
	b, err := os.ReadFile(final)
	if err != nil {
		t.Fatal(err)
	}
	if string(b) != "s45-1-test-pw\n" {
		t.Fatalf("final file content = %q", string(b))
	}
	// The protection applied to the STAGING file must be
	// the protection on the FINAL file — carried through
	// the rename, never re-applied after it. What that
	// protection IS is platform-shaped (0600 mode bits on
	// Unix; the pinned protected DACL on Windows, where Go
	// reports 0666 for every regular file and mode bits
	// protect nothing), so the assertion itself is
	// platform-split without weakening either side:
	// checkFinalPwProtection (fix_2046_protection_*_test.go).
	checkFinalPwProtection(t, final)
}

// TestStageMgmtPwFileSecureFailureIsClosed: when the DACL
// step fails, creation fails with it and leaves NOTHING
// behind — no staging file, no final file (fail-closed).
func TestStageMgmtPwFileSecureFailureIsClosed(t *testing.T) {
	dir := t.TempDir()
	pinTempDir(t, dir)
	boom := errors.New("dacl refused")
	if _, err := stageMgmtPwFile("pw", func(string) error { return boom }); !errors.Is(err, boom) {
		t.Fatalf("err = %v, want the DACL failure wrapped", err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		names := []string{}
		for _, e := range entries {
			names = append(names, e.Name())
		}
		t.Fatalf("failed creation left residue behind: %v", names)
	}
}

// TestSweepOvpnPwResidueCoversStaging: a crash between
// the tighten and the rename abandons a STAGING file; the
// construction sweep must remove those too, not only the
// final-name files.
func TestSweepOvpnPwResidueCoversStaging(t *testing.T) {
	dir := t.TempDir()
	pinTempDir(t, dir)
	final := filepath.Join(dir, "ember-ovpn-mgmt-deadbeef.pw")
	stage := filepath.Join(dir, "ember-ovpn-mgmt-deadbeef.stage")
	for _, p := range []string{final, stage} {
		if err := os.WriteFile(p, []byte("residue"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	sweepOvpnPwResidue()
	for _, p := range []string{final, stage} {
		if _, err := os.Stat(p); !os.IsNotExist(err) {
			t.Fatalf("sweep left %s behind (stat err = %v)", filepath.Base(p), err)
		}
	}
}
