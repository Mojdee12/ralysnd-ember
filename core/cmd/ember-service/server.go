package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	"github.com/armanlife/firefox-vpn-client/core/internal/version"
)

// The server: accepts pipe connections, speaks the JSON-lines
// protocol, and forwards the managers' events to every client.
// One connection per client; requests on a connection are
// handled in order, events interleave freely.

type server struct {
	mgr       *manager
	tun       *tunManager
	ovpn      *ovpnManager
	warp      *warpManager
	lantern   *lanternManager
	wg        *wgManager
	ur        *urManager
	roots     *rootSet
	events    *broadcaster
	startedAt time.Time
	// dispatchHook, when non-nil, runs at the top of dispatch.
	// It is a test seam only (the panic-guard regression test
	// installs a panicking hook); production code never sets it.
	dispatchHook func(method string)
}

func newServer(roots *rootSet) *server {
	events := newBroadcaster()
	mgr := newManager(execLauncher{}, events, roots)
	return &server{
		mgr:       mgr,
		tun:       newTunManager(mgr, events),
		ovpn:      newOvpnManager(mgr, events),
		warp:      newWarpManager(),
		lantern:   newLanternManager(mgr),
		wg:        newWGManager(roots),
		ur:        newURManager(),
		roots:     roots,
		events:    events,
		startedAt: time.Now(),
	}
}

func (s *server) shutdown() {
	s.ur.close()
	_, _ = s.tun.stop()
	s.mgr.stopAll()
}

// logRecoveredPanic records a recovered panic in service.log
// in the 2048 format — the panic value AND its stack. Before
// 2048 a service panic could die undocumented (and dispatch's
// own line carried no stack), so a silent death had no reason
// anyone could read back.
func logRecoveredPanic(r interface{}) {
	log.Printf("ember-service: PANIC recovered: %v\n%s", r, debug.Stack())
}

// callGuarded runs fn and recovers any panic, logging it via
// logRecoveredPanic and returning the panic value (nil when fn
// completed). It is the testable core of the guards on serve,
// handle and the event writer below.
func callGuarded(fn func()) (recovered interface{}) {
	defer func() {
		if r := recover(); r != nil {
			logRecoveredPanic(r)
			recovered = r
		}
	}()
	fn()
	return nil
}

func (s *server) serve(ln net.Listener) (err error) {
	// A panic in the accept loop itself is logged with its
	// reason before the service exits (BUILD 2048, scope 6):
	// serve is the one loop whose death is the service's.
	defer func() {
		if r := recover(); r != nil {
			logRecoveredPanic(r)
			err = fmt.Errorf("the serve loop panicked: %v", r)
		}
	}()
	for {
		conn, err := ln.Accept()
		if err != nil {
			return err
		}
		go s.handle(conn)
	}
}

// pumpEvents forwards subscription events to write until
// the subscription closes. The panic guard is PER EVENT
// (adversarial fix round, 2048 review S-7): the old shape
// wrapped the WHOLE loop in one callGuarded, so a single
// panicking write ended event flow for the connection
// forever while its requests kept answering — a silently
// half-dead client. Now a panicking write logs its PANIC
// line and the loop continues with the next event.
func pumpEvents(sub chan event, write func(event)) {
	for ev := range sub {
		ev := ev
		_ = callGuarded(func() { write(ev) })
	}
}

func (s *server) handle(conn net.Conn) {
	// Per-connection guard (BUILD 2048): dispatch already
	// recovers its own panics, but the scan loop and the event
	// writer around it were unguarded — a panic there killed
	// the whole SYSTEM service with nothing in service.log.
	// Now it closes only this connection, with the reason on
	// record first.
	defer func() {
		if r := recover(); r != nil {
			logRecoveredPanic(r)
		}
	}()
	defer conn.Close()
	sub := s.events.subscribe()
	defer s.events.unsubscribe(sub)

	var wmu sync.Mutex
	write := func(v interface{}) {
		b, err := encodeLine(v)
		if err != nil {
			return
		}
		wmu.Lock()
		_, _ = conn.Write(b)
		wmu.Unlock()
	}
	go pumpEvents(sub, func(ev event) { write(ev) })

	sc := bufio.NewScanner(conn)
	sc.Buffer(make([]byte, 4096), 1<<20)
	for sc.Scan() {
		var req request
		if err := json.Unmarshal(sc.Bytes(), &req); err != nil {
			write(response{V: protocolVersion, OK: false, Error: "bad request frame"})
			continue
		}
		write(s.dispatch(req))
	}
}

// dispatch runs one request. A panicking handler must never
// take the SYSTEM service — and every engine it owns — down
// with it (2041 audit A3): the panic is recovered here and
// returned as an ordinary error frame, and the connection
// stays up for the next request.
func (s *server) dispatch(req request) (resp response) {
	defer func() {
		if r := recover(); r != nil {
			logRecoveredPanic(r)
			resp = failResp(req.ID, fmt.Sprintf("internal error: %v", r))
		}
	}()
	return s.dispatchChecked(req)
}

func (s *server) dispatchChecked(req request) response {
	if s.dispatchHook != nil {
		s.dispatchHook(req.Method)
	}
	if req.V != protocolVersion {
		return failResp(req.ID, "unsupported protocol version")
	}
	var err error
	var result interface{}
	switch req.Method {
	case "hello":
		var p struct {
			AppRoot string `json:"appRoot,omitempty"`
		}
		err = paramsInto(req.Params, &p)
		if err == nil && p.AppRoot != "" && !s.roots.has(p.AppRoot) {
			// Roots are install-bound ONLY (2041 audit B-S1):
			// the handshake is accepted, but a root the
			// installer never recorded is ignored — never
			// registered. Registering it here would let any
			// pipe client point this SYSTEM service at a
			// folder it controls. The reply shape is
			// unchanged, so the shell's hello is unaffected.
			log.Printf("ember-service: hello from unrecorded app root %q ignored (roots are install-bound)", p.AppRoot)
		}
		if err == nil {
			result = map[string]interface{}{
				"name":        "ralysnd-ember-service",
				"version":     version.Current,
				"protocol":    protocolVersion,
				"startedAtMs": s.startedAt.UnixMilli(),
				"procs":       s.mgr.states(),
				"tun":         s.tun.state(),
			}
		}
	case "service.status":
		result = map[string]interface{}{
			"procs": s.mgr.states(),
			"tun":   s.tun.state(),
			"ovpn":  s.ovpn.states(),
		}
	case "proc.start":
		var p procSpec
		if err = paramsInto(req.Params, &p); err == nil {
			result, err = s.mgr.start(p)
		}
	case "proc.stop":
		var p struct {
			Name string `json:"name"`
		}
		if err = paramsInto(req.Params, &p); err == nil {
			result, err = s.mgr.stop(p.Name)
		}
	case "proc.state":
		var p struct {
			Name string `json:"name"`
		}
		if err = paramsInto(req.Params, &p); err == nil {
			result = s.mgr.state(p.Name)
		}
	case "proc.write":
		var p struct {
			Name string `json:"name"`
			Line string `json:"line"`
		}
		if err = paramsInto(req.Params, &p); err == nil {
			err = s.mgr.write(p.Name, p.Line)
			result = map[string]interface{}{"written": err == nil}
		}
	case "proc.close-stdin":
		// Completes the config-fed flow: proc.start with
		// stdin:true, proc.write lines, then this — the EOF
		// a core like Xray waits for before serving.
		var p struct {
			Name string `json:"name"`
		}
		if err = paramsInto(req.Params, &p); err == nil {
			err = s.mgr.closeStdin(p.Name)
			result = map[string]interface{}{"closed": err == nil}
		}
	case "tun.start":
		var p tunStartParams
		if err = paramsInto(req.Params, &p); err == nil {
			result, err = s.tun.start(p)
		}
	case "tun.stop":
		result, err = s.tun.stop()
	case "tun.state":
		result = s.tun.state()
	case "ovpn.start":
		var p ovpnStartParams
		if err = paramsInto(req.Params, &p); err == nil {
			result, err = s.ovpn.start(p)
		}
	case "ovpn.stop":
		var p struct {
			Name string `json:"name"`
		}
		if err = paramsInto(req.Params, &p); err == nil {
			result, err = s.ovpn.stop(p.Name)
		}
	case "ovpn.state":
		var p struct {
			Name string `json:"name"`
		}
		if err = paramsInto(req.Params, &p); err == nil {
			result = s.ovpn.state(p.Name)
		}
	case "ovpn.auth":
		var p struct {
			Name     string `json:"name"`
			Username string `json:"username"`
			Password string `json:"password"`
		}
		if err = paramsInto(req.Params, &p); err == nil {
			err = s.ovpn.auth(p.Name, p.Username, p.Password)
			result = map[string]interface{}{"sent": err == nil}
		}
	case "shell.log":
		// BUILD 2047 (LML study §8.6): the shell records its
		// own connect-entry trace (page, profile presence,
		// first service method, failure point) into the same
		// service.log the owner sends us. Through 2046 a
		// shell-side death (WARP, OpenVPN) left NO trace
		// anywhere, indistinguishable from "never attempted".
		var p struct {
			Line string `json:"line"`
		}
		if err = paramsInto(req.Params, &p); err == nil {
			// One physical line, always (adversarial fix,
			// 2047 review): the line carries shell-side text
			// that can include an imported profile's name —
			// embedded CR/LF would forge additional log
			// lines, including fake "… OK" evidence lines.
			line := strings.Map(func(r rune) rune {
				if r == '\r' || r == '\n' {
					return ' '
				}
				return r
			}, strings.TrimSpace(p.Line))
			if len(line) > 500 {
				line = line[:500]
			}
			log.Printf("ember-service: shell: %s", line)
			result = map[string]interface{}{"logged": true}
		}
	case "warp.register":
		var p struct {
			Force bool `json:"force,omitempty"`
		}
		_ = paramsInto(req.Params, &p)
		result, err = s.warp.register(p.Force)
	case "warp.profile":
		result, err = s.warp.stored()
	case "lantern.start":
		var p lanternStartParams
		if err = paramsInto(req.Params, &p); err == nil {
			result, err = s.lantern.start(p)
		}
	case "lantern.stop":
		result, err = s.lantern.stop()
	case "lantern.state":
		result = s.lantern.state()
	case "lantern.call":
		var p lanternCallParams
		if err = paramsInto(req.Params, &p); err == nil {
			result, err = s.lantern.call(p)
		}
	case "wg.start":
		var p wgStartParams
		if err = paramsInto(req.Params, &p); err == nil {
			result, err = s.wg.start(p)
		}
	case "wg.stop":
		var p struct {
			Name string `json:"name"`
		}
		if err = paramsInto(req.Params, &p); err == nil {
			result, err = s.wg.stop(p.Name)
		}
	case "wg.state":
		var p struct {
			Name string `json:"name"`
		}
		if err = paramsInto(req.Params, &p); err == nil {
			result = s.wg.state(p.Name)
		}
	case "ur.status":
		result = s.ur.status()
	case "ur.connect":
		var p urConnectParams
		if err = paramsInto(req.Params, &p); err == nil {
			result, err = s.ur.connect(p)
		}
	case "ur.disconnect":
		result, err = s.ur.disconnect()
	case "ur.countries":
		var p urCountriesParams
		if err = paramsInto(req.Params, &p); err == nil {
			result, err = s.ur.countries(p)
		}
	default:
		err = errors.New("unknown method " + req.Method)
	}
	if err != nil {
		// Every refused/failed call leaves a record (2044):
		// on the owner's PC the absence of exactly this line
		// is what made engine failures undiagnosable.
		log.Printf("ember-service: %s FAILED: %v", req.Method, err)
		return failResp(req.ID, err.Error())
	}
	// BUILD 2047: the driver methods whose success used to be
	// completely silent (warp.register / warp.profile /
	// wg.start / wg.stop / ovpn.start / ovpn.stop) also leave a
	// record. On the owner's PC, WARP and OpenVPN produced NO
	// service lines at all — neither failure nor success — so
	// it was impossible to tell "never attempted" from
	// "attempted and silently did nothing". Polling methods
	// (state/profile reads by other engines) stay quiet.
	switch req.Method {
	case "warp.register", "warp.profile", "wg.start", "wg.stop", "ovpn.start", "ovpn.stop":
		log.Printf("ember-service: %s OK", req.Method)
	}
	return response{V: protocolVersion, ID: req.ID, OK: true, Result: result}
}

func failResp(id int, msg string) response {
	return response{V: protocolVersion, ID: id, OK: false, Error: msg}
}
