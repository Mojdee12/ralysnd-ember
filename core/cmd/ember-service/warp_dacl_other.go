//go:build !windows

package main

// Windows ACLs do not exist on the platforms the host tests
// run on; the tightening is proven by the Windows build and
// the source pin in fix_2045_test.go.
func secureWarpStoreFile(path string) error { return nil }
