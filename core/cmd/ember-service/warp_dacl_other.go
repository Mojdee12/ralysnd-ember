//go:build !windows

package main

// Windows ACLs do not exist on the platforms the host tests
// run on; the tightening is proven by the Windows build and
// the source pin in fix_2045_test.go.
func secureWarpStoreFile(path string) error { return nil }

// warpStoreProtected: off Windows there is no DACL to heal,
// so the store always counts as already in its target state.
func warpStoreProtected(path string) bool { return true }
