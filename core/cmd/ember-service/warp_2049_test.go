package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// BUILD 2049 — Item 2 catching tests for the WARP identity
// lifecycle (delta study: windows-parity/delta2049-warp.md
// §4a/§6). The store is classified into three trust tiers:
//
//   Verified     — the persisted warpEnabled marker is
//                  present: register returns the identity
//                  with ZERO network calls, force false AND
//                  true (the 2048 register-once invariant,
//                  preserved exactly where it was earned).
//   Probeable    — deviceId+token present, marker absent
//                  (a 2048 full-shape mint): ONE idempotent
//                  enableWarp PATCH probe verifies it; on
//                  confirmation the marker is stamped through
//                  the protected staged write and the SAME
//                  identity is returned.
//   Unverifiable — deviceId/token missing (the owner's
//                  2047 store) or the probe failed: re-mint
//                  ONCE through the full-body + fail-closed
//                  PATCH mint path, stamping the marker. A
//                  failed heal returns the error, serves
//                  nothing, and leaves the old store
//                  byte-identical.
//
// The register result also carries a transient provenance
// (identitySource) that is NEVER persisted — the shell's
// proof-failure loop guard keys on it (study D5).
//
// Seed shapes are written through a LOCAL struct so these
// tests compile — and fail at runtime — against the pre-fix
// tree (RED first).

type warpSeed struct {
	PrivateKey    string `json:"privateKey"`
	PublicKey     string `json:"publicKey"`
	AddressV4     string `json:"addressV4"`
	PeerPublicKey string `json:"peerPublicKey"`
	Endpoint      string `json:"endpoint"`
	DeviceID      string `json:"deviceId,omitempty"`
	Token         string `json:"token,omitempty"`
	WarpEnabled   bool   `json:"warpEnabled,omitempty"`
}

func writeWarpSeed(t *testing.T, store string, s warpSeed) {
	t.Helper()
	b, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(store, b, 0o600); err != nil {
		t.Fatal(err)
	}
}

// legacyWarpSeed is the owner's exact 2047 shape: structurally
// complete, but NO deviceId, NO token, NO marker — the shape
// today's writeStoredWarp fixture writes.
func legacyWarpSeed() warpSeed {
	return warpSeed{
		PrivateKey:    "storedpriv=",
		PublicKey:     "storedpub=",
		AddressV4:     "172.16.0.2",
		PeerPublicKey: "storedpeer=",
		Endpoint:      "engage.cloudflareclient.com:2408",
	}
}

// verifiedWarpSeed is the 2049 verified shape: the 2048
// full-shape fields PLUS the confirmed-enablement marker.
func verifiedWarpSeed() warpSeed {
	s := legacyWarpSeed()
	s.DeviceID = "dev-stored"
	s.Token = "tok-stored"
	s.WarpEnabled = true
	return s
}

func readWarpStoreMap(t *testing.T, store string) map[string]interface{} {
	t.Helper()
	b, err := os.ReadFile(store)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]interface{}
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatalf("stored warp file is not JSON: %v", err)
	}
	return m
}

func warpProvenance(t *testing.T, p *warpProfile) string {
	t.Helper()
	b, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]interface{}
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	s, _ := m["identitySource"].(string)
	return s
}

// T1 (study §6) — THE migration case: a legacy 2047 store
// heals by re-mint on the first register. Exactly one POST
// (the study transport's reply says warp_enabled=true, so
// no PATCH), a DIFFERENT identity returned, and the store on
// disk afterwards carries deviceId+token+marker. A second,
// forced register is then served from the healed store with
// ZERO further calls. RED on the pre-fix tree: register
// returns the legacy identity with 0 calls.
func TestWarpRegisterLegacy2047StoreHealsByRemint(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	writeWarpSeed(t, store, legacyWarpSeed())
	ft := &studyTransport{regEnabled: true}
	wm := studyManager(store, ft)

	p, err := wm.register(false)
	if err != nil {
		t.Fatalf("register over a legacy store failed: %v", err)
	}
	if p.PrivateKey == "storedpriv=" || p.PeerPublicKey != "newpeer=" {
		t.Fatalf("register returned the LEGACY identity (%+v) — a pre-full-shape identity must be re-minted, not served", p)
	}
	calls := ft.recorded()
	if len(calls) != 1 || calls[0].Method != http.MethodPost {
		t.Fatalf("heal made %d calls (%+v), want exactly one POST (the reply affirms warp_enabled, so no PATCH)", len(calls), calls)
	}
	if got := warpProvenance(t, p); got != "reminted" {
		t.Fatalf("identitySource = %q, want %q for a healed legacy identity", got, "reminted")
	}
	m := readWarpStoreMap(t, store)
	if m["deviceId"] != "dev-2048" || m["token"] != "tok-2048" {
		t.Fatalf("healed store carries deviceId=%v token=%v, want the minted device id/token persisted", m["deviceId"], m["token"])
	}
	if m["warpEnabled"] != true {
		t.Fatalf("healed store warpEnabled = %v, want true — the marker is what makes the NEXT register network-free", m["warpEnabled"])
	}

	p2, err := wm.register(true)
	if err != nil {
		t.Fatalf("forced register after heal failed: %v", err)
	}
	if p2.PrivateKey != p.PrivateKey {
		t.Fatal("forced register after heal returned a different identity — the HEALED one must be reused")
	}
	if calls := ft.recorded(); len(calls) != 1 {
		t.Fatalf("register made %d calls total, want exactly 1 (the heal mint only)", len(calls))
	}
	if got := warpProvenance(t, p2); got != "verified" {
		t.Fatalf("identitySource after heal = %q, want %q", got, "verified")
	}
}

// T2 (study §6) — a probeable store (2048 shape: deviceId +
// token, no marker) is verified by the PATCH probe ONLY:
// exactly one call, it is the PATCH against the STORED
// device with the STORED token, the SAME identity comes
// back, and the marker is persisted. A second register is
// then zero-call.
func TestWarpRegisterProbeableStoreVerifiedByPatchProbe(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	seed := legacyWarpSeed()
	seed.DeviceID = "dev-old"
	seed.Token = "tok-old"
	writeWarpSeed(t, store, seed)
	ft := &studyTransport{patchReply: `{"id":"dev-old","warp_enabled":true}`}
	wm := studyManager(store, ft)

	p, err := wm.register(false)
	if err != nil {
		t.Fatalf("register over a probeable store failed: %v", err)
	}
	if p.PrivateKey != "storedpriv=" || p.PeerPublicKey != "storedpeer=" {
		t.Fatalf("probe verification returned a DIFFERENT identity (%+v) — a confirmed probe must preserve the stored identity", p)
	}
	calls := ft.recorded()
	if len(calls) != 1 {
		t.Fatalf("probe verification made %d calls (%+v), want exactly one (the PATCH probe — no POST)", len(calls), calls)
	}
	if calls[0].Method != http.MethodPatch || !strings.HasSuffix(calls[0].Path, "/reg/dev-old") {
		t.Fatalf("probe call = %s %s, want PATCH …/reg/dev-old (the STORED device)", calls[0].Method, calls[0].Path)
	}
	if calls[0].Auth != "Bearer tok-old" {
		t.Fatalf("probe Authorization = %q, want the STORED token as Bearer", calls[0].Auth)
	}
	if got := warpProvenance(t, p); got != "probed" {
		t.Fatalf("identitySource = %q, want %q", got, "probed")
	}
	if m := readWarpStoreMap(t, store); m["warpEnabled"] != true {
		t.Fatalf("store warpEnabled = %v after a confirmed probe, want true persisted via the staged write", m["warpEnabled"])
	}
	if _, err := wm.register(true); err != nil {
		t.Fatalf("forced register after probe failed: %v", err)
	}
	if calls := ft.recorded(); len(calls) != 1 {
		t.Fatalf("register made %d calls total, want exactly 1 (the probe only)", len(calls))
	}
}

// T3 (study §6) — a FAILED probe falls through to exactly
// one re-mint, in order: PATCH (refused), then POST. The
// re-minted, marked identity is stored and returned.
func TestWarpRegisterProbeFailureRemintsOnce(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	seed := legacyWarpSeed()
	seed.DeviceID = "dev-old"
	seed.Token = "tok-old"
	writeWarpSeed(t, store, seed)
	// patchReply "" → the PATCH answers HTTP 500; the POST
	// reply affirms warp_enabled so the mint needs no PATCH.
	ft := &studyTransport{regEnabled: true}
	wm := studyManager(store, ft)

	p, err := wm.register(false)
	if err != nil {
		t.Fatalf("register with a failing probe failed outright: %v — a failed probe must fall through to ONE re-mint", err)
	}
	if p.PrivateKey == "storedpriv=" || p.PeerPublicKey != "newpeer=" {
		t.Fatalf("probe failure returned the UNVERIFIED identity (%+v) — it must re-mint", p)
	}
	calls := ft.recorded()
	if len(calls) != 2 || calls[0].Method != http.MethodPatch || calls[1].Method != http.MethodPost {
		t.Fatalf("call sequence = %+v, want exactly [PATCH, POST] (failed probe, then one re-mint)", calls)
	}
	if got := warpProvenance(t, p); got != "reminted" {
		t.Fatalf("identitySource = %q, want %q", got, "reminted")
	}
	if m := readWarpStoreMap(t, store); m["warpEnabled"] != true || m["deviceId"] != "dev-2048" {
		t.Fatalf("store after probe-failure re-mint: warpEnabled=%v deviceId=%v, want true/dev-2048", m["warpEnabled"], m["deviceId"])
	}
}

// T5 (study §6, extends TestWarpRegisterReplaceRemintsExplicitly)
// — replace re-mints even a VERIFIED store, stamps the
// marker on the new identity, and a following plain register
// is zero-call.
func TestWarpRegisterReplaceRemintsAndStampsMarker(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	writeWarpSeed(t, store, verifiedWarpSeed())
	ft := &fakeWarpTransport{} // reply: warp_enabled=true, id dev-new
	wm := warpManagerWithTransport(store, ft)

	p, err := wm.register(false, true)
	if err != nil {
		t.Fatalf("replace register failed: %v", err)
	}
	if p.PrivateKey == "storedpriv=" || p.PeerPublicKey != "newpeer=" {
		t.Fatalf("replace returned the stored identity (%+v) — it must re-mint", p)
	}
	if n := ft.count(); n != 1 {
		t.Fatalf("replace made %d network calls, want exactly 1", n)
	}
	if got := warpProvenance(t, p); got != "reminted" {
		t.Fatalf("identitySource = %q, want %q for an explicit replace", got, "reminted")
	}
	m := readWarpStoreMap(t, store)
	if m["warpEnabled"] != true || m["deviceId"] != "dev-new" {
		t.Fatalf("store after replace: warpEnabled=%v deviceId=%v, want true/dev-new (marker stamped by the re-mint)", m["warpEnabled"], m["deviceId"])
	}
	p2, err := wm.register(false)
	if err != nil {
		t.Fatalf("register after replace failed: %v", err)
	}
	if p2.PrivateKey != p.PrivateKey {
		t.Fatal("register after replace returned a different identity — the re-minted one must be reused")
	}
	if n := ft.count(); n != 1 {
		t.Fatalf("register made %d calls total, want exactly 1 (the replace mint only)", n)
	}
}

// T5 pipe half (study D4) — the pipe handler must plumb
// {force, replace} through to the manager: before the fix
// server.go parsed {force} only and dropped replace, making
// the re-mint unreachable from the shell.
func TestWarpPipeRegisterPlumbsReplace(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	writeWarpSeed(t, store, verifiedWarpSeed())
	ft := &fakeWarpTransport{}
	srv := &server{warp: warpManagerWithTransport(store, ft)}

	resp := srv.dispatch(request{
		V:      protocolVersion,
		ID:     7,
		Method: "warp.register",
		Params: json.RawMessage(`{"force":false,"replace":true}`),
	})
	if !resp.OK {
		t.Fatalf("warp.register through the pipe failed: %s", resp.Error)
	}
	prof, ok := resp.Result.(*warpProfile)
	if !ok {
		t.Fatalf("warp.register result type = %T, want *warpProfile", resp.Result)
	}
	if prof.PrivateKey == "storedpriv=" {
		t.Fatal("pipe warp.register with replace:true returned the stored identity — replace was dropped by the handler")
	}
	if n := ft.count(); n != 1 {
		t.Fatalf("pipe replace made %d network calls, want exactly 1", n)
	}
}

// failWarpTransport refuses every request — the heal's
// network is simply down (the owner's DNS-hiccup class).
type failWarpTransport struct{ calls int }

func (f *failWarpTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	f.calls++
	return nil, errors.New("dial: no such host")
}

// T6 (study §6) — a heal whose re-mint fails serves NOTHING
// and leaves the legacy store byte-identical: no fallback to
// the data-dead identity (that would re-cement it), no store
// corruption. The NEXT connect retries the heal.
func TestWarpHealFailureLeavesStoreAndServesNothing(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	writeWarpSeed(t, store, legacyWarpSeed())
	before, err := os.ReadFile(store)
	if err != nil {
		t.Fatal(err)
	}
	ft := &failWarpTransport{}
	wm := &warpManager{http: &http.Client{Transport: ft}, store: store}

	p, err := wm.register(false)
	if err == nil {
		t.Fatalf("register over a legacy store with a dead network SUCCEEDED (%+v) — the heal failure must surface, never fall back to serving the unverified identity", p)
	}
	if p != nil {
		t.Fatalf("failed heal returned a profile (%+v) — it must serve nothing", p)
	}
	if ft.calls != 1 {
		t.Fatalf("heal attempted %d network calls, want exactly 1 (one re-mint attempt, no loop)", ft.calls)
	}
	after, err := os.ReadFile(store)
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != string(before) {
		t.Fatalf("store changed across a failed heal:\nbefore: %s\nafter:  %s", before, after)
	}
}

// T7 (study §6, D5) — provenance is reported per path and
// NEVER persisted: the stored file must not contain the
// transient field (the shell's loop guard reads it from the
// RESULT; on disk it would be a lie the moment it is read
// back as fact).
func TestWarpRegisterResultReportsProvenance(t *testing.T) {
	// Missing store → minted; the persisted file carries the
	// marker but no provenance.
	store := filepath.Join(t.TempDir(), "warp.json")
	ft := &studyTransport{regEnabled: true}
	wm := studyManager(store, ft)
	p, err := wm.register(false)
	if err != nil {
		t.Fatalf("register failed: %v", err)
	}
	if got := warpProvenance(t, p); got != "minted" {
		t.Fatalf("identitySource for a fresh mint = %q, want %q", got, "minted")
	}
	raw, err := os.ReadFile(store)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "identitySource") {
		t.Fatalf("persisted store contains the transient provenance field: %s", raw)
	}
	if m := readWarpStoreMap(t, store); m["warpEnabled"] != true {
		t.Fatalf("minted store warpEnabled = %v, want true (the mint path stamps the marker)", m["warpEnabled"])
	}

	// Verified store → verified.
	store2 := filepath.Join(t.TempDir(), "warp.json")
	writeWarpSeed(t, store2, verifiedWarpSeed())
	wm2 := studyManager(store2, &studyTransport{regEnabled: true})
	p2, err := wm2.register(false)
	if err != nil {
		t.Fatalf("register over a verified store failed: %v", err)
	}
	if got := warpProvenance(t, p2); got != "verified" {
		t.Fatalf("identitySource for a verified store = %q, want %q", got, "verified")
	}
	// stored() (the warp.profile read path) must not invent
	// provenance either — it is a pure store read.
	sp, err := wm2.stored()
	if err != nil {
		t.Fatalf("stored(): %v", err)
	}
	if got := warpProvenance(t, sp); got != "" {
		t.Fatalf("stored() reported identitySource %q — provenance belongs to register outcomes only", got)
	}
}
