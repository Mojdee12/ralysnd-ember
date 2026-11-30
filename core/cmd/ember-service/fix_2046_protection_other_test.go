//go:build !windows

package main

import (
	"os"
	"testing"
)

// checkFinalPwProtection (Unix side of the S45-1 lock in
// TestStageMgmtPwFileOrderAndResidue): CreateTemp's 0600
// mode on the staging file is the protection, and it must
// survive the rename to the final name unchanged.
func checkFinalPwProtection(t *testing.T, final string) {
	t.Helper()
	if info, err := os.Stat(final); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("final file mode = %v (err %v), want 0600 carried through the rename", info.Mode().Perm(), err)
	}
}
