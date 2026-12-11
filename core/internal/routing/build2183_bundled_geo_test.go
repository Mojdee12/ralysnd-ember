package routing

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Build 2183: the Mozilla routing lists bundled in the app
// (app/assets/mozilla-geo/) must satisfy the core's own load path.
// The owner's phone journal (2026-12-11) shows the lists never
// arriving — the core's first-run download cannot complete on his
// network — so routing never activated and everything went through
// the proxy. CoreService seeds these files into files/core/routing/
// at core start; this test pins that the seeded files are the ones
// the router needs: the default Iran preset's rules
// (geosite:ir, ext:iran.dat:ir, geoip:ir, geoip:private) must load
// from them, with no missing ext file.
//
// It also pins the trap the Xray files set: the v2fly lists in
// app/assets/geo/ have no "ir" tag in geosite.dat, so they must
// never be substituted here — routing.New fails a router whose
// geosite lacks a named tag.
func TestBundledMozillaGeoLists(t *testing.T) {
	assets := filepath.Join("..", "..", "..", "app", "assets", "mozilla-geo")
	if _, err := os.Stat(assets); err != nil {
		t.Skip("Mozilla geo assets not present in this checkout")
	}
	dir := t.TempDir()
	for _, name := range []string{GeoSiteFile, GeoIPFile, IranFile} {
		data, err := os.ReadFile(filepath.Join(assets, name))
		if err != nil {
			t.Fatalf("bundled %s is missing: %v", name, err)
		}
		if len(data) == 0 {
			t.Fatalf("bundled %s is empty", name)
		}
		if err := os.WriteFile(filepath.Join(dir, name), data, 0o600); err != nil {
			t.Fatal(err)
		}
	}

	// The tags the default Iran preset needs must be there.
	siteTags, err := Tags(filepath.Join(dir, GeoSiteFile))
	if err != nil {
		t.Fatalf("bundled geosite.dat does not parse: %v", err)
	}
	for _, want := range []string{"ir", "private"} {
		found := false
		for _, tag := range siteTags {
			if tag == want {
				found = true
			}
		}
		if !found {
			t.Fatalf("bundled geosite.dat has no tag %q (tags: %d)", want, len(siteTags))
		}
	}
	ipTags, err := Tags(filepath.Join(dir, GeoIPFile))
	if err != nil {
		t.Fatalf("bundled geoip.dat does not parse: %v", err)
	}
	for _, want := range []string{"ir", "private"} {
		found := false
		for _, tag := range ipTags {
			if tag == want {
				found = true
			}
		}
		if !found {
			t.Fatalf("bundled geoip.dat has no tag %q (tags: %d)", want, len(ipTags))
		}
	}

	// The router the daemon builds for the default Iran preset must
	// load from the seeded folder, with every rule live.
	rules := RegionRules(RegionIran)
	r, err := New(Config{Dir: dir, Direct: rules})
	if err != nil {
		t.Fatalf("router for the default Iran preset %q failed on the bundled lists: %v", rules, err)
	}
	if len(r.Missing) != 0 {
		t.Fatalf("bundled lists leave ext files missing: %q", r.Missing)
	}
	if !strings.Contains(r.Summary, "geosite:ir=") || !strings.Contains(r.Summary, "geoip:ir=") {
		t.Fatalf("router summary lacks the Iran rules: %q", r.Summary)
	}
}
