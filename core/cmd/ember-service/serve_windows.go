//go:build windows

package main

import (
	"fmt"
	"log"
	"net"
	"os"
	"os/signal"
	"sync"
	"time"

	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
)

// listenPipe opens the service's named pipe. The security
// descriptor grants SYSTEM and Administrators full access and
// INTERACTIVE (S-1-5-4) read/write: whichever user is
// interactively logged on can CONNECT to the pipe, while
// non-interactive accounts (services, scheduled tasks, other
// sessions' leftovers) cannot.
//
// INTERACTIVE is only a pre-filter, NOT the security
// boundary (2042 adversarial review C2): on a multi-user PC
// every interactive account passes it. The boundary is the
// owner-SID binding in ownerBoundListener below — when the
// installer has recorded an owner SID in service.json, a
// connection is served only if the connecting client's own
// SID matches it. (App roots are likewise install-bound:
// server.go hello, audit B-S1.)
//
// This replaces the old shape (2041 audit B-S2), which bound
// the ACE once, at listen time, to whoever the console user
// happened to be then — locking the app out after a user
// switch — and fell back to BUILTIN\Users (every local
// account) when no console user resolved at boot.
func listenPipe() (net.Listener, error) {
	sddl := "D:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;GRGW;;;S-1-5-4)"
	ln, err := winio.ListenPipe(pipePath, &winio.PipeConfig{
		SecurityDescriptor: sddl,
		InputBufferSize:    64 * 1024,
		OutputBufferSize:   64 * 1024,
	})
	if err != nil {
		return nil, err
	}
	return ownerBoundListener{Listener: ln}, nil
}

// ownerBoundListener enforces the owner-SID binding (review
// C2, service half) on every accepted pipe connection. The
// recorded SID is read from service.json per connection, so
// an install that records it while the service is already
// running takes effect without a restart. No recorded SID
// (dev/console/portable runs) disables the check and every
// connection is allowed.
type ownerBoundListener struct {
	net.Listener
}

func (l ownerBoundListener) Accept() (net.Conn, error) {
	for {
		conn, err := l.Listener.Accept()
		if err != nil {
			return nil, err
		}
		admitted, reason := admitPipeClient(loadOwnerSID(), func() (string, error) {
			return pipeClientSID(conn)
		})
		if !admitted {
			// The reason lands in service.log (initServiceLog):
			// a refusal the owner can read back, not a silent
			// close (2043).
			logRefusal(reason)
			conn.Close()
			continue
		}
		return conn, nil
	}
}

// logRefusal throttles refusal logging (2043 adversarial M7):
// Accept is a serial loop and any interactive account can
// connect, so unthrottled per-connection logging would let a
// local nuisance flood service.log and stall accepts. At most
// one refusal is logged per 5s; the rest are counted and the
// count rides the next logged line.
var (
	refusalLogMu      sync.Mutex
	refusalLogLast    time.Time
	refusalLogDropped int
)

func logRefusal(reason string) {
	refusalLogMu.Lock()
	defer refusalLogMu.Unlock()
	now := time.Now()
	if now.Sub(refusalLogLast) < 5*time.Second {
		refusalLogDropped++
		return
	}
	if refusalLogDropped > 0 {
		reason += fmt.Sprintf(" (+%d similar refusals suppressed)", refusalLogDropped)
		refusalLogDropped = 0
	}
	refusalLogLast = now
	log.Printf("ember-service: refused pipe connection: %s", reason)
}

// pipeClientSID identifies the user on the other end of one
// pipe connection WITHOUT impersonation: the client's process
// id is read from the connection handle — valid from the
// moment the connection exists — then that process's token
// user SID. The handle comes from the winio connection's Fd.
//
// This replaces ImpersonateNamedPipeClient (2043 root-cause
// fix). Impersonation is only possible after the client has
// WRITTEN a first message to the pipe, so identifying at
// Accept time raced the client's first write: on the owner's
// loaded, AV-scanned PC the accept thread won that race on
// every verify retry and refused the legitimate owner's hello
// for the whole 20s window (the 2042 install failure), while
// an idle CI runner always lost it and passed. Process
// identity has no write-timing dependency, so the race class
// is deleted, not narrowed. The admission decision itself
// (owner SID or refuse) is unchanged.
func pipeClientSID(conn net.Conn) (string, error) {
	fder, ok := conn.(interface{ Fd() uintptr })
	if !ok {
		return "", fmt.Errorf("pipe connection does not expose a handle")
	}
	var pid uint32
	if err := windows.GetNamedPipeClientProcessId(windows.Handle(fder.Fd()), &pid); err != nil {
		return "", fmt.Errorf("read the pipe client process id: %w", err)
	}
	if pid == 0 {
		return "", fmt.Errorf("the pipe reported a client process id of 0")
	}
	proc, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return "", fmt.Errorf("open the pipe client process %d: %w", pid, err)
	}
	defer windows.CloseHandle(proc)
	var tok windows.Token
	if err := windows.OpenProcessToken(proc, windows.TOKEN_QUERY, &tok); err != nil {
		return "", fmt.Errorf("open the pipe client token: %w", err)
	}
	defer tok.Close()
	user, err := tok.GetTokenUser()
	if err != nil {
		return "", fmt.Errorf("read the pipe client token user: %w", err)
	}
	return user.User.Sid.String(), nil
}

func dialPipe(timeout time.Duration) (net.Conn, error) {
	return winio.DialPipe(pipePath, &timeout)
}

func runConsole() int {
	initServiceLog()
	roots := loadRoots()
	srv := newServer(roots)
	// The reap's candidate list is frozen before the listener
	// exists; the kills run after it is up (2043).
	stale := reapSnapshot(roots)
	ln, err := listenPipe()
	if err != nil {
		fmt.Fprintln(os.Stderr, "listen:", err)
		return 1
	}
	go reapKill(stale)
	fmt.Println("ember-service console on", pipePath)
	sig := make(chan os.Signal, 2)
	signal.Notify(sig, os.Interrupt)
	go func() {
		<-sig
		ln.Close()
		srv.shutdown()
		os.Exit(0)
	}()
	_ = srv.serve(ln)
	return 0
}

type svcHandler struct{ srv *server }

func (h *svcHandler) Execute(_ []string, r <-chan svc.ChangeRequest, s chan<- svc.Status) (bool, uint32) {
	s <- svc.Status{State: svc.StartPending}
	roots := loadRoots()
	// Freeze the reap candidates BEFORE the listener exists,
	// execute the kills after Running (2043): the snapshot can
	// never contain a process this service started itself, and
	// the kills stay off the SCM start path the installer's
	// verify waits on.
	stale := reapSnapshot(roots)
	ln, err := listenPipe()
	if err != nil {
		return false, 1
	}
	go h.srv.serve(ln)
	s <- svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown}
	go reapKill(stale)
	for {
		c := <-r
		switch c.Cmd {
		case svc.Interrogate:
			s <- c.CurrentStatus
		case svc.Stop, svc.Shutdown:
			s <- svc.Status{State: svc.StopPending}
			ln.Close()
			h.srv.shutdown()
			return false, 0
		}
	}
}

func runServiceMain() int {
	initServiceLog()
	isSvc, err := svc.IsWindowsService()
	if err != nil || !isSvc {
		// Launched by hand (or by the installer for a smoke
		// run): behave like console mode.
		return runConsole()
	}
	srv := newServer(loadRoots())
	if err := svc.Run(serviceName, &svcHandler{srv: srv}); err != nil {
		return 1
	}
	return 0
}
