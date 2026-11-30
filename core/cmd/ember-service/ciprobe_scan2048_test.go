//go:build ci

package main

import (
	"strings"
	"testing"
)

// SCAN 2048 locks for the P1 scan-fix workstream (F-2, F-3's
// identity/adapter helpers, F-5, F-7). These pin the pure
// decision logic the CI matrix legs run, so the verdict
// semantics cannot silently weaken again.

func scan2048Rows() []matrixRow {
	engines := []string{"xray", "sing-box", "psiphon", "mozilla", "usque", "aether", "openvpn", "lanternd", "lanternd-poison", "amneziawg", "warp", "warp (2047-store migration)", "ping-delay"}
	rows := make([]matrixRow, 0, len(engines))
	for _, e := range engines {
		v := "SPAWN-ONLY"
		if e == "xray" || e == "sing-box" || e == "ping-delay" || e == "openvpn" || e == "lanternd-poison" || e == "warp" {
			v = "PROVEN"
		}
		rows = append(rows, matrixRow{Engine: e, Verdict: v, Detail: "lock fixture"})
	}
	return rows
}

func setVerdict(rows []matrixRow, engine, verdict string) []matrixRow {
	for i := range rows {
		if rows[i].Engine == engine {
			rows[i].Verdict = verdict
		}
	}
	return rows
}

func TestScan2048MatrixFailureReasonBaselinePasses(t *testing.T) {
	if r := matrixFailureReason(scan2048Rows()); r != "" {
		t.Fatalf("baseline matrix must pass, got failure %q", r)
	}
}

// F-2: BLOCKED for lanternd-poison / warp / openvpn fails
// the matrix; psiphon is the ONLY environmental exception.
func TestScan2048MatrixBlockedFailsExceptPsiphon(t *testing.T) {
	for _, engine := range []string{"lanternd-poison", "warp", "openvpn", "usque", "mozilla", "lanternd"} {
		rows := setVerdict(scan2048Rows(), engine, "BLOCKED")
		if r := matrixFailureReason(rows); r == "" || !strings.Contains(r, engine) {
			t.Fatalf("BLOCKED %s must fail the matrix, got %q", engine, r)
		}
	}
	rows := setVerdict(scan2048Rows(), "psiphon", "BLOCKED")
	if r := matrixFailureReason(rows); r != "" {
		t.Fatalf("psiphon BLOCKED is the designed environmental acceptance and must pass, got %q", r)
	}
	if len(matrixBlockedAllowlist) != 1 || !matrixBlockedAllowlist["psiphon"] {
		t.Fatalf("matrixBlockedAllowlist must contain ONLY psiphon, got %v", matrixBlockedAllowlist)
	}
}

func TestScan2048MatrixFailMissingAndCountFail(t *testing.T) {
	if r := matrixFailureReason(setVerdict(scan2048Rows(), "aether", "FAIL")); r == "" {
		t.Fatal("a FAIL row must fail the matrix")
	}
	if r := matrixFailureReason(setVerdict(scan2048Rows(), "aether", "MISSING")); r == "" {
		t.Fatal("a MISSING row must fail the matrix")
	}
	if r := matrixFailureReason(scan2048Rows()[:11]); r == "" {
		t.Fatal("11 rows must fail the matrix")
	}
	if r := matrixFailureReason(setVerdict(scan2048Rows(), "xray", "SPAWN-ONLY")); r == "" {
		t.Fatal("xray not PROVEN must fail the matrix")
	}
}

// F-7: cycle-2 identity comparison covers the full identity.
func TestScan2048WarpIdentityMismatchCoversAllFields(t *testing.T) {
	a := warpProbeProfile{PrivateKey: "priv", PublicKey: "pub", PeerPublicKey: "peer", Endpoint: "ep:443", AddressV4: "172.16.0.2"}
	if got := warpIdentityMismatch(a, a); got != "" {
		t.Fatalf("identical profiles must match, got differing field %q", got)
	}
	cases := map[string]warpProbeProfile{
		"PrivateKey":    {PrivateKey: "x", PublicKey: "pub", PeerPublicKey: "peer", Endpoint: "ep:443", AddressV4: "172.16.0.2"},
		"PublicKey":     {PrivateKey: "priv", PublicKey: "x", PeerPublicKey: "peer", Endpoint: "ep:443", AddressV4: "172.16.0.2"},
		"PeerPublicKey": {PrivateKey: "priv", PublicKey: "pub", PeerPublicKey: "x", Endpoint: "ep:443", AddressV4: "172.16.0.2"},
		"Endpoint":      {PrivateKey: "priv", PublicKey: "pub", PeerPublicKey: "peer", Endpoint: "x:443", AddressV4: "172.16.0.2"},
		"AddressV4":     {PrivateKey: "priv", PublicKey: "pub", PeerPublicKey: "peer", Endpoint: "ep:443", AddressV4: "172.16.0.9"},
	}
	for field, b := range cases {
		if got := warpIdentityMismatch(a, b); got != field {
			t.Fatalf("mismatch in %s must be named %q, got %q", field, field, got)
		}
	}
}

// F-5: a pre-existing foreign adapter alone proves nothing.
func TestScan2048OpenvpnAdapterProven(t *testing.T) {
	foreign := []string{"Foreign TAP"}
	if ok, _ := openvpnAdapterProven(foreign, foreign, ""); ok {
		t.Fatal("an unchanged foreign adapter set must NOT satisfy the adapter assertion")
	}
	if ok, _ := openvpnAdapterProven(foreign, []string{"Foreign TAP", ovpnAdapterName}, ""); !ok {
		t.Fatal("Ember's named adapter in the after list must satisfy it")
	}
	if ok, _ := openvpnAdapterProven(foreign, []string{"Foreign TAP", "New Adapter"}, ""); !ok {
		t.Fatal("a changed adapter set must satisfy it")
	}
	if ok, _ := openvpnAdapterProven(foreign, foreign, "Foreign TAP"); !ok {
		t.Fatal("the session's adopted adapter (named in service.log) must satisfy it")
	}
	if ok, _ := openvpnAdapterProven(foreign, foreign, "Not Listed"); ok {
		t.Fatal("an adopted name that tapctl does not list must NOT satisfy it")
	}
	if ok, _ := openvpnAdapterProven(nil, nil, ""); ok {
		t.Fatal("no adapters at all must NOT satisfy it")
	}
}

func TestScan2048AdoptedAdapterName(t *testing.T) {
	chunk := "ember-service: ovpn adapter: tapctl create failed (x) — adopting foreign adapter \"Foreign TAP\" (tap-windows6) as the fallback\n"
	if got := adoptedAdapterName(chunk); got != "Foreign TAP" {
		t.Fatalf("adoptedAdapterName = %q, want %q", got, "Foreign TAP")
	}
	if got := adoptedAdapterName("no adoption here"); got != "" {
		t.Fatalf("adoptedAdapterName without the log line = %q, want \"\"", got)
	}
}
