package main

import (
	"path/filepath"
	"strings"
)

// Uninstall planning helpers (SCAN 2048, workstream P3).
// Pure and host-testable: the Windows-only uninstall path
// (install_windows.go) is built out of these decisions, so
// the keep-vs-delete behaviour the owner picks in the Inno
// dialog is locked by tests that run anywhere.

// uninstallDeleteDataFlag is the `ember-service uninstall`
// verb's explicit-delete flag. The Inno uninstaller passes
// it ONLY when the user chose "Delete them" at the
// keep/delete prompt (F-14); a plain service uninstall
// (updates, repairs, the verb run by hand) never carries it
// and keeps every identity, per the L-6 disposition.
const uninstallDeleteDataFlag = "--delete-data"

// awgTunnelServicePrefix prefixes every per-tunnel Windows
// service AmneziaWG registers (wg.go: AmneziaWGTunnel$<name>).
const awgTunnelServicePrefix = "AmneziaWGTunnel$"

// parseUninstallDeleteData reports whether args (the verb's
// arguments, os.Args[2:]) carry the explicit-delete flag.
func parseUninstallDeleteData(args []string) bool {
	for _, a := range args {
		if a == uninstallDeleteDataFlag {
			return true
		}
	}
	return false
}

// isAWGTunnelService reports whether an SCM service name is
// one of AmneziaWG's per-tunnel services — the set the
// uninstaller enumerates and removes (F-16a), because an
// orphaned one is an auto-start service pointing at a
// config in the data store the app no longer owns.
func isAWGTunnelService(name string) bool {
	return strings.HasPrefix(name, awgTunnelServicePrefix)
}

// uninstallDataDirs selects the data directories an
// uninstall removes wholesale. KEEP (deleteData=false, the
// default) returns none: the WARP identity (warp.json), the
// WireGuard config store (wireguard\*.conf), the service
// log and %ProgramData%\Lantern (radiance state) all survive
// a plain service uninstall (L-6). EXPLICIT DELETE returns
// both stores: the user who chose "Delete my data" must not
// leave private keys behind (F-14, F-16b).
func uninstallDataDirs(deleteData bool, emberDataDir, lanternDataDir string) []string {
	if !deleteData {
		return nil
	}
	return []string{emberDataDir, lanternDataDir}
}

// tapctlCandidates lists the staged tapctl.exe locations the
// uninstaller tries for the OpenVPN adapter removal (F-12),
// best first: each recorded app root's openvpn folder, then
// the folder this binary itself runs from. Duplicates (the
// running copy is usually under a recorded root) collapse.
func tapctlCandidates(roots []string, selfRoot string) []string {
	seen := map[string]bool{}
	var out []string
	add := func(root string) {
		if strings.TrimSpace(root) == "" {
			return
		}
		p := filepath.Join(root, "openvpn", "tapctl.exe")
		key := strings.ToLower(filepath.Clean(p))
		if seen[key] {
			return
		}
		seen[key] = true
		out = append(out, p)
	}
	for _, r := range roots {
		add(r)
	}
	add(selfRoot)
	return out
}
