//go:build !windows

package main

// Windows ACLs do not exist on the platforms the host tests
// run on: there is no owner for radiance's dirsecurity to
// refuse, so preparing the Lantern data dir is a no-op. The
// real implementation is lantern_dir_windows.go.
func prepareLanternDataDir(path string) error { return nil }
