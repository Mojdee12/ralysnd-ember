package service

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httptrace"
	"net/netip"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/armanlife/firefox-vpn-client/core/internal/config"
	"github.com/armanlife/firefox-vpn-client/core/internal/controlplane"
)

// Build 2181 (F1): contract tests for the ported Guardian relay
// fallback, the shared-pool in-memory rule, and the staged relay test.

// stubRoundTripper answers canned responses and records the order it
// was called in, so the fallback order is observable.
type stubRoundTripper struct {
	respond func(req *http.Request) (*http.Response, error)
	calls   []string
}

func (s *stubRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	s.calls = append(s.calls, req.URL.String())
	return s.respond(req)
}

func respFor(t *testing.T, status int, body string) *http.Response {
	t.Helper()
	return &http.Response{
		Status:        http.StatusText(status),
		StatusCode:    status,
		Proto:         "HTTP/1.1",
		ProtoMajor:    1,
		ProtoMinor:    1,
		Header:        http.Header{},
		Body:          io.NopCloser(strings.NewReader(body)),
		Request:       &http.Request{},
	}
}

func newFallbackTestRequest(t *testing.T) *http.Request {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, "https://vpn.mozilla.org/api/v1/fpn/token", nil)
	if err != nil {
		t.Fatal(err)
	}
	return req
}

// A direct 451 sends the request through the relay, and the next
// request goes through the relay FIRST for the 10-minute window.
func TestRelayFallback451ThenRelayFirst(t *testing.T) {
	directCalls := 0
	direct := &stubRoundTripper{respond: func(req *http.Request) (*http.Response, error) {
		directCalls++
		return respFor(t, http.StatusUnavailableForLegalReasons, ""), nil
	}}
	relayCalls := 0
	relayBase := &stubRoundTripper{respond: func(req *http.Request) (*http.Response, error) {
		relayCalls++
		return respFor(t, http.StatusOK, `{"token":"x"}`), nil
	}}
	relayURL, _ := url.Parse("https://relay.example.workers.dev")
	fb := &relayFallback{
		direct: direct,
		relay:  &relayTransport{relay: relayURL, base: relayBase},
	}
	resp, err := fb.RoundTrip(newFallbackTestRequest(t))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || directCalls != 1 || relayCalls != 1 {
		t.Fatalf("first request: status=%d direct=%d relay=%d", resp.StatusCode, directCalls, relayCalls)
	}
	// Second request: relay first, direct never tried.
	resp2, err := fb.RoundTrip(newFallbackTestRequest(t))
	if err != nil {
		t.Fatal(err)
	}
	resp2.Body.Close()
	if resp2.StatusCode != http.StatusOK || directCalls != 1 || relayCalls != 2 {
		t.Fatalf("second request: status=%d direct=%d relay=%d (relay must go first)", resp2.StatusCode, directCalls, relayCalls)
	}
}

// A direct no-connection error (nothing sent) retries through the
// relay; a direct success is never relayed.
func TestRelayFallbackNoConnectThenDirect(t *testing.T) {
	direct := &stubRoundTripper{respond: func(req *http.Request) (*http.Response, error) {
		return nil, errors.New("dial tcp: connection refused")
	}}
	relayBase := &stubRoundTripper{respond: func(req *http.Request) (*http.Response, error) {
		return respFor(t, http.StatusOK, `ok`), nil
	}}
	relayURL, _ := url.Parse("https://relay.example.workers.dev")
	fb := &relayFallback{
		direct: direct,
		relay:  &relayTransport{relay: relayURL, base: relayBase},
	}
	resp, err := fb.RoundTrip(newFallbackTestRequest(t))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("no-connect must recover through the relay, got %d", resp.StatusCode)
	}
	if len(direct.calls) != 1 || len(relayBase.calls) != 1 {
		t.Fatalf("expected one direct + one relay call, got %d + %d", len(direct.calls), len(relayBase.calls))
	}

	// Direct success: the relay is never touched.
	directOK := &stubRoundTripper{respond: func(req *http.Request) (*http.Response, error) {
		return respFor(t, http.StatusOK, `direct`), nil
	}}
	relayBase2 := &stubRoundTripper{respond: func(req *http.Request) (*http.Response, error) {
		return respFor(t, http.StatusOK, `relay`), nil
	}}
	fb2 := &relayFallback{
		direct: directOK,
		relay:  &relayTransport{relay: relayURL, base: relayBase2},
	}
	resp, err = fb2.RoundTrip(newFallbackTestRequest(t))
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if string(body) != "direct" || len(relayBase2.calls) != 0 {
		t.Fatalf("direct success must not touch the relay: body=%q relayCalls=%d", body, len(relayBase2.calls))
	}
}

// Build 2183: a TLS handshake that stalls after the TCP connection
// was made must retry through the relay — the old GotConn condition
// missed exactly this, so the owner's server-list fetch failed with
// "TLS handshake timeout" and the relay was never tried. The stub
// fires the trace callbacks a real transport would, so the test
// exercises the condition try() actually reads.
func TestRelayFallbackTLSHandshakeTimeoutThenRelay(t *testing.T) {
	directCalls := 0
	direct := &stubRoundTripper{respond: func(req *http.Request) (*http.Response, error) {
		directCalls++
		if trace := httptrace.ContextClientTrace(req.Context()); trace != nil && trace.GotConn != nil {
			trace.GotConn(httptrace.GotConnInfo{})
		}
		return nil, errors.New("net/http: TLS handshake timeout")
	}}
	relayCalls := 0
	relayBase := &stubRoundTripper{respond: func(req *http.Request) (*http.Response, error) {
		relayCalls++
		return respFor(t, http.StatusOK, `ok`), nil
	}}
	relayURL, _ := url.Parse("https://relay.example.workers.dev")
	fb := &relayFallback{
		direct: direct,
		relay:  &relayTransport{relay: relayURL, base: relayBase},
	}
	resp, err := fb.RoundTrip(newFallbackTestRequest(t))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || directCalls != 1 || relayCalls != 1 {
		t.Fatalf("TLS handshake timeout must recover through the relay, got status=%d direct=%d relay=%d", resp.StatusCode, directCalls, relayCalls)
	}
}

// The other side of the same condition: once the request bytes went
// out, a failure must NOT be retried through the relay — the request
// may already have been acted on.
func TestRelayFallbackWrittenRequestNotRetried(t *testing.T) {
	relayCalls := 0
	relayBase := &stubRoundTripper{respond: func(req *http.Request) (*http.Response, error) {
		relayCalls++
		return respFor(t, http.StatusOK, `relay`), nil
	}}
	direct := &stubRoundTripper{respond: func(req *http.Request) (*http.Response, error) {
		if trace := httptrace.ContextClientTrace(req.Context()); trace != nil {
			if trace.GotConn != nil {
				trace.GotConn(httptrace.GotConnInfo{})
			}
			if trace.WroteRequest != nil {
				trace.WroteRequest(httptrace.WroteRequestInfo{})
			}
		}
		return nil, errors.New("read: connection reset by peer")
	}}
	relayURL, _ := url.Parse("https://relay.example.workers.dev")
	fb := &relayFallback{
		direct: direct,
		relay:  &relayTransport{relay: relayURL, base: relayBase},
	}
	_, err := fb.RoundTrip(newFallbackTestRequest(t))
	if err == nil {
		t.Fatal("a failure after the request was written must be returned, not retried")
	}
	if relayCalls != 0 {
		t.Fatalf("a written request must never go through the relay, got %d relay calls", relayCalls)
	}
}

// A relay failure falls back to the direct way, and the relay-first
// window is cleared so the next request tries directly again.
func TestRelayFallbackRelayFailsGoesDirect(t *testing.T) {
	direct := &stubRoundTripper{respond: func(req *http.Request) (*http.Response, error) {
		return respFor(t, http.StatusOK, `direct`), nil
	}}
	relayBase := &stubRoundTripper{respond: func(req *http.Request) (*http.Response, error) {
		return nil, errors.New("relay down")
	}}
	relayURL, _ := url.Parse("https://relay.example.workers.dev")
	fb := &relayFallback{
		direct: direct,
		relay:  &relayTransport{relay: relayURL, base: relayBase},
	}
	// Force the relay-first window first: a 451 makes the next
	// request go relay-first, the relay fails, direct answers.
	fb.useRelay("HTTP 451")
	resp, err := fb.RoundTrip(newFallbackTestRequest(t))
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if string(body) != "direct" {
		t.Fatalf("relay failure must fall back to direct, got %q", body)
	}
	if !fb.relayUntil.IsZero() {
		t.Fatal("a relay failure that direct answered must clear the relay-first window")
	}
}

// The Ember Worker shape: a bare relay URL rewrites the target as
// path segments and carries the secret in the X-Relay-Key header —
// never in the URL, the report, or the forwarded query.
func TestRelayTransportPathForm(t *testing.T) {
	var got struct {
		path, key, query, method string
	}
	relay := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.path, got.key, got.query, got.method = r.URL.EscapedPath(), r.Header.Get("X-Relay-Key"), r.URL.RawQuery, r.Method
		w.WriteHeader(http.StatusOK)
		io.WriteString(w, "from target")
	}))
	defer relay.Close()
	base, _ := url.Parse(relay.URL)
	rt := &relayTransport{relay: base, base: relay.Client().Transport, key: func() string { return "k-123" }}
	req, _ := http.NewRequest(http.MethodGet, "https://vpn.mozilla.org/api/v1/fpn/token?a=1", nil)
	resp, err := rt.RoundTrip(req)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if got.path != "/vpn.mozilla.org/api/v1/fpn/token" || got.key != "k-123" || got.query != "a=1" || got.method != http.MethodGet {
		t.Fatalf("path-form relay got %+v", got)
	}
	if string(body) != "from target" || resp.Request != req {
		t.Fatalf("answer %q request kept=%v", body, resp.Request == req)
	}
}

// The upstream shape is kept for relay URLs carrying a query
// (e.g. ?secret=): the target travels in the url parameter.
func TestRelayTransportQueryFormKept(t *testing.T) {
	var got struct{ target, secret string }
	relay := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.target, got.secret = r.URL.Query().Get("url"), r.URL.Query().Get("secret")
		w.WriteHeader(http.StatusOK)
		io.WriteString(w, "ok")
	}))
	defer relay.Close()
	base, _ := url.Parse(relay.URL + "/?secret=s-9")
	rt := &relayTransport{relay: base, base: relay.Client().Transport}
	req, _ := http.NewRequest(http.MethodGet, "https://vpn.mozilla.org/api/v1/fpn/token", nil)
	resp, err := rt.RoundTrip(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if got.target != "https://vpn.mozilla.org/api/v1/fpn/token" || got.secret != "s-9" {
		t.Fatalf("query-form relay got target=%q secret=%q", got.target, got.secret)
	}
}

// The shared pool ships with NO manifest: nothing is fetched, no
// nodes load, recovery reports no relay — all state is in memory,
// never in user settings (there is no settings handle on the pool).
func TestAutomaticRelaysNoManifestInert(t *testing.T) {
	t.Setenv("FIREFOX_VPN_UPDATE_SERVER", "")
	a := newAutomaticRelays(config.Network{SharedRelayEnabled: true})
	if len(a.manifestURLs) != 0 {
		t.Fatalf("manifest URLs must be empty, got %v", a.manifestURLs)
	}
	if a.badUntil == nil {
		t.Fatal("bad-until state must exist in memory")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	a.load(ctx)
	if len(a.nodes) != 0 {
		t.Fatalf("no manifest means no nodes, got %d", len(a.nodes))
	}
	req, _ := http.NewRequest(http.MethodGet, "https://vpn.mozilla.org/api/v1/fpn/token", nil)
	if _, err := a.recover(req); err == nil || !strings.Contains(err.Error(), "no healthy Guardian relay") {
		t.Fatalf("recover with no nodes must fail cleanly, got %v", err)
	}
	// A non-Guardian request never reaches the pool.
	req2, _ := http.NewRequest(http.MethodGet, "https://example.com/", nil)
	if resp, err := a.recover(req2); resp != nil || err != nil {
		t.Fatalf("non-Guardian recover must return (nil, nil), got %v %v", resp, err)
	}
}

// Manifest parsing: unknown kinds and bad URLs are skipped, never
// fatal; weights default to 1; the node cap holds.
func TestParseRelayNodesSkipsBadEntries(t *testing.T) {
	raw := json.RawMessage(`{"nodes":[
		{"id":"good","kind":"worker","url":"https://good.example/","weight":3},
		{"id":"bad-kind","kind":"mystery","url":"https://bad.example/"},
		{"id":"bad-url","kind":"worker","url":"http://plain.example/"},
		{"id":"preset","kind":"worker","url":"https://preset.example/?url=x"},
		{"id":"","kind":"appsscript","url":"https://script.example/"}
	]}`)
	nodes := parseRelayNodes(raw)
	if len(nodes) != 2 {
		t.Fatalf("expected good + appsscript nodes, got %d: %+v", len(nodes), nodes)
	}
	if nodes[0].id != "good" || nodes[0].weight != 3 {
		t.Fatalf("good node wrong: %+v", nodes[0])
	}
	if nodes[1].id != "script.example" || nodes[1].weight != 1 {
		t.Fatalf("empty id defaults to host, weight to 1: %+v", nodes[1])
	}
}

// Defaults OFF: a fresh config enables neither relay path, and the
// JSON names round-trip exactly as upstream's.
func TestRelayConfigDefaultsOffAndJSONNames(t *testing.T) {
	def := config.Default()
	if def.Network.APIRelayEnabled || def.Network.SharedRelayEnabled {
		t.Fatal("relay paths must default OFF")
	}
	if def.Network.APIRelayECH != config.RelayECHOn {
		t.Fatalf("ECH defaults to on (inert without a relay), got %q", def.Network.APIRelayECH)
	}
	n := config.Network{APIRelay: "https://r.example/", APIRelayEnabled: true, SharedRelayEnabled: true, APIRelayECH: "require", APIRelayECHConfig: "cloudflare-ech.com"}
	data, err := json.Marshal(n)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`"api_relay"`, `"api_relay_enabled"`, `"shared_relay_enabled"`, `"api_relay_ech"`, `"api_relay_ech_config"`} {
		if !strings.Contains(string(data), want) {
			t.Fatalf("JSON %s misses %s", data, want)
		}
	}
	var back config.Network
	if err := json.Unmarshal(data, &back); err != nil || back != n {
		t.Fatalf("round-trip failed: %v %+v", err, back)
	}
	// Personal relay in use only while enabled; shared only while
	// enabled AND no personal relay is in use.
	if n.APIRelayInUse() != "https://r.example/" || n.SharedRelayInUse() {
		t.Fatal("enabled personal relay must take priority over shared")
	}
	off := config.Network{APIRelay: "https://r.example/", SharedRelayEnabled: true}
	if off.APIRelayInUse() != "" || !off.SharedRelayInUse() {
		t.Fatal("shared is in use only when the personal relay is off")
	}
	// Validation: bad ECH mode and bad ECH source are refused.
	bad := config.Default()
	bad.Network.APIRelayECH = "sometimes"
	if err := bad.Validate(); err == nil {
		t.Fatal("an unknown api_relay_ech must fail validation")
	}
	bad = config.Default()
	bad.Network.APIRelayECHConfig = "!!!"
	if err := bad.Validate(); err == nil {
		t.Fatal("an unreadable api_relay_ech_config must fail validation")
	}
	if _, _, err := config.ParseECHSource("cloudflare-ech.com"); err != nil {
		t.Fatalf("a DNS name is a valid ECH source: %v", err)
	}
}

// configureAPIRelay with the new Network signature: enabling installs
// the fallback transport, disabling removes only its own transport.
func TestConfigureAPIRelayNetworkSignature(t *testing.T) {
	t.Cleanup(func() { controlplane.SetTransport(nil); apiRelayTransport = nil })
	if err := configureAPIRelay(config.Network{APIRelay: "https://relay.example/", APIRelayEnabled: true, APIRelayECH: "off"}); err != nil {
		t.Fatal(err)
	}
	if _, ok := controlplane.Transport().(*relayFallback); !ok {
		t.Fatalf("expected the relayFallback transport, got %T", controlplane.Transport())
	}
	if err := configureAPIRelay(config.Network{APIRelay: "https://relay.example/"}); err != nil {
		t.Fatal(err)
	}
	if _, ok := controlplane.Transport().(*relayFallback); ok {
		t.Fatal("a disabled relay must remove the fallback transport")
	}
	if err := configureAPIRelay(config.Network{APIRelay: "http://relay.example/", APIRelayEnabled: true}); err == nil {
		t.Fatal("a plain-http relay must be refused")
	}
}

// --- Staged relay test against a local Ember-form Worker stub ---

// emberWorkerStub mimics mozilla-relay/worker.js: the key in the
// X-Relay-Key header, ?health=1 answered after the key check.
func emberWorkerStub(t *testing.T, key string) *httptest.Server {
	t.Helper()
	return httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Relay-Key") != key {
			w.Header().Set("X-Relay-Error", "wrong secret")
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if r.URL.Query().Get("health") == "1" {
			w.Header().Set("Content-Type", "application/json")
			io.WriteString(w, `{"relay":"ember","version":1,"ready":true}`)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
}

func relayTestWithStub(t *testing.T, srv *httptest.Server, key string) *relayHealthTest {
	t.Helper()
	// Trust the stub's certificate; dial plain TCP (no core resolver).
	pool := srv.Client().Transport.(*http.Transport).TLSClientConfig.RootCAs
	dialer := &net.Dialer{}
	return &relayHealthTest{
		network: config.Network{APIRelayECH: config.RelayECHOff},
		lookup:  func(ctx context.Context, host string) ([]netip.Addr, error) { return nil, nil },
		dial:    dialer.DialContext,
		tls:     &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12},
		key:     key,
	}
}

func TestRelayTestEmberWorkerHealthy(t *testing.T) {
	srv := emberWorkerStub(t, "k-1")
	defer srv.Close()
	// lookup must return the stub's address for the "dns" stage.
	th := relayTestWithStub(t, srv, "k-1")
	th.lookup = func(ctx context.Context, host string) ([]netip.Addr, error) {
		return []netip.Addr{netip.MustParseAddr("127.0.0.1")}, nil
	}
	result := th.run(context.Background(), srv.URL, nil)
	if !result.OK {
		t.Fatalf("healthy Ember worker must pass: %+v", result.Steps)
	}
	stages := map[string]string{}
	for _, s := range result.Steps {
		stages[s.Stage] = s.Status
	}
	for _, want := range []string{"address", "dns", "tls", "health"} {
		if stages[want] != "ok" {
			t.Fatalf("stage %s = %q, want ok (steps %+v)", want, stages[want], result.Steps)
		}
	}
}

func TestRelayTestWrongSecretAndNoSecretInReport(t *testing.T) {
	srv := emberWorkerStub(t, "k-1")
	defer srv.Close()
	th := relayTestWithStub(t, srv, "WRONG")
	th.lookup = func(ctx context.Context, host string) ([]netip.Addr, error) {
		return []netip.Addr{netip.MustParseAddr("127.0.0.1")}, nil
	}
	result := th.run(context.Background(), srv.URL, nil)
	if result.OK {
		t.Fatal("a wrong secret must fail the test")
	}
	// The secret — typed or stored — never appears in any report
	// step, and neither does the relay's query string.
	blob, _ := json.Marshal(result)
	if strings.Contains(string(blob), "WRONG") || strings.Contains(string(blob), "k-1") {
		t.Fatalf("report leaks the secret: %s", blob)
	}
	found := false
	for _, s := range result.Steps {
		if s.Code == "wrong_secret" {
			found = true
		}
	}
	if !found {
		t.Fatalf("a wrong secret must report code wrong_secret: %+v", result.Steps)
	}
}

func TestRelayTestInvalidAddress(t *testing.T) {
	th := &relayHealthTest{network: config.Network{APIRelayECH: config.RelayECHOff}}
	for _, raw := range []string{"", "http://plain.example/", "https://relay.example/?url=https://x/"} {
		result := th.run(context.Background(), raw, nil)
		if result.OK || len(result.Steps) == 0 || result.Steps[0].Code != "invalid_address" {
			t.Fatalf("%q must fail at the address stage: %+v", raw, result.Steps)
		}
	}
}

func TestRelayTestBadECHConfig(t *testing.T) {
	th := &relayHealthTest{
		network: config.Network{APIRelayECH: "on", APIRelayECHConfig: "!!!"},
		lookup: func(ctx context.Context, host string) ([]netip.Addr, error) {
			return []netip.Addr{netip.MustParseAddr("127.0.0.1")}, nil
		},
	}
	result := th.run(context.Background(), "https://relay.example/", nil)
	if result.OK {
		t.Fatal("an unreadable ECH source must fail the test")
	}
	found := false
	for _, s := range result.Steps {
		if s.Stage == "ech_key" && s.Status == "error" {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected an ech_key error step: %+v", result.Steps)
	}
}
