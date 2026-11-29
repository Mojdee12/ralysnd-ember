//go:build !windows

package main

// Windows ACLs do not exist on the platforms the host tests
// run on; the tightening is proven by the Windows build and
// the source pin in fix_2045_test.go. (On Unix the file's
// CreateTemp 0600 mode is real.)
func secureOvpnPwFile(path string) error { return nil }
