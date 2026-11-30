package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

// The Lantern driver: the service supervises the radiance
// daemon (full-VPN build — radiance owns its own TUN) and is
// the ONLY caller of the daemon's named-pipe API. Two guards,
// both implemented here:
//
//  1. An endpoint allowlist: the shell can reach exactly the
//     six calls the engine page needs — nothing else the
//     daemon exposes is reachable through this service.
//  2. Pipe-server authentication before the first call of a
//     daemon run: the process answering on the daemon's pipe
//     must be the very lanternd this service started (PID
//     match) running the very image we launched (path match).
//     A stranger process squatting on the pipe name is
//     refused, plainly.
//
// The daemon's API itself is radiance's upstream contract:
// unencrypted HTTP/2 only (h2c — ipc/server.go's Protocols
// sets nothing else) over the named pipe. The client below
// must mirror radiance's own client (ipc/client.go) or the
// daemon closes every call without answering (EOF).

var lanternAllowlist = map[string]bool{
	"GET /vpn/status":       true,
	"POST /vpn/connect":     true,
	"POST /vpn/disconnect":  true,
	"GET /server/selected":  true,
	"POST /server/selected": true,
	"GET /servers":          true,
}

// radiancePipePath is where the daemon listens — hard-coded
// in radiance's own ipc package (ipc/conn_windows.go), not
// configurable. The pipe NAME being upstream's is exactly why
// the PID + image authentication above is load-bearing: any
// process could squat the name; only ours may answer.
var radiancePipePath = `\\.\pipe\Lantern\lantern`

const lanternProcName = "lanternd"

type lanternStartParams struct {
	Exe     string            `json:"exe"`
	Args    []string          `json:"args,omitempty"`
	Env     map[string]string `json:"env,omitempty"`
	WorkDir string            `json:"workDir,omitempty"`
}

type lanternCallParams struct {
	Method string          `json:"method"`
	Path   string          `json:"path"`
	Body   json.RawMessage `json:"body,omitempty"`
}

type lanternCallResult struct {
	Status int             `json:"status"`
	Body   json.RawMessage `json:"body,omitempty"`
}

type lanternManager struct {
	mgr          *manager
	mu           sync.Mutex
	client       *http.Client
	authedPID    int
	exePath      string
	authenticate func(pid int, exePath string) error
	dial         func(ctx context.Context) (net.Conn, error)
	waitPipe     func() error
}

func newLanternManager(mgr *manager) *lanternManager {
	l := &lanternManager{
		mgr:          mgr,
		authenticate: authenticateRadiancePipe,
		dial:         dialRadiancePipe,
	}
	// Adversarial fix (2047 review H1): the wait budget is
	// 15 s, not 45. The 2047 arithmetic (15 + the call's own
	// timeout inside the shell's 90 s) was superseded by
	// BUILD 2049: /vpn/connect's service ctx is now 300 s by
	// design (see call() — resolution lives in the shell's
	// 240 s status poller, not in any single call), and this
	// readiness wait runs BEFORE that ctx starts, so 15 s
	// stays: it bounds only the pipe-appearance wait, and a
	// daemon still initialising past it fails THIS call
	// honestly; the next call re-enters the wait (the client
	// is only cached after a successful auth).
	l.waitPipe = func() error { return l.waitForPipe(15 * time.Second) }
	return l
}

// waitForPipe polls until the daemon's pipe exists and a dial
// at the client's impersonation level succeeds, or the
// deadline passes (BUILD 2047). The daemon creates its pipe
// only after its first-run directory security, diagnostics
// and owner setup complete; on the owner's PC the one call
// that mattered was fired ~1 s after spawn, met "pipe not
// found", and was never retried while the daemon ran on
// healthily for 72 s. Readiness is now waited for, here, in
// the only caller the daemon has — the shape the proven
// integrations rely on (their daemon is up long before the
// first call; ours must close that gap itself).
func (l *lanternManager) waitForPipe(deadline time.Duration) error {
	until := time.Now().Add(deadline)
	var lastErr error
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		conn, err := l.dial(ctx)
		cancel()
		if err == nil {
			_ = conn.Close()
			return nil
		}
		lastErr = err
		if !l.mgr.state(lanternProcName).Running {
			return fmt.Errorf("the Lantern daemon exited before its pipe appeared")
		}
		if time.Now().After(until) {
			return fmt.Errorf("the Lantern pipe did not appear within %s: %v", deadline, lastErr)
		}
		time.Sleep(250 * time.Millisecond)
	}
}

// errLanternPipeBusy marks the transient ERROR_PIPE_BUSY the
// platform pipe opener returns while the daemon's pipe instance
// is momentarily occupied — radiance's winio listener recycles
// a single instance at a time, so a client that connects right
// after another connection closed (our own readiness probe, or
// a prior call draining) can land in the recycle window. It is
// a wait-and-retry condition, never a verdict on the daemon.
var errLanternPipeBusy = errors.New("all pipe instances are busy")

// retryOnPipeBusy runs open until it succeeds, fails with a
// non-busy error, or the budget expires — sleeping briefly
// between busy answers. CI run 46280481485's Lantern leg failed
// on exactly this: waitForPipe's probe connection closed, the
// one-shot authenticate CreateFile landed in the recycle
// window, and every poll of the leg repeated the same race for
// 25 s (the previous run won it). The budget stays small
// (callers pass 4 s) so the H1 arithmetic — 15 s pipe wait +
// auth + the call's own timeout inside the shell's 90 s —
// still holds.
func retryOnPipeBusy(open func() error, budget time.Duration) error {
	until := time.Now().Add(budget)
	for {
		err := open()
		if err == nil || !errors.Is(err, errLanternPipeBusy) {
			return err
		}
		if time.Now().After(until) {
			return err
		}
		time.Sleep(150 * time.Millisecond)
	}
}

// prepareLanternDataDirFn is the start path's seam onto
// prepareLanternDataDir (lantern_dir_windows.go; a no-op on
// other platforms). It is a package var only so the 2048
// regression lock can prove the prepare runs before the spawn
// and that its failure fails the start; production code never
// reassigns it.
var prepareLanternDataDirFn = prepareLanternDataDir

// lanternDataPathFromArgs extracts the daemon's --data-path
// value from a start's args, in both "--data-path X" and
// "--data-path=X" forms. "" means the arg is absent (or has
// no value): the shell's real start always carries it.
func lanternDataPathFromArgs(args []string) string {
	for i, a := range args {
		if a == "--data-path" {
			if i+1 < len(args) {
				return args[i+1]
			}
			return ""
		}
		if v, ok := strings.CutPrefix(a, "--data-path="); ok {
			return v
		}
	}
	return ""
}

const (
	lanternLocalSystemSID    = "S-1-5-18"     // SYSTEM
	lanternAdministratorsSID = "S-1-5-32-544" // BUILTIN\Administrators
)

// lanternPrincipals mirrors radiance dirsecurity's principals
// (protect_windows.go): who a restricted object is owned by
// and granted to, besides Administrators, and the user the
// process runs as. The daemon is spawned by this service, so
// the principal is the SERVICE PROCESS's own token user —
// LocalSystem in production, the runner admin in CI console
// mode. The original 2048 shape hardcoded the SYSTEM class
// and CreateDirectory with owner=SYSTEM failed for any other
// principal ("This security ID may not be assigned as the
// owner of this object", CI run 46323055201).
type lanternPrincipals struct {
	owner, grantee, user string
}

// lanternPrincipalsFor is dirsecurity's currentPrincipals()
// selection, verbatim: SYSTEM access for SYSTEM itself,
// Administrators ownership with a SYSTEM grant for an
// elevated administrator, and the user itself otherwise.
func lanternPrincipalsFor(user string, elevatedAdmin bool) lanternPrincipals {
	switch {
	case user == lanternLocalSystemSID:
		return lanternPrincipals{owner: lanternLocalSystemSID, grantee: lanternLocalSystemSID, user: user}
	case elevatedAdmin:
		return lanternPrincipals{owner: lanternAdministratorsSID, grantee: lanternLocalSystemSID, user: user}
	default:
		return lanternPrincipals{owner: user, grantee: user, user: user}
	}
}

// trusts mirrors dirsecurity's trusts(): the running user
// itself, SYSTEM, and Administrators — in every class.
func (p lanternPrincipals) trusts(sid string) bool {
	return sid == p.user || sid == lanternLocalSystemSID || sid == lanternAdministratorsSID
}

// directorySecurity mirrors dirsecurity's
// directorySecurity(): the owner, a protected DACL granting
// full access to the grantee and to Administrators only.
// Mounted verbatim, not reinvented. For the SYSTEM class it
// reproduces the pre-fix-round hardcoded SDDL byte for byte,
// so production (LocalSystem) behaviour is unchanged.
func (p lanternPrincipals) directorySecurity() string {
	return fmt.Sprintf(`O:%sD:P(A;OICI;FA;;;%s)(A;OICI;FA;;;BA)`, p.owner, p.grantee)
}

// lanternProgramDataRoot is the %ProgramData% root the
// daemon's data dir must live under — the environment value
// the service itself runs with, defaulting to the platform
// constant (the same fallback warp.go/wg.go use).
func lanternProgramDataRoot() string {
	if dir := os.Getenv("ProgramData"); dir != "" {
		return dir
	}
	return `C:\ProgramData`
}

// validateLanternDataPath confines a renderer-supplied
// --data-path to the expected Lantern location (adversarial
// fix round, 2048 review A-2, CRITICAL): the canonical path
// must be EXACTLY <ProgramData>\Lantern — the focused
// re-review tightened the original strictly-under-ProgramData
// rule to a leaf pin, because "anywhere under ProgramData"
// still let the SYSTEM prepare create/seize/re-ACL another
// application's directory there. The comparison runs on
// canonical forms (paths.go: separators normalised,
// "." / ".." resolved lexically, case folded), so a
// traversal like %ProgramData%\..\Users\evil is judged by
// where it LANDS, not by its prefix, and case variants of
// the leaf itself still pass. The shipped shell always
// passes %ProgramData%\Lantern, which passes unchanged.
func validateLanternDataPath(p string) error {
	root := canonicalPath(lanternProgramDataRoot())
	clean := canonicalPath(p)
	if clean != root+"/lantern" {
		return fmt.Errorf("the Lantern data path %q is not %s\\Lantern — refused", p, lanternProgramDataRoot())
	}
	return nil
}

func (l *lanternManager) start(p lanternStartParams) (procState, error) {
	// BUILD 2048: the service — the daemon's own principal —
	// prepares the daemon's data dir BEFORE spawning. A dir the shell
	// created in the user's context is owned by the user's
	// SID, and radiance's dirsecurity refuses it: lanternd
	// exited code 1 instantly on the owner's PC while the
	// service's MkdirAll was a no-op over the existing dir.
	// A prepare failure fails the start with the reason; the
	// daemon is never spawned against an unprepared dir.
	if dataPath := lanternDataPathFromArgs(p.Args); dataPath != "" {
		// A-2: the path is renderer-supplied and prepare
		// runs as SYSTEM — confine it to %ProgramData%
		// BEFORE prepare touches it.
		if err := validateLanternDataPath(dataPath); err != nil {
			return procState{}, err
		}
		if err := prepareLanternDataDirFn(dataPath); err != nil {
			return procState{}, fmt.Errorf("prepare the Lantern data directory: %w", err)
		}
	}
	// _LANTERND_CHILD=1 makes `lanternd run` BE the daemon in
	// this process (no self-babysitter respawn): the service
	// owns the lifecycle, and the daemon exits when its stdin
	// closes — which is the manager's polite-stop path.
	env := map[string]string{"_LANTERND_CHILD": "1"}
	for k, v := range p.Env {
		env[k] = v
	}
	st, err := l.mgr.start(procSpec{
		Name: lanternProcName, Exe: p.Exe, Args: p.Args,
		Env: env, WorkDir: p.WorkDir, Stdin: true,
	})
	if err != nil {
		return procState{}, err
	}
	l.mu.Lock()
	l.authedPID = 0
	l.client = nil
	l.exePath = p.Exe
	l.mu.Unlock()
	return st, nil
}

func (l *lanternManager) stop() (procState, error) {
	l.mu.Lock()
	l.authedPID = 0
	l.client = nil
	l.mu.Unlock()
	return l.mgr.stop(lanternProcName)
}

func (l *lanternManager) state() procState { return l.mgr.state(lanternProcName) }

// httpClient returns the shared pipe client, building it
// after authenticating the pipe server for this daemon run.
func (l *lanternManager) httpClient() (*http.Client, error) {
	// Adversarial fix (2047 review H1): the readiness wait
	// must NOT hold l.mu — lantern.stop/state take the same
	// mutex, and a multi-second wait under it starved a stop
	// past the shell's call timeout. Snapshot under the lock,
	// wait unlocked, then re-check under the lock (another
	// goroutine may have built the client meanwhile).
	l.mu.Lock()
	st := l.mgr.state(lanternProcName)
	if !st.Running {
		l.mu.Unlock()
		return nil, fmt.Errorf("the Lantern daemon is not running")
	}
	if l.client != nil && l.authedPID == st.PID {
		client := l.client
		l.mu.Unlock()
		return client, nil
	}
	exePath := l.exePath
	waitPipe := l.waitPipe
	l.mu.Unlock()

	// Readiness before authentication (BUILD 2047): the
	// authenticate step opens the pipe, so it must not be the
	// first thing to discover the pipe does not exist yet.
	if waitPipe != nil {
		waitStart := time.Now()
		if err := waitPipe(); err != nil {
			log.Printf("ember-service: lantern pipe readiness FAILED after %s: %v", time.Since(waitStart).Round(time.Millisecond), err)
			return nil, err
		}
		if waited := time.Since(waitStart); waited > 300*time.Millisecond {
			log.Printf("ember-service: lantern pipe ready after %s", waited.Round(time.Millisecond))
		}
	}

	l.mu.Lock()
	defer l.mu.Unlock()
	st = l.mgr.state(lanternProcName)
	if !st.Running {
		return nil, fmt.Errorf("the Lantern daemon is not running")
	}
	if l.client != nil && l.authedPID == st.PID {
		return l.client, nil
	}
	if err := l.authenticate(st.PID, exePath); err != nil {
		return nil, err
	}
	dial := l.dial
	var protocols http.Protocols
	protocols.SetUnencryptedHTTP2(true)
	l.client = &http.Client{
		Transport: &http.Transport{
			DisableKeepAlives: true,
			ForceAttemptHTTP2: true,
			Protocols:         &protocols,
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				return dial(ctx)
			},
		},
	}
	l.authedPID = st.PID
	return l.client, nil
}

// call proxies one allow-listed request to the daemon and
// returns its status + JSON body verbatim.
func (l *lanternManager) call(p lanternCallParams) (*lanternCallResult, error) {
	if !lanternAllowlist[p.Method+" "+p.Path] {
		return nil, fmt.Errorf("%s %s is not an allowed Lantern call", p.Method, p.Path)
	}
	client, err := l.httpClient()
	if err != nil {
		return nil, err
	}
	timeout := 20 * time.Second
	if p.Path == "/vpn/connect" {
		// BUILD 2049 (delta study delta2049-lantern.md D-4,
		// must-verify settled against the vendored radiance
		// source): cancelling this context CAN abort the
		// daemon's in-flight connect. LocalBackend.ConnectVPN
		// (tools/radiance-src/backend/radiance.go:1947) runs
		// its pre-bring-up waits — awaitConnectable,
		// checkConnectSelection — under a context derived
		// from the REQUEST context, and a disconnect (or a
		// client that goes away) cancels exactly those waits;
		// only once VPNClient.Connect (vpn/vpn.go:250) starts
		// the sing-box bring-up does it detach via
		// context.WithoutCancel. So the pre-2049 70 s budget
		// could kill a slow-but-healthy connect outright (wait
		// phase), or abandon its waiter and report failure
		// while the daemon finished connecting alone
		// (bring-up phase). The shell now resolves Lantern
		// state by polling GET /vpn/status under a 240 s
		// budget (MLMVPN's proven 4-minute patience class);
		// this budget must EXCEED that poll budget so the
		// service can never cancel a connect the shell is
		// still truthfully polling: 300 s = 240 s + headroom.
		// Concurrent dispatch (server.go, D-5) means this
		// long call no longer wedges any other verb.
		timeout = 300 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	var body io.Reader
	if len(p.Body) > 0 {
		body = bytes.NewReader(p.Body)
	}
	req, err := http.NewRequestWithContext(ctx, p.Method, "http://pipe"+p.Path, body)
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("the Lantern daemon did not answer: %w", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	out := &lanternCallResult{Status: resp.StatusCode}
	if len(raw) > 0 {
		out.Body = json.RawMessage(raw)
	}
	return out, nil
}
