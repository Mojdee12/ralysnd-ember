//go:build ci && !windows

package main

import "fmt"

// fabricatePoisonedLanternDir is Windows-only: the poison
// precondition is a Windows security descriptor (a fabricated
// non-admin owner SID + DACL) on the Lantern data dir, judged
// by radiance's Windows dirsecurity. The real implementation
// is ciprobe_poison_windows.go; the matrix only ever RUNS on
// the Windows runner, and this stub exists so the ci-tagged
// probe still compiles on the Linux host.
func fabricatePoisonedLanternDir(dir, sid string) (string, string, error) {
	return "", "", fmt.Errorf("unavailable on this platform: the poisoned Lantern data dir (dir %s, fabricated owner %s) can only be fabricated on Windows — Windows SIDs, token privileges and SetSecurityInfo do not exist here", dir, sid)
}

// cleanupPoisonedLanternDir mirrors the Windows helper's
// contract: there is no Windows security descriptor to reset
// on this platform, so cleanup is a no-op (the leg's plain
// os.RemoveAll suffices where no poison can be fabricated).
func cleanupPoisonedLanternDir(dir string) error {
	return nil
}

// poisonTokenPrivilegeSummary mirrors the Windows helper's
// contract for failure details: there is no Windows process
// token to summarise on this platform.
func poisonTokenPrivilegeSummary() string {
	return "token privileges unavailable on this platform (not Windows)"
}
