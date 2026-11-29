//go:build !ci

package main

import (
	"fmt"
	"os"
)

// CI-only verb stubs (L6, fix round 1): the ciprobe verbs
// (ciprobe.go, built only with -tags ci) are CI scaffolding —
// socks5serve is an unauthenticated local SOCKS5 relay and the
// probes are runner harnesses — so they must NOT ship in the
// production binary. The packaged ember-service.exe carries
// these stubs instead: invoking a CI verb prints that it is
// CI-only and exits 2, which the build smoke asserts.

func ciOnlyStub(verb string) int {
	fmt.Fprintf(os.Stderr, "ember-service: %s is a CI-only verb (built with -tags ci); it is not part of the shipped service\n", verb)
	return 2
}

func runSocksServe(args []string) int  { return ciOnlyStub("socks5serve") }
func runTunProbe(args []string) int    { return ciOnlyStub("tunprobe") }
func runBridgeProbe(args []string) int { return ciOnlyStub("bridgeprobe") }
func runMatrixProbe(args []string) int { return ciOnlyStub("matrixprobe") }
