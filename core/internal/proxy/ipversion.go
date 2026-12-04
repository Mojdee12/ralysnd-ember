package proxy

import (
	"context"
	"fmt"
	"net"
	"net/netip"
	"strings"
	"sync/atomic"
	"time"

	"github.com/armanlife/firefox-vpn-client/core/internal/resolver"
)

// proxy.ip_version (build 2055), for the upstream session dials to
// Mozilla's proxy servers alone — the stepped dial that replaces the
// plain resolver.Dial call in dialH2ProxySession and the H1 session
// dial (delta D4 of the 2055 study: on the shipped default the
// resolver's system+auto path handed the unresolved name to the
// egress dialer and Go's Happy Eyeballs decided the family order,
// while the policy path let one blackholed address eat the whole
// session budget):
//
//   - "auto" (the default; empty too): an IPv4 step first with half
//     the remaining time budget, then an IPv6 step with the rest;
//   - "ipv4": IPv4 addresses only;
//   - "ipv6": IPv6 addresses only.
//
// Within a step the family's addresses are dialed sequentially under
// the step's context. When every step fails, the FIRST step's error
// is returned preferentially. Without a caller deadline the total is
// capped at steppedDialCap. A literal-IP host dials directly: its
// family is fixed, so there is nothing to sequence.
//
// Knob interaction (build 2055, W3): this dial filters the configured
// resolver's answers by family (steppedResolveFamily asks the
// installed resolver for one family at a time), so dns.ip_version —
// the resolver-wide policy — filters UPSTREAM of this knob and can
// starve a family the proxy knob asks for: proxy.ip_version=ipv6
// with dns.ip_version=ipv4_only (or any resolver whose answer holds
// no AAAA) yields "has no IPv6 address" from the IPv6 step, however
// reachable IPv6 is. The two knobs must agree for a family to dial.
//
// The addresses are resolved per family through the installed
// resolver and dialed through resolver.DialIP, which uses the same
// egress dialer (interface-binding Control included) as the old
// resolver.Dial path — only the family/address sequencing changes.
var upstreamIPVersion atomic.Pointer[string]

// SetUpstreamIPVersion sets proxy.ip_version for the upstream dials
// made from now on (wired from the daemon's config: service applies
// it at load and on a settings change).
func SetUpstreamIPVersion(v string) { upstreamIPVersion.Store(&v) }

// UpstreamIPVersion reports the live proxy.ip_version ("auto" when
// never set), for diagnostics and tests.
func UpstreamIPVersion() string {
	if p := upstreamIPVersion.Load(); p != nil && *p != "" {
		return *p
	}
	return "auto"
}

// steppedDialCap bounds a stepped dial whose caller set no deadline.
const steppedDialCap = 15 * time.Second

// upstreamSteps is proxy.ip_version as the families to try, in turn.
func upstreamSteps() []string {
	switch UpstreamIPVersion() {
	case "ipv4":
		return []string{"4"}
	case "ipv6":
		return []string{"6"}
	default:
		return []string{"4", "6"}
	}
}

// Seams for tests, following the pingSessionDialer pattern: the real
// resolution goes through the installed resolver per family, and the
// real dial goes through resolver.DialIP (the egress dialer).
var (
	steppedResolveFamily = func(ctx context.Context, host, family string) ([]netip.Addr, error) {
		return resolver.LookupNetIPFamily(ctx, host, family)
	}
	steppedDialIP = func(ctx context.Context, addr netip.Addr, port string) (net.Conn, error) {
		return resolver.DialIP(ctx, addr, port)
	}
)

// dialUpstream is the stepped dial for upstream session connections:
// address is the proxy server's host:port.
func dialUpstream(ctx context.Context, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	if _, ok := ctx.Deadline(); !ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, steppedDialCap)
		defer cancel()
	}
	// A literal-IP host dials directly: its family is fixed.
	if addr, perr := netip.ParseAddr(strings.Trim(host, "[]")); perr == nil {
		return steppedDialIP(ctx, addr.Unmap(), port)
	}
	steps := upstreamSteps()
	var firstErr error
	for i, family := range steps {
		stepCtx := ctx
		cancel := context.CancelFunc(func() {})
		if i < len(steps)-1 {
			if deadline, ok := ctx.Deadline(); ok {
				stepCtx, cancel = context.WithTimeout(ctx, time.Until(deadline)/2)
			}
		}
		conn, stepErr := dialFamilyStep(stepCtx, host, port, family)
		cancel()
		if stepErr == nil {
			return conn, nil
		}
		if firstErr == nil {
			firstErr = stepErr
		}
		if ctx.Err() != nil {
			break
		}
	}
	return nil, firstErr
}

// dialFamilyStep resolves host's addresses of one family and dials
// them sequentially under ctx.
func dialFamilyStep(ctx context.Context, host, port, family string) (net.Conn, error) {
	addrs, err := steppedResolveFamily(ctx, host, family)
	if err != nil {
		return nil, err
	}
	if len(addrs) == 0 {
		name := "IPv4"
		if family == "6" {
			name = "IPv6"
		}
		return nil, fmt.Errorf("%s has no %s address", host, name)
	}
	var lastErr error
	for _, addr := range addrs {
		conn, err := steppedDialIP(ctx, addr, port)
		if err == nil {
			return conn, nil
		}
		lastErr = err
		if ctx.Err() != nil {
			break
		}
	}
	return nil, lastErr
}
