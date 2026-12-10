package update

import (
	"crypto/rand"
	"encoding/hex"
	"testing"

	"golang.org/x/sys/windows/registry"
)

// The version in Windows' list changes for Setup's own folder only; the
// test uses a key of its own, never the app's.
//
// Ember layout (regression lock, 2059 Phase 3 fix round): upstream
// armanlife's copy of this test uses "Arman VPN" throughout, because its
// Setup installs to that folder. Ember's Setup installs to "Ralysnd Ember"
// (app/windows/installer/firefox-vpn.iss: AppDir), so this test uses
// Ember's folder name. The db3d621 rebase renamed the first two folders
// to "Firefox VPN" but pasted upstream's "arman vpn" into the third call,
// which no longer equalled InstallLocation — exactly the mismatch
// setInstalledVersion is supposed to reject — so the test failed at the
// "Setup's folder" check with the version left at "1.0.0". The folder
// names here must stay in step with the .iss AppDir.
func TestTheInstalledVersionIsSetForSetupsFolderOnly(t *testing.T) {
	random := make([]byte, 6)
	rand.Read(random)
	old := uninstallKey
	uninstallKey = `Software\FirefoxVPNUpdateTest-` + hex.EncodeToString(random)
	t.Cleanup(func() {
		registry.DeleteKey(registry.CURRENT_USER, uninstallKey)
		uninstallKey = old
	})
	// No entry: a portable copy.
	if err := setInstalledVersion(`C:\Apps\Ralysnd Ember`, "1.2.3"); err != nil {
		t.Fatal(err)
	}
	k, _, err := registry.CreateKey(registry.CURRENT_USER, uninstallKey, registry.ALL_ACCESS)
	if err != nil {
		t.Fatal(err)
	}
	defer k.Close()
	k.SetStringValue("InstallLocation", `C:\Apps\Ralysnd Ember\`)
	k.SetStringValue("DisplayVersion", "1.0.0")
	version := func() string {
		v, _, _ := k.GetStringValue("DisplayVersion")
		return v
	}
	if err := setInstalledVersion(`D:\Portable\Ralysnd Ember`, "1.2.3"); err != nil || version() != "1.0.0" {
		t.Fatalf("another folder: %v, %q", err, version())
	}
	// A near-miss folder name must not update either: the match is the
	// whole folder, not a prefix.
	if err := setInstalledVersion(`C:\Apps\Ralysnd Ember 2`, "1.2.3"); err != nil || version() != "1.0.0" {
		t.Fatalf("near-miss folder: %v, %q", err, version())
	}
	if err := setInstalledVersion(`c:\apps\ralysnd ember`, "1.12.3"); err != nil || version() != "1.12.3" {
		t.Fatalf("Setup's folder: %v, %q", err, version())
	}
	for name, want := range map[string]uint64{"MajorVersion": 1, "VersionMajor": 1, "MinorVersion": 12, "VersionMinor": 12} {
		if got, _, err := k.GetIntegerValue(name); err != nil || got != want {
			t.Errorf("%s = %d, %v; want %d", name, got, err, want)
		}
	}
}
