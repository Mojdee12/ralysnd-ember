package proxy

import (
	"context"
	"errors"
	"io"
	"net"
	"net/netip"
	"strings"
	"sync"
	"testing"
	"time"
)

// steppedFake installs fake resolve/dial seams and a proxy.ip_version
// mode for one stepped-dial test, recording the order of resolves and
// dials.
type steppedFake struct {
	mu       sync.Mutex
	resolves []string
	dials    []string
	// addrs are the addresses resolution returns, by family.
	addrs map[string][]netip.Addr
	// dialErr, when set for an address, is that dial's failure.
	dialErr map[string]error
}

func installSteppedFake(t *testing.T, mode string, f *steppedFake) {
	t.Helper()
	oldResolve, oldDial := steppedResolveFamily, steppedDialIP
	oldMode := UpstreamIPVersion()
	SetUpstreamIPVersion(mode)
	steppedResolveFamily = func(_ context.Context, host, family string) ([]netip.Addr, error) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.resolves = append(f.resolves, family)
		return f.addrs[family], nil
	}
	steppedDialIP = func(_ context.Context, addr netip.Addr, port string) (net.Conn, error) {
		f.mu.Lock()
		f.dials = append(f.dials, addr.String())
		err := f.dialErr[addr.String()]
		f.mu.Unlock()
		if err != nil {
			return nil, err
		}
		a, b := net.Pipe()
		_ = b.Close()
		return a, nil
	}
	t.Cleanup(func() {
		steppedResolveFamily, steppedDialIP = oldResolve, oldDial
		SetUpstreamIPVersion(oldMode)
	})
}

var (
	steppedV4 = netip.MustParseAddr("192.0.2.1")
	steppedV6 = netip.MustParseAddr("2001:db8::1")
)

func TestSteppedDialAutoTriesIPv4BeforeIPv6(t *testing.T) {
	f := &steppedFake{
		addrs:   map[string][]netip.Addr{"4": {steppedV4}, "6": {steppedV6}},
		dialErr: map[string]error{steppedV4.String(): errors.New("v4 refused")},
	}
	installSteppedFake(t, "auto", f)
	conn, err := dialUpstream(context.Background(), "proxy.example:443")
	if err != nil {
		t.Fatalf("auto must fall through to IPv6: %v", err)
	}
	_ = conn.Close()
	if got := strings.Join(f.dials, ","); got != "192.0.2.1,2001:db8::1" {
		t.Fatalf("dial order = %s, want the IPv4 address before the IPv6 one", got)
	}
	if got := strings.Join(f.resolves, ","); got != "4,6" {
		t.Fatalf("resolve order = %s, want per-family 4 then 6", got)
	}
}

func TestSteppedDialAutoStopsAfterIPv4Success(t *testing.T) {
	f := &steppedFake{addrs: map[string][]netip.Addr{"4": {steppedV4}, "6": {steppedV6}}}
	installSteppedFake(t, "auto", f)
	conn, err := dialUpstream(context.Background(), "proxy.example:443")
	if err != nil {
		t.Fatal(err)
	}
	_ = conn.Close()
	if len(f.resolves) != 1 || len(f.dials) != 1 {
		t.Fatalf("a connecting IPv4 step must end the dial: resolves=%v dials=%v", f.resolves, f.dials)
	}
}

func TestSteppedDialIPv4NeverDialsIPv6(t *testing.T) {
	f := &steppedFake{
		addrs:   map[string][]netip.Addr{"4": {steppedV4}, "6": {steppedV6}},
		dialErr: map[string]error{steppedV4.String(): errors.New("v4 refused")},
	}
	installSteppedFake(t, "ipv4", f)
	if _, err := dialUpstream(context.Background(), "proxy.example:443"); err == nil {
		t.Fatal("ipv4 mode with a failing IPv4 address must fail, not fall through")
	}
	for _, d := range f.dials {
		if d == steppedV6.String() {
			t.Fatal("ipv4 mode dialed an IPv6 address")
		}
	}
	if len(f.resolves) != 1 || f.resolves[0] != "4" {
		t.Fatalf("ipv4 mode resolves = %v, want only family 4", f.resolves)
	}
}

func TestSteppedDialIPv6Only(t *testing.T) {
	f := &steppedFake{addrs: map[string][]netip.Addr{"4": {steppedV4}, "6": {steppedV6}}}
	installSteppedFake(t, "ipv6", f)
	conn, err := dialUpstream(context.Background(), "proxy.example:443")
	if err != nil {
		t.Fatal(err)
	}
	_ = conn.Close()
	if len(f.dials) != 1 || f.dials[0] != steppedV6.String() {
		t.Fatalf("ipv6 mode dials = %v", f.dials)
	}
}

func TestSteppedDialLiteralIPv6DialsDirectlyInAuto(t *testing.T) {
	f := &steppedFake{addrs: map[string][]netip.Addr{}}
	installSteppedFake(t, "auto", f)
	conn, err := dialUpstream(context.Background(), "[2001:db8::5]:443")
	if err != nil {
		t.Fatal(err)
	}
	_ = conn.Close()
	if len(f.resolves) != 0 {
		t.Fatalf("a literal host must not be resolved: resolves=%v", f.resolves)
	}
	if len(f.dials) != 1 || f.dials[0] != "2001:db8::5" {
		t.Fatalf("literal dials = %v", f.dials)
	}
}

func TestSteppedDialReturnsFirstStepError(t *testing.T) {
	errV4 := errors.New("ipv4 step failed")
	errV6 := errors.New("ipv6 step failed")
	f := &steppedFake{
		addrs:   map[string][]netip.Addr{"4": {steppedV4}, "6": {steppedV6}},
		dialErr: map[string]error{steppedV4.String(): errV4, steppedV6.String(): errV6},
	}
	installSteppedFake(t, "auto", f)
	_, err := dialUpstream(context.Background(), "proxy.example:443")
	if !errors.Is(err, errV4) {
		t.Fatalf("err = %v, want the first (IPv4) step's error", err)
	}
}

// The first step of auto gets at most half the caller's remaining
// budget: a dial that blocks until its context ends must not eat the
// whole budget before the IPv6 step runs.
func TestSteppedDialAutoFirstStepGetsHalfBudget(t *testing.T) {
	f := &steppedFake{addrs: map[string][]netip.Addr{"4": {steppedV4}, "6": {steppedV6}}}
	installSteppedFake(t, "auto", f)
	steppedDialIP = func(ctx context.Context, addr netip.Addr, _ string) (net.Conn, error) {
		f.mu.Lock()
		f.dials = append(f.dials, addr.String())
		f.mu.Unlock()
		if addr.Is4() {
			<-ctx.Done() // a blackholed address: only the step budget ends it
			return nil, ctx.Err()
		}
		a, b := net.Pipe()
		_ = b.Close()
		return a, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 400*time.Millisecond)
	defer cancel()
	start := time.Now()
	conn, err := dialUpstream(ctx, "proxy.example:443")
	if err != nil {
		t.Fatalf("the IPv6 step must get its half of the budget: %v", err)
	}
	_ = conn.Close()
	if elapsed := time.Since(start); elapsed > 350*time.Millisecond {
		t.Fatalf("the IPv4 step ate the whole budget: %v", elapsed)
	}
	_ = io.Discard
}
