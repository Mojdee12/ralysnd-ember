package main

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
)

// BUILD 2048 fix-round E — locks for the WARP registration
// SHAPE, per the MLMVPN Windows study
// (windows-parity/mlmvpn-windows-study-2026-11-30.md §3.2/§3.4)
// and the registration contract in the extracted MLMVPN
// manager modules (contract facts only: fields, endpoints,
// order — no code copied).
//
// The proven official-client shape:
//  1. POST {base}/reg with the FULL body — key, install_id,
//     fcm_token, tos (LOCAL time with a numeric offset, not
//     UTC "Z"), model, serial_number, os_version,
//     key_type="curve25519", tunnel_type="wireguard",
//     locale. The short body most examples use (and Ember's
//     pre-2048 body, which sent "type":"Android" instead of
//     tunnel_type/key_type) is ACCEPTED — keys, addresses
//     and handshakes all work — and the tunnel then carries
//     nothing.
//  2. A fresh registration comes back with
//     warp_enabled=false. The official client immediately
//     PATCHes {base}/reg/{device id} with
//     {"warp_enabled":true} and Authorization: Bearer
//     <token from the reg reply>. Without the PATCH the
//     device key is valid, every edge completes the
//     handshake, and not one byte is allowed through.
//     A PATCH that does not confirm warp_enabled=true
//     fails the registration — no data-dead identity is
//     stored.
//
// These locks run against a recording fake RoundTripper;
// no real network is touched. Workstream C's register-once
// invariant is re-locked here against the same transport:
// a valid stored identity means ZERO calls, so neither the
// POST nor the PATCH can fire on a reuse path.

// studyCall is one recorded HTTP request.
type studyCall struct {
	Method string
	Path   string
	Auth   string
	Body   []byte
}

// studyTransport records every request in order and answers
// like the real client API: the POST returns a fresh device
// (warp_enabled configurable), the PATCH returns whatever
// patchReply says.
type studyTransport struct {
	mu         sync.Mutex
	calls      []studyCall
	regEnabled bool   // warp_enabled value in the POST reply
	patchReply string // raw PATCH reply body; "" → HTTP 500
}

const studyRegReplyDisabled = `{
	"id": "dev-2048",
	"token": "tok-2048",
	"warp_enabled": false,
	"account": {"id": "acct-new", "license": "lic-new"},
	"config": {
		"client_id": "oem=",
		"peers": [{"public_key": "newpeer=", "endpoint": {"host": "engage.cloudflareclient.com:2408"}}],
		"interface": {"addresses": {"v4": "172.16.0.9", "v6": "fd01::9"}}
	}
}`

const studyRegReplyEnabled = `{
	"id": "dev-2048",
	"token": "tok-2048",
	"warp_enabled": true,
	"account": {"id": "acct-new", "license": "lic-new"},
	"config": {
		"client_id": "oem=",
		"peers": [{"public_key": "newpeer=", "endpoint": {"host": "engage.cloudflareclient.com:2408"}}],
		"interface": {"addresses": {"v4": "172.16.0.9", "v6": "fd01::9"}}
	}
}`

func (f *studyTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	body, _ := io.ReadAll(req.Body)
	f.mu.Lock()
	f.calls = append(f.calls, studyCall{
		Method: req.Method,
		Path:   req.URL.Path,
		Auth:   req.Header.Get("Authorization"),
		Body:   body,
	})
	f.mu.Unlock()

	reply := func(status int, text string) *http.Response {
		return &http.Response{
			StatusCode: status,
			Status:     http.StatusText(status),
			Header:     http.Header{"Content-Type": []string{"application/json"}},
			Body:       io.NopCloser(strings.NewReader(text)),
			Request:    req,
		}
	}
	switch {
	case req.Method == http.MethodPost && strings.HasSuffix(req.URL.Path, "/reg"):
		if f.regEnabled {
			return reply(http.StatusOK, studyRegReplyEnabled), nil
		}
		return reply(http.StatusOK, studyRegReplyDisabled), nil
	case req.Method == http.MethodPatch:
		if f.patchReply == "" {
			return reply(http.StatusInternalServerError, `{}`), nil
		}
		return reply(http.StatusOK, f.patchReply), nil
	}
	return reply(http.StatusNotFound, `{}`), nil
}

func (f *studyTransport) recorded() []studyCall {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]studyCall(nil), f.calls...)
}

func studyManager(store string, ft *studyTransport) *warpManager {
	return &warpManager{http: &http.Client{Transport: ft}, store: store}
}

// The headline lock: stored-missing registration sends the
// full official-client body, then the enabling PATCH,
// before the profile is stored/returned.
func TestWarpStudyRegisterFullBodyThenPatch(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	ft := &studyTransport{patchReply: `{"id":"dev-2048","warp_enabled":true}`}
	wm := studyManager(store, ft)

	p, err := wm.register(false)
	if err != nil {
		t.Fatalf("register failed: %v", err)
	}
	if p.PeerPublicKey != "newpeer=" || p.AddressV4 != "172.16.0.9" {
		t.Fatalf("profile = %+v", p)
	}
	if p.DeviceID != "dev-2048" {
		t.Fatalf("profile DeviceID = %q, want the reg reply's device id", p.DeviceID)
	}

	calls := ft.recorded()
	if len(calls) != 2 {
		t.Fatalf("registration made %d HTTP calls, want exactly 2 (POST reg + PATCH enable): %+v", len(calls), calls)
	}

	// --- the POST: full official-client field set ---
	post := calls[0]
	if post.Method != http.MethodPost || !strings.HasSuffix(post.Path, "/v0a2158/reg") {
		t.Fatalf("first call = %s %s, want POST …/v0a2158/reg", post.Method, post.Path)
	}
	var body map[string]interface{}
	if err := json.Unmarshal(post.Body, &body); err != nil {
		t.Fatalf("POST body is not JSON: %v", err)
	}
	for _, field := range []string{
		"key", "install_id", "fcm_token", "tos", "model",
		"serial_number", "os_version", "key_type", "tunnel_type", "locale",
	} {
		if _, ok := body[field]; !ok {
			t.Fatalf("POST body is missing the official-client field %q — body: %s", field, post.Body)
		}
	}
	if body["key_type"] != "curve25519" {
		t.Fatalf("key_type = %v, want curve25519", body["key_type"])
	}
	if body["tunnel_type"] != "wireguard" {
		t.Fatalf("tunnel_type = %v, want wireguard — without it the account is not for a WireGuard tunnel and the tunnel carries nothing", body["tunnel_type"])
	}
	if body["model"] != "PC" || body["locale"] != "en_US" {
		t.Fatalf("model/locale = %v/%v, want PC/en_US", body["model"], body["locale"])
	}
	if _, ok := body["type"]; ok {
		t.Fatalf("POST body still carries the short-body %q field — the official client's body has no such field: %s", "type", post.Body)
	}
	if s, _ := body["serial_number"].(string); !regexp.MustCompile(`^[0-9a-f]{16}$`).MatchString(s) {
		t.Fatalf("serial_number = %q, want 16 hex chars (8 random bytes, the official client's shape)", s)
	}
	tos, _ := body["tos"].(string)
	if strings.HasSuffix(tos, "Z") || !regexp.MustCompile(`[+-]\d{2}:\d{2}$`).MatchString(tos) {
		t.Fatalf("tos = %q, want LOCAL time with a numeric offset (e.g. 2026-11-30T01:55:49.000+03:30), not UTC Z — the official client sends local-with-offset", tos)
	}
	if k, _ := body["key"].(string); k == "" {
		t.Fatal("POST body key is empty")
	}

	// --- the PATCH: same device, Bearer auth, enable WARP ---
	patch := calls[1]
	if patch.Method != http.MethodPatch {
		t.Fatalf("second call = %s, want PATCH (a fresh registration returns warp_enabled=false; without the enabling PATCH the tunnel carries nothing)", patch.Method)
	}
	if patch.Path != "/v0a2158/reg/dev-2048" {
		t.Fatalf("PATCH path = %q, want /v0a2158/reg/dev-2048", patch.Path)
	}
	if patch.Auth != "Bearer tok-2048" {
		t.Fatalf("PATCH Authorization = %q, want %q (the token from the reg reply)", patch.Auth, "Bearer tok-2048")
	}
	var patchBody map[string]interface{}
	if err := json.Unmarshal(patch.Body, &patchBody); err != nil {
		t.Fatalf("PATCH body is not JSON: %v", err)
	}
	if patchBody["warp_enabled"] != true {
		t.Fatalf("PATCH body = %s, want {\"warp_enabled\":true}", patch.Body)
	}

	// The stored identity is the PATCH-confirmed one.
	stored, err := wm.stored()
	if err != nil {
		t.Fatalf("stored() after register: %v", err)
	}
	if stored.DeviceID != "dev-2048" || stored.PrivateKey != p.PrivateKey {
		t.Fatalf("stored identity = %+v, want the just-registered device", stored)
	}
}

// When the reg reply already says warp_enabled=true, the
// official client sends no PATCH — exactly one call.
func TestWarpStudyRegisterNoPatchWhenAlreadyEnabled(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	ft := &studyTransport{regEnabled: true}
	wm := studyManager(store, ft)

	if _, err := wm.register(false); err != nil {
		t.Fatalf("register failed: %v", err)
	}
	if calls := ft.recorded(); len(calls) != 1 || calls[0].Method != http.MethodPost {
		t.Fatalf("calls = %+v, want exactly one POST and no PATCH", calls)
	}
}

// A PATCH that does not confirm warp_enabled=true fails
// the registration and stores NOTHING — a data-dead
// identity must never become the stored profile.
func TestWarpStudyRegisterFailsWhenPatchDoesNotEnable(t *testing.T) {
	for name, patchReply := range map[string]string{
		"patch replies warp_enabled=false": `{"id":"dev-2048","warp_enabled":false}`,
		"patch HTTP 500":                   "",
	} {
		t.Run(name, func(t *testing.T) {
			store := filepath.Join(t.TempDir(), "warp.json")
			ft := &studyTransport{patchReply: patchReply}
			wm := studyManager(store, ft)

			if _, err := wm.register(false); err == nil {
				t.Fatal("register succeeded even though the PATCH never enabled WARP — that identity handshakes and carries nothing")
			}
			if _, err := os.Stat(store); !os.IsNotExist(err) {
				t.Fatalf("a profile was stored for a WARP-disabled registration (stat err = %v)", err)
			}
			if calls := ft.recorded(); len(calls) != 2 {
				t.Fatalf("calls = %d, want POST + PATCH", len(calls))
			}
		})
	}
}

// C's register-once invariant against the study transport:
// a valid stored identity → ZERO calls, so the new POST /
// PATCH pair can never fire on a reuse path either.
//
// BUILD 2049 fixture migration (delta study delta2049-warp.md
// §5): the seed is the VERIFIED shape (deviceId+token+
// warpEnabled marker). The old fixture was the 2047 legacy
// shape, which 2049 heals by re-mint instead of serving —
// see TestWarpRegisterLegacy2047StoreHealsByRemint.
func TestWarpStudyStoredValidZeroCalls(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	writeWarpSeed(t, store, verifiedWarpSeed())
	ft := &studyTransport{patchReply: `{"warp_enabled":true}`}
	wm := studyManager(store, ft)

	for _, force := range []bool{false, true} {
		if _, err := wm.register(force); err != nil {
			t.Fatalf("register(force=%v) with stored identity: %v", force, err)
		}
	}
	if calls := ft.recorded(); len(calls) != 0 {
		t.Fatalf("stored-valid register made %d network calls, want 0: %+v", len(calls), calls)
	}
}

// Profile noises (fix-round E item 3): the wg driver is
// AmneziaWG-class (wg.go resolves ONLY amneziawg.exe), so
// the service-minted WARP profile carries the AmneziaWG
// JUNK parameters — Jc/Jmin/Jmax in the shape of the
// working AWG profile fixture in src2's tests
// (Jc=5, Jmin=40, Jmax=70). Junk packets ride as SEPARATE
// datagrams a vanilla WireGuard server simply ignores.
//
// The S/H parameters are deliberately ABSENT: src2's
// build-2110 diagnosis (xray_models.dart
// hasInitiationShaping) proved a non-zero S1/S2 or a
// non-standard H1–H4 rewrites the handshake datagram
// itself, and a vanilla server — Cloudflare WARP named
// explicitly — silently drops it: TUN up, no handshake,
// nothing carries. Shaping params belong only on profiles
// whose server is a real AmneziaWG server.
func TestWarpStudyMintedProfileCarriesJunkNoisesOnly(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	ft := &studyTransport{patchReply: `{"id":"dev-2048","warp_enabled":true}`}
	wm := studyManager(store, ft)

	p, err := wm.register(false)
	if err != nil {
		t.Fatalf("register failed: %v", err)
	}
	if p.AwgJc != warpAwgJc || p.AwgJmin != warpAwgJmin || p.AwgJmax != warpAwgJmax {
		t.Fatalf("minted profile noises = Jc %d Jmin %d Jmax %d, want %d/%d/%d",
			p.AwgJc, p.AwgJmin, p.AwgJmax, warpAwgJc, warpAwgJmin, warpAwgJmax)
	}

	conf := p.confText()
	for _, line := range []string{"Jc = 5", "Jmin = 40", "Jmax = 70"} {
		if !strings.Contains(conf, line+"\n") {
			t.Fatalf("minted WARP profile text is missing %q:\n%s", line, conf)
		}
	}
	// AWG params live in [Interface], before [Peer].
	if i, j := strings.Index(conf, "Jc = "), strings.Index(conf, "[Peer]"); i < 0 || j < 0 || i > j {
		t.Fatalf("noise params are not inside [Interface]:\n%s", conf)
	}
	for _, shaped := range []string{"S1 =", "S2 =", "S3 =", "S4 =", "H1 =", "H2 =", "H3 =", "H4 ="} {
		if strings.Contains(conf, shaped) {
			t.Fatalf("minted WARP profile carries the handshake-shaping parameter %q — a vanilla WARP server drops such initiations silently (src2 build-2110 D1):\n%s", shaped, conf)
		}
	}
	// The rest of the minted text keeps the established shape.
	for _, line := range []string{
		"[Interface]", "PrivateKey = " + p.PrivateKey,
		"Address = 172.16.0.9/32, fd01::9/128", "DNS = 1.1.1.1",
		"[Peer]", "PublicKey = newpeer=",
		"Endpoint = engage.cloudflareclient.com:2408",
		"AllowedIPs = 0.0.0.0/0, ::/0",
	} {
		if !strings.Contains(conf, line) {
			t.Fatalf("minted WARP profile text is missing %q:\n%s", line, conf)
		}
	}
}

// An identity stored by an older build (no noise fields on
// disk) is served WITH the junk parameters — stored()
// backfills them in memory, so an upgrade does not need a
// re-registration to gain the obfuscation.
func TestWarpStudyStoredLegacyProfileBackfillsNoises(t *testing.T) {
	store := filepath.Join(t.TempDir(), "warp.json")
	writeStoredWarp(t, store) // the pre-E on-disk shape: no awg fields
	ft := &studyTransport{}
	wm := studyManager(store, ft)

	p, err := wm.stored()
	if err != nil {
		t.Fatalf("stored(): %v", err)
	}
	if p.AwgJc != warpAwgJc || p.AwgJmin != warpAwgJmin || p.AwgJmax != warpAwgJmax {
		t.Fatalf("legacy stored profile noises = %d/%d/%d, want the backfilled %d/%d/%d",
			p.AwgJc, p.AwgJmin, p.AwgJmax, warpAwgJc, warpAwgJmin, warpAwgJmax)
	}
	if conf := p.confText(); !strings.Contains(conf, "Jc = 5\n") {
		t.Fatalf("legacy profile's minted text lacks the junk params:\n%s", conf)
	}
}
