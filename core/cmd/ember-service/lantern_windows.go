//go:build windows

package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"time"
	"unsafe"

	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
)

var (
	kernel32                  = windows.NewLazySystemDLL("kernel32.dll")
	procGetNamedPipeServerPID = kernel32.NewProc("GetNamedPipeServerProcessId")
)

// authenticateRadiancePipe verifies the process answering on
// the daemon's pipe: open the pipe, ask Windows for the server
// process id, require it to be the lanternd this service
// started, and require that process's image to be the exe we
// launched. Anything else is refused before a single call is
// proxied. The open retries transient pipe-busy answers
// (retryOnPipeBusy): the daemon's listener recycles its pipe
// instance after each connection, and a one-shot open landing
// in that window failed whole calls in CI (run 46280481485).
func authenticateRadiancePipe(pid int, exePath string) error {
	return retryOnPipeBusy(func() error {
		return tryAuthenticateRadiancePipe(pid, exePath)
	}, 4*time.Second)
}

func tryAuthenticateRadiancePipe(pid int, exePath string) error {
	path, err := windows.UTF16PtrFromString(radiancePipePath)
	if err != nil {
		return err
	}
	h, err := windows.CreateFile(path, windows.GENERIC_READ|windows.GENERIC_WRITE,
		0, nil, windows.OPEN_EXISTING, 0, 0)
	if err != nil {
		var errno windows.Errno
		if errors.As(err, &errno) && errno == windows.ERROR_PIPE_BUSY {
			return fmt.Errorf("open the Lantern pipe: %w", errLanternPipeBusy)
		}
		return fmt.Errorf("open the Lantern pipe: %w", err)
	}
	defer windows.CloseHandle(h)
	var serverPID uint32
	r, _, callErr := procGetNamedPipeServerPID.Call(uintptr(h), uintptr(unsafe.Pointer(&serverPID)))
	if r == 0 {
		return fmt.Errorf("identify the Lantern pipe server: %v", callErr)
	}
	if int(serverPID) != pid {
		return fmt.Errorf("the Lantern pipe is answered by an unexpected process (pid %d)", serverPID)
	}
	image := processImages()[serverPID]
	if image == "" || cleanPath(image) != cleanPath(exePath) {
		return fmt.Errorf("the Lantern pipe server is not the daemon this service started")
	}
	return nil
}

// radiancePipeClientAccess is the access mask radiance's own
// IPC client requests (ipc/conn_windows.go pipeClientAccess) —
// the exact rights the pipe's SDDL grants interactive users.
const radiancePipeClientAccess = 0x12019b

func dialRadiancePipe(ctx context.Context) (net.Conn, error) {
	// Mirror radiance's own client dial EXACTLY (ipc/
	// conn_windows.go): DialPipeAccessImpLevel at
	// PipeImpLevelIdentification. The plain DialPipeContext
	// this replaced dials at SECURITY_ANONYMOUS (go-winio's
	// default for every other DialPipe* helper), and at
	// Anonymous the daemon cannot identify the pipe client:
	// its winconn.Read fails the peer-token lookup after the
	// first read and CLOSES the connection with no response —
	// the deterministic "unexpected EOF" on every lantern.call
	// through 2044's CI matrix (fix round 3 had fixed the
	// HTTP/2 layer; this was the layer under it).
	return winio.DialPipeAccessImpLevel(ctx, radiancePipePath,
		radiancePipeClientAccess, winio.PipeImpLevelIdentification)
}
