package proxy

import (
	"errors"
	"fmt"
	"hash/fnv"
	"net"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/armanlife/firefox-vpn-client/core/internal/logx"
)

const upstreamSessionRetryDelay = 10 * time.Second

type pooledProxySession struct {
	mu      sync.Mutex
	session proxySession
	healthy bool
	retired bool
	refs    int
}

type proxySessionPool struct {
	create         func() (proxySession, error)
	setCreateToken func(string)
	sessions       []*pooledProxySession
	clientSlots    map[string]int
	next           atomic.Uint64
	tokenMu        sync.RWMutex
	currentToken   string

	// Build 2123 (audit F-01, gap 1): absorbed-failure
	// evidence. When the pool retires a slot and serves
	// the request from another slot, the failure used to
	// be invisible — the controller saw a successful open
	// and neither failure counter moved, so a pool could
	// rot slot by slot in silence. The controller installs
	// its established-failure counter here; the pool calls
	// it exactly when a slot is retired for a failure the
	// caller will never see. Set before the pool serves;
	// nil in tests that do not install it.
	noteAbsorbed func(error)

	// Build 2191 (R2191-1 rounds 13-16): pool-slot
	// generation. The managed-session generation
	// (Controller.sessionGen) names replacement of
	// the whole pool, not replacement INSIDE it: a
	// retired slot replenished in the background, or
	// a tunnel served by a fallback slot after the
	// affinity slot failed / was unhealthy /
	// saturated, is a different upstream session —
	// potentially a different egress behind the same
	// server — while phase/since/upstream/exit and
	// sessionGen all hold. This counter bumps on
	// exactly these events and rides the core status
	// into the Lab's Mozilla identity, judged per
	// probe and across the run-start window:
	// (1) an actual client-affinity move, bumped
	// inside setClientFallback / rememberClientSlot
	// under mu with the assignment itself (round
	// 16: accounting at the later serve left three
	// legs — a mismatch tunnel going unserved moved
	// affinity unbumped, an emptied-then-mismatch
	// call spanning the baseline had its second
	// move suppressed by the pre-baseline emptying,
	// and a concurrent probe could start on the
	// moved affinity before the serve bump; the
	// move is the event, so the bump is at the
	// move, whether or not any tunnel is then
	// served, and every distinct move bumps);
	// (2) retireSlot actually emptying a slot whose
	// leg's affinity move did not already bump
	// (round-robin tunnels move no affinity, a
	// size-1 pool's fallback is itself, an affinity
	// already elsewhere does not move — the
	// emptying is then the event; when the move
	// bumped, the emptying is the same leg and
	// bumps nothing more, so retire + serve is
	// still exactly one);
	// (3) a fallback serve whose call bumped
	// nothing yet — saturation, a retired-slot
	// skip or a mismatch that moved no affinity
	// and emptied nothing, serving a later slot
	// (when rememberClientSlot moves the affinity
	// at that serve, leg (1) already bumped and
	// this leg is suppressed);
	// (4) a replenish install.
	// Exact counts: failure/unhealthy retire +
	// fallback serve 1 (the move, or the emptying
	// with no move), saturation + retire + serve
	// 1, saturation / retired-skip serve 1, late
	// mismatch serve 1 at the move (unserved
	// mismatch likewise 1, at the move), two
	// emptied slots / two affinity moves 2, an
	// emptied-then-mismatch call 2 (one per move /
	// emptying leg, spanning the baseline or not),
	// the replenish install that follows +1.
	// It is NOT bumped per tunnel: ordinary
	// affinity / round-robin serving that moves
	// nothing and the h1 transport's fresh dial
	// per tunnel (upstream_h1.go) are routine —
	// bumping there would cancel every pooled/h1
	// run; the h1 churn is named in the Lab
	// journal caveat instead. A nil slot skipped
	// on the way to a serving slot bumps nothing
	// for the skip itself: the retireSlot
	// emptying that made it nil already bumped
	// (a construction-partial nil slot's
	// replenish install bumps when it lands) —
	// but if that serve moves the client affinity
	// off the nil slot, leg (1) bumps at the
	// move. Close empties every slot without
	// bumping: the pool is dead and its
	// replacement moves sessionGen. In-memory
	// only; a new pool starts at 0 and its
	// install moves sessionGen, so the pair
	// cannot alias.
	slotGen atomic.Uint64

	mu        sync.Mutex
	closed    bool
	done      chan struct{}
	closeOnce sync.Once
}

// noteAbsorbedFailure reports a slot failure the pool
// absorbed (build 2123): the request is being served by
// another slot, or the slot is being retired unseen.
func (p *proxySessionPool) noteAbsorbedFailure(err error) {
	if p.noteAbsorbed != nil && err != nil {
		p.noteAbsorbed(err)
	}
}

func newProxySessionPool(size int, create func() (proxySession, error), setCreateToken ...func(string)) (*proxySessionPool, error) {
	if size < 1 {
		return nil, fmt.Errorf("upstream session pool size must be at least 1")
	}

	pool := &proxySessionPool{
		create:      create,
		sessions:    make([]*pooledProxySession, size),
		clientSlots: make(map[string]int),
		done:        make(chan struct{}),
	}
	if len(setCreateToken) > 0 {
		pool.setCreateToken = setCreateToken[0]
	}
	// Build 2116 (2105-R1): the slots are built in
	// PARALLEL. The serial loop cost a connect up to
	// size × the full session timeout when the server was
	// slow to answer — the walk's deadline bounded attempt
	// starts, never this construction. The outcome rules
	// are unchanged: partial success stands (empty slots
	// replenish below), zero successes fails with the
	// lowest slot's error.
	built := make([]proxySession, size)
	buildErrs := make([]error, size)
	var buildWg sync.WaitGroup
	for i := 0; i < size; i++ {
		buildWg.Add(1)
		go func(slot int) {
			defer buildWg.Done()
			built[slot], buildErrs[slot] = create()
		}(i)
	}
	buildWg.Wait()
	successes := 0
	var firstErr error
	for i := 0; i < size; i++ {
		if buildErrs[i] != nil {
			if firstErr == nil {
				firstErr = buildErrs[i]
			}
			logx.Warn("creating upstream session failed slot=%d size=%d err=%s", i+1, size, logx.Err(buildErrs[i]))
			continue
		}
		pool.sessions[i] = newPooledProxySession(built[i])
		successes++
	}
	if successes == 0 {
		_ = pool.Close()
		return nil, fmt.Errorf("creating upstream session pool: %w", firstErr)
	}
	if successes < size {
		logx.Warn("upstream proxy session pool partially established available=%d desired=%d affinity=client-ip failover=enabled", successes, size)
		for i := range pool.sessions {
			if pool.sessions[i] == nil {
				go pool.replenishSlot(i)
			}
		}
	} else {
		logx.Info("upstream proxy session pool established size=%d affinity=client-ip failover=enabled", successes)
	}
	return pool, nil
}

func newPooledProxySession(session proxySession) *pooledProxySession {
	return &pooledProxySession{
		session: session,
		healthy: true,
	}
}

func (p *proxySessionPool) OpenTunnel(authority string) (net.Conn, error) {
	return p.openTunnel(authority, "")
}

func (p *proxySessionPool) OpenTunnelForClient(authority, clientKey string) (net.Conn, error) {
	return p.openTunnel(authority, clientKey)
}

func (p *proxySessionPool) UpdateToken(token string) error {
	if strings.TrimSpace(token) == "" {
		return fmt.Errorf("empty proxy session token")
	}
	if p == nil {
		return ErrNoUsableSession
	}
	p.tokenMu.Lock()
	p.currentToken = token
	p.tokenMu.Unlock()
	if p.setCreateToken != nil {
		p.setCreateToken(token)
	}

	p.mu.Lock()
	sessions := append([]*pooledProxySession(nil), p.sessions...)
	p.mu.Unlock()
	updated := 0
	for _, pooled := range sessions {
		if pooled == nil {
			continue
		}
		session, ok := pooled.acquire()
		if !ok {
			continue
		}
		updater, ok := session.(proxySessionTokenUpdater)
		if !ok {
			pooled.release()
			return fmt.Errorf("upstream session does not support token update")
		}
		if err := updater.UpdateToken(token); err != nil {
			pooled.release()
			return err
		}
		pooled.release()
		updated++
	}
	if updated == 0 {
		return ErrNoUsableSession
	}
	return nil
}

func (p *proxySessionPool) applyCurrentToken(session proxySession) error {
	p.tokenMu.RLock()
	token := p.currentToken
	p.tokenMu.RUnlock()
	if token == "" {
		return nil
	}
	updater, ok := session.(proxySessionTokenUpdater)
	if !ok {
		return fmt.Errorf("upstream session does not support token update")
	}
	return updater.UpdateToken(token)
}

func (p *proxySessionPool) openTunnel(authority, clientKey string) (net.Conn, error) {
	if p == nil || len(p.sessions) == 0 {
		return nil, ErrNoUsableSession
	}

	start := p.nextSlot(clientKey)
	var lastErr error
	// Rounds 13-16: fellBack is set when a slot's
	// failure/unhealth/saturation/retired-skip
	// sends this tunnel to a later slot;
	// bumpedInCall records that this call already
	// bumped at an affinity move or an emptying
	// (see slotGen). The serve leg bumps only
	// when neither happened and the serve itself
	// moved no affinity: move/empty + serve is
	// one bump, never two, while a second
	// distinct move in the same call (emptied,
	// then mismatch) bumps again at that move —
	// suppression belongs to the leg, never to
	// the whole call.
	fellBack := false
	bumpedInCall := false
	for i := 0; i < len(p.sessions); i++ {
		slot := (start + i) % len(p.sessions)
		pooled := p.slot(slot)
		if pooled == nil {
			continue
		}
		session, ok := pooled.acquire()
		if !ok {
			// A slot the keepalive marked unhealthy stays skipped until it is
			// retired, so retire it here to trigger background replenishment.
			if pooled.needsRetire() {
				moved := p.setClientFallback(clientKey, start, slot, (slot+1)%len(p.sessions))
				if moved {
					bumpedInCall = true
				}
				// Build 2123 (audit F-01): the keepalive's
				// death verdict is counted as it is retired —
				// no error ever surfaces from this path.
				p.noteAbsorbedFailure(errProxySessionUnhealthy)
				fellBack = true
				if p.retireSlot(slot, pooled, moved) {
					bumpedInCall = true
				}
			} else {
				// Round 15: the slot was retired under
				// this tunnel — it holds the
				// pre-emptying pooled pointer and its
				// acquire failed after retire(). A
				// fresh tunnel would see the nil /
				// replenished slot, never this object.
				// Serving the next slot moves the
				// client affinity at the serve
				// (rememberClientSlot bumps at that
				// move), and the winner's emptying
				// bump may already be inside the
				// baseline, so this is a fallback
				// serve either way.
				fellBack = true
			}
			continue
		}
		conn, err := session.OpenTunnel(authority)
		if err == nil {
			rememberMoved := p.rememberClientSlot(clientKey, start, slot)
			if fellBack && !bumpedInCall && !rememberMoved {
				p.slotGen.Add(1)
			}
			return &pooledTunnelConn{
				Conn:    conn,
				release: pooled.release,
			}, nil
		}
		pooled.release()
		lastErr = err
		if errors.Is(err, errSessionSaturated) {
			// Saturation is this slot's alone (build 2114;
			// mozilla-regression-plan.md mechanism 3): the
			// session is healthy and is NOT retired — try the
			// next slot. The saturation error stands only when
			// every slot is saturated, as lastErr after the loop.
			fellBack = true
			continue
		}
		if !shouldRebuildProxySession(err) {
			return nil, err
		}
		moved := p.setClientFallback(clientKey, start, slot, (slot+1)%len(p.sessions))
		if moved {
			bumpedInCall = true
		}
		// Build 2123 (audit F-01): this slot's failure is
		// absorbed — the loop either serves the request
		// from a later slot or returns a DIFFERENT slot's
		// error, so the controller never counts this one.
		p.noteAbsorbedFailure(err)
		fellBack = true
		if p.retireSlot(slot, pooled, moved) {
			bumpedInCall = true
		}
	}
	if lastErr != nil {
		return nil, lastErr
	}
	return nil, ErrNoUsableSession
}

func (p *proxySessionPool) nextSlot(clientKey string) int {
	if clientKey == "" {
		return int((p.next.Add(1) - 1) % uint64(len(p.sessions)))
	}

	p.mu.Lock()
	if slot, ok := p.clientSlots[clientKey]; ok {
		p.mu.Unlock()
		return slot
	}
	h := fnv.New32a()
	_, _ = h.Write([]byte(clientKey))
	slot := int(h.Sum32() % uint32(len(p.sessions)))
	p.clientSlots[clientKey] = slot
	p.mu.Unlock()
	return slot
}

// rememberClientSlot moves the client affinity to
// the slot that actually served and reports
// whether it moved (round 16). An actual move
// bumps slotGen under mu with the assignment:
// the affinity redirect is the event the Lab
// judges, and a concurrent probe either sees the
// old affinity with the old generation or the
// new affinity with the bump already visible —
// never the new affinity under the baseline
// generation.
func (p *proxySessionPool) rememberClientSlot(clientKey string, initialSlot, actualSlot int) bool {
	if clientKey == "" {
		return false
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	currentSlot, ok := p.clientSlots[clientKey]
	if !p.closed && ok && currentSlot != actualSlot && (currentSlot == initialSlot || p.sessions[currentSlot] == nil) {
		p.clientSlots[clientKey] = actualSlot
		p.slotGen.Add(1)
		return true
	}
	return false
}

// setClientFallback moves the client affinity off
// a failed / unhealthy slot before the retire
// leg runs and reports whether it moved (round
// 16). An actual move bumps slotGen under mu
// with the assignment, at the move itself — not
// at a later serve that may never happen
// (mismatch + unserved), may be suppressed by
// an earlier leg of the same call
// (emptied-then-mismatch spanning the
// baseline), or may land after a concurrent
// probe already started on the moved affinity
// (move-before-bump window). No move (no
// client, affinity already at the fallback or
// elsewhere on a live slot, closed pool) bumps
// nothing here; the retire / serve legs judge
// their own events.
func (p *proxySessionPool) setClientFallback(clientKey string, initialSlot, failedSlot, fallbackSlot int) bool {
	if clientKey == "" {
		return false
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	currentSlot, ok := p.clientSlots[clientKey]
	if !p.closed && ok && currentSlot != fallbackSlot && (currentSlot == initialSlot || currentSlot == failedSlot || p.sessions[currentSlot] == nil) {
		p.clientSlots[clientKey] = fallbackSlot
		p.slotGen.Add(1)
		return true
	}
	return false
}

func (p *proxySessionPool) Close() error {
	if p == nil {
		return nil
	}
	var sessions []*pooledProxySession
	p.closeOnce.Do(func() {
		close(p.done)
		p.mu.Lock()
		p.closed = true
		sessions = append(sessions, p.sessions...)
		for i := range p.sessions {
			p.sessions[i] = nil
		}
		p.mu.Unlock()
	})
	var err error
	for _, pooled := range sessions {
		if pooled == nil {
			continue
		}
		if closeErr := pooled.closeNow(); err == nil {
			err = closeErr
		}
	}
	return err
}

func (p *proxySessionPool) slot(i int) *pooledProxySession {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.closed || i < 0 || i >= len(p.sessions) {
		return nil
	}
	return p.sessions[i]
}

// retireSlot empties slot i if it still holds
// expected and reports whether THIS call emptied
// it. accounted says the leg's affinity move
// already bumped slotGen (round 16): the
// emptying is then the same leg and bumps
// nothing more, so move + empty + serve is
// exactly one. With no accounted move
// (round-robin, size-1, affinity unmoved) the
// emptying itself bumps. On a mismatch a
// concurrent winner emptied (and may already
// have replenished) the slot; this call empties
// nothing and bumps nothing here — its affinity
// move already bumped at the move, or its
// fallback serve bumps at the serve.
func (p *proxySessionPool) retireSlot(i int, expected *pooledProxySession, accounted bool) bool {
	// Round 14: empty (+ bump, when unaccounted)
	// atomically under mu BEFORE expected.retire()
	// marks the session — there is no retire
	// window in which a concurrent tunnel sees a
	// non-nil retired slot and serves from the
	// next slot unbumped; it sees the nil slot
	// (skip) with the bump already visible, or
	// holds the pooled pointer from before and
	// its acquire fails after retire() (the
	// retired-skip fallback serve). A call that
	// empties nothing (closed pool, slot already
	// emptied/replaced by a concurrent retire)
	// bumps nothing here.
	p.mu.Lock()
	if p.closed || i < 0 || i >= len(p.sessions) || p.sessions[i] != expected {
		p.mu.Unlock()
		expected.retire()
		return false
	}
	p.sessions[i] = nil
	if !accounted {
		p.slotGen.Add(1)
	}
	p.mu.Unlock()

	expected.retire()
	go p.replenishSlot(i)
	return true
}

func (p *proxySessionPool) replenishSlot(i int) {
	for {
		p.mu.Lock()
		if p.closed || i < 0 || i >= len(p.sessions) || p.sessions[i] != nil {
			p.mu.Unlock()
			return
		}
		p.mu.Unlock()

		session, err := p.create()
		if err != nil {
			logx.Warn("replenishing upstream session failed slot=%d err=%s", i+1, logx.Err(err))
			if !p.waitOrClosed(upstreamSessionRetryDelay) {
				return
			}
			continue
		}
		if err := p.applyCurrentToken(session); err != nil {
			_ = session.Close()
			logx.Warn("applying renewed token to replenished upstream session failed slot=%d err=%s", i+1, logx.Err(err))
			if !p.waitOrClosed(upstreamSessionRetryDelay) {
				return
			}
			continue
		}

		pooled := newPooledProxySession(session)
		p.mu.Lock()
		if p.closed || p.sessions[i] != nil {
			p.mu.Unlock()
			_ = pooled.closeNow()
			return
		}
		p.sessions[i] = pooled
		// Rounds 13-16: the install is a replacement
		// event the Lab judges (see slotGen) — a
		// fresh upstream session now serves this
		// slot. A refused install above (closed /
		// slot refilled) bumps nothing.
		p.slotGen.Add(1)
		p.mu.Unlock()
		logx.Info("upstream proxy session replenished slot=%d", i+1)
		return
	}
}

// slotGeneration reports the pool-slot generation
// (see slotGen): affinity moves, unaccounted
// slot emptyings, fallback serves and replenish
// installs inside this pool.
func (p *proxySessionPool) slotGeneration() uint64 {
	if p == nil {
		return 0
	}
	return p.slotGen.Load()
}

func (p *proxySessionPool) waitOrClosed(d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-timer.C:
		return true
	case <-p.done:
		return false
	}
}

func (p *pooledProxySession) acquire() (proxySession, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.healthy || p.retired || p.session == nil {
		return nil, false
	}
	if !isSessionAlive(p.session) {
		// The keepalive already saw this connection die. Mark it unhealthy so
		// openTunnel retires the slot and replenishes it in the background.
		p.healthy = false
		return nil, false
	}
	p.refs++
	return p.session, true
}

// needsRetire reports whether this slot holds a session that is unusable but
// has not been retired yet, so the caller can start a replacement.
func (p *pooledProxySession) needsRetire() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return !p.retired && !p.healthy
}

func (p *pooledProxySession) release() {
	session := p.releaseLocked()
	if session != nil {
		_ = session.Close()
	}
}

func (p *pooledProxySession) releaseLocked() proxySession {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.refs > 0 {
		p.refs--
	}
	if p.refs == 0 && p.retired && p.session != nil {
		session := p.session
		p.session = nil
		return session
	}
	return nil
}

func (p *pooledProxySession) retire() {
	p.mu.Lock()
	p.healthy = false
	p.retired = true
	shouldClose := p.refs == 0 && p.session != nil
	var session proxySession
	if shouldClose {
		session = p.session
		p.session = nil
	}
	p.mu.Unlock()
	if session != nil {
		_ = session.Close()
	}
}

func (p *pooledProxySession) closeNow() error {
	p.mu.Lock()
	session := p.session
	p.session = nil
	p.healthy = false
	p.retired = true
	p.mu.Unlock()
	if session == nil {
		return nil
	}
	return session.Close()
}

type pooledTunnelConn struct {
	net.Conn
	release func()
	once    sync.Once
}

func (c *pooledTunnelConn) Close() error {
	var err error
	c.once.Do(func() {
		err = c.Conn.Close()
		if c.release != nil {
			c.release()
		}
	})
	return err
}

func (c *pooledTunnelConn) CloseRead() error {
	if closeReader, ok := c.Conn.(interface{ CloseRead() error }); ok {
		return closeReader.CloseRead()
	}
	return nil
}

func (c *pooledTunnelConn) CloseWrite() error {
	if closeWriter, ok := c.Conn.(interface{ CloseWrite() error }); ok {
		return closeWriter.CloseWrite()
	}
	return nil
}
