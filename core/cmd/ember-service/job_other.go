//go:build !windows

package main

import "os"

// Job Objects are a Windows facility; on the platforms the
// host tests and the console harness run on, assignment is
// a no-op (M-4 is proven by the Windows build + the source
// pin in fix_2045_test.go).
func assignChildToJob(p *os.Process) error { return nil }
