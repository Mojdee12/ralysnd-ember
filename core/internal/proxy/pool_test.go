package proxy

import (
	"errors"
	"net"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestProxySessionPoolDistributesTunnels(t *testing.T) {
	t.Parallel()

	sessions := []*fakeProxySession{{}, {}, {}}
	var created atomic.Int32
	pool, err := newProxySessionPool(len(sessions), func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()

	for i := 0; i < 6; i++ {
		conn, err := pool.OpenTunnel("example.com:443")
		if err != nil {
			t.Fatalf("OpenTunnel %d returned error: %v", i, err)
		}
		_ = conn.Close()
	}

	for i, session := range sessions {
		if got := session.openCount.Load(); got != 2 {
			t.Fatalf("expected session %d open count 2, got %d", i, got)
		}
	}
}

func TestProxySessionPoolSkipsAndReplacesDeadSession(t *testing.T) {
	t.Parallel()

	dead := newMortalProxySession()
	live := newMortalProxySession()
	var created atomic.Int32
	replacement := newMortalProxySession()
	pool, err := newProxySessionPool(2, func() (proxySession, error) {
		switch created.Add(1) {
		case 1:
			return dead, nil
		case 2:
			return live, nil
		default:
			return replacement, nil
		}
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()

	// The keepalive notices the first session died while idle.
	dead.alive.Store(false)

	for i := 0; i < 4; i++ {
		conn, err := pool.OpenTunnel("example.com:443")
		if err != nil {
			t.Fatalf("OpenTunnel %d returned error: %v", i, err)
		}
		_ = conn.Close()
	}

	if got := dead.openCount.Load(); got != 0 {
		t.Fatalf("expected no tunnels on the dead session, got %d", got)
	}
	waitForCondition(t, 2*time.Second, func() bool {
		return created.Load() >= 3
	})
	waitForCondition(t, 2*time.Second, func() bool {
		return dead.closeCount.Load() == 1
	})
}

func TestProxySessionPoolPinsClientToOneSession(t *testing.T) {
	t.Parallel()

	sessions := []*fakeProxySession{{}, {}, {}}
	var created atomic.Int32
	p, err := newProxySessionPool(len(sessions), func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		if idx >= len(sessions) {
			return nil, errors.New("replacement unavailable")
		}
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer p.Close()

	for i := 0; i < 6; i++ {
		conn, err := p.OpenTunnelForClient("example.com:443", "127.0.0.1")
		if err != nil {
			t.Fatalf("OpenTunnelForClient %d returned error: %v", i, err)
		}
		_ = conn.Close()
	}

	used := 0
	for i, session := range sessions {
		if got := session.openCount.Load(); got > 0 {
			used++
			if got != 6 {
				t.Fatalf("expected pinned session %d to receive all tunnels, got %d", i, got)
			}
		}
	}
	if used != 1 {
		t.Fatalf("expected one session to receive pinned client tunnels, used %d", used)
	}
}

func TestProxySessionPoolKeepsClientOnFailoverSession(t *testing.T) {
	t.Parallel()

	sessions := []*fakeProxySession{{}, {}, {}}
	var created atomic.Int32
	p, err := newProxySessionPool(len(sessions), func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		if idx >= len(sessions) {
			return nil, errors.New("replacement unavailable")
		}
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer p.Close()

	const clientKey = "127.0.0.1"
	failedSlot := p.nextSlot(clientKey)
	failoverSlot := (failedSlot + 1) % len(sessions)
	// Build 2116: pool construction is parallel, so creation
	// order no longer names the slot a session lands in —
	// address the sessions through their slots.
	failedSession := p.slot(failedSlot).session.(*fakeProxySession)
	failoverSession := p.slot(failoverSlot).session.(*fakeProxySession)
	failedSession.openErr = errors.New("transport closed")

	conn, err := p.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("OpenTunnelForClient failover returned error: %v", err)
	}
	_ = conn.Close()

	conn, err = p.OpenTunnelForClient("example.org:443", clientKey)
	if err != nil {
		t.Fatalf("OpenTunnelForClient after failover returned error: %v", err)
	}
	_ = conn.Close()

	if got := failedSession.openCount.Load(); got != 1 {
		t.Fatalf("expected failed slot to be tried once, got %d", got)
	}
	if got := failoverSession.openCount.Load(); got != 2 {
		t.Fatalf("expected failover slot to remain sticky, got %d opens", got)
	}
}

func TestProxySessionPoolUpdatesExistingAndReplacementTokens(t *testing.T) {
	t.Parallel()

	var factoryMu sync.Mutex
	createToken := "old-token"
	var sessions []*fakeProxySession
	p, err := newProxySessionPool(2, func() (proxySession, error) {
		factoryMu.Lock()
		defer factoryMu.Unlock()
		session := &fakeProxySession{token: createToken}
		sessions = append(sessions, session)
		return session, nil
	}, func(token string) {
		factoryMu.Lock()
		createToken = token
		factoryMu.Unlock()
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer p.Close()

	if err := p.UpdateToken("new-token"); err != nil {
		t.Fatalf("UpdateToken returned error: %v", err)
	}
	factoryMu.Lock()
	initial := append([]*fakeProxySession(nil), sessions...)
	factoryMu.Unlock()
	for i, session := range initial {
		if got := session.currentToken(); got != "new-token" {
			t.Fatalf("expected existing session %d token to update, got %q", i, got)
		}
	}

	failed := p.slot(0)
	p.retireSlot(0, failed, false)
	waitForCondition(t, time.Second, func() bool {
		factoryMu.Lock()
		defer factoryMu.Unlock()
		return len(sessions) >= 3
	})
	factoryMu.Lock()
	replacement := sessions[len(sessions)-1]
	factoryMu.Unlock()
	if got := replacement.currentToken(); got != "new-token" {
		t.Fatalf("expected replacement session to use renewed token, got %q", got)
	}
}

func TestProxySessionPoolUpdatesReplacementCreatedDuringRenewal(t *testing.T) {
	t.Parallel()

	var factoryMu sync.Mutex
	createToken := "old-token"
	createCalls := 0
	replacementStarted := make(chan struct{})
	releaseReplacement := make(chan struct{})
	var releaseOnce sync.Once
	defer releaseOnce.Do(func() { close(releaseReplacement) })
	var sessions []*fakeProxySession
	p, err := newProxySessionPool(2, func() (proxySession, error) {
		factoryMu.Lock()
		createCalls++
		call := createCalls
		token := createToken
		factoryMu.Unlock()
		if call == 3 {
			close(replacementStarted)
			<-releaseReplacement
		}
		session := &fakeProxySession{token: token}
		factoryMu.Lock()
		sessions = append(sessions, session)
		factoryMu.Unlock()
		return session, nil
	}, func(token string) {
		factoryMu.Lock()
		createToken = token
		factoryMu.Unlock()
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer p.Close()

	p.retireSlot(0, p.slot(0), false)
	select {
	case <-replacementStarted:
	case <-time.After(time.Second):
		t.Fatal("replacement session creation did not start")
	}
	if err := p.UpdateToken("new-token"); err != nil {
		t.Fatalf("UpdateToken returned error: %v", err)
	}
	releaseOnce.Do(func() { close(releaseReplacement) })
	waitForCondition(t, time.Second, func() bool { return p.slot(0) != nil })

	factoryMu.Lock()
	replacement := sessions[len(sessions)-1]
	factoryMu.Unlock()
	if got := replacement.currentToken(); got != "new-token" {
		t.Fatalf("expected in-flight replacement to receive renewed token, got %q", got)
	}
}

func TestProxySessionPoolSkipsBrokenSession(t *testing.T) {
	t.Parallel()

	broken := &fakeProxySession{openErr: errors.New("transport closed")}
	healthy := &fakeProxySession{}
	replacement := &fakeProxySession{}
	sessions := []*fakeProxySession{broken, healthy, replacement}
	var created atomic.Int32
	pool, err := newProxySessionPool(2, func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()

	conn, err := pool.OpenTunnel("example.com:443")
	if err != nil {
		t.Fatalf("OpenTunnel returned error: %v", err)
	}
	_ = conn.Close()

	if got := healthy.openCount.Load(); got != 1 {
		t.Fatalf("expected healthy session open count 1, got %d", got)
	}
	if err := pool.Close(); err != nil {
		t.Fatalf("pool Close returned error: %v", err)
	}
	if got := broken.closeCount.Load(); got != 1 {
		t.Fatalf("expected broken session to be closed once, got %d", got)
	}
}

func TestProxySessionPoolStartsWithPartialSuccess(t *testing.T) {
	t.Parallel()

	session := &fakeProxySession{}
	var attempts atomic.Int32
	pool, err := newProxySessionPool(3, func() (proxySession, error) {
		n := attempts.Add(1)
		if n == 1 {
			return session, nil
		}
		return nil, errors.New("temporary dial failure")
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()

	conn, err := pool.OpenTunnel("example.com:443")
	if err != nil {
		t.Fatalf("OpenTunnel returned error: %v", err)
	}
	_ = conn.Close()
	if got := session.openCount.Load(); got != 1 {
		t.Fatalf("expected available session open count 1, got %d", got)
	}
}

func TestProxySessionPoolReplenishesBrokenSession(t *testing.T) {
	t.Parallel()

	replacement := &fakeProxySession{}
	sessions := []*fakeProxySession{{}, {}, replacement}
	var created atomic.Int32
	pool, err := newProxySessionPool(2, func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		if idx >= len(sessions) {
			return nil, errors.New("unexpected extra create")
		}
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()

	// Build 2116: pool construction is parallel, so creation
	// order no longer names the slots — break the session
	// slot 0 actually holds; the third creation (the
	// replenishment, drawn serially later) is still the
	// replacement.
	pool.slot(0).session.(*fakeProxySession).openErr = errors.New("transport closed")

	conn, err := pool.OpenTunnel("example.com:443")
	if err != nil {
		t.Fatalf("OpenTunnel returned error: %v", err)
	}
	_ = conn.Close()

	waitForCondition(t, time.Second, func() bool {
		return pool.slot(0) != nil
	})

	for i := 0; i < 2; i++ {
		conn, err := pool.OpenTunnel("example.org:443")
		if err != nil {
			t.Fatalf("OpenTunnel after replenish returned error: %v", err)
		}
		_ = conn.Close()
	}
	if got := replacement.openCount.Load(); got == 0 {
		t.Fatal("expected replenished session to receive a tunnel")
	}
}

// Build 2191 (R2191-1 rounds 13-14): the pool-slot
// generation bumps on the retire emptying and on
// the replenish install that follows it (two
// bumps total, never a third at the fallback
// serve), and on nothing routine — ordinary
// round-robin serving bumps nothing.
func TestProxySessionPoolSlotGenerationFallbackAndReplenish(t *testing.T) {
	t.Parallel()

	replacement := &fakeProxySession{}
	sessions := []*fakeProxySession{{}, {}, replacement}
	var created atomic.Int32
	pool, err := newProxySessionPool(2, func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		if idx >= len(sessions) {
			return nil, errors.New("unexpected extra create")
		}
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()

	if got := pool.slotGeneration(); got != 0 {
		t.Fatalf("initial slot generation = %d, want 0", got)
	}
	// Routine serving (round-robin over both slots)
	// bumps nothing.
	for i := 0; i < 4; i++ {
		conn, err := pool.OpenTunnel("example.com:443")
		if err != nil {
			t.Fatalf("routine OpenTunnel %d returned error: %v", i, err)
		}
		_ = conn.Close()
	}
	if got := pool.slotGeneration(); got != 0 {
		t.Fatalf("slot generation after routine serving = %d, want 0", got)
	}

	// Break slot 0; the next tunnel that starts
	// there retires it (emptying bump) and falls
	// back to slot 1 (no second bump), and the
	// replenish install into slot 0 bumps again. Round-robin start alternates, so open
	// until the fallback has happened.
	pool.slot(0).session.(*fakeProxySession).openErr = errors.New("transport closed")
	waitForCondition(t, 2*time.Second, func() bool {
		conn, err := pool.OpenTunnel("example.com:443")
		if err != nil {
			return false
		}
		_ = conn.Close()
		return pool.slotGeneration() >= 1
	})
	// The replenishment installs the replacement.
	waitForCondition(t, 2*time.Second, func() bool {
		return pool.slot(0) != nil && pool.slotGeneration() >= 2
	})
	if got := pool.slotGeneration(); got != 2 {
		t.Fatalf("slot generation after fallback + replenish = %d, want 2", got)
	}
}

// Build 2191 (R2191-1 rounds 13-14): a saturated
// affinity slot serving from the next slot is a
// fallback serve and bumps (saturation retires
// nothing); an all-saturated tunnel bumps nothing
// (no retire, no serve). An unserved FAILURE does
// bump — at its emptying (round-14 test below).
func TestProxySessionPoolSlotGenerationSaturationFallback(t *testing.T) {
	t.Parallel()

	sessions := []*fakeProxySession{{}, {}}
	var created atomic.Int32
	pool, err := newProxySessionPool(2, func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()

	const clientKey = "127.0.0.1"
	affinity := pool.nextSlot(clientKey)
	pool.slot(affinity).session.(*fakeProxySession).openErr = errSessionSaturated
	conn, err := pool.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("saturation fallback returned error: %v", err)
	}
	_ = conn.Close()
	if got := pool.slotGeneration(); got != 1 {
		t.Fatalf("slot generation after saturation fallback = %d, want 1", got)
	}

	// Every slot saturated: no serve, no bump.
	pool.slot((affinity + 1) % 2).session.(*fakeProxySession).openErr = errSessionSaturated
	if _, err := pool.OpenTunnelForClient("example.com:443", clientKey); err == nil {
		t.Fatal("all-saturated OpenTunnelForClient succeeded")
	}
	if got := pool.slotGeneration(); got != 1 {
		t.Fatalf("slot generation after unserved tunnel = %d, want 1", got)
	}
}

// Build 2191 (R2191-1 round 13): the controller
// accessor reads the CURRENT pool only — a
// non-pool session and no session both read 0.
func TestProxyControllerPoolSlotGeneration(t *testing.T) {
	t.Parallel()

	controller := &Controller{}
	if got := controller.PoolSlotGeneration(); got != 0 {
		t.Fatalf("no-session pool slot generation = %d, want 0", got)
	}
	controller.current = &managedSession{session: &fakeProxySession{}}
	if got := controller.PoolSlotGeneration(); got != 0 {
		t.Fatalf("non-pool pool slot generation = %d, want 0", got)
	}
	sessions := []*fakeProxySession{{}, {}}
	var created atomic.Int32
	pool, err := newProxySessionPool(2, func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()
	pool.slotGen.Add(3)
	controller.current = &managedSession{session: pool}
	if got := controller.PoolSlotGeneration(); got != 3 {
		t.Fatalf("pool slot generation = %d, want 3", got)
	}
}

// Build 2191 (R2191-1 round 14): exact counts for
// the retire-emptying bump. A failure retire +
// fallback serve in one tunnel bumps ONCE (the
// emptying, not the serve); an unserved failure
// bumps once at its emptying; a nil-slot skip and
// a double retire bump nothing. Replenish creates
// fail, so no install bump can land mid-test (the
// retry spacing is 10 s).
func TestProxySessionPoolSlotGenerationRetireEmptyingExactCounts(t *testing.T) {
	t.Parallel()

	sessions := []*fakeProxySession{{}, {}}
	var created atomic.Int32
	pool, err := newProxySessionPool(2, func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		if idx >= len(sessions) {
			return nil, errors.New("replenish unavailable")
		}
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()

	const clientKey = "127.0.0.1"
	affinity := pool.nextSlot(clientKey)
	failed := pool.slot(affinity)
	failed.session.(*fakeProxySession).openErr = errors.New("transport closed")
	conn, err := pool.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("fallback OpenTunnelForClient returned error: %v", err)
	}
	_ = conn.Close()
	if got := pool.slotGeneration(); got != 1 {
		t.Fatalf("slot generation after retire + fallback serve = %d, want 1 (no double bump)", got)
	}

	// Double retire of the already-emptied slot
	// empties nothing and bumps nothing (round 15:
	// retireSlot reports the emptying, false here).
	if pool.retireSlot(affinity, failed, false) {
		t.Fatal("double retireSlot reported an emptying")
	}
	if got := pool.slotGeneration(); got != 1 {
		t.Fatalf("slot generation after double retire = %d, want 1", got)
	}

	// Unserved failure: the surviving slot now
	// fails too. Its emptying bumps even though no
	// slot serves this tunnel (the affinity move +
	// emptying redirect later tunnels).
	other := (affinity + 1) % 2
	pool.slot(other).session.(*fakeProxySession).openErr = errors.New("transport closed")
	if _, err := pool.OpenTunnelForClient("example.com:443", clientKey); err == nil {
		t.Fatal("unserved OpenTunnelForClient succeeded")
	}
	if got := pool.slotGeneration(); got != 2 {
		t.Fatalf("slot generation after unserved failure = %d, want 2", got)
	}

	// Nil-skip: both slots are nil now; a tunnel
	// skipping both bumps nothing (each emptying
	// already bumped).
	if _, err := pool.OpenTunnelForClient("example.com:443", clientKey); err == nil {
		t.Fatal("all-nil OpenTunnelForClient succeeded")
	}
	if got := pool.slotGeneration(); got != 2 {
		t.Fatalf("slot generation after nil-skip tunnel = %d, want 2", got)
	}
}

// Build 2191 (R2191-1 round 14): saturation +
// retire + serve in one tunnel bumps once (the
// emptying; the saturation serve leg is suppressed
// because this call retired a slot), and an
// unhealthy-slot retire + fallback serve bumps
// once at the emptying.
func TestProxySessionPoolSlotGenerationSaturationPlusRetireAndUnhealthy(t *testing.T) {
	t.Parallel()

	sessions := []*fakeProxySession{{}, {}, {}}
	var created atomic.Int32
	pool, err := newProxySessionPool(3, func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		if idx >= len(sessions) {
			return nil, errors.New("replenish unavailable")
		}
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()

	const clientKey = "127.0.0.1"
	affinity := pool.nextSlot(clientKey)
	pool.slot(affinity).session.(*fakeProxySession).openErr = errSessionSaturated
	pool.slot((affinity + 1) % 3).session.(*fakeProxySession).openErr = errors.New("transport closed")
	conn, err := pool.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("saturation+retire fallback returned error: %v", err)
	}
	_ = conn.Close()
	if got := pool.slotGeneration(); got != 1 {
		t.Fatalf("slot generation after saturation + retire + serve = %d, want 1", got)
	}

	// Unhealthy retire: mark the serving slot
	// unhealthy; the next tunnel retires it
	// (emptying bump) and serves from a later slot
	// — one more bump, not two. The saturated slot
	// is healed first so the serve is clean.
	pool.slot(affinity).session.(*fakeProxySession).openErr = nil
	serving := (affinity + 2) % 3
	pool.slot(serving).healthy = false
	conn, err = pool.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("unhealthy fallback returned error: %v", err)
	}
	_ = conn.Close()
	if got := pool.slotGeneration(); got != 2 {
		t.Fatalf("slot generation after unhealthy retire + serve = %d, want 2", got)
	}
}

// blockingProxySession holds a tunnel inside
// OpenTunnel until released, then fails — the slow
// same-client tunnel of round 15, spanning a
// concurrent winner's emptying + replenish.
type blockingProxySession struct {
	fakeProxySession
	entered chan struct{}
	release chan struct{}
	err     error
}

func (s *blockingProxySession) OpenTunnel(string) (net.Conn, error) {
	close(s.entered)
	<-s.release
	return nil, s.err
}

// Build 2191 (R2191-1 round 15): a slow same-client
// tunnel that acquired the old affinity session and
// fails rebuildably AFTER a concurrent winner
// emptied and replenished that slot. Both winner
// bumps (emptying + install) land before the
// baseline; a probe then serves the replenished
// affinity slot; the slow tunnel's retireSlot
// mismatches (empties nothing), so its fallback
// serve must bump — suppression belongs only to a
// call that actually emptied. Exact counts:
// winner 2, probe 0, late mismatch move +1 = 3,
// routine fallback serving after that 0.
func TestProxySessionPoolSlotGenerationLateMismatchServe(t *testing.T) {
	t.Parallel()

	replacement := &fakeProxySession{}
	sessions := []*fakeProxySession{{}, {}, replacement}
	var created atomic.Int32
	pool, err := newProxySessionPool(2, func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		if idx >= len(sessions) {
			return nil, errors.New("unexpected extra create")
		}
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()

	const clientKey = "127.0.0.1"
	affinity := pool.nextSlot(clientKey)
	fallback := (affinity + 1) % 2
	old := pool.slot(affinity)
	blocking := &blockingProxySession{
		entered: make(chan struct{}),
		release: make(chan struct{}),
		err:     errors.New("transport closed"),
	}
	old.session = blocking

	type result struct {
		conn net.Conn
		err  error
	}
	slow := make(chan result, 1)
	go func() {
		conn, err := pool.OpenTunnelForClient("example.com:443", clientKey)
		slow <- result{conn, err}
	}()
	select {
	case <-blocking.entered:
	case <-time.After(2 * time.Second):
		t.Fatal("slow tunnel never entered the affinity session")
	}

	// The winner empties the affinity slot under the
	// slow tunnel and the replenish installs.
	if !pool.retireSlot(affinity, old, false) {
		t.Fatal("winner retireSlot did not report the emptying")
	}
	waitForCondition(t, 2*time.Second, func() bool {
		return pool.slot(affinity) != nil && pool.slotGeneration() == 2
	})
	if got := pool.slotGeneration(); got != 2 {
		t.Fatalf("slot generation after winner emptying + install = %d, want 2", got)
	}

	// Baseline: a probe serves the replenished
	// affinity slot, affinity unmoved, no bump.
	conn, err := pool.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("probe OpenTunnelForClient returned error: %v", err)
	}
	_ = conn.Close()
	if got := replacement.openCount.Load(); got != 1 {
		t.Fatalf("replacement open count after probe = %d, want 1", got)
	}
	if got := pool.nextSlot(clientKey); got != affinity {
		t.Fatalf("client affinity after probe = %d, want %d", got, affinity)
	}
	if got := pool.slotGeneration(); got != 2 {
		t.Fatalf("slot generation after probe = %d, want 2", got)
	}

	// The slow tunnel fails now: affinity moves
	// (bump at the move, round 16), retireSlot
	// mismatches (the slot holds the replacement),
	// the fallback slot serves — exactly one
	// bump in total, no second at the serve.
	close(blocking.release)
	select {
	case r := <-slow:
		if r.err != nil {
			t.Fatalf("slow tunnel returned error: %v", r.err)
		}
		_ = r.conn.Close()
	case <-time.After(2 * time.Second):
		t.Fatal("slow tunnel never returned")
	}
	if got := pool.slotGeneration(); got != 3 {
		t.Fatalf("slot generation after late mismatch move + fallback serve = %d, want 3", got)
	}
	if got := pool.nextSlot(clientKey); got != fallback {
		t.Fatalf("client affinity after late serve = %d, want fallback %d", got, fallback)
	}

	// Routine serving on the moved affinity bumps
	// nothing more.
	conn, err = pool.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("routine OpenTunnelForClient returned error: %v", err)
	}
	_ = conn.Close()
	if got := pool.slotGeneration(); got != 3 {
		t.Fatalf("slot generation after routine fallback serving = %d, want 3", got)
	}
}

// Build 2191 (R2191-1 round 15): the unhealthy
// twin — a slow tunnel holding the pre-emptying
// pooled pointer whose acquire fails after retire()
// (needsRetire false, so no retire leg runs) and
// which then serves the next slot, moving the
// client affinity. That skip is a fallback serve
// and bumps once at the affinity move in
// rememberClientSlot, on top of the
// winner's emptying + install already in the
// baseline. The retired pooled object planted in
// the slot stands in for the pointer the slow
// tunnel held: a fresh tunnel would see the nil /
// replenished slot, never this object.
func TestProxySessionPoolSlotGenerationRetiredSkipServe(t *testing.T) {
	t.Parallel()

	sessions := []*fakeProxySession{{}, {}}
	var created atomic.Int32
	pool, err := newProxySessionPool(2, func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		if idx >= len(sessions) {
			return nil, errors.New("replenish unavailable")
		}
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()

	const clientKey = "127.0.0.1"
	affinity := pool.nextSlot(clientKey)
	fallback := (affinity + 1) % 2
	// The winner's emptying + install, already in
	// the baseline.
	pool.slotGen.Add(2)
	retired := newPooledProxySession(&fakeProxySession{})
	retired.healthy = false
	retired.retired = true
	pool.mu.Lock()
	pool.sessions[affinity] = retired
	pool.mu.Unlock()

	conn, err := pool.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("retired-skip OpenTunnelForClient returned error: %v", err)
	}
	_ = conn.Close()
	if got := pool.slotGeneration(); got != 3 {
		t.Fatalf("slot generation after retired-skip fallback serve = %d, want 3", got)
	}
	if got := pool.nextSlot(clientKey); got != fallback {
		t.Fatalf("client affinity after retired-skip serve = %d, want fallback %d", got, fallback)
	}

	// Routine serving on the moved affinity bumps
	// nothing more.
	conn, err = pool.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("routine OpenTunnelForClient returned error: %v", err)
	}
	_ = conn.Close()
	if got := pool.slotGeneration(); got != 3 {
		t.Fatalf("slot generation after routine fallback serving = %d, want 3", got)
	}
}

// blockingServeSession holds its first tunnel
// inside OpenTunnel until released, then serves;
// later tunnels serve at once. It stands in for
// the next-slot dial between an affinity move
// and its fallback serve (round 16).
type blockingServeSession struct {
	fakeProxySession
	entered chan struct{}
	release chan struct{}
	calls   atomic.Int32
}

func (s *blockingServeSession) OpenTunnel(string) (net.Conn, error) {
	s.openCount.Add(1)
	if s.calls.Add(1) == 1 {
		close(s.entered)
		<-s.release
	}
	return &fakeNetConn{}, nil
}

// Build 2191 (R2191-1 round 16a): a mismatch
// tunnel that goes UNSERVED still moves the
// affinity, so the bump belongs to the move.
// Winner emptying + install = 2 (baseline), probe
// on the replenished affinity slot 0, then the
// slow tunnel fails the pre-emptying pointer:
// affinity moves to the fallback slot, retireSlot
// mismatches, the fallback slot saturates — loop
// exit, nothing served — and the generation must
// already hold the move bump (3). The next probe
// serves the fallback slot under that generation
// with no further bump.
func TestProxySessionPoolSlotGenerationMismatchUnserved(t *testing.T) {
	t.Parallel()

	replacement := &fakeProxySession{}
	sessions := []*fakeProxySession{{}, {}, replacement}
	var created atomic.Int32
	pool, err := newProxySessionPool(2, func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		if idx >= len(sessions) {
			return nil, errors.New("unexpected extra create")
		}
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()

	const clientKey = "127.0.0.1"
	affinity := pool.nextSlot(clientKey)
	fallback := (affinity + 1) % 2
	old := pool.slot(affinity)
	blocking := &blockingProxySession{
		entered: make(chan struct{}),
		release: make(chan struct{}),
		err:     errors.New("transport closed"),
	}
	old.session = blocking

	type result struct {
		conn net.Conn
		err  error
	}
	slow := make(chan result, 1)
	go func() {
		conn, err := pool.OpenTunnelForClient("example.com:443", clientKey)
		slow <- result{conn, err}
	}()
	select {
	case <-blocking.entered:
	case <-time.After(2 * time.Second):
		t.Fatal("slow tunnel never entered the affinity session")
	}
	if !pool.retireSlot(affinity, old, false) {
		t.Fatal("winner retireSlot did not report the emptying")
	}
	waitForCondition(t, 2*time.Second, func() bool {
		return pool.slot(affinity) != nil && pool.slotGeneration() == 2
	})
	// Baseline probe on the replenished slot.
	conn, err := pool.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("probe OpenTunnelForClient returned error: %v", err)
	}
	_ = conn.Close()
	if got := pool.slotGeneration(); got != 2 {
		t.Fatalf("slot generation after probe = %d, want 2", got)
	}

	// The fallback slot saturates, so the slow
	// tunnel's mismatch leg goes unserved.
	pool.slot(fallback).session.(*fakeProxySession).openErr = errSessionSaturated
	close(blocking.release)
	select {
	case r := <-slow:
		if r.err == nil {
			_ = r.conn.Close()
			t.Fatal("mismatch + unserved tunnel succeeded")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("slow tunnel never returned")
	}
	if got := pool.nextSlot(clientKey); got != fallback {
		t.Fatalf("client affinity after unserved mismatch = %d, want fallback %d", got, fallback)
	}
	if got := pool.slotGeneration(); got != 3 {
		t.Fatalf("slot generation after mismatch + unserved = %d, want 3 (bump at the move)", got)
	}

	// The next probe serves the moved affinity
	// under the bumped generation, no more bumps.
	pool.slot(fallback).session.(*fakeProxySession).openErr = nil
	conn, err = pool.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("fallback probe returned error: %v", err)
	}
	_ = conn.Close()
	if got := pool.slotGeneration(); got != 3 {
		t.Fatalf("slot generation after fallback probe = %d, want 3", got)
	}
}

// Build 2191 (R2191-1 round 16a): the
// move-before-bump probe window. The slow
// tunnel's mismatch moves the affinity and then
// blocks inside the fallback slot's dial: while
// it is still unserved, the generation must
// already carry the move bump and the affinity
// must already read as the fallback slot, so a
// concurrent same-client probe starting now
// records its egress under the bumped
// generation, never the baseline one. The serve
// that follows adds no second bump. Exact
// counts: winner 2, probe 0, move +1 = 3 while
// blocked, serve 0, routine after 0.
func TestProxySessionPoolSlotGenerationMoveBeforeServeBump(t *testing.T) {
	t.Parallel()

	replacement := &fakeProxySession{}
	sessions := []*fakeProxySession{{}, {}, replacement}
	var created atomic.Int32
	pool, err := newProxySessionPool(2, func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		if idx >= len(sessions) {
			return nil, errors.New("unexpected extra create")
		}
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()

	const clientKey = "127.0.0.1"
	affinity := pool.nextSlot(clientKey)
	fallback := (affinity + 1) % 2
	old := pool.slot(affinity)
	blocking := &blockingProxySession{
		entered: make(chan struct{}),
		release: make(chan struct{}),
		err:     errors.New("transport closed"),
	}
	old.session = blocking
	serve := &blockingServeSession{
		entered: make(chan struct{}),
		release: make(chan struct{}),
	}
	pool.slot(fallback).session = serve

	type result struct {
		conn net.Conn
		err  error
	}
	slow := make(chan result, 1)
	go func() {
		conn, err := pool.OpenTunnelForClient("example.com:443", clientKey)
		slow <- result{conn, err}
	}()
	select {
	case <-blocking.entered:
	case <-time.After(2 * time.Second):
		t.Fatal("slow tunnel never entered the affinity session")
	}
	if !pool.retireSlot(affinity, old, false) {
		t.Fatal("winner retireSlot did not report the emptying")
	}
	waitForCondition(t, 2*time.Second, func() bool {
		return pool.slot(affinity) != nil && pool.slotGeneration() == 2
	})
	conn, err := pool.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("probe OpenTunnelForClient returned error: %v", err)
	}
	_ = conn.Close()
	if got := pool.slotGeneration(); got != 2 {
		t.Fatalf("slot generation after probe = %d, want 2", got)
	}

	// Release the slow tunnel into its mismatch
	// leg; it moves the affinity, then blocks in
	// the fallback dial, still unserved.
	close(blocking.release)
	select {
	case <-serve.entered:
	case <-time.After(2 * time.Second):
		t.Fatal("slow tunnel never entered the fallback dial")
	}
	if got := pool.nextSlot(clientKey); got != fallback {
		t.Fatalf("client affinity during fallback dial = %d, want fallback %d", got, fallback)
	}
	if got := pool.slotGeneration(); got != 3 {
		t.Fatalf("slot generation during fallback dial = %d, want 3 (bump at the move, before the serve)", got)
	}
	close(serve.release)
	select {
	case r := <-slow:
		if r.err != nil {
			t.Fatalf("slow tunnel returned error: %v", r.err)
		}
		_ = r.conn.Close()
	case <-time.After(2 * time.Second):
		t.Fatal("slow tunnel never returned")
	}
	if got := pool.slotGeneration(); got != 3 {
		t.Fatalf("slot generation after fallback serve = %d, want 3 (no serve double bump)", got)
	}
	conn, err = pool.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("routine OpenTunnelForClient returned error: %v", err)
	}
	_ = conn.Close()
	if got := pool.slotGeneration(); got != 3 {
		t.Fatalf("slot generation after routine serving = %d, want 3", got)
	}
}

// Build 2191 (R2191-1 round 16a): an
// emptied-then-mismatch call spanning the
// baseline. The slow tunnel empties slot A and
// moves affinity A->B (bump 1), then blocks in
// B's pre-emptying session while a winner
// empties B (2) and its replacement installs
// (3, planted as in the retired-skip test;
// replenish creates fail so no install lands
// mid-test). A probe serves the replenished B
// under generation 3 (the baseline). The slow
// tunnel then fails B's old pointer: affinity
// moves B->C and retireSlot mismatches — that
// second move bumps (4) even though this same
// call already emptied A before the baseline;
// call-scoped suppression must not swallow it.
// The C serve adds nothing; routine C serving
// adds nothing.
func TestProxySessionPoolSlotGenerationEmptiedThenMismatchSpanning(t *testing.T) {
	t.Parallel()

	sessions := []*fakeProxySession{{}, {}, {}}
	var created atomic.Int32
	pool, err := newProxySessionPool(3, func() (proxySession, error) {
		idx := int(created.Add(1)) - 1
		if idx >= len(sessions) {
			return nil, errors.New("replenish unavailable")
		}
		return sessions[idx], nil
	})
	if err != nil {
		t.Fatalf("newProxySessionPool returned error: %v", err)
	}
	defer pool.Close()

	const clientKey = "127.0.0.1"
	affinity := pool.nextSlot(clientKey)
	second := (affinity + 1) % 3
	third := (affinity + 2) % 3
	pool.slot(affinity).session.(*fakeProxySession).openErr = errors.New("transport closed")
	oldSecond := pool.slot(second)
	blocking := &blockingProxySession{
		entered: make(chan struct{}),
		release: make(chan struct{}),
		err:     errors.New("transport closed"),
	}
	oldSecond.session = blocking

	type result struct {
		conn net.Conn
		err  error
	}
	slow := make(chan result, 1)
	go func() {
		conn, err := pool.OpenTunnelForClient("example.com:443", clientKey)
		slow <- result{conn, err}
	}()
	select {
	case <-blocking.entered:
	case <-time.After(2 * time.Second):
		t.Fatal("slow tunnel never entered the second slot")
	}
	// The slow call has emptied A and moved
	// affinity A->B: exactly one bump, and the
	// emptying added no second.
	if got := pool.nextSlot(clientKey); got != second {
		t.Fatalf("client affinity after emptying leg = %d, want %d", got, second)
	}
	if got := pool.slotGeneration(); got != 1 {
		t.Fatalf("slot generation after emptying leg = %d, want 1", got)
	}

	// Winner empties B under the slow tunnel and
	// the replacement installs (planted; the
	// install bump is the +1 beside it).
	if !pool.retireSlot(second, oldSecond, false) {
		t.Fatal("winner retireSlot did not report the emptying")
	}
	pool.mu.Lock()
	pool.sessions[second] = newPooledProxySession(&fakeProxySession{})
	pool.mu.Unlock()
	pool.slotGen.Add(1)
	if got := pool.slotGeneration(); got != 3 {
		t.Fatalf("slot generation after winner emptying + install = %d, want 3", got)
	}
	// Baseline probe serves the replenished B.
	conn, err := pool.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("probe OpenTunnelForClient returned error: %v", err)
	}
	_ = conn.Close()
	if got := pool.slotGeneration(); got != 3 {
		t.Fatalf("slot generation after probe = %d, want 3", got)
	}

	// The slow tunnel fails B's old pointer now:
	// second affinity move B->C, mismatch, serve
	// C — exactly one more bump, at the move.
	close(blocking.release)
	select {
	case r := <-slow:
		if r.err != nil {
			t.Fatalf("slow tunnel returned error: %v", r.err)
		}
		_ = r.conn.Close()
	case <-time.After(2 * time.Second):
		t.Fatal("slow tunnel never returned")
	}
	if got := pool.nextSlot(clientKey); got != third {
		t.Fatalf("client affinity after mismatch leg = %d, want %d", got, third)
	}
	if got := pool.slotGeneration(); got != 4 {
		t.Fatalf("slot generation after emptied-then-mismatch = %d, want 4 (second move bumps)", got)
	}
	conn, err = pool.OpenTunnelForClient("example.com:443", clientKey)
	if err != nil {
		t.Fatalf("routine OpenTunnelForClient returned error: %v", err)
	}
	_ = conn.Close()
	if got := pool.slotGeneration(); got != 4 {
		t.Fatalf("slot generation after routine serving = %d, want 4", got)
	}
}
