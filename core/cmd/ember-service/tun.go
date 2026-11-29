package main

import (
	"fmt"
	"log"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The TUN session manager: owns the system's capture session
// for whichever engine is up. A session is the bundled
// ember-tun-bridge helper (which holds a session with the TUN
// service and forwards the system to the engine's SOCKS proxy);
// the helper's stdout line protocol — "UP <adapter> index=<i>
// ...", "DOWN <reason>", "ERROR <code> <message>" — is the
// session's own confirmation, and this manager turns it into
// plain state plus the adapter's real byte counters.

type tunStartParams struct {
	Name      string   `json:"name"` // the session's owner label, e.g. "lantern"
	Exe       string   `json:"exe"`  // ember-tun-bridge.exe path
	SocksPort int      `json:"socksPort"`
	Skip      []string `json:"skip,omitempty"` // engine exes kept outside the TUN
}

type tunState struct {
	Name     string `json:"name"`
	State    string `json:"state"` // idle | starting | up | down | failed
	Adapter  string `json:"adapter,omitempty"`
	Message  string `json:"message,omitempty"`
	SinceMs  int64  `json:"sinceMs,omitempty"`
	Up       int64  `json:"up"`
	Down     int64  `json:"down"`
	Counters bool   `json:"counters"` // Up/Down are the adapter's own counters
	// ExitCode / LastError are additive (2044 diagnosability):
	// when the bridge helper has exited, ExitCode is its real
	// exit code and LastError its last ERROR/stderr line, and
	// Message is composed to carry both — so the shell's
	// waitTunUp error names the cause ("bridge exited (code 1):
	// service-missing …") instead of a bare state word. Older
	// clients reading only state/message are unaffected.
	ExitCode  int    `json:"exitCode"`
	LastError string `json:"lastError,omitempty"`
}

type tunManager struct {
	mu        sync.Mutex
	mgr       *manager
	events    *broadcaster
	cur       tunState
	procName  string
	ifIndex   uint32
	baseUp    uint64
	baseDown  uint64
	haveBase  bool
	now       func() time.Time
	// lastErrorLine is the bridge's most recent stdout ERROR
	// line (its failure line); lastStderrLine its most recent
	// stderr line (stage chatter). They are tracked SEPARATELY
	// (L3, fix round 1): the failure message must prefer the
	// ERROR line — pre-fix, every stderr line overwrote the
	// recorded error, so a benign stage line ("hello ok…")
	// could be quoted as the cause of death.
	lastErrorLine  string
	lastStderrLine string
	// gen counts installed sessions (adversarial fix round,
	// H-3): stop() captures it and refuses to reset state a
	// NEWER session installed while the stop was in flight.
	gen uint64
}

func newTunManager(mgr *manager, events *broadcaster) *tunManager {
	t := &tunManager{
		mgr:    mgr,
		events: events,
		cur:    tunState{State: "idle", ExitCode: -1},
		now:    time.Now,
	}
	mgr.addLineHook(t.onLine)
	return t
}

func (t *tunManager) procLabel(session string) string { return "tun-" + session }

func (t *tunManager) start(p tunStartParams) (tunState, error) {
	log.Printf("ember-service: tun.start request name=%s socksPort=%d exe=%s skip=%v", p.Name, p.SocksPort, p.Exe, p.Skip)
	if !nameRe.MatchString(p.Name) {
		log.Printf("ember-service: tun.start name=%s REFUSED: bad session name", p.Name)
		return tunState{}, fmt.Errorf("bad session name %q", p.Name)
	}
	if p.SocksPort <= 0 || p.SocksPort > 65535 {
		log.Printf("ember-service: tun.start name=%s REFUSED: bad socks port %d", p.Name, p.SocksPort)
		return tunState{}, fmt.Errorf("bad socks port %d", p.SocksPort)
	}
	t.mu.Lock()
	if t.cur.State == "starting" || t.cur.State == "up" {
		owner := t.cur.Name
		t.mu.Unlock()
		log.Printf("ember-service: tun.start name=%s REFUSED: TUN already held by %s", p.Name, owner)
		return tunState{}, fmt.Errorf("the TUN is already held by %s", owner)
	}
	t.mu.Unlock()

	args := []string{"-proxy", fmt.Sprintf("127.0.0.1:%d", p.SocksPort)}
	for _, s := range p.Skip {
		args = append(args, "-skip", s)
	}
	procName := t.procLabel(p.Name)
	if _, err := t.mgr.start(procSpec{
		Name:  procName,
		Exe:   p.Exe,
		Args:  args,
		Stdin: true, // the bridge holds its session while stdin stays open
	}); err != nil {
		log.Printf("ember-service: tun.start name=%s FAILED at bridge spawn: %v", p.Name, err)
		return tunState{}, err
	}
	t.mu.Lock()
	t.cur = tunState{Name: p.Name, State: "starting", SinceMs: t.now().UnixMilli(), ExitCode: -1}
	t.procName = procName
	t.gen++
	t.haveBase = false
	t.ifIndex = 0
	t.lastErrorLine = ""
	t.lastStderrLine = ""
	st := t.cur
	t.mu.Unlock()
	log.Printf("ember-service: tun.state %s -> starting (bridge proc %s spawned)", p.Name, procName)
	t.publish()
	return st, nil
}

func (t *tunManager) stop() (tunState, error) {
	t.mu.Lock()
	procName := t.procName
	// BUILD 2045 (analysis L-1): stop acts on ANY recorded
	// session, not just starting/up — a bridge that reported
	// DOWN or ERROR may still be alive (it holds its TUN
	// session open on stdin), and skipping it left that
	// process running with the session half-torn-down.
	// manager.stop tolerates an already-exited proc, so this
	// is safe for bridges that did die.
	active := procName != "" && t.cur.State != "idle"
	name := t.cur.Name
	gen := t.gen
	t.mu.Unlock()
	log.Printf("ember-service: tun.stop request name=%s active=%v", name, active)
	if !active || procName == "" {
		return t.state(), nil
	}
	// Adversarial fix round (H-3): the stop is bound to the
	// session it captured — by generation AND by process id.
	// mgr.stop can take seconds (grace + kill); a start that
	// lands in that window installs a new session under the
	// same procName, and an unguarded stop would then kill
	// the NEW bridge and reset the NEW session's state to
	// idle. stopPID refuses to stop a process whose pid is
	// not the captured one, and the reset below only runs
	// when the generation is still the captured one.
	pid := t.mgr.state(procName).PID
	// Re-review N-3: re-verify the generation AFTER reading
	// the pid and BEFORE stopping — a same-name replacement
	// installed in the gap would otherwise be read as this
	// session's pid and stopped with its own identity, one
	// step before the reset guard below could protect it.
	t.mu.Lock()
	superseded := t.gen != gen || t.procName != procName
	t.mu.Unlock()
	if superseded {
		log.Printf("ember-service: tun.stop name=%s: session superseded before the stop — leaving the new session alone", name)
		return t.state(), nil
	}
	if _, stopped, err := t.mgr.stopPID(procName, pid); err != nil {
		log.Printf("ember-service: tun.stop name=%s FAILED: %v", name, err)
		return tunState{}, err
	} else if !stopped {
		log.Printf("ember-service: tun.stop name=%s: session superseded (pid changed) — leaving the new session alone", name)
		return t.state(), nil
	}
	t.mu.Lock()
	if t.gen != gen || t.procName != procName {
		t.mu.Unlock()
		log.Printf("ember-service: tun.stop name=%s: a new session was installed during the stop — its state is left untouched", name)
		return t.state(), nil
	}
	t.cur = tunState{State: "idle", ExitCode: -1}
	t.procName = ""
	t.mu.Unlock()
	log.Printf("ember-service: tun.state %s -> idle (stopped)", name)
	t.publish()
	return t.state(), nil
}

// bridgeFailureMessage composes the diagnosable failure text
// for a bridge that exited: its exit code plus its last
// ERROR/stderr line (preferring the recorded ERROR line, then
// the bridge's own last output line, then the wait error).
// This is the string the shell's waitTunUp surfaces, so it
// must name the cause, not just the fact (2044).
func bridgeFailureMessage(ps procState, lastErrorLine string) string {
	detail := lastErrorLine
	if detail == "" {
		detail = ps.LastErrorLine
	}
	if detail == "" {
		detail = ps.LastError
	}
	if detail != "" {
		return fmt.Sprintf("the TUN bridge exited (code %d): %s", ps.ExitCode, detail)
	}
	return fmt.Sprintf("the TUN bridge exited (code %d)", ps.ExitCode)
}

func (t *tunManager) state() tunState {
	// Reconcile with the helper's own record first: a bridge
	// that died on its own must never leave a stale "up".
	t.mu.Lock()
	if t.procName != "" && t.cur.ExitCode == -1 &&
		(t.cur.State == "starting" || t.cur.State == "up" || t.cur.State == "failed") {
		if ps := t.mgr.state(t.procName); !ps.Running && ps.Exited {
			old := t.cur.State
			t.cur.ExitCode = ps.ExitCode
			if t.lastErrorLine != "" {
				t.cur.LastError = t.lastErrorLine
			} else if t.lastStderrLine != "" {
				t.cur.LastError = t.lastStderrLine
			} else if ps.LastErrorLine != "" {
				t.cur.LastError = ps.LastErrorLine
			} else {
				t.cur.LastError = ps.LastError
			}
			if old == "failed" {
				// The bridge already named its failure (an
				// ERROR line): keep that text, add the exit
				// code it died with.
				detail := t.cur.Message
				if detail == "" {
					detail = t.lastErrorLine
				}
				if detail == "" {
					detail = t.lastStderrLine
				}
				t.cur.Message = bridgeFailureMessage(ps, detail)
				log.Printf("ember-service: tun.state %s failed (bridge exit recorded): %s", t.cur.Name, t.cur.Message)
			} else {
				t.cur.State = "down"
				prefer := t.lastErrorLine
				if prefer == "" {
					prefer = t.lastStderrLine
				}
				t.cur.Message = bridgeFailureMessage(ps, prefer)
				log.Printf("ember-service: tun.state %s %s -> down: %s", t.cur.Name, old, t.cur.Message)
			}
		}
	}
	st := t.cur
	idx, haveBase, bU, bD := t.ifIndex, t.haveBase, t.baseUp, t.baseDown
	t.mu.Unlock()
	if st.State == "up" && haveBase {
		if up, down, ok := adapterBytes(idx); ok {
			st.Up = int64(up - bU)
			st.Down = int64(down - bD)
			st.Counters = true
		}
	}
	return st
}

// onLine parses the bridge helper's stdout protocol for the
// session this manager started. Stderr lines carry no state,
// but they are the bridge's stage log: the last one is kept
// (lastStderrLine) as a fallback for the failure message,
// while stdout ERROR lines are kept separately
// (lastErrorLine) and preferred (L3). The manager's pump logs
// every line to service.log regardless — 2044.
func (t *tunManager) onLine(name, stream, line string) {
	t.mu.Lock()
	if name != t.procName {
		t.mu.Unlock()
		return
	}
	if stream == "stderr" {
		// Stage chatter only (L3): a stderr line must NOT
		// overwrite the recorded ERROR line.
		t.lastStderrLine = line
		t.mu.Unlock()
		return
	}
	if stream != "stdout" {
		t.mu.Unlock()
		return
	}
	oldState := t.cur.State
	changed := false
	switch {
	case strings.HasPrefix(line, "UP "):
		// UP <adapter> index=<i> luid=<l> proxy=<addr> ...
		fields := strings.Fields(line)
		if len(fields) >= 2 {
			t.cur.Adapter = fields[1]
		}
		for _, f := range fields[2:] {
			if v, ok := strings.CutPrefix(f, "index="); ok {
				if n, err := strconv.ParseUint(v, 10, 32); err == nil {
					t.ifIndex = uint32(n)
				}
			}
		}
		t.cur.State = "up"
		t.cur.Message = ""
		t.cur.SinceMs = t.now().UnixMilli()
		if up, down, ok := adapterBytes(t.ifIndex); ok {
			t.baseUp, t.baseDown, t.haveBase = up, down, true
		}
		changed = true
	case strings.HasPrefix(line, "DOWN"):
		t.cur.State = "down"
		t.cur.Message = strings.TrimSpace(strings.TrimPrefix(line, "DOWN"))
		if t.cur.Message != "" {
			t.lastErrorLine = line
			t.cur.LastError = t.cur.Message
		}
		changed = true
	case strings.HasPrefix(line, "ERROR"):
		t.cur.State = "failed"
		t.cur.Message = strings.TrimSpace(strings.TrimPrefix(line, "ERROR"))
		t.lastErrorLine = line
		t.cur.LastError = t.cur.Message
		changed = true
	}
	if changed {
		log.Printf("ember-service: tun.state %s %s -> %s adapter=%q message=%q",
			t.cur.Name, oldState, t.cur.State, t.cur.Adapter, t.cur.Message)
	}
	t.mu.Unlock()
	if changed {
		t.publish()
	}
}

func (t *tunManager) publish() {
	st := t.state()
	t.events.emit(event{V: protocolVersion, Event: "tun.state", Data: map[string]interface{}{
		"name":      st.Name,
		"state":     st.State,
		"adapter":   st.Adapter,
		"message":   st.Message,
		"sinceMs":   st.SinceMs,
		"up":        st.Up,
		"down":      st.Down,
		"counters":  st.Counters,
		"exitCode":  st.ExitCode,
		"lastError": st.LastError,
	}})
}

