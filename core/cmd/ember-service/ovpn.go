package main

import (
	"bufio"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The OpenVPN driver: the service supervises openvpn.exe and
// drives it over OpenVPN's own management interface (the
// community binary's documented local control channel). State
// and byte counters come from the daemon itself — >STATE and
// >BYTECOUNT notifications — which is what fixes the old
// "session bytes unmeasured" gap: the numbers are OpenVPN's
// own, not estimates.
//
// Written from the management interface's public protocol:
// after connecting, the client enables state and bytecount
// notifications ("state on", "bytecount 1"), releases the
// hold, and reads lines; ">PASSWORD:Need 'Auth' username/
// password" asks for credentials, answered with
// username/password commands; "signal SIGTERM" ends the
// session politely.
//
// BUILD 2045 (0–100 analysis M-2): the management channel
// itself is password-protected. The service generates a
// random password per session, hands it to the daemon via a
// password FILE (the --management argument — the password
// itself never appears in an argument, a log line, or the
// pipe protocol), answers the daemon's "ENTER PASSWORD:"
// prompt with it during attach, and deletes the file when
// the session ends. Before this, any local process could
// dial the loopback management port and drive or kill the
// session.

type ovpnStartParams struct {
	Name       string `json:"name"`
	Exe        string `json:"exe"`
	ConfigPath string `json:"configPath"`
	WorkDir    string `json:"workDir,omitempty"`
}

type ovpnState struct {
	Name      string `json:"name"`
	State     string `json:"state"` // idle|starting|connecting|connected|auth|failed|exited
	Message   string `json:"message,omitempty"`
	Up        int64  `json:"up"`
	Down      int64  `json:"down"`
	SinceMs   int64  `json:"sinceMs,omitempty"`
	Connected bool   `json:"connected"`
}

type ovpnSession struct {
	name     string
	procName string
	conn     net.Conn
	wmu      sync.Mutex
	mu       sync.Mutex
	state    ovpnState
	done     chan struct{}
	// mgmtPw is the per-session management password (memory
	// only, never logged); pwFile is the temp file it was
	// handed to the daemon through, deleted at session end.
	mgmtPw string
	pwFile string
	// doneOnce makes closeOnce actually once-safe
	// (adversarial re-review N-1): stop() runs on an RPC
	// goroutine while attach tears down on its own — the old
	// check-then-close let both close the channel and panic
	// the whole service.
	doneOnce sync.Once
}

type ovpnManager struct {
	mu       sync.Mutex
	mgr      *manager
	events   *broadcaster
	sessions map[string]*ovpnSession
	// starting holds session names with a start in flight —
	// the same check-then-act guard as manager.start (W4):
	// the session only enters the map after mgr.start
	// returns, so without this a concurrent duplicate start
	// would launch a second daemon.
	starting   map[string]bool
	dial       func(addr string) (net.Conn, error)
	portPicker func() (int, error)
	now        func() time.Time
	// pwGen mints the per-session management password
	// (M-2); a field so tests can pin it.
	pwGen func() (string, error)
	// greetTimeout bounds the wait for the management
	// channel's greeting in attach (a field so tests can
	// shorten it).
	greetTimeout time.Duration
}

func newOvpnManager(mgr *manager, events *broadcaster) *ovpnManager {
	sweepOvpnPwResidue()
	return &ovpnManager{
		mgr:      mgr,
		events:   events,
		sessions: make(map[string]*ovpnSession),
		starting: make(map[string]bool),
		dial: func(addr string) (net.Conn, error) {
			return net.DialTimeout("tcp", addr, 2*time.Second)
		},
		portPicker:   freePort,
		now:          time.Now,
		pwGen:        randomMgmtPassword,
		greetTimeout: 15 * time.Second,
	}
}

// randomMgmtPassword mints one session's management
// password: 24 random bytes, hex-encoded.
func randomMgmtPassword() (string, error) {
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// writeMgmtPwFile stores pw in a fresh temp file for the
// daemon's --management password-file argument and returns
// it already protected: the password is staged under an
// unpredictable sibling name, the protected DACL is pinned
// on the STAGING file (fail-closed), and only then is the
// file renamed to its final name — the warp store's N-5
// discipline, adopted for this file in 2046 (scan S45-1).
// Before S45-1 the file was created under its final name
// and tightened afterwards, so the live session password
// sat at a known-shape path under the temp directory's
// inherited ACLs for the write→tighten window. The caller
// owns the returned path and deletes it at session end.
func writeMgmtPwFile(pw string) (string, error) {
	return stageMgmtPwFile(pw, secureOvpnPwFile)
}

// stageMgmtPwFile is writeMgmtPwFile with the DACL step
// injected, so host tests can record and fail it (on the
// host platforms the real step is a no-op — CreateTemp's
// 0600 mode is what Unix has; the DACL itself is Windows).
func stageMgmtPwFile(pw string, secure func(string) error) (string, error) {
	f, err := os.CreateTemp("", "ember-ovpn-mgmt-*.stage")
	if err != nil {
		return "", err
	}
	stage := f.Name()
	if _, err := f.WriteString(pw + "\n"); err != nil {
		_ = f.Close()
		_ = os.Remove(stage)
		return "", err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(stage)
		return "", err
	}
	// Fail-closed: a password file that cannot be
	// protected aborts the session — it is never renamed
	// into place unprotected.
	if err := secure(stage); err != nil {
		_ = os.Remove(stage)
		return "", fmt.Errorf("protect the management password file: %w", err)
	}
	final, err := freshMgmtPwPath()
	if err != nil {
		_ = os.Remove(stage)
		return "", err
	}
	// The rename carries the staging file's DACL: the
	// password reaches its final path already protected.
	if err := os.Rename(stage, final); err != nil {
		_ = os.Remove(stage)
		return "", err
	}
	return final, nil
}

// freshMgmtPwPath mints an unused final name for one
// session's password file — same directory and prefix as
// the staging files, so the rename never crosses devices
// and the construction sweep sees both shapes.
func freshMgmtPwPath() (string, error) {
	for i := 0; i < 16; i++ {
		uniq := make([]byte, 12)
		if _, err := rand.Read(uniq); err != nil {
			return "", err
		}
		path := filepath.Join(os.TempDir(), "ember-ovpn-mgmt-"+hex.EncodeToString(uniq)+".pw")
		if _, err := os.Lstat(path); os.IsNotExist(err) {
			return path, nil
		} else if err != nil {
			return "", err
		}
	}
	return "", fmt.Errorf("no free management password file name")
}

// cleanupPwFile deletes the session's management password
// file (idempotent; locked — attach and stop race here).
func (s *ovpnSession) cleanupPwFile() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pwFile != "" {
		_ = os.Remove(s.pwFile)
		s.pwFile = ""
	}
}

// sweepOvpnPwResidue deletes password files left in the
// temp directory by a service that died mid-session (the
// M-4 crash case). Runs when the manager is constructed —
// before any session of this process can exist — and only
// ever touches this prefix. Since S45-1 (2046) it covers
// both shapes: final names, and staging files abandoned
// by a crash between the tighten and the rename.
func sweepOvpnPwResidue() {
	for _, pattern := range []string{"ember-ovpn-mgmt-*.pw", "ember-ovpn-mgmt-*.stage"} {
		matches, _ := filepath.Glob(filepath.Join(os.TempDir(), pattern))
		for _, m := range matches {
			_ = os.Remove(m)
		}
	}
}

// freePort reserves an ephemeral loopback port for one
// session's management channel.
func freePort() (int, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port, nil
}

// ovpnBlockedDirectives are config directives that must
// never appear in a client-supplied .ovpn the service launches
// (audit B-S4): each either executes code as SYSTEM (plugin,
// up/down and the other script hooks), hijacks the management
// channel this driver depends on (management — the service
// injects its own --management flags after the config, so a
// config-side one is doubly unwanted), or redirects the
// daemon's own state (daemon, log, writepid, status, …).
var ovpnBlockedDirectives = map[string]bool{
	"plugin":                true,
	"up":                    true,
	"down":                  true,
	"client-connect":        true,
	"client-disconnect":     true,
	"script-security":       true,
	"management":            true,
	"learn-address":         true,
	"ipchange":              true,
	"route-up":              true,
	"route-pre-down":        true,
	"tls-verify":            true,
	"auth-user-pass-verify": true,
	"daemon":                true,
	"log":                   true,
	"log-append":            true,
	"writepid":              true,
	"ifconfig-pool-persist": true,
	"status":                true,
}

// checkOvpnConfigText scans config text for blocked
// directives: a directive counts when it appears at the start
// of a line (leading whitespace allowed, case-insensitive) as
// the line's first token. Comment lines (# / ;) and inline
// <block> payloads' contents are still scanned line-wise —
// a blocked word at a payload line start is refused too,
// which is the safe direction for a SYSTEM daemon. The
// refusal names the directive.
func checkOvpnConfigText(text string) error {
	for _, line := range strings.Split(text, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, ";") {
			continue
		}
		token := strings.Fields(trimmed)[0]
		// A directive token may carry its argument glued on
		// with '=' in some writers; compare the bare name.
		if i := strings.IndexByte(token, '='); i >= 0 {
			token = token[:i]
		}
		if ovpnBlockedDirectives[strings.ToLower(token)] {
			return fmt.Errorf("openvpn config refused: the %q directive is not allowed in a service-launched config", strings.ToLower(token))
		}
	}
	return nil
}

// checkOvpnConfigFile sanitises the config file ovpn.start is
// about to hand to openvpn.exe. A file that cannot be read is
// not scanned — the daemon itself will fail loudly on it —
// but a readable file with a blocked directive is refused
// before anything launches.
func checkOvpnConfigFile(path string) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	return checkOvpnConfigText(string(b))
}

func (o *ovpnManager) start(p ovpnStartParams) (ovpnState, error) {
	if !nameRe.MatchString(p.Name) {
		return ovpnState{}, fmt.Errorf("bad session name %q", p.Name)
	}
	o.mu.Lock()
	if s, ok := o.sessions[p.Name]; ok && s.state.State != "exited" && s.state.State != "failed" {
		o.mu.Unlock()
		return ovpnState{}, fmt.Errorf("openvpn session %s is already active", p.Name)
	}
	if o.starting == nil {
		o.starting = make(map[string]bool)
	}
	if o.starting[p.Name] {
		o.mu.Unlock()
		return ovpnState{}, fmt.Errorf("start already in progress for %s", p.Name)
	}
	o.starting[p.Name] = true
	o.mu.Unlock()
	defer func() {
		o.mu.Lock()
		delete(o.starting, p.Name)
		o.mu.Unlock()
	}()

	// Sanitise before anything launches (audit B-S4): a
	// config carrying script hooks or its own management
	// directive never reaches openvpn.exe.
	if err := checkOvpnConfigFile(p.ConfigPath); err != nil {
		return ovpnState{}, err
	}

	port, err := o.portPicker()
	if err != nil {
		return ovpnState{}, err
	}
	// M-2: mint this session's management password and hand
	// it to the daemon through a password file. The password
	// itself is never an argument and never logged (the
	// manager's lifecycle log prints args — a file PATH is
	// safe there, a password would not be).
	mgmtPw, err := o.pwGen()
	if err != nil {
		return ovpnState{}, fmt.Errorf("mint the management password: %w", err)
	}
	// H-2 (2045 adversarial fix round) + S45-1 (2046):
	// CreateTemp's 0600 is a Unix mode — on Windows the file
	// would inherit the temp directory's ACLs and any local
	// process could read the session password out of it.
	// writeMgmtPwFile therefore returns the file ALREADY
	// protected: staged under an unpredictable name, pinned
	// with the protected DACL (SYSTEM + Administrators, the
	// warp.json discipline) while staged, then renamed into
	// place — all before the daemon ever starts, and if the
	// file cannot be protected the session does not start.
	pwFile, err := writeMgmtPwFile(mgmtPw)
	if err != nil {
		return ovpnState{}, fmt.Errorf("stage the management password file: %w", err)
	}
	procName := "ovpn-" + p.Name
	args := []string{
		"--config", p.ConfigPath,
		"--management", "127.0.0.1", strconv.Itoa(port), pwFile,
		"--management-hold",
		"--connect-retry-max", "1",
	}
	if _, err := o.mgr.start(procSpec{
		Name: procName, Exe: p.Exe, Args: args, WorkDir: p.WorkDir, Stdin: true,
	}); err != nil {
		_ = os.Remove(pwFile)
		return ovpnState{}, err
	}
	s := &ovpnSession{
		name:     p.Name,
		procName: procName,
		state:    ovpnState{Name: p.Name, State: "starting", SinceMs: o.now().UnixMilli()},
		done:     make(chan struct{}),
		mgmtPw:   mgmtPw,
		pwFile:   pwFile,
	}
	o.mu.Lock()
	o.sessions[p.Name] = s
	o.mu.Unlock()
	o.publish(s)

	go o.attach(s, port)
	return s.snapshot(), nil
}

// attach dials the management channel (the daemon opens it
// during start-up; retry briefly), enables notifications and
// releases the hold so the connection proceeds.
func (o *ovpnManager) attach(s *ovpnSession, port int) {
	addr := fmt.Sprintf("127.0.0.1:%d", port)
	var conn net.Conn
	var err error
	for i := 0; i < 50; i++ {
		conn, err = o.dial(addr)
		if err == nil {
			break
		}
		select {
		case <-s.done:
			return
		case <-time.After(200 * time.Millisecond):
		}
	}
	if err != nil {
		// The daemon never opened its channel: the daemon is
		// stopped FIRST and the failure published LAST
		// (re-review N-4) — a retry that reads "failed" must
		// never collide with a still-stopping daemon
		// ("already running"). Leaving it running at all
		// would orphan a live openvpn.exe.
		_, _ = o.mgr.stop(s.procName)
		closeOnce(s)
		s.cleanupPwFile()
		o.setState(s, "failed", "the management channel never opened")
		return
	}
	s.conn = conn
	sc := bufio.NewScanner(conn)
	sc.Buffer(make([]byte, 4096), 64*1024)
	if ok, failMsg := o.mgmtHandshake(s, sc); !ok {
		// Adversarial fix round (B-2): a failed handshake
		// tears the WHOLE session down — connection closed,
		// daemon stopped, done closed, password file deleted.
		// The first version returned with the daemon alive and
		// the session half-open, and a scanner killed by the
		// greeting deadline could never scan again, leaving
		// the session stamped "connecting" forever. The
		// failure state is published LAST (re-review N-4), so
		// a retry never meets a still-stopping daemon.
		_ = conn.Close()
		_, _ = o.mgr.stop(s.procName)
		closeOnce(s)
		s.cleanupPwFile()
		o.setState(s, "failed", failMsg)
		return
	}
	_ = s.send("state on")
	_ = s.send("bytecount 1")
	_ = s.send("hold release")
	o.setState(s, "connecting", "")
	for sc.Scan() {
		o.onLine(s, sc.Text())
	}
	// The channel closing means the daemon exited or was
	// stopped; reconcile with the process record.
	if ps := o.mgr.state(s.procName); !ps.Running {
		o.setState(s, "exited", s.snapshot().Message)
	}
	closeOnce(s)
	s.cleanupPwFile()
}

// mgmtHandshake answers the management channel's password
// prompt (M-2). With a password file configured, the daemon
// greets with "ENTER PASSWORD:" and accepts no command until
// the password arrives on its own line; a correct password is
// answered with a "SUCCESS:" line. A greeting of any other
// shape (a daemon without a password, a test double) is
// handed to onLine and the handshake is done. On failure it
// returns the reason and the CALLER tears the session down:
// a bufio.Scanner that has returned false (greeting deadline,
// closed channel) never scans again, so proceeding "as
// before" would strand the session at "connecting" with a
// live, unread daemon.
func (o *ovpnManager) mgmtHandshake(s *ovpnSession, sc *bufio.Scanner) (bool, string) {
	if s.mgmtPw == "" {
		return true, ""
	}
	timeout := o.greetTimeout
	if timeout <= 0 {
		timeout = 15 * time.Second
	}
	_ = s.conn.SetReadDeadline(time.Now().Add(timeout))
	defer func() { _ = s.conn.SetReadDeadline(time.Time{}) }()
	if !sc.Scan() {
		if err := sc.Err(); err != nil && errors.Is(err, os.ErrDeadlineExceeded) {
			return false, "the management channel did not greet in time"
		}
		return false, "the management channel closed before its greeting"
	}
	line := sc.Text()
	if !strings.HasPrefix(line, "ENTER PASSWORD:") {
		o.onLine(s, line)
		return true, ""
	}
	if err := s.send(s.mgmtPw); err != nil {
		return false, "could not answer the management channel password prompt"
	}
	if !sc.Scan() {
		return false, "the management channel closed during its password handshake"
	}
	if resp := sc.Text(); !strings.HasPrefix(resp, "SUCCESS:") {
		return false, "the management channel refused the session password"
	}
	return true, ""
}

func (s *ovpnSession) send(line string) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	if s.conn == nil {
		return fmt.Errorf("management channel is not open")
	}
	_, err := s.conn.Write([]byte(line + "\r\n"))
	return err
}

func (o *ovpnManager) onLine(s *ovpnSession, line string) {
	switch {
	case strings.HasPrefix(line, ">STATE:"):
		// >STATE:<unix>,<STATE>,<desc>,<localIP>,<remoteIP>,...
		parts := strings.SplitN(strings.TrimPrefix(line, ">STATE:"), ",", 4)
		if len(parts) >= 2 {
			switch parts[1] {
			case "CONNECTED":
				msg := ""
				if len(parts) >= 3 {
					msg = parts[2]
				}
				o.setState(s, "connected", msg)
				s.muSet(func(st *ovpnState) { st.Connected = true })
			case "AUTH":
				o.setState(s, "auth", "waiting for credentials")
			case "RECONNECTING":
				o.setState(s, "connecting", "reconnecting")
			case "EXITING":
				o.setState(s, "exited", "")
			default:
				o.setState(s, "connecting", strings.ToLower(parts[1]))
			}
		}
	case strings.HasPrefix(line, ">BYTECOUNT:"):
		parts := strings.Split(strings.TrimPrefix(line, ">BYTECOUNT:"), ",")
		if len(parts) == 2 {
			down, _ := strconv.ParseInt(strings.TrimSpace(parts[0]), 10, 64)
			up, _ := strconv.ParseInt(strings.TrimSpace(parts[1]), 10, 64)
			s.muSet(func(st *ovpnState) { st.Down, st.Up = down, up })
			o.publish(s)
		}
	case strings.HasPrefix(line, ">PASSWORD:"):
		if strings.Contains(line, "Need 'Auth'") {
			o.setState(s, "auth", "the server asks for a username and password")
		} else if strings.Contains(line, "Verification Failed") {
			o.setState(s, "failed", "the server refused the credentials")
		}
	case strings.HasPrefix(line, ">FATAL:"):
		o.setState(s, "failed", strings.TrimSpace(strings.TrimPrefix(line, ">FATAL:")))
	}
}

func (s *ovpnSession) muSet(f func(*ovpnState)) {
	s.mu.Lock()
	f(&s.state)
	s.mu.Unlock()
}

func (o *ovpnManager) setState(s *ovpnSession, state, msg string) {
	s.muSet(func(st *ovpnState) {
		st.State = state
		if msg != "" || state != "connected" {
			st.Message = msg
		}
		if state == "connected" && st.SinceMs == 0 {
			st.SinceMs = o.now().UnixMilli()
		}
	})
	o.publish(s)
}

func (o *ovpnManager) publish(s *ovpnSession) {
	st := s.snapshot()
	o.events.emit(event{V: protocolVersion, Event: "ovpn.state", Data: map[string]interface{}{
		"name": st.Name, "state": st.State, "message": st.Message,
		"up": st.Up, "down": st.Down, "connected": st.Connected,
	}})
}

func (s *ovpnSession) snapshot() ovpnState {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state
}

func (o *ovpnManager) states() []ovpnState {
	o.mu.Lock()
	defer o.mu.Unlock()
	out := make([]ovpnState, 0, len(o.sessions))
	for _, s := range o.sessions {
		out = append(out, s.snapshot())
	}
	return out
}

func (o *ovpnManager) state(name string) ovpnState {
	o.mu.Lock()
	s, ok := o.sessions[name]
	o.mu.Unlock()
	if !ok {
		return ovpnState{Name: name, State: "idle"}
	}
	return s.snapshot()
}

// mgmtQuote quotes one value for the OpenVPN management
// interface (audit C6). The management protocol's quoting is
// NOT Go's %q: the value is wrapped in double quotes, a
// backslash is escaped as \\ and a double quote as \"; every
// other byte — non-ASCII included — passes through as-is
// (UTF-8). Go's %q would emit \u / \x escapes the daemon
// does not understand, mangling exactly the passwords that
// contain quotes, backslashes or non-ASCII characters.
// CR/LF are NOT quotable (the protocol is line-delimited):
// auth refuses such credentials before quoting — see
// mgmtValueSafe (review W9).
func mgmtQuote(s string) string {
	var b strings.Builder
	b.Grow(len(s) + 2)
	b.WriteByte('"')
	for _, r := range s {
		switch r {
		case '\\':
			b.WriteString(`\\`)
		case '"':
			b.WriteString(`\"`)
		default:
			b.WriteRune(r)
		}
	}
	b.WriteByte('"')
	return b.String()
}

// ovpnAuthCommands builds the two management lines that
// answer an 'Auth' password request.
func ovpnAuthCommands(username, password string) [2]string {
	return [2]string{
		"username \"Auth\" " + mgmtQuote(username),
		"password \"Auth\" " + mgmtQuote(password),
	}
}

// mgmtValueSafe reports whether a credential may be placed
// on the management channel at all. The protocol is
// line-delimited, so CR/LF in a username or password would
// inject whole extra management commands into the session
// (review W9) — quoting cannot save a line break, so such
// credentials are refused outright.
func mgmtValueSafe(s string) bool {
	return !strings.ContainsAny(s, "\r\n")
}

// auth answers an 'Auth' password request.
func (o *ovpnManager) auth(name, username, password string) error {
	if !mgmtValueSafe(username) || !mgmtValueSafe(password) {
		return fmt.Errorf("openvpn credentials must not contain CR or LF characters")
	}
	o.mu.Lock()
	s, ok := o.sessions[name]
	o.mu.Unlock()
	if !ok {
		return fmt.Errorf("no openvpn session %s", name)
	}
	cmds := ovpnAuthCommands(username, password)
	if err := s.send(cmds[0]); err != nil {
		return err
	}
	return s.send(cmds[1])
}

func (o *ovpnManager) stop(name string) (ovpnState, error) {
	o.mu.Lock()
	s, ok := o.sessions[name]
	o.mu.Unlock()
	if !ok {
		return ovpnState{Name: name, State: "idle"}, fmt.Errorf("no openvpn session %s", name)
	}
	_ = s.send("signal SIGTERM")
	if s.conn != nil {
		s.conn.Close()
	}
	closeOnce(s)
	s.cleanupPwFile()
	if _, err := o.mgr.stop(s.procName); err != nil {
		return ovpnState{}, err
	}
	o.setState(s, "exited", "")
	return s.snapshot(), nil
}

func closeOnce(s *ovpnSession) {
	// sync.Once, not check-then-close (re-review N-1): the
	// check-then-close shape raced whenever stop() and an
	// attach teardown landed together — two goroutines both
	// saw the channel open and both closed it, panicking the
	// service. The pattern follows ur_pump_windows.go.
	s.doneOnce.Do(func() { close(s.done) })
}
