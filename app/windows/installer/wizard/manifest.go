// Package main implements the Ralysnd Ember unique installer wizard
// (BUILD 2059 Phase 5, Route F): a small Go + WebView2 front-end that
// renders the 4 approved HTML pages (web/) and runs the proven Inno
// Setup 6.7.4 setup.exe silently underneath. It owns NO install logic:
// the .iss owns the install; this program owns the UI, the folder /
// shortcut choices, real file progress, Cancel, and the Finished gate.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
)

// Manifest is the build-time [Files] manifest, stamped by
// scripts/build-windows.ps1 into web/manifest.json (staging copy) at
// Package time. The checked-in web/manifest.json is a dev placeholder
// (totalFiles 0) — an unstamped wizard refuses to start an install,
// because progress without a real total would be fake.
type Manifest struct {
	Version    string `json:"version"`
	TotalFiles int    `json:"totalFiles"`
}

//go:embed web/manifest.json
var manifestJSON []byte

// ParseManifest validates a manifest. A total of 0 is legal here (the
// dev placeholder) but Installable() is false for it.
func ParseManifest(data []byte) (Manifest, error) {
	var m Manifest
	if err := json.Unmarshal(data, &m); err != nil {
		return m, fmt.Errorf("wizard manifest: %w", err)
	}
	if m.Version == "" {
		return m, fmt.Errorf("wizard manifest: version is empty")
	}
	if m.TotalFiles < 0 {
		return m, fmt.Errorf("wizard manifest: totalFiles %d is negative", m.TotalFiles)
	}
	return m, nil
}

// Installable reports whether this build can show real progress.
func (m Manifest) Installable() bool { return m.TotalFiles > 0 }

// setupVersionFromName extracts the version from a bundle setup-exe
// filename (Ralysnd-Ember-<version>-Windows-Setup-x64.exe, or the
// BUILD 2060 -inner name Ralysnd-Ember-<version>-Windows-Setup-x64-inner.exe),
// or "" when the name is not that shape. Portable so the
// glob-fallback version check in findSetupExe is unit-testable on
// Linux (G6-2, BUILD 2059 Phase 6 scan).
func setupVersionFromName(name string) string {
	// Separator-agnostic basename: the wizard runs on Windows
	// (backslash paths) but this helper is unit-tested on Linux,
	// where filepath.Base would not split a backslash path.
	base := name
	if i := strings.LastIndexAny(base, `/\`); i >= 0 {
		base = base[i+1:]
	}
	const pre = "Ralysnd-Ember-"
	// BUILD 2060: the inner Inno setup exe (whose primary Setup
	// exe is the wizard with the payload embedded) carries the
	// -inner suffix; both names carry the same version.
	for _, suf := range []string{"-Windows-Setup-x64-inner.exe", "-Windows-Setup-x64.exe"} {
		if !strings.HasPrefix(base, pre) || !strings.HasSuffix(base, suf) {
			continue
		}
		// The version itself must be non-empty: without this, a bare
		// "Ralysnd-Ember-Windows-Setup-x64.exe" (prefix and suffix
		// overlapping on the dash) would slice out of range.
		if len(base) <= len(pre)+len(suf) {
			return ""
		}
		return base[len(pre) : len(base)-len(suf)]
	}
	return ""
}
