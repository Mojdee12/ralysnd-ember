package main

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/curve25519"
)

// WARP registration: plain WARP needs no dedicated engine — a
// device registration yields an ordinary WireGuard profile.
// This is the small, stable client-API flow the wgcf project
// documents (register a key, receive a config), implemented
// here directly: the service registers once, keeps the
// identity in its own store under ProgramData, and hands the
// shell a ready WireGuard profile that runs on the WG engine
// like any other profile. warp-plus is retired.

var warpAPIBase = "https://api.cloudflareclient.com/v0a2158"

type warpProfile struct {
	PrivateKey    string `json:"privateKey"`
	PublicKey     string `json:"publicKey"`
	ClientID      string `json:"clientId,omitempty"`
	AddressV4     string `json:"addressV4"`
	AddressV6     string `json:"addressV6,omitempty"`
	PeerPublicKey string `json:"peerPublicKey"`
	Endpoint      string `json:"endpoint"`
	AccountID     string `json:"accountId,omitempty"`
	License       string `json:"license,omitempty"`
	RegisteredAt  string `json:"registeredAt,omitempty"`
	// DeviceID + Token are the registration's own device
	// identity (the reg reply's top-level id/token — NOT the
	// account id). The token authorised the post-register
	// PATCH; both are kept (in the same DACL-protected store
	// as the private key) so a future proven-disabled flow
	// can re-PATCH without re-registering.
	DeviceID string `json:"deviceId,omitempty"`
	Token    string `json:"token,omitempty"`
	// WarpEnabled is the persisted enablement marker (BUILD
	// 2049, delta study delta2049-warp.md §2): true ONLY when
	// this identity's warp_enabled state has been CONFIRMED —
	// by the mint path's fail-closed discipline, or by a
	// PATCH probe of a stored 2048-shape identity. It is the
	// marker that earns register-once zero-call reuse; a
	// store without it is graded probeable or unverifiable
	// and healed at register time, never assumed enabled.
	WarpEnabled bool `json:"warpEnabled,omitempty"`
	// IdentitySource is TRANSIENT provenance carried on the
	// register RESULT only (study D5): "verified" | "probed"
	// | "minted" | "reminted". It is set after any store
	// write, and persist() strips it defensively, so it
	// never reaches disk. The shell's proof-failure loop
	// guard keys on it: re-mint only an identity that was
	// NOT minted in this very connect.
	IdentitySource string `json:"identitySource,omitempty"`
	// AmneziaWG junk (noise) parameters for the minted WARP
	// profile — see applyWarpNoises. Zero = unset (a legacy
	// store), backfilled by stored().
	AwgJc   int `json:"awgJc,omitempty"`
	AwgJmin int `json:"awgJmin,omitempty"`
	AwgJmax int `json:"awgJmax,omitempty"`
}

// AmneziaWG junk parameters stamped on the service-minted
// WARP profile (BUILD 2048 fix-round E, item 3).
//
// Driver evidence: the service's wg.start driver is
// AmneziaWG-class — wg.go resolves ONLY amneziawg.exe
// (<root>\wireguard\amneziawg.exe, the AmneziaWG 3.1.0
// tunnel-service tool) and refuses any other exe — so AWG
// parameters are understood, not fatal, on this driver.
// (On a plain wireguard.exe driver they would be a config
// error and this block must not exist.)
//
// Values are the shape of the working AWG profile fixture
// carried in src2's own tests (build 2040/2050:
// Jc=5, Jmin=40, Jmax=70).
//
// Deliberately junk-ONLY — no S1–S4 / H1–H4. src2's
// build-2110 diagnosis (xray_models.dart
// hasInitiationShaping) proved that a non-zero S1/S2 or a
// non-standard H value rewrites the handshake datagram
// itself, and a vanilla WireGuard server — Cloudflare
// WARP named explicitly — silently drops such initiations:
// TUN up, no handshake, nothing carries. Junk packets
// ride as SEPARATE datagrams a vanilla server ignores, so
// they obfuscate without shaping. (The study's measured
// WARP obfuscation win — MLMVPN §3.2, Xray WG `noises` —
// is the same junk class.) Shaping parameters belong only
// on profiles whose server is a real AmneziaWG server,
// i.e. user-imported profiles, which this code never
// touches.
const (
	warpAwgJc   = 5
	warpAwgJmin = 40
	warpAwgJmax = 70
)

// applyWarpNoises stamps the junk parameters on a minted
// WARP profile when unset. Called at mint time and from
// stored(), so an identity registered by an older build
// gains the obfuscation without a re-registration.
func (p *warpProfile) applyWarpNoises() {
	if p.AwgJc == 0 && p.AwgJmin == 0 && p.AwgJmax == 0 {
		p.AwgJc = warpAwgJc
		p.AwgJmin = warpAwgJmin
		p.AwgJmax = warpAwgJmax
	}
}

// confText mints the WireGuard profile text for this WARP
// identity — the service-side canonical mint. The field
// order mirrors the shell's warpConfigFromProfile
// (electron/renderer/controllers.js) so both mints produce
// the same profile, plus the AmneziaWG junk lines inside
// [Interface] (the only place AWG parameters live). Only
// service-minted WARP identities get a confText; a
// user-imported WG config is never rewritten anywhere.
func (p *warpProfile) confText() string {
	p.applyWarpNoises()
	addr := p.AddressV4 + "/32"
	if p.AddressV6 != "" {
		addr += ", " + p.AddressV6 + "/128"
	}
	var b strings.Builder
	b.WriteString("[Interface]\n")
	b.WriteString("PrivateKey = " + p.PrivateKey + "\n")
	b.WriteString("Address = " + addr + "\n")
	b.WriteString("DNS = 1.1.1.1\n")
	fmt.Fprintf(&b, "Jc = %d\nJmin = %d\nJmax = %d\n", p.AwgJc, p.AwgJmin, p.AwgJmax)
	b.WriteString("\n[Peer]\n")
	b.WriteString("PublicKey = " + p.PeerPublicKey + "\n")
	b.WriteString("Endpoint = " + p.Endpoint + "\n")
	b.WriteString("AllowedIPs = 0.0.0.0/0, ::/0\n")
	return b.String()
}

type warpManager struct {
	http  *http.Client
	store string // identity file path
	// mu serializes register() (re-review N-5): two
	// concurrent registrations must never interleave their
	// staged writes.
	mu sync.Mutex
}

func newWarpManager() *warpManager {
	dir := os.Getenv("ProgramData")
	if dir == "" {
		dir = `C:\ProgramData`
	}
	w := &warpManager{
		http:  &http.Client{Timeout: 30 * time.Second},
		store: filepath.Join(dir, "Ralysnd Ember", "warp.json"),
	}
	// Re-review N-5: sweep staged-write leftovers — a crash
	// between the tighten and the rename would otherwise
	// leave a copy of the private key on disk forever.
	if stale, _ := filepath.Glob(w.store + ".tmp*"); len(stale) > 0 {
		for _, s := range stale {
			_ = os.Remove(s)
		}
	}
	// L-7 heal (2045): an identity written by an older build
	// sits on inherited ACLs; tighten it at service start.
	// Re-review N-6: the heal re-applies unconditionally
	// (the operation is idempotent and the file is ours) —
	// a protected-bit-only check would skip a file whose
	// DACL is protected but wrong.
	if _, err := os.Stat(w.store); err == nil {
		if err := secureWarpStoreFile(w.store); err != nil {
			log.Printf("ember-service: warp store ACL tightening FAILED: %v", err)
		}
	}
	return w
}

func (w *warpManager) stored() (*warpProfile, error) {
	b, err := os.ReadFile(w.store)
	if err != nil {
		return nil, err
	}
	var p warpProfile
	if err := json.Unmarshal(b, &p); err != nil {
		return nil, err
	}
	// Adversarial fix round (2048 review A-3): validity
	// also requires the Endpoint and AddressV4 — a store
	// missing either mints a profile that can never
	// connect, and serving it under register-once would
	// make the malformation immortal. Treating it as
	// incomplete here is what lets register() self-heal
	// by re-registering.
	if p.PrivateKey == "" || p.PeerPublicKey == "" || p.Endpoint == "" || p.AddressV4 == "" {
		return nil, fmt.Errorf("the stored WARP identity is incomplete")
	}
	// Fix-round E: identities stored before the noise
	// parameters existed are served with them backfilled —
	// no re-registration needed to gain the obfuscation.
	p.applyWarpNoises()
	return &p, nil
}

// register returns the stored profile, or registers a fresh
// device when no verified stored identity exists.
//
// BUILD 2049 — the three-tier identity lifecycle (delta
// study delta2049-warp.md §4a). The 2048 register-once
// invariant (below) made identities immortal in the same
// build that proved the pre-2048 mint shape yields data-dead
// identities — handshake yes, traffic no — and the store
// survives uninstall, so the owner's 2047-minted identity
// was served forever with zero network calls and every
// connect failed its fetch proof identically. register()
// now grades the store at every call:
//
//   - Verified (warpEnabled marker present): return as the
//     2048 invariant promised — ZERO network calls, for
//     force=false AND force=true alike. Register-once
//     survives exactly where it was earned. (The 2048
//     history: a forced register on the owner's PC attempted
//     a network POST that failed on a DNS hiccup and broke
//     an otherwise-working connect.)
//   - Probeable (deviceId+token present, marker absent — a
//     2048 full-shape mint): ONE idempotent enableWarp PATCH
//     probe. On confirmation the marker is stamped through
//     the protected staged write (persist) and the SAME
//     identity is returned; on failure the identity falls
//     through to one re-mint.
//   - Unverifiable (deviceId/token missing — the owner's
//     2047 shape) or probe-failed: re-mint ONCE through the
//     unchanged mint path (full body + fail-closed PATCH +
//     marker stamped). A failed heal returns the error and
//     serves NOTHING — never a fallback to the unverified
//     identity — and the old store stays byte-identical on
//     disk (the mint writes only on success), so the NEXT
//     connect retries the heal once, never in a loop.
//
// The explicit replace flag (register(force, true)) re-mints
// regardless of tier: the shell's proof-failure trigger
// (study §4b) is its caller, plumbed through the pipe
// handler in server.go. force itself remains call-shape
// only — no tier consults it.
func (w *warpManager) register(force bool, replace ...bool) (*warpProfile, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if p, err := w.stored(); err == nil {
		if len(replace) > 0 && replace[0] {
			log.Printf("ember-service: warp.register: explicit replace requested — re-minting despite a valid stored identity")
			return w.mint("reminted")
		}
		switch {
		case p.WarpEnabled:
			log.Printf("ember-service: warp.register OK — stored identity reused, no network registration performed (force=%v ignored under the 2048 register-once invariant)", force)
			p.IdentitySource = "verified"
			return p, nil
		case p.DeviceID != "" && p.Token != "":
			if err := w.enableWarp(p.DeviceID, p.Token); err == nil {
				p.WarpEnabled = true
				if err := w.persist(p); err != nil {
					// D7: a failed persist fails the heal —
					// serving an identity whose verification
					// could not be stamped would re-probe on
					// every connect and hide a store problem.
					return nil, fmt.Errorf("stamp the probe-verified WARP identity: %w", err)
				}
				log.Printf("ember-service: warp.register OK — stored identity verified by PATCH probe, warp_enabled confirmed")
				p.IdentitySource = "probed"
				return p, nil
			} else {
				log.Printf("ember-service: warp.register: PATCH probe of the stored identity failed (%v) — re-minting once", err)
				return w.mint("reminted")
			}
		default:
			log.Printf("ember-service: warp.register: stored identity predates the full registration shape (no device id/token to verify it with) — re-minting once")
			return w.mint("reminted")
		}
	}
	return w.mint("minted")
}

// mint performs one full registration — the official-client
// body, the fail-closed enabling PATCH, completeness
// re-validation — then stamps the warpEnabled marker and
// stores the identity through persist(). It writes ONLY on
// success: a failed mint leaves any previous store
// byte-identical (the heal-failure rule, study §4a).
// source is the provenance reported on the returned profile
// ("minted" for a fresh registration, "reminted" for a heal
// or an explicit replace). Caller holds w.mu.
func (w *warpManager) mint(source string) (*warpProfile, error) {
	priv := make([]byte, 32)
	if _, err := rand.Read(priv); err != nil {
		return nil, err
	}
	// WireGuard key clamping.
	priv[0] &= 248
	priv[31] = (priv[31] & 127) | 64
	pub, err := curve25519.X25519(priv, curve25519.Basepoint)
	if err != nil {
		return nil, err
	}
	// BUILD 2048 fix-round E — the registration body is the
	// FULL official-client body, field for field (MLMVPN
	// Windows study §3.2/§3.4; contract facts read from the
	// extracted MLMVPN manager modules). The short body this
	// code used to send ("type":"Android", no tunnel_type /
	// key_type / serial_number / os_version, TOS in UTC "Z")
	// is ACCEPTED — keys and addresses return, endpoints
	// answer handshakes — and the tunnel then carries
	// nothing. The load-bearing differences: tunnel_type
	// and key_type say what kind of tunnel this device will
	// open, and tos is LOCAL time with a numeric offset,
	// not Z. Our own Go implementation of the same shape;
	// no MLMVPN code is copied (its licence forbids it).
	serial := make([]byte, 8)
	if _, err := rand.Read(serial); err != nil {
		return nil, err
	}
	body, err := json.Marshal(map[string]interface{}{
		"key":           base64.StdEncoding.EncodeToString(pub),
		"install_id":    "",
		"fcm_token":     "",
		"tos":           time.Now().Format("2006-01-02T15:04:05.000-07:00"),
		"model":         "PC",
		"serial_number": hex.EncodeToString(serial),
		"os_version":    "",
		"key_type":      "curve25519",
		"tunnel_type":   "wireguard",
		"locale":        "en_US",
	})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequest(http.MethodPost, warpAPIBase+"/reg", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "okhttp/3.12.1")
	resp, err := w.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("WARP registration request: %w", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("WARP registration refused (HTTP %d)", resp.StatusCode)
	}
	var reg struct {
		// The device identity itself (top level of the
		// reply): id + token authorise the post-register
		// PATCH, and warp_enabled says whether this device
		// may carry WARP traffic at all yet. WarpEnabled is
		// a POINTER so the code can tell an explicit true
		// from everything else — and the shipped rule is
		// FAIL-CLOSED (coordinator tightening at integration):
		// only an explicit warp_enabled=true skips the
		// PATCH; an explicit false AND an absent field alike
		// are treated as not-enabled, so the PATCH is
		// attempted whenever id/token are present, and when
		// they are absent the registration fails and stores
		// nothing (the check at the register site below).
		// The real client API always sends the field (a
		// fresh registration returns false — fix-round E).
		ID          string `json:"id"`
		Token       string `json:"token"`
		WarpEnabled *bool  `json:"warp_enabled"`
		Account     struct {
			ID      string `json:"id"`
			License string `json:"license"`
		} `json:"account"`
		Config struct {
			ClientID string `json:"client_id"`
			Peers    []struct {
				PublicKey string `json:"public_key"`
				Endpoint  struct {
					Host string `json:"host"`
				} `json:"endpoint"`
			} `json:"peers"`
			Interface struct {
				Addresses struct {
					V4 string `json:"v4"`
					V6 string `json:"v6"`
				} `json:"addresses"`
			} `json:"interface"`
		} `json:"config"`
	}
	if err := json.Unmarshal(raw, &reg); err != nil {
		return nil, fmt.Errorf("WARP registration reply unreadable: %w", err)
	}
	if len(reg.Config.Peers) == 0 {
		return nil, fmt.Errorf("WARP registration reply carried no peer")
	}
	// BUILD 2048 fix-round E — the post-register PATCH. A
	// FRESH registration comes back with warp_enabled=false,
	// and that is the most misleading failure in this
	// engine: the device key is valid, so every edge
	// completes the WireGuard handshake, and then not one
	// byte is allowed through. The official client PATCHes
	// the device straight after registering
	// (PATCH {base}/reg/{id}, Authorization: Bearer
	// <token>, {"warp_enabled":true}); so do we, BEFORE the
	// profile is stored or returned. A PATCH that does not
	// confirm warp_enabled=true FAILS the registration —
	// storing a data-dead identity would mint exactly the
	// "connects, nothing opens" profile this fix exists to
	// kill. (When the reply already says warp_enabled=true
	// no PATCH is sent.)
	//
	// Adversarial fix round (2048 review A-3, CRITICAL):
	// when the reply says warp_enabled=false — or does not
	// affirm it at all (the field is absent; the real API
	// always sends it, so absent means unproven) — and it
	// carries NO id or token, the PATCH cannot even be
	// attempted — and the old condition then silently
	// stored the data-dead identity anyway, where
	// register-once made it immortal. That case now FAILS
	// the registration and stores nothing, with the same
	// discipline as a failed PATCH. Fail-closed: only an
	// explicit warp_enabled=true skips the PATCH.
	if reg.WarpEnabled == nil || !*reg.WarpEnabled {
		if reg.ID == "" || reg.Token == "" {
			return nil, fmt.Errorf("WARP registration reply says warp_enabled=false but carries no device id/token to enable it with — refusing to store an identity that would handshake and carry no traffic")
		}
		if err := w.enableWarp(reg.ID, reg.Token); err != nil {
			return nil, err
		}
		log.Printf("ember-service: warp.register: post-register PATCH enabled WARP for device %s", reg.ID)
	}
	p := &warpProfile{
		PrivateKey:    base64.StdEncoding.EncodeToString(priv),
		PublicKey:     base64.StdEncoding.EncodeToString(pub),
		ClientID:      reg.Config.ClientID,
		AddressV4:     reg.Config.Interface.Addresses.V4,
		AddressV6:     reg.Config.Interface.Addresses.V6,
		PeerPublicKey: reg.Config.Peers[0].PublicKey,
		Endpoint:      reg.Config.Peers[0].Endpoint.Host,
		AccountID:     reg.Account.ID,
		License:       reg.Account.License,
		RegisteredAt:  time.Now().UTC().Format(time.RFC3339),
		DeviceID:      reg.ID,
		Token:         reg.Token,
		// The fail-closed enablement discipline above has
		// PASSED for this identity (explicit warp_enabled=true
		// or a confirming PATCH) — stamp the 2049 marker so
		// every later register serves it network-free.
		WarpEnabled: true,
	}
	// Focused re-review (A-3): validate the MINT itself
	// before anything is stored or returned — the same
	// completeness set stored() requires (PeerPublicKey,
	// Endpoint, AddressV4). A reply can affirm
	// warp_enabled yet still mint a profile that can never
	// connect (an empty peer key, endpoint or address);
	// storing it would make the malformation immortal
	// under register-once, exactly the failure stored()'s
	// tightening was meant to self-heal.
	if p.PeerPublicKey == "" || p.Endpoint == "" || p.AddressV4 == "" {
		return nil, fmt.Errorf("WARP registration reply minted an incomplete profile (peer public key, endpoint and IPv4 address are all required) — refusing to store an identity that could never connect")
	}
	p.applyWarpNoises()
	if err := w.persist(p); err != nil {
		return nil, err
	}
	log.Printf("ember-service: warp.register OK — new identity registered (full official-client body + enabling PATCH) and stored")
	p.IdentitySource = source
	return p, nil
}

// persist writes the identity to the store through the
// protected staged write — the ONE write path for the store,
// shared by the mint path and the 2049 probe-heal (study D7:
// before 2049 no persisted-heal write existed; stored()'s
// backfills were memory-only).
//
// L-7 (2045): the file holds the WARP private key; pin its
// DACL to SYSTEM + Administrators instead of the inherited
// ProgramData ACLs. Adversarial fix round: the write is
// staged to a sibling temp file, tightened THERE, then
// renamed over the store — there is no window where the key
// sits at its real path under inherited ACLs, and a
// tightening failure fails the write instead of logging past
// an unprotected key (the rename carries the temp file's
// DACL). Unique staging name per write (re-review N-5): a
// fixed name let concurrent or crashed writes collide over
// one temp file.
func (w *warpManager) persist(p *warpProfile) error {
	// Provenance is a property of the register RESULT, never
	// of the store (D5) — marshal a copy with it stripped so
	// no call order can ever persist it.
	cp := *p
	cp.IdentitySource = ""
	if err := os.MkdirAll(filepath.Dir(w.store), 0o755); err != nil {
		return err
	}
	b, err := json.Marshal(&cp)
	if err != nil {
		return err
	}
	uniq := make([]byte, 6)
	if _, err := rand.Read(uniq); err != nil {
		return err
	}
	tmp := w.store + ".tmp-" + hex.EncodeToString(uniq)
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	if err := secureWarpStoreFile(tmp); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("protect the warp identity store: %w", err)
	}
	if err := os.Rename(tmp, w.store); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

// enableWarp performs the official client's post-register
// PATCH: PATCH {base}/reg/{deviceID} with the registration
// token as Bearer auth and {"warp_enabled":true}. It
// returns an error unless the PATCH reply confirms
// warp_enabled=true — anything less is a device whose
// tunnel would handshake and carry nothing.
func (w *warpManager) enableWarp(deviceID, token string) error {
	body, err := json.Marshal(map[string]interface{}{"warp_enabled": true})
	if err != nil {
		return err
	}
	req, err := http.NewRequest(http.MethodPatch, warpAPIBase+"/reg/"+url.PathEscape(deviceID), bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "okhttp/3.12.1")
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := w.http.Do(req)
	if err != nil {
		return fmt.Errorf("WARP post-register PATCH request: %w", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("WARP post-register PATCH refused (HTTP %d) — the device would handshake but carry no traffic", resp.StatusCode)
	}
	var after struct {
		WarpEnabled bool `json:"warp_enabled"`
	}
	if err := json.Unmarshal(raw, &after); err != nil {
		return fmt.Errorf("WARP post-register PATCH reply unreadable: %w", err)
	}
	if !after.WarpEnabled {
		return fmt.Errorf("Cloudflare did not enable WARP for the new device — without it the tunnel carries no traffic")
	}
	return nil
}
