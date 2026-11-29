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
	"os"
	"path/filepath"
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
	if p.PrivateKey == "" || p.PeerPublicKey == "" {
		return nil, fmt.Errorf("the stored WARP identity is incomplete")
	}
	return &p, nil
}

// register returns the stored profile, or registers a fresh
// device when none exists (or force is set).
func (w *warpManager) register(force bool) (*warpProfile, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if !force {
		if p, err := w.stored(); err == nil {
			return p, nil
		}
	}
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
	body, err := json.Marshal(map[string]interface{}{
		"key":       base64.StdEncoding.EncodeToString(pub),
		"install_id": "",
		"fcm_token": "",
		"tos":       time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
		"type":      "Android",
		"model":     "PC",
		"locale":    "en_US",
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
		Account struct {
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
	}
	if err := os.MkdirAll(filepath.Dir(w.store), 0o755); err != nil {
		return nil, err
	}
	b, err := json.Marshal(p)
	if err != nil {
		return nil, err
	}
	// L-7 (2045): the file holds the WARP private key; pin
	// its DACL to SYSTEM + Administrators instead of the
	// inherited ProgramData ACLs. Adversarial fix round: the
	// write is staged to a sibling temp file, tightened
	// THERE, then renamed over the store — there is no
	// window where the key sits at its real path under
	// inherited ACLs, and a tightening failure fails the
	// registration instead of logging past an unprotected
	// key (the rename carries the temp file's DACL).
	// Unique staging name per registration (re-review N-5):
	// a fixed name let concurrent or crashed registrations
	// collide over one temp file.
	uniq := make([]byte, 6)
	if _, err := rand.Read(uniq); err != nil {
		return nil, err
	}
	tmp := w.store + ".tmp-" + hex.EncodeToString(uniq)
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return nil, err
	}
	if err := secureWarpStoreFile(tmp); err != nil {
		_ = os.Remove(tmp)
		return nil, fmt.Errorf("protect the warp identity store: %w", err)
	}
	if err := os.Rename(tmp, w.store); err != nil {
		_ = os.Remove(tmp)
		return nil, err
	}
	return p, nil
}
