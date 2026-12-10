package service

import (
	"testing"

	"github.com/armanlife/firefox-vpn-client/core/internal/config"
)

// Build 2181 FIX (review M5) — regression locks for the legacy
// relay-key migration. A key saved by a pre-2181 build sits
// plaintext in config.json (network.bootstrap_relay_key) and
// stays the working key until it is moved to the vault and
// cleared from the file. These tests pin the Go half of that
// fix; the Dart half (vault copy + clear call) is pinned in
// test/build2181_moz_test.dart.
//
// The fix also repairs the save path itself: the old
// ValidateBootstrapRelay rejected a URL with an empty key, so
// POST /api/bootstrap/relay — which stores the URL and keeps
// the key in memory only — answered 500 on every save, and no
// legacy file key could ever be cleared.

const m5RelayURL = "https://relay.example.workers.dev"

func TestBuild2181M5SaveRelayClearsFileKey(t *testing.T) {
	d := newTestDaemon(t)
	defer setRelayKey("")
	c := newDashboardClient(t, d)

	rec := c.do("POST", "/api/bootstrap/relay", map[string]any{
		"url": m5RelayURL,
		"key": "m5-test-key",
	})
	if rec.Code != 200 {
		t.Fatalf("save relay: status=%d body=%s (want 200)", rec.Code, rec.Body.String())
	}
	// The key is in memory only — the file must not hold it.
	if got := relayKeyValue(); got != "m5-test-key" {
		t.Fatalf("memory key=%q, want the saved key", got)
	}
	saved, _, err := config.Load(d.paths.Config)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Network.BootstrapRelayURL != m5RelayURL {
		t.Fatalf("file URL=%q, want %q", saved.Network.BootstrapRelayURL, m5RelayURL)
	}
	if saved.Network.BootstrapRelayKey != "" {
		t.Fatalf("file still holds a relay key %q — it must be cleared", saved.Network.BootstrapRelayKey)
	}
	// The cleared state must load: a stored URL with an empty
	// file key is the normal saved state since 2181.
	if err := saved.Validate(); err != nil {
		t.Fatalf("stored (URL, empty key) must validate: %v", err)
	}
}

func TestBuild2181M5ClearingALegacyFileKey(t *testing.T) {
	d := newTestDaemon(t)
	defer setRelayKey("")
	c := newDashboardClient(t, d)

	// Seed a pre-2181 config: URL + key both in the file.
	seed := d.config()
	seed.Network.BootstrapRelayURL = m5RelayURL
	seed.Network.BootstrapRelayKey = "legacy-plaintext-key"
	if err := config.Save(d.paths.Config, seed); err != nil {
		t.Fatal(err)
	}
	// The migration's clear call: same URL, empty key. The
	// old validator rejected exactly this pair (500).
	rec := c.do("POST", "/api/bootstrap/relay", map[string]any{
		"url": m5RelayURL,
		"key": "",
	})
	if rec.Code != 200 {
		t.Fatalf("clear legacy key: status=%d body=%s (want 200)", rec.Code, rec.Body.String())
	}
	saved, _, err := config.Load(d.paths.Config)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Network.BootstrapRelayKey != "" {
		t.Fatalf("legacy key still in config.json: %q", saved.Network.BootstrapRelayKey)
	}
	if saved.Network.BootstrapRelayURL != m5RelayURL {
		t.Fatalf("clearing the key must keep the URL, got %q", saved.Network.BootstrapRelayURL)
	}
}

func TestBuild2181M5PrepareUsesMemoryKey(t *testing.T) {
	d := newTestDaemon(t)
	defer setRelayKey("")
	c := newDashboardClient(t, d)

	// A 2181-saved relay: URL in the file, key in memory only.
	rec := c.do("POST", "/api/bootstrap/relay", map[string]any{
		"url": m5RelayURL,
		"key": "m5-memory-key",
	})
	if rec.Code != 200 {
		t.Fatalf("save relay: status=%d body=%s", rec.Code, rec.Body.String())
	}
	// The prepare must NOT refuse with "no Worker relay is
	// saved": the file key is empty by design, the memory key
	// is the key. (The prepare itself goes on to fetch a pass
	// and fails without accounts/network — only the refusal
	// is pinned here.)
	rec = c.do("POST", "/api/bootstrap/prepare", map[string]any{"relay": true})
	if rec.Code == 400 {
		t.Fatalf("prepare refused the memory-key relay: %s", rec.Body.String())
	}
}
