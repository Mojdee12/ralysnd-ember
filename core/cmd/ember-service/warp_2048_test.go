package main

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

// BUILD 2048 regression locks — the WARP register-once
// invariant. On the owner's PC (2047 session, attempt 2 after
// an app reopen) wg.start succeeded with the EXISTING profile
// and then warp.register still attempted a network POST to
// api.cloudflareclient.com, which failed on a DNS hiccup
// (`lookup api.cloudflareclient.com: no such host`) and broke
// an otherwise-working connect. The invariant locked here:
// while stored() yields a valid identity, register performs
// ZERO network calls — for force=false AND force=true alike.
// Network registration happens only when the stored identity
// is missing or incomplete (or via the explicit replace path
// no current caller sends).

// fakeWarpTransport counts every HTTP call register makes and
// answers with a canned, valid registration reply — no real
// network is touched.
type fakeWarpTransport struct {
	calls int32
}

const fakeWarpRegReply = `{
	"id": "dev-new", "token": "tok-new", "warp_enabled": true,
	"account": {"id": "acct-new", "license": "lic-new"},
	"config": {
		"client_id": "oem=",
		"peers": [{"public_key": "newpeer=", "endpoint": {"host": "engage.cloudflareclient.com:2408"}}],
		"interface": {"addresses": {"v4": "172.16.0.9", "v6": "fd01::9"}}
	}
}`

func (f *fakeWarpTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	atomic.AddInt32(&f.calls, 1)
	return &http.Response{
		StatusCode: http.StatusOK,
		Status:     "200 OK",
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(strings.NewReader(fakeWarpRegReply)),
		Request:    req,
	}, nil
}

func (f *fakeWarpTransport) count() int { return int(atomic.LoadInt32(&f.calls)) }

func warpManagerWithTransport(store string, ft *fakeWarpTransport) *warpManager {
	return &warpManager{
		http:  &http.Client{Transport: ft},
		store: store,
	}
}

func writeStoredWarp(t *testing.T, store string) warpProfile {
	t.Helper()
	p := warpProfile{
		PrivateKey:    "storedpriv=",
		PublicKey:     "storedpub=",
		AddressV4:     "172.16.0.2",
		PeerPublicKey: "storedpeer=",
		Endpoint:      "engage.cloudflareclient.com:2408",
	}
	b, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(store, b, 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

// The owner's exact failure: a valid stored identity exists
// and a forced register must still not touch the network.
// RED on the pre-2048 tree: force=true bypassed stored() and
// POSTed (calls=1, a fresh identity came back).
//
// BUILD 2049 fixture migration (delta study delta2049-warp.md
// §5): the seed is now the VERIFIED shape (deviceId+token+
// warpEnabled marker) — the zero-call invariant is locked
// where it is earned. The pre-2049 fixture was exactly the
// 2047 legacy shape, whose premise ("this store is valid")
// the 2049 defect disproved; that shape is preserved in
// TestWarpRegisterLegacy2047StoreHealsByRemint (warp_2049_test.go).
func TestWarpRegisterForcedReusesStoredIdentity(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	want := verifiedWarpSeed()
	writeWarpSeed(t, store, want)
	ft := &fakeWarpTransport{}
	wm := warpManagerWithTransport(store, ft)

	for _, force := range []bool{false, true} {
		p, err := wm.register(force)
		if err != nil {
			t.Fatalf("register(force=%v) with a valid stored identity failed: %v", force, err)
		}
		if p.PrivateKey != want.PrivateKey || p.PeerPublicKey != want.PeerPublicKey {
			t.Fatalf("register(force=%v) returned a DIFFERENT identity (%+v) — the stored one must be reused", force, p)
		}
	}
	if n := ft.count(); n != 0 {
		t.Fatalf("register made %d network call(s) while a valid stored identity existed — the register-once invariant is broken (this is the owner's DNS-hiccup failure)", n)
	}
}

// No stored identity: exactly one POST mints it; afterwards
// even a forced register is served from the store.
func TestWarpRegisterMintsOnceWhenStoredMissing(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	ft := &fakeWarpTransport{}
	wm := warpManagerWithTransport(store, ft)

	p, err := wm.register(false)
	if err != nil {
		t.Fatalf("register with no stored identity failed: %v", err)
	}
	if p.PeerPublicKey != "newpeer=" || p.AddressV4 != "172.16.0.9" {
		t.Fatalf("minted profile = %+v", p)
	}
	if n := ft.count(); n != 1 {
		t.Fatalf("first register made %d network calls, want exactly 1", n)
	}
	p2, err := wm.register(true)
	if err != nil {
		t.Fatalf("forced register after mint failed: %v", err)
	}
	if p2.PrivateKey != p.PrivateKey {
		t.Fatal("forced register after mint returned a different identity — the minted one must be reused")
	}
	if n := ft.count(); n != 1 {
		t.Fatalf("register made %d network calls total, want exactly 1 (mint only)", n)
	}
}

// The explicit replace path — the ONLY way to re-mint while
// a valid stored identity exists. No current caller sends it
// (the pipe handler passes only force); it exists for a
// future proven-invalid flow to opt into explicitly.
func TestWarpRegisterReplaceRemintsExplicitly(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	want := writeStoredWarp(t, store)
	ft := &fakeWarpTransport{}
	wm := warpManagerWithTransport(store, ft)

	p, err := wm.register(false, true)
	if err != nil {
		t.Fatalf("register with explicit replace failed: %v", err)
	}
	if p.PrivateKey == want.PrivateKey || p.PeerPublicKey != "newpeer=" {
		t.Fatalf("explicit replace returned the stored identity (%+v) — it must re-mint", p)
	}
	if n := ft.count(); n != 1 {
		t.Fatalf("explicit replace made %d network calls, want exactly 1", n)
	}
}

// An INCOMPLETE stored identity (no peer key — stored()
// rejects it) is the other legitimate mint trigger.
func TestWarpRegisterMintsWhenStoredIncomplete(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	b, _ := json.Marshal(warpProfile{PrivateKey: "storedpriv=", AddressV4: "172.16.0.2"})
	if err := os.WriteFile(store, b, 0o600); err != nil {
		t.Fatal(err)
	}
	ft := &fakeWarpTransport{}
	wm := warpManagerWithTransport(store, ft)

	p, err := wm.register(false)
	if err != nil {
		t.Fatalf("register with an incomplete stored identity failed: %v", err)
	}
	if p.PeerPublicKey != "newpeer=" {
		t.Fatalf("profile = %+v, want the freshly minted one", p)
	}
	if n := ft.count(); n != 1 {
		t.Fatalf("register made %d network calls, want exactly 1", n)
	}
}
