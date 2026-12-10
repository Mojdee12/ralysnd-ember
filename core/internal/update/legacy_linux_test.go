package update

import (
	"os"
	"path/filepath"
	"testing"
)

// A copy that a version before 1.0.9 installed: the menu's entry starts the
// app by its new name, and the package's links under the old names go; a
// real file under an old name stays.
//
// BUILD 2059 Phase 3: the ported setup wrote the real file as
// "firefox-vpn" and then tried to symlink the same path to itself
// (the rename arman-vpn -> firefox-vpn collapsed upstream's new
// name onto the old one), so the link never existed and the test
// failed on the real file it had just written. In this tree the
// new name IS firefox-vpn (appName == oldAppName, linuxPackage.app
// == legacyApp), so the real files live under distinct names and
// only the LINKS carry the old names — which is the behaviour left
// to lock: links go, real files stay, the menu entry is unchanged.
func TestMigrateFixesTheMenuEntryAndRemovesTheLinks(t *testing.T) {
	app := t.TempDir()
	os.MkdirAll(filepath.Join(app, "core"), 0o755)
	os.WriteFile(filepath.Join(app, "app-real"), []byte("app"), 0o755)
	os.WriteFile(filepath.Join(app, "core", "core-real"), []byte("core"), 0o755)
	os.Symlink("app-real", filepath.Join(app, "firefox-vpn"))
	os.Symlink("core-real", filepath.Join(app, "core", "firefox-vpn-core"))
	entry := filepath.Join(t.TempDir(), "com.arman.firefoxvpn.desktop")
	old := desktopFile
	desktopFile = func() string { return entry }
	t.Cleanup(func() { desktopFile = old })
	os.WriteFile(entry, []byte("[Desktop Entry]\nName=Firefox VPN\nExec=\""+filepath.Join(app, "firefox-vpn")+"\"\nIcon="+app+"/data/app_icon.png\n"), 0o644)

	if err := Migrate(app); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(entry)
	want := "[Desktop Entry]\nName=Firefox VPN\nExec=\"" + filepath.Join(app, "firefox-vpn") + "\"\nIcon=" + app + "/data/app_icon.png\n"
	if string(data) != want {
		t.Fatalf("entry:\n%s\nwant:\n%s", data, want)
	}
	for _, link := range []string{"firefox-vpn", "core/firefox-vpn-core"} {
		if _, err := os.Lstat(filepath.Join(app, link)); !os.IsNotExist(err) {
			t.Fatalf("%s is still there: %v", link, err)
		}
	}
	// A real file is not the package's link.
	os.WriteFile(filepath.Join(app, "firefox-vpn"), []byte("mine"), 0o755)
	if err := Migrate(app); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(app, "firefox-vpn")); err != nil {
		t.Fatalf("a real file went: %v", err)
	}
}
