package service

import (
	"context"
	"crypto/tls"
	"fmt"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/armanlife/firefox-vpn-client/core/internal/config"
	"github.com/armanlife/firefox-vpn-client/core/internal/controlplane"
	"github.com/armanlife/firefox-vpn-client/core/internal/evasion"
	"github.com/armanlife/firefox-vpn-client/core/internal/guardian"
	"github.com/armanlife/firefox-vpn-client/core/internal/logx"
	"github.com/armanlife/firefox-vpn-client/core/internal/proxy"
	"github.com/armanlife/firefox-vpn-client/core/internal/resolver"
)

const apiRelayDialTimeout = 20 * time.Second

// resolverDialer dials through the configured DNS servers with a timeout.
type resolverDialer struct{ timeout time.Duration }

func (d resolverDialer) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, d.timeout)
	defer cancel()
	return resolver.Dial(ctx, network, address)
}

func (d resolverDialer) Dial(network, address string) (net.Conn, error) {
	return d.DialContext(context.Background(), network, address)
}

// configureDNS installs the configured DNS servers for every connection
// this program opens itself.
func configureDNS(cfg config.DNS) error {
	// The resolver is built BEFORE the policy flips (build 2105,
	// verification iteration 2): if the new servers are invalid,
	// the old resolver AND the old policy stay installed together
	// — never the new policy over the old servers.
	r, err := resolver.New(cfg.Servers, cfg.FallbackToSystem)
	if err != nil {
		return err
	}
	// Build 2105: the IP version policy rides along with every DNS
	// (re)configuration, including the system-resolver path (the
	// policy still filters literal addresses there).
	resolver.SetIPVersion(cfg.IPVersion)
	if r.System() {
		resolver.Set(nil)
		logx.Info("DNS: system resolver")
		return nil
	}
	resolver.Set(r)
	logx.Info("DNS: servers=%s", r)
	return nil
}

// configureProxyIPVersion installs proxy.ip_version (build 2055) for
// the upstream session dials: the proxy package's stepped dial reads
// it per dial. Distinct from dns.ip_version, which configureDNS
// installs into the resolver.
func configureProxyIPVersion(cfg config.Proxy) {
	proxy.SetUpstreamIPVersion(cfg.IPVersion)
}

// configureAPIRelay sends the control-plane requests through the user's
// relay at n.APIRelay when they cannot go directly (relayFallback).
// Shared Guardian recovery has its own switch. Only the Firefox
// Accounts, Guardian, server-list, geo-file, and flag requests are
// affected; the VPN traffic keeps talking to Mozilla's proxy directly.
// n.APIRelayECH hides the relay's name with Encrypted Client Hello
// (echDialer).
//
// Build 2181: ported from upstream 1.0.22 (same behaviour, same config
// JSON names), minus the parts this tree does not have: no hellosplit
// (the dialer is plain), no WARP route (warp.go not ported — the
// engine is driven from Kotlin on Android, and F2 is the Dart-side
// WARP-alone backup), no upstream-proxy or edge handling (no such
// config fields here). The relay-first window, the 451/no-connect
// trigger and the shared-pool gate are verbatim.
func configureAPIRelay(n config.Network) error {
	raw := strings.TrimSpace(n.APIRelayInUse())
	if raw != "" {
		if err := config.ValidateRelay(raw); err != nil {
			return err
		}
	}
	// An enabled personal relay takes precedence. Turning it off must not
	// disable the independently configured shared Guardian-only fallback.
	guardian.SetRegionRecovery(nil)
	// A build that cannot authorize a pooled request must not even fetch
	// the node list: it would never be served. Only an official build
	// can, so a copy assembled from this repository alone simply goes
	// without. (The manifest is empty in this build anyway; see
	// auto_relay.go.)
	if n.SharedRelayInUse() && evasion.Authorize(http.MethodGet, "health") != nil &&
		(controlplane.UsesDefaultTransport() || controlplane.Transport() == apiRelayTransport) {
		pool := newAutomaticRelays(n)
		guardian.SetRegionRecovery(func(req *http.Request) (*http.Response, error) {
			// A custom route may be installed after daemon configuration.
			// Its responses must never escape through an automatic relay.
			if !controlplane.UsesDefaultTransport() {
				return nil, nil
			}
			return pool.recover(req)
		})
	}
	if raw == "" {
		// Only a relay this function set is taken away: another transport
		// (a test's fixture) stays, so starting a daemon never sends a
		// test's requests to the real services.
		if apiRelayTransport != nil && controlplane.Transport() == apiRelayTransport {
			controlplane.SetTransport(nil)
		}
		apiRelayTransport = nil
		return nil
	}
	relay, _ := url.Parse(raw)
	dialer := resolverDialer{timeout: apiRelayDialTimeout}
	base := &http.Transport{
		DialContext:     dialer.DialContext,
		TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12},
	}
	ech := "off"
	if n.APIRelayECH != config.RelayECHOff {
		d, err := newECHDialer(relay.Hostname(), n, dialer.DialContext)
		if err != nil {
			return err
		}
		base.DialTLSContext = d.DialTLSContext
		if !d.require {
			base.DialTLSContext = boundedRelayTLS(d, relayTLSAttemptWait/2)
		}
		ech = config.RelayECHOn
		if d.require {
			ech = config.RelayECHRequire
		}
	}
	transport := &relayFallback{
		direct: controlplane.QuickTransport(directWait),
		relay:  &relayTransport{relay: relay, base: newRelayTLSFallback(base, n, relay.Hostname(), dialer.DialContext, nil), key: relayKeyValue},
	}
	controlplane.SetTransport(transport)
	apiRelayTransport = transport
	logx.Info("control plane API requests sent directly, and through relay=%s ech=%s when that fails", relay.Host, ech)
	return nil
}

const (
	// directWait is how long a request tries to reach Mozilla directly
	// (the connection and TLS each, once the name is known) before it goes
	// through the relay.
	directWait = 4 * time.Second
	// relayFirstFor is how long, after a request had to go through the
	// relay, the next ones go there first, without trying directly.
	relayFirstFor = 10 * time.Minute
)

// relayFallback sends each control-plane request directly, and through the
// user's relay when that cannot work: nothing was sent within
// directWait (no connection, or the TLS handshake stalled before the
// request went out), or Mozilla refusing the region (HTTP 451). After such a request the next ones go
// through the relay first for relayFirstFor, or until the network
// changes, so only the first waits; then directly again. A relay that
// cannot be reached falls back to the direct way the same way. So a relay
// set by mistake costs nothing where Mozilla answers.
//
// Build 2181: upstream 1.0.22 verbatim, except the Guardian token-route
// racing (guardian.DoTokenRoutes / alternate.go) is not ported — it
// needs hellosplit + evasion + QuickTransportWithMode, none of which
// this tree has. Token requests therefore take the same direct-then-
// relay path as every other request; the fragment/SNI-split/alternate-
// address racing for token fetches is the recorded loss.
type relayFallback struct {
	direct http.RoundTripper
	relay  *relayTransport

	mu         sync.Mutex
	relayUntil time.Time
	network    string
}

func (t *relayFallback) RoundTrip(req *http.Request) (*http.Response, error) {
	first, second := http.RoundTripper(t.direct), http.RoundTripper(t.relay)
	if t.relayFirst() {
		first, second = second, first
	}
	resp, why, err := t.try(first, req)
	if why == "" {
		return resp, err
	}
	if first == t.direct {
		t.useRelay(why)
	}
	retry, _, retryErr := t.try(second, req)
	if first == t.relay && retryErr == nil {
		// The relay failed, Mozilla answered: directly from now on.
		t.mu.Lock()
		t.relayUntil = time.Time{}
		t.mu.Unlock()
	}
	if retryErr != nil && err != nil {
		return nil, fmt.Errorf("%w; %s: %w", err, t.relay.relay.Host, retryErr)
	}
	return retry, retryErr
}

// try sends req through rt. why is set when another way may be tried:
// nothing was sent — no connection, or the TLS handshake stalled
// before the request went out — or the answer is HTTP 451 (closed).
func (t *relayFallback) try(rt http.RoundTripper, req *http.Request) (*http.Response, string, error) {
	out := req.Clone(req.Context())
	if req.Body != nil && req.GetBody != nil {
		body, err := req.GetBody()
		if err != nil {
			return nil, "", err
		}
		out.Body = body
	}
	// wrote reports whether the request bytes went out. A failure
	// before that point sent nothing, so the request may be tried
	// another way; a failure after it may already have been acted
	// on, so it must not be sent twice. Build 2183: this used to be
	// GotConn (no TCP connection yet), which missed the TLS
	// handshake stalling after the TCP connection was made — the
	// server-list fetch failed exactly that way ("TLS handshake
	// timeout") and the relay was never tried.
	var wrote atomic.Bool
	out = out.WithContext(httptrace.WithClientTrace(out.Context(), &httptrace.ClientTrace{
		WroteRequest: func(httptrace.WroteRequestInfo) { wrote.Store(true) },
	}))
	resp, err := rt.RoundTrip(out)
	retryable := req.Body == nil || req.GetBody != nil
	switch {
	case err != nil && !wrote.Load() && req.Context().Err() == nil && retryable:
		return nil, logx.Err(err), err
	case err == nil && resp.StatusCode == http.StatusUnavailableForLegalReasons && retryable:
		resp.Body.Close()
		return nil, "HTTP 451", fmt.Errorf("%s: HTTP 451", req.URL.Host)
	}
	if resp != nil {
		resp.Request = req
	}
	return resp, "", err
}

// relayFirst reports whether requests go through the relay first now.
func (t *relayFallback) relayFirst() bool {
	network, _ := networkNow()
	t.mu.Lock()
	defer t.mu.Unlock()
	if network != t.network || time.Now().After(t.relayUntil) {
		if !t.relayUntil.IsZero() {
			logx.Info("control plane: trying Mozilla directly again")
		}
		t.relayUntil = time.Time{}
		return false
	}
	return true
}

func (t *relayFallback) useRelay(why string) {
	network, _ := networkNow()
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.relayUntil.IsZero() {
		logx.Warn("control plane: Mozilla not reached directly, through relay=%s for %s err=%s", t.relay.relay.Host, relayFirstFor, why)
	}
	t.relayUntil, t.network = time.Now().Add(relayFirstFor), network
}

// configureBootstrap installs the persisted bootstrap egress (build
// 2034) into the control plane: the Worker relay when one is saved,
// otherwise the donor SOCKS. The egress is only USED inside bootstrap
// windows (prepare calls and the one region retry) — installing it
// here changes no live traffic.
//
// Build 2181: the relay key comes from memory (pushed by the app from
// its SecretStore vault), falling back to a BootstrapRelayKey still
// stored in an older config.json; new saves never write the key to
// the file. A saved URL with no key in memory yet (core restarted
// before the app pushed the key) installs the egress without a key
// rather than refusing to start — the relay answers 403 until the
// app pushes the key, and the push rebuilds this egress.
func configureBootstrap(cfg config.Network) error {
	if cfg.BootstrapRelayURL != "" {
		key := relayKeyValue()
		if key == "" {
			key = cfg.BootstrapRelayKey
		}
		if key != "" {
			if err := config.ValidateBootstrapRelay(cfg.BootstrapRelayURL, key); err != nil {
				return err
			}
		}
		if err := controlplane.SetBootstrapRelay(cfg.BootstrapRelayURL, key); err != nil {
			return err
		}
		logx.Info("bootstrap egress: Worker relay %s", cfg.BootstrapRelayURL)
		return nil
	}
	if err := config.ValidateBootstrapSocks(cfg.BootstrapSocks); err != nil {
		return err
	}
	if cfg.BootstrapSocks != "" {
		controlplane.SetBootstrapSocks(cfg.BootstrapSocks)
		logx.Info("bootstrap egress: donor SOCKS %s", cfg.BootstrapSocks)
		return nil
	}
	controlplane.ClearBootstrap()
	return nil
}

// apiRelayTransport is the transport configureAPIRelay installed; nil when
// no relay is set.
var apiRelayTransport http.RoundTripper

// relayTransport sends each request to the relay, with the method,
// headers, and body as they are; the relay forwards it and answers with
// the target's response. The response keeps the original request, so
// cookies and redirects resolve against the target. A relay that refuses
// (docs/relay sets X-Relay-Error) is an error that names the relay.
//
// Two relay protocols, picked by the relay URL's shape (build 2181 —
// upstream 1.0.22 uses only the first; Ember's own Worker uses the
// second, and the two must stay in sync with what the user deployed):
//   - a URL carrying a query (upstream's ?secret= form, e.g. a PHP
//     relay): the target travels in the relay's url parameter, next
//     to the relay's own parameters, such as its secret.
//   - a bare URL (Ember's mozilla-relay/worker.js): the target travels
//     as path segments — <relay>/<target-host>/<path> — with the
//     secret in the X-Relay-Key header (key, when pushed, from the
//     in-memory store; see relay_key.go).
type relayTransport struct {
	relay *url.URL
	base  http.RoundTripper
	key   func() string
}

func (t *relayTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if t.relay.RawQuery == "" {
		return t.roundTripPathForm(req)
	}
	target := *t.relay
	query := target.Query()
	query.Set("url", req.URL.String())
	target.RawQuery = query.Encode()
	out := req.Clone(req.Context())
	out.URL = &target
	out.Host = ""
	return t.finish(out, req)
}

// roundTripPathForm is the Ember Worker shape: the target host and path
// become path segments of the relay URL, the query rides along, and the
// secret travels in the X-Relay-Key header.
func (t *relayTransport) roundTripPathForm(req *http.Request) (*http.Response, error) {
	relay := *t.relay
	relay.Path = strings.TrimSuffix(relay.Path, "/") + "/" + req.URL.Host + req.URL.EscapedPath()
	relay.RawQuery = req.URL.RawQuery
	out := req.Clone(req.Context())
	out.URL = &relay
	out.Host = ""
	if t.key != nil {
		if key := t.key(); key != "" {
			out.Header.Set("X-Relay-Key", key)
		}
	}
	return t.finish(out, req)
}

func (t *relayTransport) finish(out, req *http.Request) (*http.Response, error) {
	resp, err := t.base.RoundTrip(out)
	if err != nil {
		return nil, fmt.Errorf("API relay %s: %w", t.relay.Host, err)
	}
	if reason := resp.Header.Get("X-Relay-Error"); reason != "" {
		resp.Body.Close()
		return nil, fmt.Errorf("API relay %s refused %s: %s", t.relay.Host, req.URL.Host, reason)
	}
	resp.Request = req
	return resp, nil
}
