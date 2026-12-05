package service

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/armanlife/firefox-vpn-client/core/internal/controlplane"
)

// BUILD 2056 (WS-A, A3): with NO bootstrap egress configured, the
// direct offPass acquire runs under offPassNoBootstrapBudget
// (15 s), not the 2-minute proxy.PassRenewTimeout — there is no
// bootstrap retry behind it, so the long budget only bought
// silence on the owner's PC (2055-pingall-diagnosis). The
// failure still names the pass state ("no usable pass: …").
//
// The fixture Guardian hangs every pass fetch until the
// request's context is done, so the acquire can only end by
// consuming its budget; the test measures which budget that was.
// NOTE: internal/service as a PACKAGE stays excluded from the
// CI Go gate (pre-existing environmental failures in OTHER
// tests), but BUILD 2056 (adversarial round 2, H2) gives the
// TestPingOffPass* tests their own targeted CI venue in
// scripts/build-windows.ps1 — a `-run 'TestPingOffPass'` step
// over ./internal/service/ that fails the build on failure,
// without enabling the package's environmental failures.
func TestPingOffPassNoBootstrapFailsWithinShortBudget(t *testing.T) {
	d := newTestDaemon(t)
	addTestAccount(t, d, "user")

	controlplane.ClearBootstrap()
	if controlplane.Bootstrap() != controlplane.BootstrapNone {
		t.Fatal("precondition: no bootstrap egress configured")
	}

	setCoreControlPlane(t, func(r *http.Request) (*http.Response, error) {
		<-r.Context().Done()
		return nil, r.Context().Err()
	})

	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	started := time.Now()
	_, err := d.offPass(ctx)
	elapsed := time.Since(started)
	if err == nil {
		t.Fatal("offPass succeeded against a hanging Guardian with no bootstrap configured")
	}
	if !strings.Contains(err.Error(), "no usable pass") {
		t.Fatalf("offPass error does not name the pass state: %v", err)
	}
	if elapsed < offPassNoBootstrapBudget-time.Second {
		t.Fatalf("offPass returned in %s: the direct attempt did not consume the short budget, so the hang case was not exercised", elapsed)
	}
	if elapsed >= 60*time.Second {
		t.Fatalf("offPass took %s with no bootstrap configured: the short budget (%s) did not bound the direct attempt (the pre-2056 shape burned the full PassRenewTimeout)", elapsed, offPassNoBootstrapBudget)
	}
}

// BUILD 2056 (WS-A, A3; adversarial round 2, H2): the
// bootstrap-configured companion — with a bootstrap egress
// configured, the direct attempt keeps the FULL
// offPassAcquireTimeout (NOT the 15 s no-bootstrap budget)
// and the bootstrap-egress retry remains behind it (the A3
// "configured sequence unchanged" lock). The fixture Guardian
// hangs the direct fetch until its context is done — so the
// direct attempt can only end by consuming its whole window,
// whose length the fixture records from the request context's
// deadline — and answers the egress fetch at once with a
// pass: offPass must succeed THROUGH the retry, proving both
// halves of the sequence survived the A3 budget split.
func TestPingOffPassBootstrapConfiguredKeepsFullBudgetAndRetry(t *testing.T) {
	d := newTestDaemon(t)
	addTestAccount(t, d, "user")

	oldTimeout := offPassAcquireTimeout
	offPassAcquireTimeout = 400 * time.Millisecond
	t.Cleanup(func() { offPassAcquireTimeout = oldTimeout })

	if err := controlplane.SetBootstrapRelay("https://relay.example.workers.dev", "fixture-key"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(controlplane.ClearBootstrap)
	if controlplane.Bootstrap() == controlplane.BootstrapNone {
		t.Fatal("precondition: a bootstrap egress is configured")
	}

	pass := lazyPassToken()
	var directCalls, egressCalls atomic.Int32
	var directWindow atomic.Int64 // ms of budget the direct attempt's context carried on arrival
	setCoreControlPlane(t, func(r *http.Request) (*http.Response, error) {
		if r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/api/v1/fpn/token") {
			if controlplane.InBootstrapEgress(r.Context()) {
				egressCalls.Add(1)
				body, _ := json.Marshal(map[string]string{"token": pass})
				return coreResponse(r, http.StatusOK, string(body), quotaHeader(1)), nil
			}
			directCalls.Add(1)
			if deadline, ok := r.Context().Deadline(); ok {
				directWindow.Store(int64(time.Until(deadline) / time.Millisecond))
			}
			<-r.Context().Done()
			return nil, r.Context().Err()
		}
		return nil, fmt.Errorf("unexpected request %s %s", r.Method, r.URL)
	})

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	started := time.Now()
	token, err := d.offPass(ctx)
	elapsed := time.Since(started)
	if err != nil {
		t.Fatalf("offPass failed with a bootstrap configured and the egress answering: %v (direct calls %d, egress calls %d)", err, directCalls.Load(), egressCalls.Load())
	}
	if token != pass {
		t.Fatalf("offPass token = %q, want the pass fetched through the bootstrap egress", token)
	}
	if directCalls.Load() == 0 {
		t.Fatal("the direct attempt never ran — the configured sequence must try direct FIRST")
	}
	if w := directWindow.Load(); w <= 0 || w > int64(offPassAcquireTimeout/time.Millisecond)+250 {
		t.Fatalf("the direct attempt arrived with a %d ms window: with a bootstrap configured it must carry the FULL offPassAcquireTimeout (%s), not the no-bootstrap budget (%s)", w, offPassAcquireTimeout, offPassNoBootstrapBudget)
	}
	if elapsed < offPassAcquireTimeout {
		t.Fatalf("offPass returned in %s: the hanging direct attempt did not consume its full window, so the budget was not exercised", elapsed)
	}
	if egressCalls.Load() == 0 {
		t.Fatal("the bootstrap-egress retry never ran behind the failed direct attempt")
	}
}

// BUILD 2056 (WS-A, A3): the fast-failure twin — a Guardian that
// refuses at once with no bootstrap configured still surfaces
// the named pass-state error, immediately.
func TestPingOffPassNoBootstrapFastFailureNamesPassState(t *testing.T) {
	d := newTestDaemon(t)
	addTestAccount(t, d, "user")

	controlplane.ClearBootstrap()
	if controlplane.Bootstrap() != controlplane.BootstrapNone {
		t.Fatal("precondition: no bootstrap egress configured")
	}

	setCoreControlPlane(t, func(r *http.Request) (*http.Response, error) {
		return nil, fmt.Errorf("fixture: Guardian unreachable")
	})

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	started := time.Now()
	_, err := d.offPass(ctx)
	if err == nil {
		t.Fatal("offPass succeeded against an unreachable Guardian with no bootstrap configured")
	}
	if !strings.Contains(err.Error(), "no usable pass") {
		t.Fatalf("offPass error does not name the pass state: %v", err)
	}
	if time.Since(started) >= offPassNoBootstrapBudget {
		t.Fatalf("offPass took %s on an immediate failure: it waited out a budget it did not need", time.Since(started))
	}
}
