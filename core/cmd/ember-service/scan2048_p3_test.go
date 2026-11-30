package main

import (
	"path/filepath"
	"testing"
)

// SCAN 2048 workstream P3 locks (host-runnable pure logic):
// the kept-vs-delete path selection behind F-14/F-16b, the
// uninstall verb's flag parsing, the AmneziaWG tunnel-service
// match behind F-16a, and the tapctl candidate selection
// behind F-12. The Windows-only halves (SCM, tapctl, Inno)
// are verified by GOOS=windows build+vet and CI.

func TestScan2048P3UninstallKeepDeletesNoDataDirs(t *testing.T) {
	ember := filepath.Join("C:", "ProgramData", "Ralysnd Ember")
	lantern := filepath.Join("C:", "ProgramData", "Lantern")
	if got := uninstallDataDirs(false, ember, lantern); len(got) != 0 {
		t.Fatalf("keep path must delete no data dirs, got %v", got)
	}
}

func TestScan2048P3UninstallExplicitDeleteDirs(t *testing.T) {
	ember := filepath.Join("C:", "ProgramData", "Ralysnd Ember")
	lantern := filepath.Join("C:", "ProgramData", "Lantern")
	got := uninstallDataDirs(true, ember, lantern)
	if len(got) != 2 || got[0] != ember || got[1] != lantern {
		t.Fatalf("explicit-delete path must remove the Ember store AND the Lantern dir, got %v", got)
	}
}

func TestScan2048P3ParseUninstallArgs(t *testing.T) {
	if parseUninstallDeleteData(nil) {
		t.Fatal("no args must mean keep-data")
	}
	if parseUninstallDeleteData([]string{"--something-else"}) {
		t.Fatal("an unrelated flag must not trigger data deletion")
	}
	if !parseUninstallDeleteData([]string{uninstallDeleteDataFlag}) {
		t.Fatal("the delete-data flag must be recognised")
	}
}

func TestScan2048P3AWGTunnelServiceMatch(t *testing.T) {
	if !isAWGTunnelService("AmneziaWGTunnel$ember") {
		t.Fatal("AmneziaWGTunnel$<name> must match")
	}
	for _, name := range []string{"RalysndEmberService", "AmneziaWGTunnel", "WireGuardTunnel$ember", "AmneziaWGManager"} {
		if isAWGTunnelService(name) {
			t.Fatalf("%q must not match the tunnel-service prefix", name)
		}
	}
}

func TestScan2048P3TapctlCandidatesDedupe(t *testing.T) {
	root := filepath.Join("C:", "Apps", "Ember")
	got := tapctlCandidates([]string{root, root}, root)
	want := filepath.Join(root, "openvpn", "tapctl.exe")
	if len(got) != 1 || got[0] != want {
		t.Fatalf("candidates = %v, want exactly [%s]", got, want)
	}
	if got := tapctlCandidates(nil, ""); len(got) != 0 {
		t.Fatalf("no roots must yield no candidates, got %v", got)
	}
}
