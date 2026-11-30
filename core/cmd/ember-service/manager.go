package main

import (
	"errors"
	"fmt"
	"log"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"
)

// The process manager: owns every child process the service
// starts on the app's behalf — engine cores and helpers — with
// line-streamed output, exit records and plain state. It knows
// nothing about any engine's semantics; a child is a name, an
// executable from the allowlist under a registered app root, and
// arguments the app chose.

var (
	// The executables the service will ever start. Anything else
	// is refused: the pipe is reachable by the owner's user, and
	// the service runs as SYSTEM, so the allowlist plus the app
	// root confinement is what keeps the pipe from becoming a
	// general elevated launcher.
	allowedExes = map[string]bool{
		"lanternd.exe":         true,
		"aether.exe":           true,
		"usque.exe":            true,
		"sing-box.exe":         true,
		"openvpn.exe":          true,
		"ember-tun-bridge.exe": true,
		// The shell's own engine cores (electron ENGINE_CFG),
		// reconciled 2026-11-28 (2041 audit B-2/C1): without
		// these four every V2Ray/Mozilla/Psiphon/WireGuard
		// start was refused. TestAllowlistReconciledWithShell
		// keeps this map and the shell's table in lockstep.
		"xray.exe":             true,
		"firefox-vpn-core.exe": true,
		"psiphon-core.exe":     true,
		"amneziawg.exe":        true,
		// DPI Lab (2042 Phase 3): the shell's ByeDpiController
		// starts the shipped ciadpi.exe sidecar via proc.start.
		"ciadpi.exe": true,
		// lantern-bridge.exe is REMOVED: the 2041 package no
		// longer ships it (dead entry).
		// warp-plus.exe is RETIRED (scout verdict 2026-11-28):
		// WARP is a WireGuard profile on the WG engine now.
	}
	nameRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)
)

// procSpec is one proc.start request.
type procSpec struct {
	Name    string            `json:"name"`
	Exe     string            `json:"exe"`
	Args    []string          `json:"args,omitempty"`
	Env     map[string]string `json:"env,omitempty"`
	WorkDir string            `json:"workDir,omitempty"`
	Stdin   bool              `json:"stdin,omitempty"`
}

// procState is the recorded state of one named child.
type procState struct {
	Name      string `json:"name"`
	Running   bool   `json:"running"`
	PID       int    `json:"pid,omitempty"`
	ExitCode  int    `json:"exitCode"`
	Exited    bool   `json:"exited"`
	StartedAt int64  `json:"startedAtMs,omitempty"`
	LastError string `json:"lastError,omitempty"`
	// LastErrorLine is the most recent diagnosable output line
	// the child produced: its last stderr line, or its last
	// stdout line that begins with ERROR (the TUN bridge's
	// failure protocol). Additive (2044): older clients ignore
	// it; tun.state surfaces it so a dead bridge names its own
	// cause instead of a bare "stopped".
	LastErrorLine string `json:"lastErrorLine,omitempty"`
}

// child is one running process, abstracted so tests can fake it.
type child interface {
	PID() int
	// Lines delivers merged stdout/stderr lines until the child
	// exits; the channel closes after the final line.
	Lines() <-chan childLine
	WriteLine(s string) error
	CloseStdin() error
	Kill() error
	Wait() (int, error)
}

type childLine struct {
	Stream string // "stdout" or "stderr"
	Line   string
}

type launcher interface {
	Launch(spec procSpec) (child, error)
}

// broadcaster fans events out to every connected client.
type broadcaster struct {
	mu   sync.Mutex
	subs map[chan event]struct{}
}

func newBroadcaster() *broadcaster {
	return &broadcaster{subs: make(map[chan event]struct{})}
}

func (b *broadcaster) subscribe() chan event {
	ch := make(chan event, 256)
	b.mu.Lock()
	b.subs[ch] = struct{}{}
	b.mu.Unlock()
	return ch
}

func (b *broadcaster) unsubscribe(ch chan event) {
	b.mu.Lock()
	// BUILD 2045 (analysis L-3): close the channel so the
	// subscriber's range loop (server.handle's event pump)
	// ends instead of leaking a goroutine per disconnected
	// client. Safe against emit(): it sends only to channels
	// still in subs, under this same lock — once deleted, no
	// send can reach the channel, so closing cannot race one.
	// Adversarial fix round (H-1): close ONLY a channel that
	// is actually subscribed — the unconditional close made
	// unsubscribe non-idempotent, and a second call (or a
	// foreign channel) would panic the whole service with
	// "close of closed channel".
	if _, ok := b.subs[ch]; ok {
		delete(b.subs, ch)
		close(ch)
	}
	b.mu.Unlock()
}

func (b *broadcaster) emit(ev event) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for ch := range b.subs {
		select {
		case ch <- ev:
		default:
			// A slow client drops events rather than stalling
			// every engine's lifecycle. State is always
			// recoverable through proc.state / tun.state.
		}
	}
}

type procRecord struct {
	state procState
	child child
	done  chan struct{}
	stdin bool // the child was started with an open stdin pipe
	// exe/args are kept for the exit log line (2044): an exit
	// record that cannot say WHAT exited is half a diagnosis.
	exe  string
	args []string
	// tailer follows the mozilla core's own log file while
	// the proc runs (BUILD 2048, mozilla_logtail.go); nil for
	// every other proc. The pump stops it on the exit path.
	tailer *mozillaLogTailer
}

type manager struct {
	mu    sync.Mutex
	procs map[string]*procRecord
	// starting holds the names with a start currently in
	// flight (review W4): the already-running check and the
	// launch used to be separated by an unlock, so two
	// concurrent starts for one name both launched and the
	// second record overwrote the first, orphaning its child.
	starting map[string]bool
	launcher launcher
	events   *broadcaster
	roots    *rootSet
	now      func() time.Time
	hooks    []func(name, stream, line string)
}

// addLineHook registers an internal observer of child output
// (the TUN manager parses the bridge helper's line protocol
// this way). Hooks run on the pump goroutine: keep them fast.
func (m *manager) addLineHook(h func(name, stream, line string)) {
	m.mu.Lock()
	m.hooks = append(m.hooks, h)
	m.mu.Unlock()
}

func newManager(l launcher, events *broadcaster, roots *rootSet) *manager {
	return &manager{
		procs:    make(map[string]*procRecord),
		starting: make(map[string]bool),
		launcher: l,
		events:   events,
		roots:    roots,
		now:      time.Now,
	}
}

func (m *manager) start(spec procSpec) (procState, error) {
	// Full lifecycle logging (2044): the owner's first real use
	// produced a two-line service.log because nothing here ever
	// logged. Every start — accepted or refused — now leaves a
	// record with the exe and args that were asked for.
	log.Printf("ember-service: proc.start name=%s exe=%s args=%q stdin=%v", spec.Name, spec.Exe, spec.Args, spec.Stdin)
	if !nameRe.MatchString(spec.Name) {
		log.Printf("ember-service: proc.start name=%s REFUSED: bad process name", spec.Name)
		return procState{}, fmt.Errorf("bad process name %q", spec.Name)
	}
	if err := m.roots.checkExe(spec.Exe); err != nil {
		log.Printf("ember-service: proc.start name=%s REFUSED: %v", spec.Name, err)
		return procState{}, err
	}
	// Claim the name BEFORE launching (review W4): the mark
	// is taken under the same lock as the already-running
	// check and held across the launch, so a concurrent start
	// for the same name is refused instead of launching a
	// second child the first record would orphan.
	m.mu.Lock()
	if rec, ok := m.procs[spec.Name]; ok && rec.state.Running {
		m.mu.Unlock()
		log.Printf("ember-service: proc.start name=%s REFUSED: already running (pid %d)", spec.Name, rec.state.PID)
		return procState{}, fmt.Errorf("%s is already running", spec.Name)
	}
	if m.starting == nil {
		m.starting = make(map[string]bool)
	}
	if m.starting[spec.Name] {
		m.mu.Unlock()
		log.Printf("ember-service: proc.start name=%s REFUSED: start already in progress", spec.Name)
		return procState{}, fmt.Errorf("start already in progress for %s", spec.Name)
	}
	m.starting[spec.Name] = true
	m.mu.Unlock()
	defer func() {
		m.mu.Lock()
		delete(m.starting, spec.Name)
		m.mu.Unlock()
	}()

	// Adversarial fix round (2048 review S-8): for the
	// mozilla proc, capture the core log day-file's size
	// NOW — at the moment this start was requested, before
	// the launch below. The tailer is only constructed
	// after Launch returns, and a fast-failing core writes
	// its diagnosable lines in exactly that spawn→prime
	// window; priming at the post-launch size skipped them
	// all. A file absent now is offset 0 (mozillaDayFileSize).
	var mozLogDir string
	var mozLogOffset int64
	if spec.Name == "mozilla" {
		if dataDir := mozillaDataDirFromArgs(spec.Args); dataDir != "" {
			mozLogDir = mozillaLogDir(dataDir)
			mozLogOffset = mozillaDayFileSize(mozLogDir, m.now())
		}
	}

	// A previous instance of the same executable that this
	// service does not own (the app or the service crashed
	// earlier) must not hold the engine's ports or identity.
	// Children the service DOES own (e.g. the other Aether
	// slot, same aether.exe) are never touched.
	m.mu.Lock()
	owned := make(map[int]bool)
	for _, rec := range m.procs {
		if rec.state.Running && rec.state.PID > 0 {
			owned[rec.state.PID] = true
		}
	}
	m.mu.Unlock()
	reapExePath(spec.Exe, owned)

	// BUILD 2047: a fresh install has NO per-engine user-data
	// directories yet — they were only ever created when the
	// shell happened to write a file into them first. Engines
	// whose first touch is this spawn died on the owner's PC:
	// usque's register exited with "chdir …\user-data\usque:
	// The system cannot find the file specified" because its
	// working directory did not exist. Directory creation is
	// now systematic and service-side, before every launch:
	// the child's working directory plus the data/log
	// directories named by the proven upstream spawn shapes
	// (radiance's --data-path / --log-path). A directory that
	// cannot be created fails the start honestly, here, with
	// the reason in the log — never as a bare child error.
	if err := ensureSpawnDirs(spec); err != nil {
		log.Printf("ember-service: proc.start name=%s FAILED: %v", spec.Name, err)
		return procState{}, fmt.Errorf("start %s: %w", spec.Name, err)
	}

	c, err := m.launcher.Launch(spec)
	if err != nil {
		log.Printf("ember-service: proc.start name=%s FAILED: %v", spec.Name, err)
		return procState{}, fmt.Errorf("start %s: %w", spec.Name, err)
	}
	rec := &procRecord{
		state: procState{
			Name:      spec.Name,
			Running:   true,
			PID:       c.PID(),
			ExitCode:  -1,
			StartedAt: m.now().UnixMilli(),
		},
		child: c,
		done:  make(chan struct{}),
		stdin: spec.Stdin,
		exe:   spec.Exe,
		args:  append([]string(nil), spec.Args...),
	}
	log.Printf("ember-service: proc.started name=%s pid=%d exe=%s", spec.Name, c.PID(), spec.Exe)
	m.mu.Lock()
	m.procs[spec.Name] = rec
	m.mu.Unlock()

	// BUILD 2048: the Mozilla core logs ONLY to its own daily
	// file (mozilla_logtail.go) — follow it while the proc
	// runs and re-emit its lines through the same emit path
	// as the proc's own output. Attached to the record before
	// the pump starts so the pump's exit path stops it.
	if spec.Name == "mozilla" {
		if mozLogDir != "" {
			// S-8: the tailer starts from the offset captured
			// before the launch (above), not from the size
			// the file has reached by now.
			rec.tailer = newMozillaLogTailerFrom(mozLogDir, func(stream, line string) {
				m.handleLine(rec, stream, line)
			}, mozLogOffset)
			rec.tailer.Start()
			log.Printf("ember-service: mozilla log tailer following %s", mozLogDir)
		} else {
			log.Printf("ember-service: mozilla started without -data-dir — no core log file to tail")
		}
	}

	go m.pump(rec)
	return rec.state, nil
}

// ensureSpawnDirs creates every directory a spawn depends on
// (BUILD 2047): the child's working directory, and any
// --data-path / --log-path argument values (the radiance
// daemon's proven spawn shape — the daemon's own dirsecurity
// also creates them, but no engine may depend on reaching its
// own setup code before the OS can start it in its cwd).
// Existing directories are left untouched.
func ensureSpawnDirs(spec procSpec) error {
	dirs := make([]string, 0, 3)
	if spec.WorkDir != "" {
		dirs = append(dirs, spec.WorkDir)
	}
	for i, a := range spec.Args {
		if (a == "--data-path" || a == "--log-path") && i+1 < len(spec.Args) && spec.Args[i+1] != "" {
			dirs = append(dirs, spec.Args[i+1])
		}
		// The --flag=value form of the same two flags
		// (adversarial fix, 2047 review): a spawn shape that
		// switches to it must not silently lose the guarantee.
		if strings.HasPrefix(a, "--data-path=") || strings.HasPrefix(a, "--log-path=") {
			if v := strings.SplitN(a, "=", 2)[1]; v != "" {
				dirs = append(dirs, v)
			}
		}
	}
	for _, d := range dirs {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return fmt.Errorf("create spawn directory %s: %w", d, err)
		}
	}
	return nil
}

// isTunProc reports whether a proc name belongs to the TUN
// manager (tun-<session>): those children's FULL output —
// stdout and stderr — is lifecycle evidence and is logged
// line by line (2044). The bridge's stderr stage log was
// previously discarded entirely, which is why a dead TUN
// session left no trace anywhere.
func isTunProc(name string) bool { return strings.HasPrefix(name, "tun-") }

// handleLine is the ONE emit path for a line of child
// output: the lifecycle log, the LastErrorLine record, the
// line hooks and the proc.output event. The pump feeds it
// the child's pipe lines; the Mozilla log tailer (BUILD 2048)
// feeds it the core's own log-file lines, so tailed lines are
// indistinguishable from printed ones downstream.
func (m *manager) handleLine(rec *procRecord, stream, line string) {
	// Lifecycle logging (2044), volume-bounded: TUN procs
	// log every line (their output IS the diagnosis);
	// other procs log stderr only — their stdout stays on
	// the pipe events, as before.
	if isTunProc(rec.state.Name) {
		log.Printf("ember-service: %s %s: %s", rec.state.Name, stream, line)
	} else if stream == "stderr" {
		log.Printf("ember-service: %s stderr: %s", rec.state.Name, line)
	} else if rec.state.Name == "mozilla" {
		// BUILD 2047 (LML study §5/§8.7): the Mozilla core
		// speaks on STDOUT in -app mode (its app-error and
		// dashboard lines) — through 2046 none of it reached
		// service.log, so the owner's sign-in/server-list
		// failure carried no diagnosable reason anywhere
		// (exit 1, lastLine=""). The core is chatty only
		// around state changes; log both streams.
		log.Printf("ember-service: %s stdout: %s", rec.state.Name, line)
	}
	if stream == "stderr" || strings.HasPrefix(line, "ERROR") {
		m.mu.Lock()
		rec.state.LastErrorLine = line
		m.mu.Unlock()
	}
	m.mu.Lock()
	hooks := m.hooks
	m.mu.Unlock()
	for _, h := range hooks {
		// A panicking line hook must not kill the pump
		// goroutine — and with it the whole service
		// (2041 audit A3). The line is still emitted.
		// The recovery is LOGGED (audit 2048 A-8): the
		// pre-fix `_ = recover()` swallowed the panic
		// silently, so a panicking TUN/mozilla hook
		// would fail invisibly on every line, forever.
		func() {
			defer func() {
				if r := recover(); r != nil {
					logRecoveredPanic(r)
				}
			}()
			h(rec.state.Name, stream, line)
		}()
	}
	m.events.emit(event{V: protocolVersion, Event: "proc.output", Data: map[string]interface{}{
		"name":   rec.state.Name,
		"stream": stream,
		"line":   line,
	}})
}

// pump streams the child's lines as events and records its exit.
func (m *manager) pump(rec *procRecord) {
	for ln := range rec.child.Lines() {
		m.handleLine(rec, ln.Stream, ln.Line)
	}
	code, werr := rec.child.Wait()
	m.mu.Lock()
	rec.state.Running = false
	rec.state.Exited = true
	rec.state.ExitCode = code
	if werr != nil && rec.state.LastError == "" {
		rec.state.LastError = werr.Error()
	}
	lastErr, lastLine := rec.state.LastError, rec.state.LastErrorLine
	m.mu.Unlock()
	log.Printf("ember-service: proc.exit name=%s exe=%s code=%d lastError=%q lastLine=%q",
		rec.state.Name, rec.exe, code, lastErr, lastLine)
	// BUILD 2048: the mozilla log tailer ends with the proc —
	// its final drain runs BEFORE proc.exit is emitted, so
	// the core's last log lines precede the exit record in
	// service.log and the app Logs view.
	if rec.tailer != nil {
		rec.tailer.Stop()
		rec.tailer = nil
	}
	close(rec.done)
	m.events.emit(event{V: protocolVersion, Event: "proc.exit", Data: map[string]interface{}{
		"name": rec.state.Name,
		"code": code,
	}})
}

func (m *manager) state(name string) procState {
	m.mu.Lock()
	defer m.mu.Unlock()
	if rec, ok := m.procs[name]; ok {
		return rec.state
	}
	return procState{Name: name, ExitCode: -1}
}

func (m *manager) states() []procState {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]procState, 0, len(m.procs))
	for _, rec := range m.procs {
		out = append(out, rec.state)
	}
	return out
}

func (m *manager) write(name, line string) error {
	m.mu.Lock()
	rec, ok := m.procs[name]
	m.mu.Unlock()
	if !ok || !rec.state.Running {
		return fmt.Errorf("%s is not running", name)
	}
	return rec.child.WriteLine(line)
}

// closeStdin delivers EOF to a running child's stdin — the
// step that completes the config-fed flow (proc.start with
// stdin:true, proc.write lines, then proc.close-stdin): cores
// like Xray read their config until EOF before serving. Safe
// to call on any name: an unknown or stdin-less process gets a
// clear error, never a panic.
func (m *manager) closeStdin(name string) error {
	m.mu.Lock()
	rec, ok := m.procs[name]
	m.mu.Unlock()
	if !ok || !rec.state.Running {
		return fmt.Errorf("%s is not running", name)
	}
	if !rec.stdin {
		return fmt.Errorf("%s was started without stdin", name)
	}
	return rec.child.CloseStdin()
}

// stop closes stdin first (children like the TUN bridge end
// their session politely on stdin close), waits a grace period,
// then kills.
// stopPID stops the named process ONLY when its record
// still carries the given pid (BUILD 2045, adversarial fix
// round H-3): callers that captured a session's identity
// before a slow stop use it to avoid killing a replacement
// process started under the same name in the meantime.
// stopped=false means the record was absent or superseded —
// nothing was stopped and that is not an error. The pid
// check and the record extraction happen under ONE lock
// acquisition (re-review N-3), and the stop sequence then
// acts on the extracted record — a replacement start
// installs a NEW record, so it can never be the one stopped.
func (m *manager) stopPID(name string, pid int) (procState, bool, error) {
	m.mu.Lock()
	rec, ok := m.procs[name]
	match := ok && rec.state.PID == pid
	m.mu.Unlock()
	if !ok {
		return procState{Name: name, ExitCode: -1}, false, nil
	}
	if !match {
		log.Printf("ember-service: proc.stopPID name=%s: pid %d is not the recorded pid %d — not stopping a superseded process", name, pid, rec.state.PID)
		return rec.state, false, nil
	}
	st, err := m.stopRec(name, rec)
	return st, true, err
}

func (m *manager) stop(name string) (procState, error) {
	log.Printf("ember-service: proc.stop name=%s", name)
	m.mu.Lock()
	rec, ok := m.procs[name]
	m.mu.Unlock()
	if !ok {
		log.Printf("ember-service: proc.stop name=%s: no such process", name)
		return procState{Name: name, ExitCode: -1}, fmt.Errorf("%s is not running", name)
	}
	return m.stopRec(name, rec)
}

// stopRec runs the stop sequence against one extracted
// record (grace on stdin close, then kill).
func (m *manager) stopRec(name string, rec *procRecord) (procState, error) {
	if !rec.state.Running {
		log.Printf("ember-service: proc.stop name=%s: already exited (code %d)", name, rec.state.ExitCode)
		return rec.state, nil
	}
	_ = rec.child.CloseStdin()
	select {
	case <-rec.done:
	case <-time.After(1500 * time.Millisecond):
		log.Printf("ember-service: proc.stop name=%s: grace period elapsed, killing", name)
		_ = rec.child.Kill()
		select {
		case <-rec.done:
		case <-time.After(2 * time.Second):
		}
	}
	st := m.state(name)
	log.Printf("ember-service: proc.stopped name=%s code=%d", name, st.ExitCode)
	return st, nil
}

// stopAll ends every child; used on service shutdown so no
// engine outlives the service.
func (m *manager) stopAll() {
	m.mu.Lock()
	names := make([]string, 0, len(m.procs))
	for name, rec := range m.procs {
		if rec.state.Running {
			names = append(names, name)
		}
	}
	m.mu.Unlock()
	for _, name := range names {
		_, _ = m.stop(name)
	}
}

var errNoRoot = errors.New("executable is outside every registered app folder")

// rootSet is the set of app folders the service will run
// executables from. Roots are recorded ONLY at install time
// (install_windows.go, via loadRoots/saveRoots in config.go)
// plus the service exe's own parent folder (config.go). A
// hello handshake can never add one (2041 audit B-S1): any
// pipe client could otherwise register a folder it controls
// and have this SYSTEM service launch a same-named binary
// from it — a complete local privilege escalation.
type rootSet struct {
	mu    sync.Mutex
	roots []string // cleaned absolute paths
}

func newRootSet(roots []string) *rootSet {
	r := &rootSet{}
	for _, root := range roots {
		r.add(root)
	}
	return r
}

func (r *rootSet) add(root string) {
	if root == "" {
		return
	}
	clean := cleanPath(root)
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, have := range r.roots {
		if have == clean {
			return
		}
	}
	r.roots = append(r.roots, clean)
}

func (r *rootSet) list() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]string(nil), r.roots...)
}

// has reports whether root is already a recorded root,
// comparing canonical forms so spelling differences (case,
// separators, dot segments) cannot disguise a foreign folder
// as a recorded one or vice versa.
func (r *rootSet) has(root string) bool {
	want := canonicalPath(root)
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, have := range r.roots {
		if canonicalPath(have) == want {
			return true
		}
	}
	return false
}

// checkExe confines a start to an allowlisted executable name
// under a registered root. Both sides are compared in
// canonical form (paths.go canonicalPath): ".." segments and
// symlinks are resolved before the separator-bounded prefix
// test, so a traversal like <root>\..\..\Temp\sing-box.exe —
// which the old string-prefix check waved through — is
// refused (2041 audit B-S3).
func (r *rootSet) checkExe(exe string) error {
	base := baseName(exe)
	if !allowedExes[base] {
		return fmt.Errorf("%s is not an Ember engine executable", base)
	}
	clean := canonicalPath(exe)
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, root := range r.roots {
		if underRoot(clean, canonicalPath(root)) {
			return nil
		}
	}
	return errNoRoot
}
