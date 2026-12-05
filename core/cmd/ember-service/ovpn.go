package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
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
	// logFile is the per-session daemon log (BUILD 2048):
	// the path handed to openvpn via --log-append, staged
	// beside the management password file and deleted at
	// session end; tailLog streams it while the session
	// lives.
	logFile string
	// tailDone closes when the log tailer has run its final
	// drain and returned (adversarial fix round, 2048 review
	// S-5). Teardown waits on it BEFORE deleting the log
	// file: the old order deleted the file first, so the
	// tailer's final pass opened a path that was already
	// gone and the daemon's last lines were lost.
	tailDone chan struct{}
	// stopOnce makes ovpn.stop idempotent (BUILD 2048):
	// the first stop runs the sequence; every repeat is a
	// no-op returning the current snapshot. daemonStopOnce
	// guarantees the process manager is asked to stop the
	// daemon exactly once however the session ends — an
	// ovpn.stop RPC racing an attach teardown previously
	// produced duplicate proc.stop / proc.stopped pairs.
	stopOnce       sync.Once
	daemonStopOnce sync.Once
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
	// attachBudget bounds the dial retry loop in attach —
	// how long the session waits for the daemon's management
	// socket to appear (a field so tests can shorten it,
	// like greetTimeout). Production is ~30 s (CI fix round,
	// 2048): the original ~50 × 200 ms ≈ 10 s was too short
	// behind a cold first adapter-open, where the daemon was
	// alive and logging but its socket had not appeared yet.
	attachBudget time.Duration
	// ensureAdapter provisions the session's TUN adapter
	// before spawn (BUILD 2048, MLMVPN contract — see
	// ensureOvpnAdapter); a field so tests can pin the
	// adapter or fail the provisioning.
	ensureAdapter func(exe string) (ovpnAdapter, error)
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
		attachBudget: 30 * time.Second,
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
		// BUILD 2058 (L-6): only clear the field when the
		// remove succeeded (or the file is already gone);
		// otherwise keep the path tracked and log, mirroring
		// the JS rule fixed in 2057 (openvpn-manager L-2).
		if err := os.Remove(s.pwFile); err != nil && !os.IsNotExist(err) {
			log.Printf("ember-service: ovpn could not delete management password file %s: %v — keeping it tracked", s.pwFile, err)
		} else {
			s.pwFile = ""
		}
	}
}

// createOvpnLogFile creates one session's daemon log file
// ALREADY PROTECTED (adversarial fix round, 2048 review
// A-5): the log carries remote IPs and config paths, so it
// gets the management password file's discipline — staged
// under an unpredictable sibling name, the protected DACL
// pinned on the STAGING file (fail-closed), renamed into
// place only then. Before A-5 only the NAME was minted and
// openvpn created the file itself, under the shared temp
// directory's inherited ACLs, for the whole session.
func createOvpnLogFile() (string, error) {
	return stageOvpnLogFile(secureOvpnPwFile)
}

// stageOvpnLogFile is createOvpnLogFile with the DACL step
// injected, mirroring stageMgmtPwFile so host tests can
// record and fail it.
func stageOvpnLogFile(secure func(string) error) (string, error) {
	f, err := os.CreateTemp("", "ember-ovpn-log-*.stage")
	if err != nil {
		return "", err
	}
	stage := f.Name()
	if err := f.Close(); err != nil {
		_ = os.Remove(stage)
		return "", err
	}
	// Fail-closed, exactly as for the password file: a log
	// file that cannot be protected aborts the session —
	// it is never renamed into place unprotected.
	if err := secure(stage); err != nil {
		_ = os.Remove(stage)
		return "", fmt.Errorf("protect the daemon log file: %w", err)
	}
	final, err := freshOvpnLogPath()
	if err != nil {
		_ = os.Remove(stage)
		return "", err
	}
	// The rename carries the staging file's DACL: the log
	// reaches its final path already protected, and the
	// daemon merely appends to it via --log-append.
	if err := os.Rename(stage, final); err != nil {
		_ = os.Remove(stage)
		return "", err
	}
	return final, nil
}

// freshOvpnLogPath mints an unused name for one session's
// daemon log file (BUILD 2048) — same temp directory and
// prefix family as the management password file, so the
// daemon's --log-append target is staged beside it and the
// construction sweep sees the shape.
func freshOvpnLogPath() (string, error) {
	for i := 0; i < 16; i++ {
		uniq := make([]byte, 12)
		if _, err := rand.Read(uniq); err != nil {
			return "", err
		}
		path := filepath.Join(os.TempDir(), "ember-ovpn-"+hex.EncodeToString(uniq)+".log")
		if _, err := os.Lstat(path); os.IsNotExist(err) {
			return path, nil
		} else if err != nil {
			return "", err
		}
	}
	return "", fmt.Errorf("no free daemon log file name")
}

// cleanupLogFile deletes the session's daemon log file
// (idempotent; locked — attach and stop race here, exactly
// as for the password file).
func (s *ovpnSession) cleanupLogFile() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.logFile != "" {
		// BUILD 2058 (L-6): as for the password file above.
		if err := os.Remove(s.logFile); err != nil && !os.IsNotExist(err) {
			log.Printf("ember-service: ovpn could not delete daemon log file %s: %v — keeping it tracked", s.logFile, err)
		} else {
			s.logFile = ""
		}
	}
}

// stopDaemonOnce asks the process manager to stop the
// daemon — the FIRST caller only (BUILD 2048). ovpn.stop
// and both attach teardown paths funnel through here, so
// service.log carries exactly one proc.stop / proc.stopped
// pair per session however the end races.
func (o *ovpnManager) stopDaemonOnce(s *ovpnSession) {
	s.daemonStopOnce.Do(func() { _, _ = o.mgr.stop(s.procName) })
}

// finishSessionFiles deletes the session's password and
// log files — but only AFTER the log tailer has run its
// final drain (adversarial fix round, 2048 review S-5).
// Every teardown path funnels through here, and every one
// of them closes s.done first (closeOnce), which is what
// triggers the tailer's final pass; waiting on tailDone is
// therefore bounded by that pass. The old order — delete,
// then let the tailer drain — lost the daemon's final log
// lines whenever the delete won the race, which was
// effectively always.
func (o *ovpnManager) finishSessionFiles(s *ovpnSession) {
	if s.tailDone != nil {
		<-s.tailDone
	}
	s.cleanupPwFile()
	s.cleanupLogFile()
}

// sweepOvpnPwResidue deletes password files left in the
// temp directory by a service that died mid-session (the
// M-4 crash case). Runs when the manager is constructed —
// before any session of this process can exist — and only
// ever touches this prefix. Since S45-1 (2046) it covers
// both shapes: final names, and staging files abandoned
// by a crash between the tighten and the rename.
func sweepOvpnPwResidue() {
	for _, pattern := range []string{"ember-ovpn-mgmt-*.pw", "ember-ovpn-mgmt-*.stage", "ember-ovpn-*.log", "ember-ovpn-log-*.stage"} {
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

// ---- Adapter provisioning (BUILD 2048, MLMVPN §6) ----
//
// The adapter is the contract. OpenVPN 2.6 does NOT create
// Wintun adapters: with --windows-driver wintun and no free
// adapter the daemon dies at open_tun ("All wintun adapters
// on this system are currently in use or disabled") — on
// the owner's adapter-crowded PC a prime suspect for the
// silent exit-1s. MLMVPN's ensureAdapter() therefore runs
// BEFORE connect, and so does ours (this service is SYSTEM,
// the same privilege their elevated main process has):
// tapctl list → reuse OUR named adapter → else CREATE our
// own (tapctl create --hwid wintun --name <ours>) → adopt
// an existing foreign adapter, with ITS OWN driver (the
// driver must match the adapter, never be assumed), ONLY
// when creation fails. The spawn then pins
// --windows-driver <adapter.driver> and
// --dev-node <adapter.name>.

// ovpnAdapterName is Ember's own OpenVPN adapter name —
// the identity ensureAdapter reuses across sessions.
const ovpnAdapterName = "Ralysnd Ember OpenVPN"

type ovpnAdapter struct {
	Name   string // adapter (device) name for --dev-node; "" = unpinned
	Driver string // wintun | tap-windows6 | ovpn-dco
}

// tapctlTimeout bounds every tapctl invocation (adversarial
// fix round, 2048 review A-4): tapctl runs as SYSTEM during
// a start, and an unbounded helper call could wedge the
// start — and the session's starting-guard — forever.
const tapctlTimeout = 15 * time.Second

// tapctlRunner runs tapctl and returns its combined output
// (a var so host tests can script tapctl's answers).
var tapctlRunner = func(path string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), tapctlTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, path, args...).CombinedOutput()
	return string(out), err
}

// adapterFor resolves the session's adapter through the
// manager's seam (tests) or the real provisioning.
func (o *ovpnManager) adapterFor(exe string) (ovpnAdapter, error) {
	if o.ensureAdapter != nil {
		return o.ensureAdapter(exe)
	}
	return ensureOvpnAdapter(exe)
}

// ensureOvpnAdapter is the production provisioning entry.
// tapctl.exe is expected BESIDE openvpn.exe (the community
// MSI ships it in the same bin folder; the fetch script
// stages it into the openvpn folder — see the 2048 adapter
// inventory in the workstream report). Its absence on
// Windows is an honest start error, never a mute daemon.
// Off Windows there is no tapctl to run (the service only
// ships on Windows; host tests exercise provision logic
// through provisionOvpnAdapter directly), so the default
// wintun pin applies unpinned.
func ensureOvpnAdapter(exe string) (ovpnAdapter, error) {
	if runtime.GOOS != "windows" {
		return ovpnAdapter{Driver: "wintun"}, nil
	}
	tapctl := filepath.Join(filepath.Dir(exe), "tapctl.exe")
	if _, err := os.Stat(tapctl); err != nil {
		return ovpnAdapter{}, fmt.Errorf("tapctl.exe is not shipped beside openvpn.exe (%s) — the OpenVPN adapter cannot be provisioned", tapctl)
	}
	return provisionOvpnAdapter(tapctl)
}

// provisionOvpnAdapter is the tapctl sequence itself:
// list → reuse ours → CREATE ours as wintun → adopt an
// existing foreign adapter with its matched driver ONLY
// when creation fails (focused re-review A-4: the earlier
// adopt-before-create order rested on a media-status flag
// parsed from a listing line tapctl never prints — no
// form of `tapctl list` output carries a media-status
// line — so "idle foreign adapter" was a fiction and
// adoption silently won over creating our own dedicated
// adapter). CI fix round 3 (2048): the listing itself
// comes in two forms (see parseTapctlList) — reuse finds
// Ember's own adapter in EITHER form (in the one-line
// form it is wintun by construction), and the adoption
// fallback below only ever takes an adapter whose driver
// is KNOWN: a foreign adapter from a one-line listing
// has no driver we can pin honestly, so it is skipped
// and the create failure stands as the honest error.
func provisionOvpnAdapter(tapctl string) (ovpnAdapter, error) {
	out, err := tapctlRunner(tapctl, "list")
	if err != nil {
		return ovpnAdapter{}, fmt.Errorf("tapctl list: %w (output: %s)", err, strings.TrimSpace(out))
	}
	adapters := parseTapctlList(out)
	for _, a := range adapters {
		if a.Name == ovpnAdapterName {
			return a, nil
		}
	}
	out, err = tapctlRunner(tapctl, "create", "--hwid", "wintun", "--name", ovpnAdapterName)
	if err != nil {
		// Creation failed: NOW a foreign adapter may be
		// adopted — the first one listed WITH a known
		// driver, the driver parsed from its own listing.
		// An unknown-driver adapter (the one-line form)
		// is never adopted. With nothing adoptable, the
		// create failure is the honest error.
		for _, a := range adapters {
			if a.Driver == "" {
				continue
			}
			log.Printf("ember-service: ovpn adapter: tapctl create failed (%v) — adopting foreign adapter %q (%s) as the fallback", err, a.Name, a.Driver)
			return a, nil
		}
		return ovpnAdapter{}, fmt.Errorf("tapctl create --hwid wintun --name %q: %w (output: %s)", ovpnAdapterName, err, strings.TrimSpace(out))
	}
	// Confirm from a fresh list (the create output's own
	// shape is not relied on); fall back to the known
	// created identity if the listing lags.
	if out, err := tapctlRunner(tapctl, "list"); err == nil {
		for _, a := range parseTapctlList(out) {
			if a.Name == ovpnAdapterName {
				return a, nil
			}
		}
	}
	return ovpnAdapter{Name: ovpnAdapterName, Driver: "wintun"}, nil
}

// parseTapctlList parses `tapctl list` output, which
// comes in TWO shapes depending on the shipped build:
//
//   - the one-line form (the shipped 2.6.23 build, proven
//     by CI run 46329143149): ONE line per adapter,
//     "{GUID}\t{name}" — tab-separated, with NO driver
//     line at all;
//   - the block form: one block per adapter — a {GUID}
//     line, the adapter name, and the driver description
//     ("Wintun", "TAP-Windows Adapter V9", "OpenVPN Data
//     Channel Offload", …) — blocks separated by blank
//     lines, the driver derived from the adapter's OWN
//     description, never assumed.
//
// In the one-line form an adapter's driver is UNKNOWN
// (Driver "") — with ONE exception: Ember's OWN named
// adapter is wintun BY CONSTRUCTION (provisioning
// creates it with `tapctl create --hwid wintun`), so it
// is reported as wintun and may be reused. A foreign
// adapter with an unknown driver is listed truthfully
// but must never be ADOPTED (provisionOvpnAdapter's
// fallback skips Driver "" entries): we cannot pin a
// matching --windows-driver for it honestly. Block-form
// blocks whose driver cannot be named are skipped
// outright, as before: an adapter we cannot pin a
// matching --windows-driver for is not an adapter we
// may adopt.
func parseTapctlList(out string) []ovpnAdapter {
	var adapters []ovpnAdapter
	out = strings.ReplaceAll(out, "\r\n", "\n")
	// The one-line form first: "{GUID}\t{name}" per line.
	for _, ln := range strings.Split(out, "\n") {
		guid, name, ok := strings.Cut(strings.TrimSpace(ln), "\t")
		if !ok {
			continue
		}
		guid, name = strings.TrimSpace(guid), strings.TrimSpace(name)
		if !strings.HasPrefix(guid, "{") || name == "" {
			continue
		}
		driver := ""
		if name == ovpnAdapterName {
			driver = "wintun" // ours, by construction
		}
		adapters = append(adapters, ovpnAdapter{Name: name, Driver: driver})
	}
	for _, block := range strings.Split(out, "\n\n") {
		var lines []string
		for _, ln := range strings.Split(block, "\n") {
			if ln = strings.TrimSpace(ln); ln != "" {
				lines = append(lines, ln)
			}
		}
		if len(lines) < 3 || !strings.HasPrefix(lines[0], "{") || strings.Contains(lines[0], "\t") {
			// (A first line carrying a tab is a one-line-
			// form adapter, already parsed above — never
			// reinterpret it as a block's GUID line.)
			continue
		}
		desc := strings.ToLower(lines[2])
		driver := ""
		switch {
		case strings.Contains(desc, "wintun"):
			driver = "wintun"
		case strings.Contains(desc, "tap-windows"):
			driver = "tap-windows6"
		case strings.Contains(desc, "data channel offload"), strings.Contains(desc, "ovpn-dco"):
			driver = "ovpn-dco"
		default:
			continue
		}
		adapters = append(adapters, ovpnAdapter{Name: lines[1], Driver: driver})
	}
	return adapters
}

// ovpnBlockedDirectives are config directives that must
// never appear in a client-supplied .ovpn the service launches
// (audit B-S4): each either executes code as SYSTEM (plugin,
// up/down and the other script hooks), hijacks the management
// channel this driver depends on (management — the service
// injects its own --management flags after the config, so a
// config-side one is doubly unwanted), redirects the
// daemon's own state (daemon, log, writepid, status, …), or
// pulls in another file this scanner never sees (config —
// BUILD 2057 H-1: a nested config's plugin/up lines would
// bypass the scan entirely).
var ovpnBlockedDirectives = map[string]bool{
	"plugin":                true,
	"up":                    true,
	"down":                  true,
	"client-connect":        true,
	"client-disconnect":     true,
	"config":                true,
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

// ovpnConfigSetsVerb reports whether the config sets its
// own "verb" level (BUILD 2048). Unlike log/log-append —
// which the sanitiser REFUSES outright — "verb" is a
// permitted user directive, so ovpn.start injects its
// --verb 3 only when the config carries none: the user's
// own verbosity is honoured, and a silent config still
// gets a daemon that talks. The scan follows the
// sanitiser's line rules (first token, '='-glued names
// split, comment lines skipped).
func ovpnConfigSetsVerb(path string) bool {
	b, err := os.ReadFile(path)
	if err != nil {
		return false
	}
	for _, line := range strings.Split(string(b), "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, ";") {
			continue
		}
		token := strings.Fields(trimmed)[0]
		if i := strings.IndexByte(token, '='); i >= 0 {
			token = token[:i]
		}
		if strings.ToLower(token) == "verb" {
			return true
		}
	}
	return false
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

	// Adversarial fix round (2048 review A-1, CRITICAL):
	// validate the exe through the root set BEFORE anything
	// else runs — adapter provisioning (below) executes
	// tapctl.exe from beside p.Exe, so an unvalidated exe
	// would let any pipe client have this SYSTEM service run
	// a tapctl.exe from a directory IT controls. mgr.start
	// re-checks the exe later, but that is after tapctl has
	// already run; the confinement must gate provisioning.
	// Focused re-review (A-1): the check FAILS CLOSED — a
	// nil root set refuses the start outright. Every
	// manager construction in the tree carries a root set
	// (newServer is always handed newRootSet's result, and
	// mgr.start would dereference the nil set and panic),
	// so a rootless manager is never a legitimate shape;
	// the old `!= nil` guard made validation fail-open.
	if o.mgr.roots == nil {
		return ovpnState{}, fmt.Errorf("openvpn start refused: the service has no root set to validate %q against", p.Exe)
	}
	if err := o.mgr.roots.checkExe(p.Exe); err != nil {
		return ovpnState{}, err
	}

	// Sanitise before anything launches (audit B-S4): a
	// config carrying script hooks or its own management
	// directive never reaches openvpn.exe.
	if err := checkOvpnConfigFile(p.ConfigPath); err != nil {
		return ovpnState{}, err
	}

	// BUILD 2048 (MLMVPN §6): provision the TUN adapter
	// BEFORE anything spawns. A provisioning failure is
	// the honest start error — the alternative is the
	// 2046 shape: a daemon spawned to die mutely at
	// open_tun on an adapter-crowded machine.
	adapter, err := o.adapterFor(p.Exe)
	if err != nil {
		return ovpnState{}, fmt.Errorf("provision the OpenVPN adapter: %w", err)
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
	// BUILD 2048 (daemon voice): create this session's
	// daemon log file. The daemon is MUTE to the service
	// without it — see tailLog. The file is created HERE,
	// already protected (A-5): openvpn only appends to it
	// via --log-append.
	logFile, err := createOvpnLogFile()
	if err != nil {
		_ = os.Remove(pwFile)
		return ovpnState{}, fmt.Errorf("stage the daemon log file: %w", err)
	}
	procName := "ovpn-" + p.Name
	args := []string{
		"--config", p.ConfigPath,
		"--management", "127.0.0.1", strconv.Itoa(port), pwFile,
		"--management-hold",
		"--connect-retry-max", "1",
		// BUILD 2048: OUR directives, appended AFTER the
		// sanitised config so they apply regardless of what
		// the config carried (the sanitiser already refuses
		// user log/log-append outright, so --log-append is
		// unopposed; --verb is added only when the config
		// sets no verb of its own). The --windows-driver /
		// --dev-node pins appended below name the adapter
		// provisioned above (MLMVPN §6).
		"--log-append", logFile,
	}
	if !ovpnConfigSetsVerb(p.ConfigPath) {
		args = append(args, "--verb", "3")
	}
	// The adapter pins (BUILD 2048, MLMVPN §6): the driver
	// is the provisioned adapter's OWN driver and the
	// device is that adapter by name — never an assumed
	// driver against whatever adapter the daemon happens
	// to grab.
	args = append(args, "--windows-driver", adapter.Driver)
	if adapter.Name != "" {
		args = append(args, "--dev-node", adapter.Name)
	}
	if _, err := o.mgr.start(procSpec{
		Name: procName, Exe: p.Exe, Args: args, WorkDir: p.WorkDir, Stdin: true,
	}); err != nil {
		_ = os.Remove(pwFile)
		_ = os.Remove(logFile)
		return ovpnState{}, err
	}
	s := &ovpnSession{
		name:     p.Name,
		procName: procName,
		state:    ovpnState{Name: p.Name, State: "starting", SinceMs: o.now().UnixMilli()},
		done:     make(chan struct{}),
		mgmtPw:   mgmtPw,
		pwFile:   pwFile,
		logFile:  logFile,
		tailDone: make(chan struct{}),
	}
	o.mu.Lock()
	o.sessions[p.Name] = s
	o.mu.Unlock()
	o.publish(s)

	go o.tailLog(s)
	go o.attach(s, port)
	return s.snapshot(), nil
}

// tailLog streams the daemon's own log file into the same
// proc-output path the manager's pump feeds (BUILD 2048):
// every line is logged to service.log and emitted as a
// proc.output event under the proc's name, so the daemon's
// words reach the app Logs view exactly like a pumped
// child's.
//
// Why a file at all — the mute-daemon mechanism, traced in
// the shipped code: (1) ovpn.start passed NO --log /
// --log-append, and the config sanitiser refuses any
// user-supplied log directive, so the daemon had no file
// voice; (2) its only remaining voice was stdout, which
// openvpn on Windows is not guaranteed to flush to a pipe
// from a session-0 service process (upstream never relies
// on it: the OpenVPN GUI and the interactive service both
// pass --log); and (3) even the stdout that DID arrive was
// invisible in service.log — manager.pump logs only stderr
// for a proc that is neither TUN nor Mozilla, and
// LastErrorLine records only stderr / ERROR-prefixed
// lines, so the owner's log showed exit 1 with lastLine=""
// after 16 s of daemon life. --log-append is upstream's
// own facility; the tail is a poll loop (200 ms) that
// opens, drains and closes per pass so the file is never
// held open against the session-end delete.
func (o *ovpnManager) tailLog(s *ovpnSession) {
	// Panic guard (focused re-review): finishSessionFiles
	// waits on tailDone before deleting the session files,
	// so a tailer that panics must STILL close it on the
	// way out — and the panic itself must not take the
	// whole service down with it. The deferred guard
	// recovers, logs the panic in the service's established
	// format (logRecoveredPanic: "PANIC recovered" + stack),
	// and closes tailDone on EVERY exit path.
	defer func() {
		if r := recover(); r != nil {
			logRecoveredPanic(r)
		}
		if s.tailDone != nil {
			close(s.tailDone)
		}
	}()
	// Capture the path ONCE, under the session lock: the
	// path never changes during a session, and reading the
	// field lock-free raced cleanupLogFile's zeroing of it
	// (race detector, 2048 fix round).
	s.mu.Lock()
	logPath := s.logFile
	s.mu.Unlock()
	if logPath == "" {
		return
	}
	var offset int64
	var partial string
	drain := func() {
		f, err := os.Open(logPath)
		if err != nil {
			return // the daemon has not created it yet
		}
		defer f.Close()
		if _, err := f.Seek(offset, 0); err != nil {
			return
		}
		b, err := io.ReadAll(f)
		if err != nil || len(b) == 0 {
			return
		}
		offset += int64(len(b))
		text := partial + string(b)
		lines := strings.Split(text, "\n")
		partial = lines[len(lines)-1]
		for _, line := range lines[:len(lines)-1] {
			line = strings.TrimSuffix(line, "\r")
			log.Printf("ember-service: %s stdout: %s", s.procName, line)
			o.events.emit(event{V: protocolVersion, Event: "proc.output", Data: map[string]interface{}{
				"name":   s.procName,
				"stream": "stdout",
				"line":   line,
			}})
		}
	}
	for {
		select {
		case <-s.done:
			drain() // one last pass for the daemon's final words
			return
		case <-time.After(200 * time.Millisecond):
			drain()
		}
	}
}

// attach dials the management channel (the daemon opens it
// during start-up; retry at a 200 ms cadence for the whole
// attach budget), enables notifications and releases the
// hold so the connection proceeds.
func (o *ovpnManager) attach(s *ovpnSession, port int) {
	addr := fmt.Sprintf("127.0.0.1:%d", port)
	budget := o.attachBudget
	if budget <= 0 {
		budget = 30 * time.Second
	}
	until := time.Now().Add(budget)
	var conn net.Conn
	var err error
	for {
		conn, err = o.dial(addr)
		if err == nil || !time.Now().Before(until) {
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
		o.stopDaemonOnce(s)
		closeOnce(s)
		o.finishSessionFiles(s)
		o.setState(s, "failed", "the management channel never opened")
		return
	}
	s.conn = conn
	// The connection's ONE buffered reader for its whole
	// life (CI fix round 3, 2048): a single Reader, pumped
	// into a line channel that BOTH the handshake and the
	// notification loop below consume — no second reader
	// is ever created over the socket, so greeting bytes
	// buffered during the handshake can never be stranded
	// in a discarded reader. The pump (not a read deadline)
	// is also what lets the handshake bound its waits with
	// timers: a deadline-expired reader never reads again,
	// which is exactly the poisoned-scanner trap the B-2
	// teardown comment below records.
	//
	// CI fix round 4 (2048): the pump is PROMPT-AWARE and
	// byte-wise (management traffic is tiny). The line
	// Scanner it replaces splits on '\n', but the real
	// daemon's password prompt is UNTERMINATED — exactly
	// "ENTER PASSWORD:", 15 bytes, no CRLF (wire capture,
	// OpenVPN 2.6.19) — so Scan() never emitted it and the
	// pump blocked forever while the handshake's greeting
	// timer expired. The byte pump therefore emits a line
	// on '\n' (trimmed of a trailing '\r') AND the moment
	// the accumulated partial buffer equals exactly
	// "ENTER PASSWORD:": the daemon blocks after the
	// prompt, so nothing glues onto it and the emit is
	// exact. A CRLF immediately following an emitted
	// prompt is that prompt's own terminator in the older
	// line-shaped fakes, not an empty line, and is
	// swallowed as such.
	r := bufio.NewReader(conn)
	lines := make(chan string, 16)
	go func() {
		defer close(lines)
		var partial []byte
		promptEOL := false
		emit := func(line string) bool {
			select {
			case lines <- line:
				return true
			case <-s.done:
				return false
			}
		}
		for {
			b, err := r.ReadByte()
			if err != nil {
				return
			}
			if promptEOL {
				if b == '\r' {
					continue // prompt's CR; the LF is still to come
				}
				promptEOL = false
				if b == '\n' {
					continue // prompt's LF: not an empty line
				}
				// Any other byte is real traffic: fall
				// through and process it normally.
			}
			if b == '\n' {
				line := strings.TrimSuffix(string(partial), "\r")
				partial = partial[:0]
				if !emit(line) {
					return
				}
				continue
			}
			partial = append(partial, b)
			if string(partial) == "ENTER PASSWORD:" {
				partial = partial[:0]
				promptEOL = true
				if !emit("ENTER PASSWORD:") {
					return
				}
			}
		}
	}()
	if ok, failMsg := o.mgmtHandshake(s, lines); !ok {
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
		o.stopDaemonOnce(s)
		closeOnce(s)
		o.finishSessionFiles(s)
		o.setState(s, "failed", failMsg)
		return
	}
	_ = s.send("state on")
	_ = s.send("bytecount 1")
	_ = s.send("hold release")
	o.setState(s, "connecting", "")
	for line := range lines {
		o.onLine(s, line)
	}
	// The channel closing means the daemon exited or was
	// stopped; reconcile with the process record.
	if ps := o.mgr.state(s.procName); !ps.Running {
		o.setState(s, "exited", s.snapshot().Message)
	}
	// S-5 teardown order, as everywhere: the daemon is
	// stopped FIRST (a channel that closed spuriously must
	// not leave a live daemon behind either), the tailer
	// drains, and only then are the files deleted.
	o.stopDaemonOnce(s)
	closeOnce(s)
	o.finishSessionFiles(s)
}

// mgmtPromptGrace bounds the wait for a password prompt
// AFTER async greeting lines have already arrived (CI fix
// round 3, 2048): a password daemon flushes its greeting
// and its "ENTER PASSWORD:" prompt together, so a prompt
// that has not followed promptly is not coming at all —
// the daemon has no password prompt. The grace only ever
// runs after a greeting line was received; a channel that
// says NOTHING is bounded by greetTimeout alone, as
// before.
const mgmtPromptGrace = 500 * time.Millisecond

// mgmtHandshake answers the management channel's password
// prompt (M-2). The captured truth (CI fix round 4, 2048 —
// wire capture of the real OpenVPN 2.6.19 daemon, spawned
// exactly as the service spawns it, overriding every
// earlier assumption including round 3's): with a password
// file configured, on connect the daemon sends the prompt
// FIRST, ALONE and UNTERMINATED — exactly
// "ENTER PASSWORD:", 15 bytes, no trailing CRLF and
// NOTHING before it; there is NO >INFO line before the
// prompt. The attach pump emits that prompt as a line the
// moment its partial buffer equals it (see attach). The
// daemon accepts no command until the password arrives on
// its own line. After the CORRECT password it answers
// "SUCCESS: password is correct" FIRST, and only then do
// ">INFO:OpenVPN Management Interface Version 5 -- type
// 'help' for more info" and ">HOLD:Waiting for hold
// release:0" arrive — AFTER the SUCCESS, as ordinary
// async lines for the notification loop. After a WRONG
// password there is no FAILURE line: the daemon simply
// re-sends "ENTER PASSWORD:" (a re-prompt), which the
// verdict phase's default branch already surfaces as the
// refusal ("the management channel refused the session
// password"), exactly as any other non-async,
// non-SUCCESS verdict line is surfaced.
//
// The handshake READS LINES UNTIL each protocol landmark:
// >-prefixed lines are handed to onLine and the wait
// continues, in both the greeting phase (until
// "ENTER PASSWORD:") and the verdict phase (until
// "SUCCESS:").
//
// lines is fed by the connection's ONE buffered reader,
// created in attach and shared with the notification loop
// after the handshake: the handshake must never create a
// reader of its own, because greeting bytes a discarded
// reader had already pulled from the socket would be
// lost. The waits are bounded by TIMERS selecting on the
// line channel, never by a read deadline on the socket:
// a reader whose read has timed out never reads again,
// so a deadline-based wait would poison the reader the
// notification loop still needs. ONE timer bounds the
// whole greeting + password exchange (greetTimeout).
//
// One back-compat shape survives, deliberately: a daemon
// with NO password prompt (the pre-M-2 shape, pinned by
// TestOvpnSessionViaManagement) sends its >INFO greeting
// and then simply awaits commands. When async greeting
// lines have arrived but no prompt follows within
// mgmtPromptGrace, there is no prompt coming: the
// greeting lines go to onLine and the handshake is done.
// A greeting of any other non-async shape is likewise
// handed to onLine and the handshake is done, as before.
// On failure the handshake returns the reason and the
// CALLER tears the session down.
func (o *ovpnManager) mgmtHandshake(s *ovpnSession, lines <-chan string) (bool, string) {
	if s.mgmtPw == "" {
		return true, ""
	}
	timeout := o.greetTimeout
	if timeout <= 0 {
		timeout = 15 * time.Second
	}
	// ONE timer bounds the whole greeting + password
	// exchange (greetTimeout's established role).
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	// Greeting phase: read until the password prompt,
	// tolerating the >INFO line (and any other async
	// notification) the real daemon sends before it.
	greeted := false
greeting:
	for {
		var grace <-chan time.Time
		var graceTimer *time.Timer
		if greeted {
			graceTimer = time.NewTimer(mgmtPromptGrace)
			grace = graceTimer.C
		}
		select {
		case <-timer.C:
			if graceTimer != nil {
				graceTimer.Stop()
			}
			return false, "the management channel did not greet in time"
		case <-grace:
			// Greeting lines arrived but no password
			// prompt followed in the same flush: this
			// daemon has no prompt (see the doc comment).
			return true, ""
		case line, ok := <-lines:
			if graceTimer != nil {
				graceTimer.Stop()
			}
			if !ok {
				return false, "the management channel closed before its greeting"
			}
			switch {
			case strings.HasPrefix(line, "ENTER PASSWORD:"):
				break greeting
			case strings.HasPrefix(line, ">"):
				o.onLine(s, line)
				greeted = true
			default:
				o.onLine(s, line)
				return true, ""
			}
		}
	}
	if err := s.send(s.mgmtPw); err != nil {
		// SCAN 2048 F-4: EVERY mgmtHandshake failure string
		// must carry the "the management channel" prefix —
		// the CI openvpn leg treats a non-prefixed terminal
		// message as a daemon-stated error (attach proven),
		// and this path is a channel failure: the password
		// was never delivered, so the hold was never
		// released. Locked by
		// TestScan2048OvpnHandshakeSendFailureCarriesChannelPrefix.
		return false, "the management channel password prompt could not be answered"
	}
	// Verdict phase: read until the SUCCESS line,
	// tolerating async notifications interleaved before
	// it; anything else (FAILURE:, a refusal line) is the
	// daemon refusing the session password, and the
	// exchange timer expiring mid-verdict is the channel
	// dying during the handshake, as before.
	for {
		select {
		case <-timer.C:
			return false, "the management channel closed during its password handshake"
		case resp, ok := <-lines:
			if !ok {
				return false, "the management channel closed during its password handshake"
			}
			switch {
			case strings.HasPrefix(resp, "SUCCESS:"):
				return true, ""
			case strings.HasPrefix(resp, ">"):
				o.onLine(s, resp)
			default:
				return false, "the management channel refused the session password"
			}
		}
	}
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
	// BUILD 2048: stop is idempotent. The 2046 session log
	// showed duplicate proc.stop / proc.stopped pairs —
	// every repeat ovpn.stop re-sent SIGTERM and re-ran the
	// manager stop. The first caller runs the sequence;
	// every repeat (including racing callers) is a no-op
	// that returns the current snapshot.
	first := false
	s.stopOnce.Do(func() { first = true })
	if !first {
		return s.snapshot(), nil
	}
	_ = s.send("signal SIGTERM")
	// S-5: the daemon stops FIRST — while it still lives it
	// can write final log lines the tailer has not drained
	// yet. Then the channel closes (ending attach), done
	// closes (triggering the tailer's final drain), and
	// only after that drain are the files deleted. The old
	// order deleted the log file before the daemon was even
	// asked to stop.
	o.stopDaemonOnce(s)
	if s.conn != nil {
		s.conn.Close()
	}
	closeOnce(s)
	o.finishSessionFiles(s)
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
