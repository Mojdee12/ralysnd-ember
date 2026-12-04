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

// BUILD 2055 (adversarial-review fix W4): the bootstrap-egress retry
// inside offPass must receive a LIVE context even when the direct
// attempt hung until its own window burned down. The pre-fix code
// derived ONE WithTimeout context shared by both attempts, so the
// retry inherited the expired context and no-opped exactly in the
// hang case.
//
// The fixture Guardian hangs the direct (non-egress) pass fetch
// until the request's context is done — the direct attempt can only
// end by consuming its whole window — and answers the bootstrap-
// egress fetch at once, recording the state of the context it
// arrived on. offPassAcquireTimeout is shrunk so the "hang" lasts
// a fraction of a second, not PassRenewTimeout.
func TestPingOffPassBootstrapRetryGetsAFreshContext(t *testing.T) {
	d := newTestDaemon(t)
	addTestAccount(t, d, "user")

	oldTimeout := offPassAcquireTimeout
	offPassAcquireTimeout = 300 * time.Millisecond
	t.Cleanup(func() { offPassAcquireTimeout = oldTimeout })

	if err := controlplane.SetBootstrapRelay("https://relay.example.workers.dev", "fixture-key"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(controlplane.ClearBootstrap)

	pass := lazyPassToken()
	var directCalls, egressCalls atomic.Int32
	var egressCtxErr atomic.Pointer[error]
	var egressCtxLive atomic.Bool
	setCoreControlPlane(t, func(r *http.Request) (*http.Response, error) {
		if r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/api/v1/fpn/token") {
			if controlplane.InBootstrapEgress(r.Context()) {
				egressCalls.Add(1)
				if err := r.Context().Err(); err != nil {
					egressCtxErr.Store(&err)
				} else if _, ok := r.Context().Deadline(); ok {
					egressCtxLive.Store(true)
				}
				body, _ := json.Marshal(map[string]string{"token": pass})
				return coreResponse(r, http.StatusOK, string(body), quotaHeader(1)), nil
			}
			directCalls.Add(1)
			<-r.Context().Done()
			return nil, r.Context().Err()
		}
		return nil, fmt.Errorf("unexpected request %s %s", r.Method, r.URL)
	})

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	started := time.Now()
	token, err := d.offPass(ctx)
	if err != nil {
		t.Fatalf("offPass: %v (direct calls %d, egress calls %d)", err, directCalls.Load(), egressCalls.Load())
	}
	if token != pass {
		t.Fatalf("offPass token = %q, want the pass fetched through the bootstrap egress", token)
	}
	if directCalls.Load() == 0 {
		t.Fatal("the direct attempt never reached Guardian")
	}
	if time.Since(started) < offPassAcquireTimeout {
		t.Fatalf("offPass returned in %s: the direct attempt did not consume its window, so the hang case was not exercised", time.Since(started))
	}
	if egressCalls.Load() == 0 {
		t.Fatal("the bootstrap-egress retry never reached Guardian — it inherited the burned context")
	}
	if p := egressCtxErr.Load(); p != nil {
		t.Fatalf("the bootstrap-egress retry arrived on an already-dead context: %v", *p)
	}
	if !egressCtxLive.Load() {
		t.Fatal("the bootstrap-egress retry's context had no live deadline when it arrived")
	}
}
