package service

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/armanlife/firefox-vpn-client/core/internal/controlplane"
	"github.com/armanlife/firefox-vpn-client/core/internal/guardian"
	"github.com/armanlife/firefox-vpn-client/core/internal/logx"
	"github.com/armanlife/firefox-vpn-client/core/internal/proxy"
)

const (
	// pingReuseAge is how long a measurement is reused when the "fastest"
	// location is chosen at an engine start.
	pingReuseAge = 30 * time.Minute
)

// errPingNeedsProxy reports a latency measurement without a running proxy.
var errPingNeedsProxy = errors.New("start the proxy first: latency is measured through the tunnel with the active account's proxy pass")

// PingAll measures the current server list through the running proxy's
// pass and keeps the result for the dashboard and the terminal screen.
// codes limits the measurement to those country codes; empty measures
// every location. Without a running proxy (the phone app turned it off)
// it measures with a pass of its own (offPass).
func (d *Daemon) PingAll(ctx context.Context, codes []string) ([]proxy.LocationPing, time.Time, error) {
	return d.pingAll(ctx, codes, nil)
}

// PingAllProgress is PingAll with per-result reporting (build 2055,
// the streamed POST /api/locations/ping): onResult, when set, is
// invoked with each location's result as it completes. The pass/token
// resolution happens before any measurement — and therefore before
// onResult can fire — so a caller streaming the results can still
// answer a resolution failure as one whole error response.
func (d *Daemon) PingAllProgress(ctx context.Context, codes []string, onResult func(proxy.LocationPing)) ([]proxy.LocationPing, time.Time, error) {
	return d.pingAll(ctx, codes, onResult)
}

// pingAll is the shared body of PingAll and PingAllProgress: the batch
// and streaming paths share the pass/token resolution and the merge
// into the kept measurement.
func (d *Daemon) pingAll(ctx context.Context, codes []string, onResult func(proxy.LocationPing)) ([]proxy.LocationPing, time.Time, error) {
	token, release, err := d.resolvePingToken(ctx)
	if err != nil {
		return nil, time.Time{}, err
	}
	defer release()
	results, at := d.measureLocationsProgress(ctx, token, codes, onResult)
	return results, at, nil
}

// resolvePingToken resolves the pass a measurement runs with: the
// running engine's controller token (waking a sleeping proxy first),
// or, with no engine, a pass of the daemon's own (offPass). The
// returned release func ends the controller reservation and is a
// no-op on the off branch.
func (d *Daemon) resolvePingToken(ctx context.Context) (string, func(), error) {
	engine := d.currentEngine()
	if engine == nil {
		token, err := d.offPass(ctx)
		if err != nil {
			return "", nil, err
		}
		return token, func() {}, nil
	}
	// A real-delay test wakes a sleeping proxy and keeps it awake.
	controller, release, err := d.useController(engine, wakeForPing)
	if err != nil {
		return "", nil, err
	}
	token := controller.CurrentToken()
	if token == "" {
		release()
		return "", nil, errPingNeedsProxy
	}
	return token, release, nil
}

// offPassMargin is how long before its expiry a kept pass is replaced.
const offPassMargin = 2 * time.Minute

// offPass returns a pass for measurements while the proxy is off: the kept
// one while it is valid, else a new one from the account pool.
//
// offPassAcquireTimeout bounds ONE offPass acquire attempt. It is a
// var (the package's usual test seam, like exitCheckTimeout) so a test
// can shrink the window a hanging attempt consumes.
var offPassAcquireTimeout = proxy.PassRenewTimeout

// offPassNoBootstrapBudget bounds the direct acquire when NO
// bootstrap egress is configured (BUILD 2056, WS-A A3). With no
// bootstrap there is no second attempt behind the direct one, so
// the full PassRenewTimeout buys nothing: a healthy direct
// Guardian answer lands in ~1–3 s, and the budget converts the
// worst case from 2 minutes of panel silence into a named
// "no usable pass: …" failure in ≤15 s. When a bootstrap IS
// configured the direct attempt keeps offPassAcquireTimeout —
// the bootstrap-egress retry behind it is the long pole, and
// its sequence is unchanged.
const offPassNoBootstrapBudget = 15 * time.Second

// Build 2055 (conviction C2): the direct acquire runs first, exactly
// as before; when it fails AND a bootstrap egress is configured, the
// acquire is retried inside controlplane.WithBootstrapEgress — the
// renewal.go pattern — because at the acceptance order (signed in,
// not yet connected) no bootstrap exists until prepare installs one,
// and a direct-only Guardian fetch is exactly what the bootstrap
// machinery exists to avoid. A failure that survives both attempts
// (or has no bootstrap to retry through) is returned naming the pass
// state: "no usable pass: …".
//
// Build 2055 (adversarial-review fix W4): each attempt gets its OWN
// fresh WithTimeout derived from the INCOMING ctx — the direct
// attempt's context is created first and cancelled when it returns,
// and the bootstrap retry's context is created inside the egress
// window, after the direct attempt has finished. The pre-fix code
// derived ONE timeout context shared by both attempts, so a direct
// attempt that hung to the deadline left the retry an already-
// expired context and the C2 bootstrap retry silently no-opped
// exactly in the hang case. (renewal.go's ladder differs: its
// attempts share the single PassRenewTimeout context its entry
// points create — no per-attempt timeout is derived there, so no
// burned context can be inherited; offPass derives its own timeout,
// so it must derive it per attempt.)
func (d *Daemon) offPass(ctx context.Context) (string, error) {
	d.pingMu.Lock()
	defer d.pingMu.Unlock()
	if p := d.pingPass; p != nil && time.Until(p.ExpiresAt()) > offPassMargin {
		return p.RawToken, nil
	}
	if d.mgr.Len() == 0 {
		return "", fmt.Errorf("no usable pass: %w", errNoAccounts)
	}
	endpoint := d.config().Network.GuardianEndpoint
	// BUILD 2056 (WS-A, A3): the direct attempt's budget depends
	// on whether a bootstrap retry stands behind it. No
	// bootstrap configured ⇒ the short no-bootstrap budget;
	// bootstrap configured ⇒ offPassAcquireTimeout, exactly as
	// before.
	directTimeout := offPassAcquireTimeout
	if controlplane.Bootstrap() == controlplane.BootstrapNone {
		directTimeout = offPassNoBootstrapBudget
	}
	ctx1, cancel1 := context.WithTimeout(ctx, directTimeout)
	_, pass, err := d.pool.AcquirePass(ctx1, endpoint)
	cancel1()
	if err != nil && controlplane.Bootstrap() != controlplane.BootstrapNone && !controlplane.InBootstrapEgress(ctx) {
		var bPass *guardian.ProxyPassInfo
		berr := controlplane.WithBootstrapEgress(ctx, func(ctx context.Context) error {
			ctx2, cancel2 := context.WithTimeout(ctx, offPassAcquireTimeout)
			defer cancel2()
			var rerr error
			_, bPass, rerr = d.pool.AcquirePass(ctx2, endpoint)
			return rerr
		})
		if berr == nil {
			pass, err = bPass, nil
			logx.Info("ping pass fetched through the bootstrap egress")
		} else {
			logx.Warn("ping pass fetch through the bootstrap egress failed err=%s", logx.Err(berr))
		}
	}
	if err != nil {
		return "", fmt.Errorf("no usable pass: %w", err)
	}
	d.pingPass = pass
	return pass.RawToken, nil
}

// measureLocations measures the given locations (all when codes is
// empty) and merges the results into the kept measurement, so testing one
// tab keeps the other locations' earlier values.
func (d *Daemon) measureLocations(ctx context.Context, token string, codes []string) ([]proxy.LocationPing, time.Time) {
	return d.measureLocationsProgress(ctx, token, codes, nil)
}

// measureLocationsProgress is measureLocations with per-result
// reporting: onResult, when set, hears each location as it completes,
// and the results are still merged into the kept measurement exactly
// as the batch path merges them.
func (d *Daemon) measureLocationsProgress(ctx context.Context, token string, codes []string, onResult func(proxy.LocationPing)) ([]proxy.LocationPing, time.Time) {
	d.pingMu.Lock()
	defer d.pingMu.Unlock()
	d.mu.Lock()
	countries := d.countries
	d.mu.Unlock()
	if len(countries) == 0 {
		countries = d.refreshLocations(d.config())
	}
	targets := proxy.FilterTargets(proxy.PingTargets(countries), codes)
	logx.Info("testing the real delay through the tunnel locations=%d target=%s", len(targets), proxy.PingTarget)
	results := proxy.PingLocationsProgress(ctx, targets, proxy.TunnelMeter(token), onResult)
	now := time.Now()
	d.mu.Lock()
	d.pings, d.pingedAt = proxy.MergePings(d.pings, results), now
	d.mu.Unlock()
	reachable := 0
	for _, r := range results {
		if r.OK() {
			reachable++
		}
	}
	if reachable > 0 {
		logx.Info("location latency measured locations=%d reachable=%d fastest=%s ping_ms=%d", len(results), reachable, results[0].Code, results[0].PingMS)
	} else {
		logx.Warn("location latency measured; no location answered locations=%d", len(results))
	}
	return results, now
}

// lastPings returns the most recent measurement, if any.
func (d *Daemon) lastPings() ([]proxy.LocationPing, time.Time) {
	d.mu.Lock()
	defer d.mu.Unlock()
	return append([]proxy.LocationPing(nil), d.pings...), d.pingedAt
}

// resolveFastestCountry returns the country code to use for
// proxy.country = "fastest": from a recent measurement, or measured now
// with token. It returns "" (the recommended location) when nothing could
// be measured.
func (d *Daemon) resolveFastestCountry(token string) string {
	results, at := d.lastPings()
	if time.Since(at) > pingReuseAge {
		results, _ = d.measureLocations(context.Background(), token, nil)
	}
	best, ok := proxy.FastestLocation(results)
	if !ok {
		logx.Warn("no location answered the latency check; using the recommended location")
		return ""
	}
	logx.Info("fastest location selected country_code=%s ping_ms=%d", best.Code, best.PingMS)
	return best.Code
}
