//go:build ci

package main

import (
	"bufio"
	"crypto/ecdh"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// CI probe verbs (2044, Workstream A): the Windows CI legs that
// prove the TUN path and the engine matrix against the REAL
// service, from the CI-built package tree. They follow the
// delayprobe pattern — diagnostic verbs on the service binary,
// driven by scripts/build-windows.ps1, whose failures are
// build failures (throw = blocking).
//
//	ember-service socks5serve <port> [httpPort]
//	    A tiny local SOCKS5 endpoint (no-auth, CONNECT only)
//	    plus, when httpPort is given, a plain HTTP target
//	    answering "ember-ci-ok". Local endpoints only — the
//	    TUN leg forwards the system to this SOCKS server, and
//	    the matrix legs fetch the HTTP target THROUGH each
//	    engine's SOCKS port. No external network is involved.
//	ember-service tunprobe <bridgeExe> <socksPort>
//	    tun.start with the real bridge through the service's
//	    own pipe, poll tun.state: exit 0 = up proven (adapter
//	    counters readable; a fetch through the tunnel is
//	    attempted and reported), exit 3 = blocked WITH
//	    evidence (the state carries the bridge's exit code
//	    and its last ERROR/stderr line — never a fake "up"),
//	    exit 1 = the harness itself failed.
//	ember-service bridgeprobe <bridgeExe> <socksPort>
//	    The strongest alternative when Wintun cannot run:
//	    spawn the bridge directly with its stdin held open,
//	    capture its real stdout/stderr, and surface how far
//	    it got (hello / open / its real error + exit code).
//	ember-service matrixprobe <appRoot> <outFile>
//	    The engine matrix at service level: every engine exe
//	    in the package is started under the service with a
//	    minimal local config where one exists (xray and
//	    sing-box get a real SOCKS→local-HTTP proof); where a
//	    local proof is impossible the leg records spawn +
//	    state + exit code and names the blocker precisely.
//	    Writes a markdown matrix to outFile. Exit 0 only when
//	    the two fully-local proofs (xray, sing-box) pass and
//	    every engine produced a verdict.
//	    BUILD 2048 legs: lanternd-poison (the owner's PC
//	    precondition — the Lantern data dir pre-created owned
//	    by a non-admin SID — as a BLOCKING row), the warp
//	    register-once assertion across two connect cycles, and
//	    the openvpn leg driving the service's real ovpn.*
//	    driver instead of a bare --version spawn.

// ---------- tiny SOCKS5 + HTTP target ----------

func runSocksServe(args []string) int {
	if len(args) < 1 {
		fmt.Fprintln(os.Stderr, "usage: ember-service socks5serve <port> [httpPort]")
		return 2
	}
	port, err := strconv.Atoi(args[0])
	if err != nil || port <= 0 || port > 65535 {
		fmt.Fprintln(os.Stderr, "socks5serve: bad port")
		return 2
	}
	if len(args) > 1 {
		hp, err := strconv.Atoi(args[1])
		if err != nil || hp <= 0 || hp > 65535 {
			fmt.Fprintln(os.Stderr, "socks5serve: bad http port")
			return 2
		}
		hln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", hp))
		if err != nil {
			fmt.Fprintln(os.Stderr, "socks5serve http listen:", err)
			return 1
		}
		go func() {
			for {
				c, err := hln.Accept()
				if err != nil {
					return
				}
				go func(c net.Conn) {
					defer c.Close()
					_ = c.SetDeadline(time.Now().Add(10 * time.Second))
					br := bufio.NewReader(c)
					for {
						line, err := br.ReadString('\n')
						if err != nil || line == "\r\n" || line == "\n" {
							break
						}
					}
					body := "ember-ci-ok"
					fmt.Fprintf(c, "HTTP/1.1 200 OK\r\nContent-Length: %d\r\nConnection: close\r\n\r\n%s", len(body), body)
				}(c)
			}
		}()
		fmt.Println("SOCKS5SERVE http target on", hp)
	}
	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		fmt.Fprintln(os.Stderr, "socks5serve listen:", err)
		return 1
	}
	fmt.Println("SOCKS5SERVE socks5 on", port)
	for {
		c, err := ln.Accept()
		if err != nil {
			return 1
		}
		go serveSocksConn(c)
	}
}

// serveSocksConn is a minimal no-auth SOCKS5 CONNECT relay:
// just enough for the TUN service's stack and for engine
// SOCKS proofs to dial local targets through.
func serveSocksConn(c net.Conn) {
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(30 * time.Second))
	br := bufio.NewReader(c)
	head := make([]byte, 2)
	if _, err := io.ReadFull(br, head); err != nil || head[0] != 5 {
		return
	}
	methods := make([]byte, int(head[1]))
	if _, err := io.ReadFull(br, methods); err != nil {
		return
	}
	if _, err := c.Write([]byte{5, 0}); err != nil {
		return
	}
	req := make([]byte, 4)
	if _, err := io.ReadFull(br, req); err != nil || req[0] != 5 || req[1] != 1 {
		return
	}
	var host string
	switch req[3] {
	case 1:
		b := make([]byte, 4)
		if _, err := io.ReadFull(br, b); err != nil {
			return
		}
		host = net.IP(b).String()
	case 3:
		lb := make([]byte, 1)
		if _, err := io.ReadFull(br, lb); err != nil {
			return
		}
		b := make([]byte, int(lb[0]))
		if _, err := io.ReadFull(br, b); err != nil {
			return
		}
		host = string(b)
	case 4:
		b := make([]byte, 16)
		if _, err := io.ReadFull(br, b); err != nil {
			return
		}
		host = net.IP(b).String()
	default:
		return
	}
	pb := make([]byte, 2)
	if _, err := io.ReadFull(br, pb); err != nil {
		return
	}
	target := net.JoinHostPort(host, strconv.Itoa(int(pb[0])<<8|int(pb[1])))
	up, err := net.DialTimeout("tcp", target, 10*time.Second)
	if err != nil {
		_, _ = c.Write([]byte{5, 5, 0, 1, 0, 0, 0, 0, 0, 0})
		return
	}
	defer up.Close()
	if _, err := c.Write([]byte{5, 0, 0, 1, 0, 0, 0, 0, 0, 0}); err != nil {
		return
	}
	_ = c.SetDeadline(time.Time{})
	done := make(chan struct{}, 2)
	go func() { _, _ = io.Copy(up, br); done <- struct{}{} }()
	go func() { _, _ = io.Copy(c, up); done <- struct{}{} }()
	<-done
}

// lineWriter adapts a byte stream to per-line callbacks
// (bridgeprobe's capture; safe as an exec.Cmd output writer).
type lineWriter struct {
	mu  sync.Mutex
	buf []byte
	fn  func(line string)
}

func (w *lineWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.buf = append(w.buf, p...)
	for {
		i := strings.IndexByte(string(w.buf), '\n')
		if i < 0 {
			break
		}
		line := strings.TrimRight(string(w.buf[:i]), "\r")
		w.buf = w.buf[i+1:]
		w.fn(line)
	}
	return len(p), nil
}

// socksFetch fetches http://127.0.0.1:httpPort/ THROUGH the
// SOCKS5 server at 127.0.0.1:socksPort and reports whether the
// CI target's body came back — a real end-to-end data proof,
// not a port-open check.
func socksFetch(socksPort, httpPort int) error {
	conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", socksPort), 5*time.Second)
	if err != nil {
		return fmt.Errorf("dial socks: %w", err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(15 * time.Second))
	if _, err := conn.Write([]byte{5, 1, 0}); err != nil {
		return err
	}
	buf := make([]byte, 512)
	if _, err := io.ReadFull(conn, buf[:2]); err != nil {
		return fmt.Errorf("socks greeting: %w", err)
	}
	req := []byte{5, 1, 0, 1, 127, 0, 0, 1, byte(httpPort >> 8), byte(httpPort)}
	if _, err := conn.Write(req); err != nil {
		return err
	}
	if _, err := io.ReadFull(conn, buf[:4]); err != nil {
		return fmt.Errorf("socks connect reply: %w", err)
	}
	if buf[1] != 0 {
		return fmt.Errorf("socks connect refused (rep %d)", buf[1])
	}
	switch buf[3] {
	case 1:
		_, err = io.ReadFull(conn, buf[:6])
	case 3:
		if _, err = io.ReadFull(conn, buf[:1]); err == nil {
			_, err = io.ReadFull(conn, make([]byte, int(buf[0])+2))
		}
	case 4:
		_, err = io.ReadFull(conn, buf[:18])
	}
	if err != nil {
		return fmt.Errorf("socks connect addr: %w", err)
	}
	if _, err := fmt.Fprintf(conn, "GET / HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n"); err != nil {
		return err
	}
	body, err := io.ReadAll(io.LimitReader(conn, 64*1024))
	if err != nil {
		return fmt.Errorf("read via socks: %w", err)
	}
	if !strings.Contains(string(body), "ember-ci-ok") {
		return fmt.Errorf("unexpected body via socks: %.200q", string(body))
	}
	return nil
}

// socksFetchURL fetches http://host:port<path> THROUGH the
// SOCKS5 server at 127.0.0.1:socksPort and returns the HTTP
// status code. Used by the matrix legs whose proof target is
// an external URL reachable only through the engine's tunnel.
func socksFetchURL(socksPort int, host string, port int, path string) (int, error) {
	conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", socksPort), 5*time.Second)
	if err != nil {
		return 0, fmt.Errorf("dial socks: %w", err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(20 * time.Second))
	if _, err := conn.Write([]byte{5, 1, 0}); err != nil {
		return 0, err
	}
	buf := make([]byte, 512)
	if _, err := io.ReadFull(conn, buf[:2]); err != nil {
		return 0, fmt.Errorf("socks greeting: %w", err)
	}
	if len(host) > 255 {
		return 0, fmt.Errorf("host too long")
	}
	req := []byte{5, 1, 0, 3, byte(len(host))}
	req = append(req, host...)
	req = append(req, byte(port>>8), byte(port))
	if _, err := conn.Write(req); err != nil {
		return 0, err
	}
	if _, err := io.ReadFull(conn, buf[:4]); err != nil {
		return 0, fmt.Errorf("socks connect reply: %w", err)
	}
	if buf[1] != 0 {
		return 0, fmt.Errorf("socks connect refused (rep %d)", buf[1])
	}
	switch buf[3] {
	case 1:
		_, err = io.ReadFull(conn, buf[:6])
	case 3:
		if _, err = io.ReadFull(conn, buf[:1]); err == nil {
			_, err = io.ReadFull(conn, make([]byte, int(buf[0])+2))
		}
	case 4:
		_, err = io.ReadFull(conn, buf[:18])
	}
	if err != nil {
		return 0, fmt.Errorf("socks connect addr: %w", err)
	}
	if _, err := fmt.Fprintf(conn, "GET %s HTTP/1.1\r\nHost: %s\r\nConnection: close\r\n\r\n", path, host); err != nil {
		return 0, err
	}
	br := bufio.NewReader(conn)
	line, err := br.ReadString('\n')
	if err != nil {
		return 0, fmt.Errorf("read status via socks: %w", err)
	}
	fields := strings.Fields(line)
	if len(fields) < 2 || !strings.HasPrefix(fields[0], "HTTP/") {
		return 0, fmt.Errorf("unexpected response via socks: %.200q", line)
	}
	code, err := strconv.Atoi(fields[1])
	if err != nil {
		return 0, fmt.Errorf("bad status line via socks: %.200q", line)
	}
	return code, nil
}

// ---------- shared pipe helpers for the probes ----------

func probeCall(c *pipeClient, method string, params interface{}) (json.RawMessage, error) {
	return c.call(method, params)
}

func pollTunState(c *pipeClient, timeout time.Duration) (tunState, error) {
	deadline := time.Now().Add(timeout)
	var last tunState
	for {
		raw, err := probeCall(c, "tun.state", nil)
		if err != nil {
			return last, err
		}
		if err := json.Unmarshal(raw, &last); err != nil {
			return last, err
		}
		st := strings.ToLower(last.State)
		if st == "up" || st == "down" || st == "failed" {
			return last, nil
		}
		if time.Now().After(deadline) {
			return last, nil
		}
		time.Sleep(500 * time.Millisecond)
	}
}

func procStateOf(c *pipeClient, name string) procState {
	raw, err := probeCall(c, "proc.state", map[string]interface{}{"name": name})
	if err != nil {
		return procState{Name: name, ExitCode: -1, LastError: err.Error()}
	}
	var ps procState
	_ = json.Unmarshal(raw, &ps)
	return ps
}

// observeProc waits up to d for a proc to exit, returning its
// final recorded state either way.
func observeProc(c *pipeClient, name string, d time.Duration) procState {
	deadline := time.Now().Add(d)
	for {
		ps := procStateOf(c, name)
		if !ps.Running || time.Now().After(deadline) {
			return ps
		}
		time.Sleep(400 * time.Millisecond)
	}
}

// ---------- tunprobe ----------

func runTunProbe(args []string) int {
	if len(args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: ember-service tunprobe <bridgeExe> <socksPort> [httpPort]")
		return 2
	}
	bridgeExe := args[0]
	socksPort, err := strconv.Atoi(args[1])
	if err != nil {
		fmt.Fprintln(os.Stderr, "tunprobe: bad socks port")
		return 2
	}
	httpPort := 0
	if len(args) > 2 {
		httpPort, _ = strconv.Atoi(args[2])
	}
	c, err := dialService(10 * time.Second)
	if err != nil {
		fmt.Println("TUNPROBE HARNESS-FAIL: cannot reach the Ember service:", err)
		return 1
	}
	defer c.conn.Close()
	if _, err := probeCall(c, "tun.start", map[string]interface{}{
		"name": "ciprobe", "exe": bridgeExe, "socksPort": socksPort,
	}); err != nil {
		fmt.Println("TUNPROBE HARNESS-FAIL: tun.start refused:", err)
		return 1
	}
	st, err := pollTunState(c, 90*time.Second)
	if err != nil {
		fmt.Println("TUNPROBE HARNESS-FAIL: tun.state polling failed:", err)
		return 1
	}
	raw, _ := json.Marshal(st)
	switch strings.ToLower(st.State) {
	case "up":
		fmt.Println("TUNPROBE UP:", string(raw))
		countersReadable := st.Counters
		fetchNote := "no http target given"
		if httpPort > 0 {
			// B1b (fix round 1): a failed fetch FAILS the leg.
			// The pre-fix shape only recorded the failure in a
			// note and still returned 0, so "up" shipped with
			// no proven data plane at all.
			if ferr := socksFetch(socksPort, httpPort); ferr != nil {
				fmt.Println("TUNPROBE FAIL: fetch through TUN+SOCKS failed:", ferr)
				_, _ = probeCall(c, "tun.stop", nil)
				return 1
			}
			fetchNote = "fetch through TUN+SOCKS OK"
		}
		fmt.Println("TUNPROBE counters-readable:", countersReadable, "|", fetchNote)
		// B1 counter-movement assertion, tightened in fix
		// round 2 (B1-residual): the baseline is re-read
		// IMMEDIATELY before the burst — the round-1 code used
		// the up-detection snapshot taken before the fetch, so
		// every adapter byte in the fetch+burst window counted
		// toward the delta — and the UP delta must reach
		// 100 bytes: three SYNs captured by the adapter, each
		// wrapped in TUN encapsulation, exceed that on their
		// own, while a >0 threshold on a stale baseline could
		// pass on unrelated background chatter alone. With the
		// TUN routes up, SYNs to a routable address are
		// captured by the adapter whether or not the handshake
		// completes, so the burst must move the UP counter
		// even though every dial is expected to error or time
		// out.
		var before tunState
		if raw2, err := probeCall(c, "tun.state", nil); err == nil {
			_ = json.Unmarshal(raw2, &before)
		} else {
			fmt.Println("TUNPROBE FAIL: tun.state baseline re-read before the counter burst:", err)
			return 1
		}
		for i := 0; i < 3; i++ {
			conn, derr := net.DialTimeout("tcp", "1.1.1.1:443", 2*time.Second)
			if derr == nil {
				conn.Close()
			}
		}
		time.Sleep(500 * time.Millisecond) // settle: let the burst's SYNs land in the counters
		var after tunState
		if raw2, err := probeCall(c, "tun.state", nil); err == nil {
			_ = json.Unmarshal(raw2, &after)
		} else {
			fmt.Println("TUNPROBE FAIL: tun.state re-read after the counter burst:", err)
			return 1
		}
		upDelta := after.Up - before.Up
		fmt.Printf("TUNPROBE counters before up=%d down=%d, after up=%d down=%d, upDelta=%d\n",
			before.Up, before.Down, after.Up, after.Down, upDelta)
		if upDelta < 100 {
			fmt.Printf("TUNPROBE FAIL: adapter UP counter moved %d bytes (< 100; the burst's own captured SYNs exceed that) (before up=%d down=%d, after up=%d down=%d)\n",
				upDelta, before.Up, before.Down, after.Up, after.Down)
			_, _ = probeCall(c, "tun.stop", nil)
			return 1
		}
		if _, err := probeCall(c, "tun.stop", nil); err != nil {
			fmt.Println("TUNPROBE FAIL: tun.stop:", err)
			return 1
		}
		idle, _ := pollTunState(c, 10*time.Second)
		// pollTunState returns on up/down/failed only; read once more.
		if raw2, err := probeCall(c, "tun.state", nil); err == nil {
			_ = json.Unmarshal(raw2, &idle)
		}
		if strings.ToLower(idle.State) != "idle" {
			fmt.Println("TUNPROBE FAIL: after tun.stop state =", idle.State)
			return 1
		}
		if !countersReadable {
			fmt.Println("TUNPROBE FAIL: adapter counters were not readable while up")
			return 1
		}
		fmt.Println("TUNPROBE OK: tun up proven, fetch OK, counters moved, stop -> idle proven")
		return 0
	case "down", "failed":
		// Blocked WITH evidence: the state must name the cause
		// (bridge exit code + last error line). That is the
		// strongest honest outcome when Wintun cannot run on
		// the runner — never a fake up.
		fmt.Println("TUNPROBE BLOCKED:", string(raw))
		if st.Message != "" {
			return 3
		}
		fmt.Println("TUNPROBE FAIL: bridge failed with NO diagnosable message (the 2044 logging gap is still open)")
		return 1
	default:
		fmt.Println("TUNPROBE BLOCKED (timeout in state", st.State, "):", string(raw))
		if st.Message != "" || st.LastError != "" {
			return 3
		}
		return 1
	}
}

// ---------- bridgeprobe ----------

func runBridgeProbe(args []string) int {
	if len(args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: ember-service bridgeprobe <bridgeExe> <socksPort>")
		return 2
	}
	bridgeExe := args[0]
	socksPort, err := strconv.Atoi(args[1])
	if err != nil {
		fmt.Fprintln(os.Stderr, "bridgeprobe: bad socks port")
		return 2
	}
	cmd := exec.Command(bridgeExe, "-proxy", fmt.Sprintf("127.0.0.1:%d", socksPort))
	stdin, err := cmd.StdinPipe()
	if err != nil {
		fmt.Println("BRIDGEPROBE HARNESS-FAIL:", err)
		return 1
	}
	// Output goes through writer capture, NOT StdoutPipe:
	// calling Wait concurrently with pipe reads can close the
	// pipes early and truncate exactly the evidence lines this
	// probe exists to surface.
	var mu sync.Mutex
	sawUp := false
	sawAny := false
	mkWriter := func(stream string) io.Writer {
		return &lineWriter{fn: func(line string) {
			mu.Lock()
			sawAny = true
			if stream == "stdout" && strings.HasPrefix(line, "UP ") {
				sawUp = true
			}
			mu.Unlock()
			fmt.Printf("BRIDGEPROBE %s: %s\n", stream, line)
		}}
	}
	cmd.Stdout = mkWriter("stdout")
	cmd.Stderr = mkWriter("stderr")
	if err := cmd.Start(); err != nil {
		fmt.Println("BRIDGEPROBE SPAWN-FAIL:", err)
		return 1
	}
	fmt.Println("BRIDGEPROBE spawned pid", cmd.Process.Pid)
	waitCh := make(chan error, 1)
	go func() { waitCh <- cmd.Wait() }()
	var waitErr error
	exited := false
	select {
	case waitErr = <-waitCh:
		exited = true
	case <-time.After(45 * time.Second):
	}
	mu.Lock()
	up, any := sawUp, sawAny
	mu.Unlock()
	if up {
		fmt.Println("BRIDGEPROBE UP: the bridge raised a session when spawned directly")
		_ = stdin.Close()
		if !exited {
			select {
			case <-waitCh:
			case <-time.After(10 * time.Second):
				_ = cmd.Process.Kill()
			}
		}
		return 0
	}
	if exited {
		code := -1
		if cmd.ProcessState != nil {
			code = cmd.ProcessState.ExitCode()
		}
		fmt.Printf("BRIDGEPROBE NO-UP: bridge exited code=%d err=%v (its lines above are the evidence)\n", code, waitErr)
	} else {
		fmt.Println("BRIDGEPROBE NO-UP: bridge still running after 45s without an UP line; killing")
		_ = cmd.Process.Kill()
		<-waitCh
	}
	if any {
		return 0 // definitive evidence captured (real error / stage lines)
	}
	fmt.Println("BRIDGEPROBE FAIL: bridge produced no output at all")
	return 1
}

// ---------- matrixprobe ----------

type matrixRow struct {
	Engine  string
	Exe     string
	Proof   string
	Verdict string // PROVEN | SPAWN-ONLY | BLOCKED | MISSING | FAIL
	Detail  string
}

func wgKey() string {
	k, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		return ""
	}
	return base64.StdEncoding.EncodeToString(k.PublicKey().Bytes())
}
func wgPrivKey() string {
	k, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		return ""
	}
	return base64.StdEncoding.EncodeToString(k.Bytes())
}

// mintOvpnLegCerts mints the openvpn leg's throwaway PKI in
// memory (BUILD 2048 CI fix round 2): a self-signed CA plus a
// client certificate + key signed by that CA. The leg's first
// profile carried a CA but NO client authentication, and the
// daemon said so itself in CI run 46326438269: "Options error:
// No client-side authentication method is specified. You must
// use either --cert/--key, --pkcs12, or --auth-user-pass" — it
// died at options parse, before the management socket existed,
// so the leg asserted nothing about attach/hold-release. With
// <cert>/<key> inlined alongside <ca> the daemon passes options
// parse, opens management, takes the hold release, and fails
// only at the leg's unreachable loopback remote — the
// deterministic failure the leg asserts. All key material is
// minted per run, used only against 127.0.0.1:9, and discarded
// with the leg; it proves nothing and protects nothing.
func mintOvpnLegCerts() (caPEM, certPEM, keyPEM string, err error) {
	serial := func() (*big.Int, error) {
		return rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	}
	caKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return "", "", "", fmt.Errorf("generate the throwaway CA key: %w", err)
	}
	caSerial, err := serial()
	if err != nil {
		return "", "", "", fmt.Errorf("mint the throwaway CA serial: %w", err)
	}
	caTmpl := &x509.Certificate{
		SerialNumber:          caSerial,
		Subject:               pkix.Name{CommonName: "ember-ci-throwaway-ca"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(10 * 365 * 24 * time.Hour),
		IsCA:                  true,
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature,
		BasicConstraintsValid: true,
	}
	caDER, err := x509.CreateCertificate(rand.Reader, caTmpl, caTmpl, &caKey.PublicKey, caKey)
	if err != nil {
		return "", "", "", fmt.Errorf("self-sign the throwaway CA: %w", err)
	}
	caCert, err := x509.ParseCertificate(caDER)
	if err != nil {
		return "", "", "", fmt.Errorf("parse the throwaway CA: %w", err)
	}
	clientKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return "", "", "", fmt.Errorf("generate the throwaway client key: %w", err)
	}
	clientSerial, err := serial()
	if err != nil {
		return "", "", "", fmt.Errorf("mint the throwaway client serial: %w", err)
	}
	clientTmpl := &x509.Certificate{
		SerialNumber: clientSerial,
		Subject:      pkix.Name{CommonName: "ember-ci-throwaway-client"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(10 * 365 * 24 * time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
	}
	clientDER, err := x509.CreateCertificate(rand.Reader, clientTmpl, caCert, &clientKey.PublicKey, caKey)
	if err != nil {
		return "", "", "", fmt.Errorf("sign the throwaway client certificate with the leg CA: %w", err)
	}
	keyDER, err := x509.MarshalPKCS8PrivateKey(clientKey)
	if err != nil {
		return "", "", "", fmt.Errorf("encode the throwaway client key: %w", err)
	}
	caPEM = string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: caDER}))
	certPEM = string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: clientDER}))
	keyPEM = string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: keyDER}))
	return caPEM, certPEM, keyPEM, nil
}

// psiphonConfigJSON mirrors electron buildPsiphonConfig's BASE
// attempt (electron/renderer/controllers.js is the shape's
// source of truth; identity constants verbatim from
// PSIPHON_MLM there, themselves a port of PsiphonConstants.kt).
// Used only by the matrix psiphon leg to stage the same config
// the shell stages on a real connect. If the shell's base
// attempt changes, change this with it.
func psiphonConfigJSON(dataDir string) string {
	sep := string(filepath.Separator)
	urlList := func(entries []struct {
		u string
		n int
		s bool
	}) []map[string]interface{} {
		out := []map[string]interface{}{}
		for _, e := range entries {
			out = append(out, map[string]interface{}{
				"URL":               base64.StdEncoding.EncodeToString([]byte(e.u)),
				"OnlyAfterAttempts": e.n,
				"SkipVerify":        e.s,
			})
		}
		return out
	}
	rsl := []struct {
		u string
		n int
		s bool
	}{
		{"https://s3.amazonaws.com/psiphon/web/iohq-waa4-q4dt/server_list_compressed", 0, false},
		{"https://www.gpallthingsnumberweather.com/web/iohq-waa4-q4dt/server_list_compressed", 2, true},
		{"https://www.storagejsstrategiesfabulous.com/web/iohq-waa4-q4dt/server_list_compressed", 2, true},
		{"https://www.diamondberlingamerplanet.com/web/iohq-waa4-q4dt/server_list_compressed", 2, true},
	}
	osl := []struct {
		u string
		n int
		s bool
	}{
		{"https://s3.amazonaws.com/psiphon/web/iohq-waa4-q4dt/osl", 0, false},
		{"https://www.gpallthingsnumberweather.com/web/iohq-waa4-q4dt/osl", 2, true},
		{"https://www.storagejsstrategiesfabulous.com/web/iohq-waa4-q4dt/osl", 2, true},
		{"https://www.diamondberlingamerplanet.com/web/iohq-waa4-q4dt/osl", 2, true},
	}
	cfg := map[string]interface{}{
		"PropagationChannelId":                        "FFFFFFFFFFFFFFFF",
		"SponsorId":                                   "1111111111111111",
		"EgressRegion":                                "",
		"EstablishTunnelTimeoutSeconds":               120,
		"DataDirectory":                               dataDir,
		"DataRootDirectory":                           dataDir,
		"ClientVersion":                               "1",
		"TunnelProtocol":                              "",
		"RemoteServerListURLs":                        urlList(rsl),
		"RemoteServerListDownloadFilename":            dataDir + sep + "psiphon_remote_server_list",
		"ObfuscatedServerListRootURLs":                urlList(osl),
		"ObfuscatedServerListDownloadDirectory":       dataDir + sep + "psiphon_osl",
		"LocalSocksProxyPort":                         10811,
		"LocalHttpProxyPort":                          11811,
		"RemoteServerListSignaturePublicKey":          "MIICIDANBgkqhkiG9w0BAQEFAAOCAg0AMIICCAKCAgEAt7Ls+/39r+T6zNW7GiVpJfzq/xvL9SBH5rIFnk0RXYEYavax3WS6HOD35eTAqn8AniOwiH+DOkvgSKF2caqk/y1dfq47Pdymtwzp9ikpB1C5OfAysXzBiwVJlCdajBKvBZDerV1cMvRzCKvKwRmvDmHgphQQ7WfXIGbRbmmk6opMBh3roE42KcotLFtqp0RRwLtcBRNtCdsrVsjiI1Lqz/lH+T61sGjSjQ3CHMuZYSQJZo/KrvzgQXpkaCTdbObxHqb6/+i1qaVOfEsvjoiyzTxJADvSytVtcTjijhPEV6XskJVHE1Zgl+7rATr/pDQkw6DPCNBS1+Y6fy7GstZALQXwEDN/qhQI9kWkHijT8ns+i1vGg00Mk/6J75arLhqcodWsdeG/M/moWgqQAnlZAGVtJI1OgeF5fsPpXu4kctOfuZlGjVZXQNW34aOzm8r8S0eVZitPlbhcPiR4gT/aSMz/wd8lZlzZYsje/Jr8u/YtlwjjreZrGRmG8KMOzukV3lLmMppXFMvl4bxv6YFEmIuTsOhbLTwFgh7KYNjodLj/LsqRVfwz31PgWQFTEPICV7GCvgVlPRxnofqKSjgTWI4mxDhBpVcATvaoBl1L/6WLbFvBsoAUBItWwctO2xalKxF5szhGm8lccoc5MZr8kfE0uxMgsxz4er68iCID+rsCAQM=",
		"ServerEntrySignaturePublicKey":               "sHuUVTWaRyh5pZwy4UguSgkwmBe0EHtJJkoF5WrxmvA=",
		"ExchangeObfuscationKey":                      "DpXzloJk1Hw6aSzmKKky0xcahsEHubch81Mi6K0XMlU=",
		"EmitBytesTransferred":                        true,
		"DeviceRegion":                                "IR",
		"ConnectionWorkerPoolSize":                    12,
		"EmitDiagnosticNotices":                       true,
		"EmitDiagnosticNetworkParameters":             true,
		"EmitServerAlerts":                            true,
		"FrontedMeekCDNScanUseBuiltInSpec":            true,
		"DNSResolverPreferredAlternateServers":        []string{"208.67.222.222:5353", "9.9.9.9:9953", "208.67.220.220:5353"},
		"DNSResolverPreferAlternateServerProbability": 1.0,
		"DNSResolverAttemptsPerPreferredServer":       2,
	}
	b, err := json.Marshal(cfg)
	if err != nil {
		return "{}"
	}
	return string(b)
}

// mozillaProbeRequest builds the raw request the Mozilla matrix
// leg sends to the core dashboard. It mirrors the shell's
// net:httpLocal shape exactly (electron/main.js): a POST always
// carries Content-Type: application/json with a "{}" body — the
// core's dashboard guard (src2/core dashboard.go) answers 415
// "requests must be JSON" to anything else. The leg's first CI
// run (46277689186) failed on exactly this: the probe sent no
// Content-Type, the core answered 415, and the leg reported the
// owner's failure signature for an instrument defect — the
// shipped shell was contract-correct all along (the renderer's
// api() passes {} and main sets the JSON content type).
func mozillaProbeRequest(method, path, token string) string {
	if method == "POST" {
		return fmt.Sprintf("POST %s HTTP/1.0\r\nHost: 127.0.0.1\r\nX-Local-Token: %s\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}", path, token)
	}
	return fmt.Sprintf("%s %s HTTP/1.0\r\nHost: 127.0.0.1\r\nX-Local-Token: %s\r\nContent-Length: 0\r\n\r\n", method, path, token)
}

// poisonLanternSID is the fabricated non-admin owner the
// lanternd-poison leg pre-creates %ProgramData%\Lantern with
// (BUILD 2048). It is deliberately NOT a real account on the
// runner: radiance's dirsecurity trusts only S-1-5-18
// (SYSTEM) and S-1-5-32-544 (Administrators) as a data dir's
// owner when the daemon runs as SYSTEM, so ANY other owner —
// the owner's interactive-user SID on his PC, this fabricated
// one here — is the exact distrust precondition.
const poisonLanternSID = "S-1-5-21-1111111111-2222222222-3333333333-1001"

// The fabrication itself is platform code:
// fabricatePoisonedLanternDir (ciprobe_poison_windows.go —
// golang.org/x/sys/windows, the service's own privilege
// enable from lantern_dir_windows.go, SetSecurityInfo owner
// := poisonLanternSID + a DACL granting that SID full
// control, owner read back and returned; ciprobe_poison_
// other.go on non-Windows) mimics the dir the 2047
// renderer's ember:prepareLanternData bridge created in the
// user's context before the service ever touched it. It
// fails closed: any step that does not land — privilege not
// held, owner read-back different — is an error, so the leg
// never drives lantern.start against a precondition it did
// not actually create. (The original PowerShell fabrication
// was deleted in the 2048 CI fix round: its P/Invoke
// privilege enable was defective and threw
// PrivilegeNotHeldException on the runner.)

// warpProbeProfile mirrors the service's warpProfile JSON as
// warp.register / warp.profile return it (warp.go) — the
// subset the matrix warp leg consumes, including the
// AmneziaWG junk fields fix-round E stamps on the identity.
type warpProbeProfile struct {
	PrivateKey    string `json:"privateKey"`
	PublicKey     string `json:"publicKey"`
	PeerPublicKey string `json:"peerPublicKey"`
	Endpoint      string `json:"endpoint"`
	AddressV4     string `json:"addressV4"`
	AddressV6     string `json:"addressV6"`
	AwgJc         int    `json:"awgJc"`
	AwgJmin       int    `json:"awgJmin"`
	AwgJmax       int    `json:"awgJmax"`
	// BUILD 2049: the register result's transient provenance
	// and the store's verification fields, consumed by the
	// warp migration leg below.
	IdentitySource string `json:"identitySource"`
	DeviceID       string `json:"deviceId"`
	WarpEnabled    bool   `json:"warpEnabled"`
}

// warpProbeConfText mirrors warp.go's warpProfile.confText()
// FIELD FOR FIELD — the service-side canonical mint the
// shell's warpConfigFromProfile also mirrors — including the
// AmneziaWG junk lines (Jc/Jmin/Jmax from the profile's awg
// fields) inside [Interface]. If confText's field order or
// set changes, change this with it. An all-zero junk triple
// gets confText's own defaults (applyWarpNoises: 5/40/70),
// exactly as a stored legacy identity is served.
func warpProbeConfText(p warpProbeProfile) string {
	jc, jmin, jmax := p.AwgJc, p.AwgJmin, p.AwgJmax
	if jc == 0 && jmin == 0 && jmax == 0 {
		jc, jmin, jmax = 5, 40, 70
	}
	addr := p.AddressV4 + "/32"
	if p.AddressV6 != "" {
		addr += ", " + p.AddressV6 + "/128"
	}
	var b strings.Builder
	b.WriteString("[Interface]\n")
	b.WriteString("PrivateKey = " + p.PrivateKey + "\n")
	b.WriteString("Address = " + addr + "\n")
	b.WriteString("DNS = 1.1.1.1\n")
	fmt.Fprintf(&b, "Jc = %d\nJmin = %d\nJmax = %d\n", jc, jmin, jmax)
	b.WriteString("\n[Peer]\n")
	b.WriteString("PublicKey = " + p.PeerPublicKey + "\n")
	b.WriteString("Endpoint = " + p.Endpoint + "\n")
	b.WriteString("AllowedIPs = 0.0.0.0/0, ::/0\n")
	return b.String()
}

// warpIdentityMismatch names the first identity field in
// which cycle 2's profile b differs from cycle 1's a, or ""
// when the identities match (SCAN 2048 F-7: the comparison
// covers the FULL identity — PrivateKey, PublicKey,
// PeerPublicKey, Endpoint, AddressV4 — not only the two
// fields the pre-fix leg compared; a fresh registration
// changes the keypair and the assigned address even when an
// endpoint string happens to repeat).
func warpIdentityMismatch(a, b warpProbeProfile) string {
	switch {
	case a.PrivateKey != b.PrivateKey:
		return "PrivateKey"
	case a.PublicKey != b.PublicKey:
		return "PublicKey"
	case a.PeerPublicKey != b.PeerPublicKey:
		return "PeerPublicKey"
	case a.Endpoint != b.Endpoint:
		return "Endpoint"
	case a.AddressV4 != b.AddressV4:
		return "AddressV4"
	}
	return ""
}

// directGenerate204 fetches http://cp.cloudflare.com/
// generate_204 with a DIRECT dial (no proxy of any kind:
// Proxy nil, so the request follows the OS routing table).
// While the WARP tunnel service is up, the registered
// profile's AllowedIPs (0.0.0.0/0, ::/0 — warpProbeConfText)
// put the default route through the tunnel, so a 204 here
// is traffic that actually crossed the tunnel — the
// data-plane proof the usque/aether legs get through their
// SOCKS ports, in the only form a SOCKS-less WireGuard
// tunnel offers (SCAN 2048 F-3).
func directGenerate204() (int, error) {
	client := &http.Client{
		Timeout:   15 * time.Second,
		Transport: &http.Transport{Proxy: nil},
	}
	resp, err := client.Get("http://cp.cloudflare.com/generate_204")
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	return resp.StatusCode, nil
}

// openvpnAdapterProven judges the openvpn leg's step (iii)
// (SCAN 2048 F-5): the adapter evidence counts ONLY when it
// is tied to THIS session — Ember's named adapter is listed,
// or the adapter set changed versus the pre-start snapshot
// (provisioning created one), or the service log surfaced
// this session's adopted foreign adapter by name (the
// provisioning fallback logs it) and that adapter is listed.
// A pre-existing foreign adapter that was already there
// before ovpn.start and never adopted proves nothing.
func openvpnAdapterProven(before, after []string, adopted string) (bool, string) {
	in := func(list []string, name string) bool {
		for _, n := range list {
			if n == name {
				return true
			}
		}
		return false
	}
	switch {
	case in(after, ovpnAdapterName):
		return true, fmt.Sprintf("tapctl lists the provisioned %q adapter", ovpnAdapterName)
	case adopted != "" && in(after, adopted):
		return true, fmt.Sprintf("the service log surfaced this session's adopted adapter %q and tapctl lists it", adopted)
	}
	for _, n := range after {
		if !in(before, n) {
			return true, fmt.Sprintf("the adapter set changed across ovpn.start (new adapter %q appeared) — provisioning ran for this session", n)
		}
	}
	return false, "tapctl's adapter set is unchanged from before ovpn.start and carries neither Ember's named adapter nor a session-adopted one — a pre-existing foreign adapter alone proves nothing"
}

// adoptedAdapterName extracts the foreign adapter name the
// service's provisioning fallback logged for this session
// ("adopting foreign adapter %q" — ovpn.go
// provisionOvpnAdapter), or "" when the log window carries
// no adoption line.
func adoptedAdapterName(logChunk string) string {
	const marker = "adopting foreign adapter \""
	i := strings.Index(logChunk, marker)
	if i < 0 {
		return ""
	}
	rest := logChunk[i+len(marker):]
	j := strings.IndexByte(rest, '"')
	if j < 0 {
		return ""
	}
	return rest[:j]
}

// matrixBlockedAllowlist is the EXPLICIT, enumerated set of
// engines whose BLOCKED verdict is environmental and does
// not fail the matrix (SCAN 2048 F-2). It contains ONLY
// psiphon: its BLOCKED-with-reason is a designed acceptance
// (the core could not reach the external Psiphon network
// from this runner). Every other BLOCKED — in particular
// lanternd-poison, warp and openvpn, whose BLOCKED branches
// mean "the leg's own assertion could not be made" (e.g. the
// service.log marker never became readable) — FAILS the
// matrix. The exception is this list, in code, not an
// emergent property of unchecked verdicts.
var matrixBlockedAllowlist = map[string]bool{
	"psiphon": true,
}

// matrixFailureReason returns "" when the finished matrix
// passes, else the reason it must fail (exit 1). Kept pure
// so the exit logic itself is host-testable.
func matrixFailureReason(rows []matrixRow) string {
	if len(rows) != 13 {
		return fmt.Sprintf("expected 13 engine rows, got %d", len(rows))
	}
	byEngine := map[string]string{}
	for _, r := range rows {
		byEngine[r.Engine] = r.Verdict
	}
	if byEngine["xray"] != "PROVEN" || byEngine["sing-box"] != "PROVEN" || byEngine["ping-delay"] != "PROVEN" {
		return "the fully-local proofs (xray, sing-box, ping-delay) must all be PROVEN"
	}
	// B2a (fix round 1): ANY FAIL or MISSING row fails the
	// matrix. The pre-fix exit code ignored those verdicts,
	// so the leg went green with engines dead or absent.
	for _, r := range rows {
		if r.Verdict == "FAIL" || r.Verdict == "MISSING" {
			return fmt.Sprintf("engine %s verdict %s :: %s", r.Engine, r.Verdict, r.Detail)
		}
	}
	// SCAN 2048 F-2: a BLOCKED verdict fails the matrix
	// unless the engine is on the explicit environmental
	// allowlist above (psiphon only). BLOCKED for
	// lanternd-poison / warp / openvpn means the leg could
	// not make its assertion at all — that must never pass
	// silently again.
	for _, r := range rows {
		if r.Verdict == "BLOCKED" && !matrixBlockedAllowlist[r.Engine] {
			return fmt.Sprintf("engine %s verdict BLOCKED (not on the environmental-BLOCKED allowlist) :: %s", r.Engine, r.Detail)
		}
	}
	return ""
}

func runMatrixProbe(args []string) int {
	if len(args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: ember-service matrixprobe <appRoot> <outFile> [psiphonEntries]")
		return 2
	}
	appRoot, outFile := args[0], args[1]
	// Optional: the bundled Psiphon server-entries file (the
	// repo's electron/assets/psiphon-server-entries.txt), so the
	// psiphon leg can stage the shell's real 2044 spawn shape.
	psiphonEntries := ""
	if len(args) > 2 {
		psiphonEntries = args[2]
	}

	// The matrix's own local HTTP target (same body as
	// socks5serve's): xray/sing-box fetch it through their
	// SOCKS inbounds.
	const httpPort = 18099
	hln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", httpPort))
	if err != nil {
		fmt.Println("MATRIX HARNESS-FAIL: http target listen:", err)
		return 1
	}
	defer hln.Close()
	go func() {
		for {
			c, err := hln.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				_ = c.SetDeadline(time.Now().Add(10 * time.Second))
				br := bufio.NewReader(c)
				for {
					line, err := br.ReadString('\n')
					if err != nil || line == "\r\n" || line == "\n" {
						break
					}
				}
				body := "ember-ci-ok"
				fmt.Fprintf(c, "HTTP/1.1 200 OK\r\nContent-Length: %d\r\nConnection: close\r\n\r\n%s", len(body), body)
			}(c)
		}
	}()

	c, err := dialService(10 * time.Second)
	if err != nil {
		fmt.Println("MATRIX HARNESS-FAIL: cannot reach the Ember service:", err)
		return 1
	}
	defer c.conn.Close()

	join := func(parts ...string) string {
		sep := string(filepath.Separator)
		return strings.Join(parts, sep)
	}
	// BUILD 2047 (adversarial fix, review B3): service.log
	// assertions are anchored to a unique marker line the
	// probe writes through the shell.log verb, never to a raw
	// byte offset — the log rotates (logfile.go) and an offset
	// taken before a rotation silently points into the wrong
	// generation. logSince returns the text after the marker;
	// found=false means the marker itself is gone (rotated
	// out or never landed) and any assertion on the window is
	// impossible — legs must say so, not guess.
	svcLogPath := filepath.Join(os.Getenv("ProgramData"), "Ralysnd Ember", "service.log")
	logMarker := func(tag string) string {
		m := fmt.Sprintf("MATRIX2047 %s %d", tag, time.Now().UnixNano())
		_, _ = probeCall(c, "shell.log", map[string]interface{}{"line": m})
		return m
	}
	logSince := func(marker string) (string, bool) {
		raw, err := os.ReadFile(svcLogPath)
		if err != nil {
			return "", false
		}
		s := string(raw)
		i := strings.Index(s, marker)
		if i < 0 {
			return "", false
		}
		return s[i:], true
	}

	// BUILD 2047 — the fresh-install condition. The owner's PC
	// had a VIRGIN user-data tree; the pre-2047 legs staged
	// every engine into os.MkdirTemp dirs that already existed,
	// which is exactly how the missing-directory class shipped
	// green through 2046. freshPath returns a path that does
	// NOT exist (and whose parents do not exist either): the
	// service under test must create what the spawn needs, or
	// the leg fails the way the owner's spawns did.
	freshRoot := filepath.Join(os.TempDir(), fmt.Sprintf("ember-ci-fresh-%d", time.Now().UnixNano()))
	defer os.RemoveAll(freshRoot)
	freshPath := func(parts ...string) string {
		return filepath.Join(append([]string{freshRoot}, parts...)...)
	}
	exePath := func(folder, exe string) string { return join(appRoot, folder, exe) }
	var rows []matrixRow
	add := func(r matrixRow) {
		rows = append(rows, r)
		fmt.Printf("MATRIX %-16s %-10s %s :: %s\n", r.Engine, r.Verdict, r.Proof, r.Detail)
	}
	present := func(p string) bool { _, err := os.Stat(p); return err == nil }
	start := func(name, exe string, a []string, stdin bool) error {
		params := map[string]interface{}{"name": name, "exe": exe, "args": a}
		if stdin {
			params["stdin"] = true
		}
		_, err := probeCall(c, "proc.start", params)
		return err
	}
	stop := func(name string) { _, _ = probeCall(c, "proc.stop", map[string]interface{}{"name": name}) }

	// --- xray: stdin config, SOCKS inbound + direct outbound,
	// real fetch through the SOCKS port to the local target.
	func() {
		exe := exePath("xray", "xray.exe")
		row := matrixRow{Engine: "xray", Exe: "xray/xray.exe", Proof: "proc.start (stdin config) + SOCKS fetch to local HTTP"}
		if !present(exe) {
			row.Verdict, row.Detail = "MISSING", "exe not in package tree"
			add(row)
			return
		}
		cfg := `{"log":{"loglevel":"warning"},"inbounds":[{"tag":"socks-in","listen":"127.0.0.1","port":18080,"protocol":"socks","settings":{"auth":"noauth","udp":false}}],"outbounds":[{"tag":"direct","protocol":"freedom"}]}`
		if err := start("xray", exe, []string{"run", "-config", "stdin:"}, true); err != nil {
			row.Verdict, row.Detail = "FAIL", "proc.start: "+err.Error()
			add(row)
			return
		}
		defer stop("xray")
		for _, line := range strings.Split(cfg, "\n") {
			_, _ = probeCall(c, "proc.write", map[string]interface{}{"name": "xray", "line": line})
		}
		_, _ = probeCall(c, "proc.close-stdin", map[string]interface{}{"name": "xray"})
		deadline := time.Now().Add(20 * time.Second)
		var ferr error
		for time.Now().Before(deadline) {
			if ferr = socksFetch(18080, httpPort); ferr == nil {
				break
			}
			time.Sleep(500 * time.Millisecond)
		}
		ps := procStateOf(c, "xray")
		if ferr == nil && ps.Running {
			row.Verdict, row.Detail = "PROVEN", "config accepted over stdin; SOCKS fetch returned ember-ci-ok"
		} else {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("fetch err=%v running=%v exit=%d lastLine=%q", ferr, ps.Running, ps.ExitCode, ps.LastErrorLine)
		}
		add(row)
	}()

	// --- sing-box: file config, same SOCKS proof.
	func() {
		exe := exePath("singbox", "sing-box.exe")
		row := matrixRow{Engine: "sing-box", Exe: "singbox/sing-box.exe", Proof: "proc.start (file config) + SOCKS fetch to local HTTP"}
		if !present(exe) {
			row.Verdict, row.Detail = "MISSING", "exe not in package tree"
			add(row)
			return
		}
		cfgPath := filepath.Join(os.TempDir(), "ember-ci-singbox.json")
		cfg := `{"log":{"level":"warn"},"inbounds":[{"type":"socks","tag":"in","listen":"127.0.0.1","listen_port":18082}],"outbounds":[{"type":"direct","tag":"direct"}],"route":{"final":"direct"}}`
		if err := os.WriteFile(cfgPath, []byte(cfg), 0o644); err != nil {
			row.Verdict, row.Detail = "FAIL", "write config: "+err.Error()
			add(row)
			return
		}
		defer os.Remove(cfgPath)
		if err := start("singbox", exe, []string{"run", "-c", cfgPath}, false); err != nil {
			row.Verdict, row.Detail = "FAIL", "proc.start: "+err.Error()
			add(row)
			return
		}
		defer stop("singbox")
		deadline := time.Now().Add(20 * time.Second)
		var ferr error
		for time.Now().Before(deadline) {
			if ferr = socksFetch(18082, httpPort); ferr == nil {
				break
			}
			time.Sleep(500 * time.Millisecond)
		}
		ps := procStateOf(c, "singbox")
		if ferr == nil && ps.Running {
			row.Verdict, row.Detail = "PROVEN", "file config accepted; SOCKS fetch returned ember-ci-ok"
		} else {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("fetch err=%v running=%v exit=%d lastLine=%q", ferr, ps.Running, ps.ExitCode, ps.LastErrorLine)
		}
		add(row)
	}()

	// --- psiphon: spawned EXACTLY as the shell drives it since
	// the 2044 shell fix — a staged psiphon.config (mirror of
	// electron buildPsiphonConfig's base attempt; controllers.js
	// is the shape's source of truth) plus the bundled server
	// entries, args -config/-serverList, workDir = data dir.
	// The pre-2044 bare spawn died instantly with "configuration
	// file is required" (run 46199245509) — that was the owner's
	// Psiphon failure, independent of TUN.
	func() {
		exe := exePath("psiphon", "psiphon-core.exe")
		row := matrixRow{Engine: "psiphon", Exe: "psiphon/psiphon-core.exe", Proof: "proc.start with staged config + bundled server list (the shell's shape) + establishedTunnelsCount>=1 in the core's notices + fetch through the tunnel (BUILD 2047: TUN/SOCKS-listen is not a proof)"}
		if !present(exe) {
			row.Verdict, row.Detail = "MISSING", "exe not in package tree"
			add(row)
			return
		}
		if psiphonEntries == "" || !present(psiphonEntries) {
			row.Verdict, row.Detail = "BLOCKED", "bundled server-entries file not supplied to matrixprobe (3rd arg) — the shell's spawn shape cannot be staged without it"
			add(row)
			return
		}
		dataDir, err := os.MkdirTemp("", "ember-ci-psiphon")
		if err != nil {
			row.Verdict, row.Detail = "FAIL", "mktemp: "+err.Error()
			add(row)
			return
		}
		defer os.RemoveAll(dataDir)
		// Adversarial fix (2047 review): the probe no longer
		// hand-creates psiphon_osl — in the shipped shape the
		// core creates its own state dirs under the data root
		// (main's staging creates only the data dir + files),
		// and pre-creating it here would mask a core that
		// cannot.
		cfgPath := filepath.Join(dataDir, "psiphon.config")
		if err := os.WriteFile(cfgPath, []byte(psiphonConfigJSON(dataDir)), 0o644); err != nil {
			row.Verdict, row.Detail = "FAIL", "write config: "+err.Error()
			add(row)
			return
		}
		params := map[string]interface{}{"name": "psiphon", "exe": exe, "args": []string{"-config", cfgPath, "-serverList", psiphonEntries}, "workDir": dataDir}
		if _, err := probeCall(c, "proc.start", params); err != nil {
			row.Verdict, row.Detail = "FAIL", "proc.start: "+err.Error()
			add(row)
			return
		}
		defer stop("psiphon")
		// BUILD 2047 (owner addendum 3 + LML study §2): TUN-up
		// and a listening SOCKS port are NOT a Psiphon proof —
		// on the owner's PC the core sat at
		// establishedTunnelsCount 0 for ~100 s while the UI
		// showed the engine up. This leg now requires the
		// core's own evidence: an establishedTunnelsCount >= 1
		// in the notices the service logs, followed by a real
		// fetch THROUGH the tunnel. The window is 120 s (the
		// config's own EstablishTunnelTimeoutSeconds). Tunnel
		// establishment depends on the external Psiphon
		// network, so a clean-running core that never lands a
		// tunnel on this runner is BLOCKED with the last seen
		// count verbatim — never SPAWN-ONLY, never PROVEN.
		marker := logMarker("psiphon")
		markerSeen := false
		maxTunnels := -1
		fetchCode := 0
		var fetchErr error
		deadline := time.Now().Add(120 * time.Second)
		for time.Now().Before(deadline) {
			if ps := procStateOf(c, "psiphon"); ps.Exited && !ps.Running {
				row.Verdict = "FAIL"
				row.Detail = fmt.Sprintf("exited=%d lastLine=%q with the shell's real shape (config + server list staged)", ps.ExitCode, ps.LastErrorLine)
				add(row)
				return
			}
			if chunk, found := logSince(marker); found {
				markerSeen = true
				for _, m := range strings.Split(chunk, `"establishedTunnelsCount":`) {
					n := 0
					if _, serr := fmt.Sscanf(m, "%d", &n); serr == nil && n > maxTunnels {
						maxTunnels = n
					}
				}
			}
			if maxTunnels >= 1 {
				fetchCode, fetchErr = socksFetchURL(10811, "cp.cloudflare.com", 80, "/generate_204")
				break
			}
			time.Sleep(2 * time.Second)
		}
		if !markerSeen {
			row.Verdict = "BLOCKED"
			row.Detail = "the probe's service.log marker never became readable (rotation or logging failure) — the tunnel evidence window is unreadable, so this leg asserts nothing"
			add(row)
			return
		}
		switch {
		case maxTunnels >= 1 && fetchErr == nil && fetchCode == 204:
			row.Verdict = "PROVEN"
			row.Detail = fmt.Sprintf("core established %d tunnel(s) (establishedTunnelsCount in its own notices) and a fetch through SOCKS 127.0.0.1:10811 returned 204 from cp.cloudflare.com/generate_204", maxTunnels)
		case maxTunnels >= 1:
			row.Verdict = "BLOCKED"
			row.Detail = fmt.Sprintf("core established %d tunnel(s) but the fetch through the tunnel failed (code=%d err=%v) — runner egress policy is a plausible environmental cause", maxTunnels, fetchCode, fetchErr)
		default:
			row.Verdict = "BLOCKED"
			row.Detail = fmt.Sprintf("core still running after 120 s but establishedTunnelsCount never exceeded %d in its notices — no tunnel landed on this runner (external Psiphon network); the owner's PC showed the same signature, so this leg stays BLOCKED until a runner lands one", maxTunnels)
		}
		add(row)
	}()

	// --- firefox-vpn-core (Mozilla): the shell's real 2044
	// shape (B2c, fix round 1) — a staged data dir whose
	// config.json carries dashboard.listen (mirroring electron
	// main's ember:prepareMozillaData), spawned with
	// -app -data-dir, then the dashboard port itself is probed:
	// ANY HTTP response from /api/status (including the token
	// gate's 401/403) proves the dashboard is live. The pre-fix
	// bare spawn proved nothing about the shipped shape.
	func() {
		exe := exePath("core", "firefox-vpn-core.exe")
		row := matrixRow{Engine: "mozilla", Exe: "core/firefox-vpn-core.exe", Proof: "proc.start (-app -data-dir, staged config.json dashboard.listen) + dashboard HTTP probe on 127.0.0.1:10820"}
		if !present(exe) {
			row.Verdict, row.Detail = "MISSING", "exe not in package tree"
			add(row)
			return
		}
		dataDir, err := os.MkdirTemp("", "ember-ci-mozilla")
		if err != nil {
			row.Verdict, row.Detail = "FAIL", "mktemp: "+err.Error()
			add(row)
			return
		}
		defer os.RemoveAll(dataDir)
		cfg := map[string]interface{}{"dashboard": map[string]interface{}{"listen": "127.0.0.1:10820"}}
		cfgBytes, _ := json.Marshal(cfg)
		if err := os.WriteFile(filepath.Join(dataDir, "config.json"), cfgBytes, 0o644); err != nil {
			row.Verdict, row.Detail = "FAIL", "write config.json: "+err.Error()
			add(row)
			return
		}
		params := map[string]interface{}{"name": "mozilla", "exe": exe, "args": []string{"-app", "-data-dir", dataDir}, "workDir": dataDir}
		if _, err := probeCall(c, "proc.start", params); err != nil {
			row.Verdict, row.Detail = "FAIL", "proc.start: "+err.Error()
			add(row)
			return
		}
		defer stop("mozilla")
		httpCode := 0
		deadline := time.Now().Add(15 * time.Second)
		for time.Now().Before(deadline) {
			if ps := procStateOf(c, "mozilla"); !ps.Running && ps.Exited {
				row.Verdict = "FAIL"
				row.Detail = fmt.Sprintf("core exited code=%d before the dashboard answered on 127.0.0.1:10820 lastLine=%q", ps.ExitCode, ps.LastErrorLine)
				add(row)
				return
			}
			conn, derr := net.DialTimeout("tcp", "127.0.0.1:10820", 2*time.Second)
			if derr != nil {
				time.Sleep(500 * time.Millisecond)
				continue
			}
			_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
			fmt.Fprintf(conn, "GET /api/status HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n")
			br := bufio.NewReader(conn)
			line, rerr := br.ReadString('\n')
			conn.Close()
			if rerr == nil && strings.HasPrefix(line, "HTTP/") {
				fields := strings.Fields(line)
				if len(fields) >= 2 {
					httpCode, _ = strconv.Atoi(fields[1])
				}
				break
			}
			time.Sleep(500 * time.Millisecond)
		}
		if httpCode > 0 {
			// BUILD 2047 (Mozilla first-class): go as far as
			// the leg can without the owner's credentials —
			// with the core's local-api.token, ask the
			// dashboard for a sign-in link (the owner's exact
			// flow: dashboard opens → he signs in on Mozilla's
			// site → the app verifies) and read /api/status
			// WITH the token, recording what the core reports
			// about its server list. A link issued + a status
			// answered = the integration contract works; the
			// FxA completion itself is the owner's.
			linkCode, statusCode := 0, 0
			statusNote := ""
			token := ""
			if raw, terr := os.ReadFile(filepath.Join(dataDir, "local-api.token")); terr == nil {
				token = strings.TrimSpace(string(raw))
			}
			if token != "" {
				call := func(method, path string) (int, string) {
					conn, derr := net.DialTimeout("tcp", "127.0.0.1:10820", 2*time.Second)
					if derr != nil {
						return 0, ""
					}
					defer conn.Close()
					_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
					fmt.Fprint(conn, mozillaProbeRequest(method, path, token))
					br := bufio.NewReader(conn)
					line, rerr := br.ReadString('\n')
					if rerr != nil || !strings.HasPrefix(line, "HTTP/") {
						return 0, ""
					}
					code := 0
					if f := strings.Fields(line); len(f) >= 2 {
						code, _ = strconv.Atoi(f[1])
					}
					body, _ := io.ReadAll(io.LimitReader(br, 4096))
					return code, string(body)
				}
				var linkBody string
				linkCode, linkBody = call("POST", "/api/session/link")
				if !strings.Contains(linkBody, "/app/login/") {
					linkCode = -linkCode // answered, but no login path in the body
				}
				var statusBody string
				statusCode, statusBody = call("GET", "/api/status")
				if statusBody != "" {
					statusNote = " status body (truncated): " + strings.Join(strings.Fields(statusBody), " ")
					if len(statusNote) > 220 {
						statusNote = statusNote[:220]
					}
				}
			}
			// Adversarial fix (2047 review B1): the verdict
			// must be able to FAIL on the owner's exact 2046
			// failure — dashboard up, sign-in dead. A missing
			// token, an unissued sign-in link, or an
			// unanswered status call is a FAIL, not a
			// SPAWN-ONLY with the bad news buried in prose.
			switch {
			case token == "":
				row.Verdict = "FAIL"
				row.Detail = fmt.Sprintf("dashboard live on 127.0.0.1:10820 (HTTP %d) but the core wrote no local-api.token into its data dir — the app could not authenticate to the dashboard either", httpCode)
			case linkCode <= 0:
				row.Verdict = "FAIL"
				row.Detail = fmt.Sprintf("dashboard live (HTTP %d) but the sign-in link was NOT issued (call result %d) — the owner's 2046 failure signature: page opens, sign-in dead", httpCode, linkCode)
			case statusCode == 0:
				row.Verdict = "FAIL"
				row.Detail = fmt.Sprintf("dashboard live (HTTP %d), sign-in link issued, but /api/status with the token never answered — the app would show a silent dead end", httpCode)
			default:
				row.Verdict = "SPAWN-ONLY"
				row.Detail = fmt.Sprintf("dashboard live on 127.0.0.1:10820 (HTTP %d); sign-in link issued; /api/status with token HTTP %d;%s session completion needs the owner's FxA sign-in + Mozilla's external endpoints", httpCode, statusCode, statusNote)
			}
		} else {
			row.Verdict = "FAIL"
			row.Detail = "dashboard port 127.0.0.1:10820 never answered with an HTTP response within 15 s"
		}
		add(row)
	}()

	// --- usque (MASQUE): the shell's FULL shape (fix round 3;
	// electron WarpEngine.start, controllers.js:540-553): first
	// `usque -c <dir>/config.json register --accept-tos` in a fresh temp dir (usque prompts for TOS on stdin without the flag and the service runs procs stdin-less — the shell passes it too),
	// polled up to 60 s for exit — registration talks to the
	// external Cloudflare API, so a non-zero exit (or a timeout)
	// is BLOCKED with the verbatim last line, not a FAIL. Only
	// on a clean register does the leg start `socks` on the
	// shell's port 10812 and fetch generate_204 THROUGH it: a
	// 204 is a real MASQUE data-plane proof (PROVEN). If the
	// SOCKS port accepted but the fetch then fails, that is
	// BLOCKED — the runner's egress policy is a plausible
	// environmental cause once the tunnel itself accepted.
	func() {
		exe := exePath("usque", "usque.exe")
		row := matrixRow{Engine: "usque", Exe: "usque/usque.exe", Proof: "proc.start usque-register (-c config.json register --accept-tos) -> proc.start socks on 127.0.0.1:10812 -> fetch http://cp.cloudflare.com/generate_204 through the SOCKS"}
		if !present(exe) {
			row.Verdict, row.Detail = "MISSING", "exe not in package tree"
			add(row)
			return
		}
		// BUILD 2047: the work dir is a fresh-install path —
		// it does NOT exist when proc.start is called (the
		// owner's exact failure: chdir into a never-created
		// user-data\usque). Nothing in this leg creates it;
		// the service must.
		dir := freshPath("user-data", "usque")
		cfgFile := filepath.Join(dir, "config.json")
		regParams := map[string]interface{}{"name": "usque-register", "exe": exe,
			"args": []string{"-c", cfgFile, "register", "--accept-tos"}, "workDir": dir}
		if _, err := probeCall(c, "proc.start", regParams); err != nil {
			row.Verdict, row.Detail = "FAIL", "proc.start usque-register: "+err.Error()
			add(row)
			return
		}
		defer stop("usque-register")
		defer stop("usque")
		rps := observeProc(c, "usque-register", 60*time.Second)
		switch {
		case rps.Running:
			row.Verdict = "BLOCKED"
			row.Detail = fmt.Sprintf("usque register did not exit within 60 s lastLine=%q — registration depends on the external Cloudflare API", rps.LastErrorLine)
			add(row)
			return
		case !rps.Exited || rps.ExitCode != 0:
			row.Verdict = "BLOCKED"
			row.Detail = fmt.Sprintf("usque register exited=%v exit=%d lastLine=%q — registration depends on the external Cloudflare API", rps.Exited, rps.ExitCode, rps.LastErrorLine)
			add(row)
			return
		}
		socksParams := map[string]interface{}{"name": "usque", "exe": exe,
			"args": []string{"-c", cfgFile, "socks", "-b", "127.0.0.1", "-p", "10812"}, "workDir": dir}
		if _, err := probeCall(c, "proc.start", socksParams); err != nil {
			row.Verdict, row.Detail = "FAIL", "proc.start usque socks: "+err.Error()
			add(row)
			return
		}
		accepting := false
		deadline := time.Now().Add(15 * time.Second)
		for time.Now().Before(deadline) {
			if ps := procStateOf(c, "usque"); !ps.Running && ps.Exited {
				row.Verdict = "FAIL"
				row.Detail = fmt.Sprintf("usque socks exited code=%d before 127.0.0.1:10812 accepted lastLine=%q (register had exited 0)", ps.ExitCode, ps.LastErrorLine)
				add(row)
				return
			}
			if conn, derr := net.DialTimeout("tcp", "127.0.0.1:10812", 2*time.Second); derr == nil {
				conn.Close()
				accepting = true
				break
			}
			time.Sleep(500 * time.Millisecond)
		}
		if !accepting {
			ps := procStateOf(c, "usque")
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("127.0.0.1:10812 never accepted within 15 s after a clean register (running=%v) lastLine=%q", ps.Running, ps.LastErrorLine)
			add(row)
			return
		}
		code, ferr := socksFetchURL(10812, "cp.cloudflare.com", 80, "/generate_204")
		switch {
		case ferr == nil && code == 204:
			row.Verdict = "PROVEN"
			row.Detail = "registered (usque register exited 0) + fetch through the MASQUE tunnel returned 204 (http://cp.cloudflare.com/generate_204 via SOCKS 127.0.0.1:10812)"
		case ferr != nil:
			row.Verdict = "BLOCKED"
			row.Detail = fmt.Sprintf("registered and SOCKS 127.0.0.1:10812 accepted, but the fetch through the MASQUE tunnel failed: %v — the runner's egress policy is a plausible environmental cause", ferr)
		default:
			row.Verdict = "BLOCKED"
			row.Detail = fmt.Sprintf("registered and SOCKS 127.0.0.1:10812 accepted, but the fetch through the MASQUE tunnel returned HTTP %d, want 204 — the runner's egress policy is a plausible environmental cause", code)
		}
		add(row)
	}()

	// --- aether (EmberWarp fallback): the shell's env shape
	// (B2d, fix round 1) — proc.start with the AETHER_* env of
	// electron WarpEngine.startAether's masque slot and NO
	// --register (the identity registration stays external,
	// exactly as in the shell, where registration is a separate
	// ladder before the start). The pre-fix bare spawn (no env,
	// wrong SOCKS port) was the shape controllers.js itself
	// comments "could never work".
	func() {
		exe := exePath("aether", "aether.exe")
		row := matrixRow{Engine: "aether", Exe: "aether/aether.exe", Proof: "proc.start with the shell's AETHER_* masque env (no --register) + state/exit observation"}
		if !present(exe) {
			row.Verdict, row.Detail = "MISSING", "exe not in package tree"
			add(row)
			return
		}
		// BUILD 2047: the identity dir is a fresh-install
		// path that does NOT exist at spawn time (the same
		// never-created class as usque's workDir — the
		// owner's aether fallback carried the identical
		// chdir defect, masked only because usque failed
		// first). The service must create it.
		dir := freshPath("user-data", "aether-ralysnd")
		env := map[string]string{
			"RUST_BACKTRACE":         "1",
			"RUST_LOG":               "info,aether::prober=trace",
			"AETHER_SOCKS":           "127.0.0.1:20810",
			"AETHER_PROTOCOL":        "masque",
			"AETHER_SCAN":            "turbo",
			"AETHER_IP":              "v4",
			"AETHER_QUICK_RECONNECT": "1",
			"AETHER_CONFIG":          filepath.Join(dir, "aether.toml"),
			"AETHER_NOIZE":           "firewall",
			"AETHER_MASQUE_HTTP2":    "0",
			"HOME":                   dir,
			"TMPDIR":                 dir,
		}
		params := map[string]interface{}{"name": "aether", "exe": exe, "args": []string{}, "workDir": dir, "env": env}
		if _, err := probeCall(c, "proc.start", params); err != nil {
			row.Verdict, row.Detail = "FAIL", "proc.start: "+err.Error()
			add(row)
			return
		}
		defer stop("aether")
		ps := observeProc(c, "aether", 10*time.Second)
		// Fix round 2 (B2-residual): ANY exit during the
		// observation window is a FAIL. The round-1 escape
		// hatch (FAIL only for a <5 s exit whose last line
		// matched an env/config fragment list; BLOCKED
		// otherwise) let an aether dying at 5–10 s, or dying
		// with an unlisted last line, ship green.
		if ps.Running {
			// Fix round 3: a still-running aether gets one
			// real data-plane attempt — if its SOCKS port
			// (AETHER_SOCKS, 127.0.0.1:20810) accepts, fetch
			// generate_204 through it; a 204 upgrades the leg
			// to PROVEN. Accepting-but-unfetchable stays
			// SPAWN-ONLY with the fetch error named.
			if conn, derr := net.DialTimeout("tcp", "127.0.0.1:20810", 2*time.Second); derr == nil {
				conn.Close()
				code, ferr := socksFetchURL(20810, "cp.cloudflare.com", 80, "/generate_204")
				switch {
				case ferr == nil && code == 204:
					row.Verdict = "PROVEN"
					row.Detail = fmt.Sprintf("fetch http://cp.cloudflare.com/generate_204 through SOCKS 127.0.0.1:20810 returned 204; prober lastLine=%q", ps.LastErrorLine)
				case ferr != nil:
					row.Verdict = "SPAWN-ONLY"
					row.Detail = fmt.Sprintf("still running with the shell's AETHER_* masque env and SOCKS 127.0.0.1:20810 accepting, but the fetch through it failed: %v; prober lastLine=%q", ferr, ps.LastErrorLine)
				default:
					row.Verdict = "SPAWN-ONLY"
					row.Detail = fmt.Sprintf("still running with the shell's AETHER_* masque env and SOCKS 127.0.0.1:20810 accepting, but the fetch through it returned HTTP %d, want 204; prober lastLine=%q", code, ps.LastErrorLine)
				}
			} else {
				row.Verdict = "SPAWN-ONLY"
				row.Detail = fmt.Sprintf("still running after 10 s with the shell's AETHER_* masque env; lastLine=%q | BLOCKER: the MASQUE identity is external (registration via the shell's --register ladder + Cloudflare endpoint); no local endpoint can prove a session", ps.LastErrorLine)
			}
		} else {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("exited code=%d during the 10 s window with the shell's AETHER_* masque env lastLine=%q — a live aether stays up waiting for its (external) MASQUE session; an exit here is a dead engine, not a blocker", ps.ExitCode, ps.LastErrorLine)
		}
		add(row)
	}()

	// --- openvpn (BUILD 2048): beyond SPAWN-ONLY. The
	// --version spawn stays as a sub-check (a binary that
	// cannot load must still name itself — fix round 2's
	// 0xC0000135 lesson), but the verdict now comes from
	// driving the service's REAL ovpn.* driver with a
	// deterministic-failure config: a syntactically valid
	// client profile (inline throwaway CA + a client
	// certificate/key signed by it — parseable, never
	// handshaken with; the client authentication must exist
	// or the daemon refuses the profile at options parse)
	// pointing at an unreachable loopback
	// endpoint (127.0.0.1:9, the discard port; nothing
	// listens). The daemon CANNOT connect; what the leg
	// asserts is that its failure is VISIBLE end to end:
	//   (i)   the daemon's OWN log lines reach the service —
	//         the 2048 --log-append tail lands them in
	//         service.log as "ovpn-ciprobe stdout: …" lines;
	//   (ii)  the management attach + hold release happened —
	//         ovpn.state leaves "starting" for the driver's
	//         post-release "connecting" (attach() sets that
	//         state only after the password handshake and the
	//         `hold release`), or the session ends failed
	//         carrying the daemon's explicit error — never
	//         one of the attach-failure messages;
	//   (iii) adapter provisioning ran BEFORE spawn — the
	//         tapctl set is snapshotted before ovpn.start
	//         and afterwards must show Ember's named
	//         "Ralysnd Ember OpenVPN" adapter, a changed
	//         set, or the session's adopted adapter named
	//         in service.log (SCAN 2048 F-5: a pre-existing
	//         foreign adapter alone satisfies nothing).
	// A silent exit-1 with no daemon words is a FAIL — that
	// was the owner's 2046 signature across 3 real attempts.
	func() {
		exe := exePath("openvpn", "openvpn.exe")
		row := matrixRow{Engine: "openvpn", Exe: "openvpn/openvpn.exe", Proof: "proc.start --version (sub-check) + ovpn.start through the service driver with a deterministic-failure loopback profile: daemon log lines tailed into service.log + ovpn.state past management attach/hold-release (or the daemon's explicit error) + tapctl adapter provisioned before spawn (BUILD 2048)"}
		if !present(exe) {
			row.Verdict, row.Detail = "MISSING", "exe not in package tree"
			add(row)
			return
		}
		if err := start("openvpn", exe, []string{"--version"}, false); err != nil {
			row.Verdict, row.Detail = "FAIL", "proc.start --version: "+err.Error()
			add(row)
			return
		}
		vps := observeProc(c, "openvpn", 10*time.Second)
		if !vps.Exited || vps.ExitCode != 0 {
			// The exit code IS the sub-check's proof (fix
			// round 2, kept): a non-zero --version exit means
			// the binary cannot load or run, recorded decimal
			// and hex so an NTSTATUS death names itself
			// (0xC0000135 = STATUS_DLL_NOT_FOUND).
			if vps.Running {
				stop("openvpn")
			}
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("--version sub-check failed: exited=%v code=%d (0x%08X) running=%v lastLine=%q | --version must exit 0", vps.Exited, vps.ExitCode, uint32(vps.ExitCode), vps.Running, vps.LastErrorLine)
			add(row)
			return
		}
		versionNote := fmt.Sprintf("--version exited 0 (lastLine=%q);", vps.LastErrorLine)
		cfgDir, err := os.MkdirTemp("", "ember-ci-ovpn")
		if err != nil {
			row.Verdict, row.Detail = "FAIL", versionNote+" mktemp: "+err.Error()
			add(row)
			return
		}
		defer os.RemoveAll(cfgDir)
		// The throwaway PKI is minted for this leg only
		// (mintOvpnLegCerts): a self-signed CA plus a client
		// certificate + key signed by it, inlined as
		// <ca>/<cert>/<key>. The daemon parses them at config
		// load and never gets to handshake (the endpoint is
		// dead), so the key material proves nothing and
		// protects nothing — but the client cert is REQUIRED:
		// without any client authentication the daemon dies at
		// options parse ("No client-side authentication method
		// is specified", CI run 46326438269) before management
		// ever opens, and the leg asserts nothing.
		caPEM, clientCertPEM, clientKeyPEM, merr := mintOvpnLegCerts()
		if merr != nil {
			row.Verdict, row.Detail = "FAIL", versionNote+" mint the leg's throwaway CA + client certificate: "+merr.Error()
			add(row)
			return
		}
		cfgPath := filepath.Join(cfgDir, "ciprobe.ovpn")
		cfg := "client\ndev tun\nproto udp\nremote 127.0.0.1 9\nnobind\nauth-nocache\n<ca>\n" + caPEM + "</ca>\n<cert>\n" + clientCertPEM + "</cert>\n<key>\n" + clientKeyPEM + "</key>\n"
		if err := os.WriteFile(cfgPath, []byte(cfg), 0o644); err != nil {
			row.Verdict, row.Detail = "FAIL", versionNote+" write config: "+err.Error()
			add(row)
			return
		}
		marker := logMarker("openvpn")
		// Self-diagnosing failure detail (BUILD 2048 CI fix
		// round): the leg's first CI run failed with only
		// "the state never left starting" — no daemon words
		// quoted, no adapter state, no way to tell WHY. Every
		// assertion failure from here on goes through diag(),
		// which quotes the daemon's own tailed log lines (the
		// last ~8 observed), the daemon's stated fatal reason
		// verbatim when one appears in those lines, the
		// ovpn.state sequence observed, and the final tapctl
		// adapter list — the leg explains itself.
		var daemonTail []string
		daemonLineCount := 0
		var stateSeq []string
		var adapterNames []string // nil until the final tapctl list is read
		fatalReason := ""
		lastState, terminalState, terminalMsg := "", "", ""
		// tapctl diagnostics (BUILD 2048 CI fix round 2): run
		// 46326438269's detail ended "final tapctl adapters:
		// (tapctl lists no adapters)" even though provisioning
		// had pinned --windows-driver wintun, i.e. an adapter
		// WAS returned — the bare parenthetical could not tell
		// a missing tapctl.exe from an empty listing from an
		// invocation error. So: tapctl.exe's presence beside
		// openvpn.exe is statted NOW (before ovpn.start, so
		// every diag() carries it), and the RAW `tapctl list`
		// output (or the invocation error) from step (iii) is
		// quoted whenever the parsed list comes back empty.
		tapctlPath := filepath.Join(filepath.Dir(exe), "tapctl.exe")
		tapctlStat := ""
		if st, serr := os.Stat(tapctlPath); serr == nil {
			tapctlStat = fmt.Sprintf("present beside openvpn.exe (%d bytes)", st.Size())
		} else {
			tapctlStat = fmt.Sprintf("ABSENT beside openvpn.exe (stat: %v)", serr)
		}
		tapctlRaw := ""     // raw `tapctl list` output from step (iii)
		tapctlListErr := "" // the `tapctl list` invocation error, if any
		// SCAN 2048 F-5: snapshot the adapter set BEFORE
		// ovpn.start. Step (iii) is judged against this
		// snapshot (openvpnAdapterProven): a foreign adapter
		// that was already here proves nothing about THIS
		// session's provisioning.
		beforeAdapterNames := []string{}
		beforeTapctlErr := ""
		if bout, berr := tapctlRunner(tapctlPath, "list"); berr != nil {
			beforeTapctlErr = berr.Error()
		} else {
			for _, a := range parseTapctlList(bout) {
				beforeAdapterNames = append(beforeAdapterNames, a.Name)
			}
		}
		diag := func(reason string) string {
			tailText := "(no daemon lines tailed)"
			if len(daemonTail) > 0 {
				tailText = strings.Join(daemonTail, " ⏎ ")
			}
			seqText := "(no ovpn.state observed)"
			if len(stateSeq) > 0 {
				seqText = strings.Join(stateSeq, " -> ")
			}
			adText := "(tapctl list not read)"
			if adapterNames != nil {
				if len(adapterNames) > 0 {
					adText = strings.Join(adapterNames, ", ")
				} else if tapctlListErr != "" {
					adText = fmt.Sprintf("(tapctl lists no adapters; tapctl list invocation error: %s; raw tapctl list output: %q)", tapctlListErr, tapctlRaw)
				} else {
					adText = fmt.Sprintf("(tapctl lists no adapters; raw tapctl list output: %q)", tapctlRaw)
				}
			}
			fatalText := "(none in the tailed lines)"
			if fatalReason != "" {
				fatalText = fmt.Sprintf("%q", fatalReason)
			}
			beforeText := "(tapctl list before ovpn.start unread)"
			if beforeTapctlErr != "" {
				beforeText = fmt.Sprintf("(before-list invocation error: %s)", beforeTapctlErr)
			} else if len(beforeAdapterNames) > 0 {
				beforeText = strings.Join(beforeAdapterNames, ", ")
			} else {
				beforeText = "(none)"
			}
			return fmt.Sprintf("%s %s | daemon-log tail (last %d of %d tailed lines): %s | daemon-stated-reason: %s | ovpn.state sequence: %s | tapctl adapters before ovpn.start: %s | final tapctl adapters: %s | tapctl.exe: %s | last-state=%q terminal=%q msg=%q",
				versionNote, reason, len(daemonTail), daemonLineCount, tailText, fatalText, seqText, beforeText, adText, tapctlStat, lastState, terminalState, terminalMsg)
		}
		if _, err := probeCall(c, "ovpn.start", map[string]interface{}{
			"name": "ciprobe", "exe": exe, "configPath": cfgPath, "workDir": cfgDir,
		}); err != nil {
			// A refusal here already names its stage —
			// provisioning failures surface as "provision the
			// OpenVPN adapter: …" before any spawn (ovpn.go).
			row.Verdict, row.Detail = "FAIL", diag("ovpn.start refused: "+err.Error())
			add(row)
			return
		}
		defer func() { _, _ = probeCall(c, "ovpn.stop", map[string]interface{}{"name": "ciprobe"}) }()
		// (ii) watch the driver's state machine. "connecting"
		// is published by attach() ONLY after the management
		// password handshake succeeded and `hold release` was
		// sent — observing it (or auth/connected beyond it)
		// is the attach proof. A terminal "failed" is the
		// daemon's explicit error only when its message did
		// not come from the attach path itself (every
		// attach-failure message starts "the management
		// channel").
		sawPastAttach := false
		// Poll across the service's NEW management attach
		// budget (~30 s, raised from ~10 s in the 2048 CI fix
		// round) plus propagation margin — ~45 s total —
		// before assertion (ii) is judged; a terminal state
		// still ends the poll early. Every distinct state is
		// recorded in stateSeq for the failure detail.
		stateDeadline := time.Now().Add(45 * time.Second)
		for time.Now().Before(stateDeadline) {
			raw, err := probeCall(c, "ovpn.state", map[string]interface{}{"name": "ciprobe"})
			if err == nil {
				var st ovpnState
				if jerr := json.Unmarshal(raw, &st); jerr == nil {
					if st.State != lastState {
						stateSeq = append(stateSeq, st.State)
					}
					lastState = st.State
					switch st.State {
					case "connecting", "auth", "connected":
						sawPastAttach = true
					case "failed", "exited":
						terminalState, terminalMsg = st.State, st.Message
					}
				}
			}
			if terminalState != "" {
				break
			}
			time.Sleep(500 * time.Millisecond)
		}
		daemonError := terminalState == "failed" && terminalMsg != "" && !strings.HasPrefix(terminalMsg, "the management channel")
		attachOK := sawPastAttach || daemonError
		// (i) the daemon's words in service.log. The tailer
		// re-emits each --log-append line as
		// "ember-service: ovpn-ciprobe stdout: …"; poll past
		// the state window because the tailer's final drain
		// lands on session end.
		markerSeen := false
		// collectDaemonLines rebuilds the leg's view of the
		// daemon's words from the service.log window: total
		// count, the last 8 lines verbatim (daemonTail, for
		// the failure detail), and the daemon's stated fatal
		// reason when a line carries one.
		collectDaemonLines := func() {
			chunk, found := logSince(marker)
			if !found {
				return
			}
			markerSeen = true
			daemonLineCount = 0
			daemonTail = nil
			fatalReason = ""
			for _, ln := range strings.Split(chunk, "\n") {
				i := strings.Index(ln, "ovpn-ciprobe stdout: ")
				if i < 0 {
					continue
				}
				daemonLineCount++
				text := strings.TrimSpace(ln[i+len("ovpn-ciprobe stdout: "):])
				daemonTail = append(daemonTail, text)
				if len(daemonTail) > 8 {
					daemonTail = daemonTail[len(daemonTail)-8:]
				}
				if fatalReason == "" {
					for _, frag := range []string{"Options error", "Exiting due to fatal error", "Cannot open TUN/TAP"} {
						if strings.Contains(text, frag) {
							fatalReason = text
							break
						}
					}
				}
			}
		}
		logDeadline := time.Now().Add(20 * time.Second)
		for {
			collectDaemonLines()
			if daemonLineCount > 0 {
				if terminalState != "" {
					// The tailer's final drain lands on
					// session end: one grace re-read so the
					// tail (and any fatal line) is complete
					// before the detail quotes it.
					time.Sleep(1 * time.Second)
					collectDaemonLines()
				}
				break
			}
			if time.Now().After(logDeadline) {
				break
			}
			time.Sleep(500 * time.Millisecond)
		}
		daemonLines := daemonLineCount
		daemonSample := ""
		for _, text := range daemonTail {
			if daemonSample == "" || strings.Contains(text, "OpenVPN") {
				daemonSample = text
			}
		}
		if len(daemonSample) > 180 {
			daemonSample = daemonSample[:180]
		}
		// (iii) the adapter provisioning left behind: read
		// tapctl's own listing (the same parser the service's
		// provisioning uses — ovpn.go) and judge it against
		// the BEFORE snapshot + the session's adopted name
		// surfaced from service.log (SCAN 2048 F-5,
		// openvpnAdapterProven). The pre-fix leg passed on
		// ANY adapter in the after list, including a foreign
		// one that predated the session.
		adapterOK := false
		adapterNote := ""
		if out, terr := tapctlRunner(tapctlPath, "list"); terr != nil {
			tapctlRaw, tapctlListErr = out, terr.Error()
			adapterNames = []string{} // read, but unusable: diag() quotes the error + raw output
			adapterNote = fmt.Sprintf("tapctl list beside openvpn.exe failed: %v", terr)
		} else {
			tapctlRaw = out
			adapterNames = []string{}
			for _, a := range parseTapctlList(out) {
				adapterNames = append(adapterNames, a.Name)
			}
			adopted := ""
			if chunk, found := logSince(marker); found {
				adopted = adoptedAdapterName(chunk)
			}
			adapterOK, adapterNote = openvpnAdapterProven(beforeAdapterNames, adapterNames, adopted)
		}
		switch {
		case !markerSeen:
			row.Verdict = "BLOCKED"
			row.Detail = diag("the probe's service.log marker never became readable (rotation or logging failure) — the daemon-voice assertion cannot be made for this window")
		case daemonLines == 0:
			row.Verdict = "FAIL"
			row.Detail = diag("ovpn.start ran but ZERO daemon log lines reached service.log — the silent-daemon signature of the owner's 2046 attempts; the 2048 --log-append voice is not in the running service")
		case !attachOK:
			row.Verdict = "FAIL"
			row.Detail = diag("the daemon spoke but the management attach + hold release was never proven within the ~45 s state poll (the service's ~30 s attach budget + propagation margin): the state never left \"starting\" for the post-release states and no daemon error was reported")
		case !adapterOK:
			row.Verdict = "FAIL"
			row.Detail = diag(fmt.Sprintf("daemon voice + attach proven but adapter provisioning is not evidenced: %s", adapterNote))
		default:
			row.Verdict = "PROVEN"
			row.Detail = fmt.Sprintf("%s the daemon's own words reached service.log (%d tailed lines, e.g. %q); ovpn.state progressed past management attach + hold release (last state %q, terminal %q msg %q); %s — the deterministic loopback failure is fully visible, never a silent exit-1", versionNote, daemonLines, daemonSample, lastState, terminalState, terminalMsg, adapterNote)
		}
		add(row)
	}()

	// --- lanternd: through the service's lantern.* driver,
	// exactly as the shell starts it, plus an allow-listed
	// status call when the daemon stays up.
	func() {
		exe := exePath("lantern", "lanternd.exe")
		row := matrixRow{Engine: "lanternd", Exe: "lantern/lanternd.exe", Proof: "lantern.start (service driver) + poll lantern.call GET /vpn/status up to 25 s until the daemon API answers"}
		if !present(exe) {
			row.Verdict, row.Detail = "MISSING", "exe not in package tree"
			add(row)
			return
		}
		// BUILD 2047 + adversarial fix (review B2): the leg
		// uses the SHIPPED data path — %ProgramData%\Lantern,
		// upstream's default, the exact dir the shell's
		// prepareLanternData bridge hands the service. The
		// pre-fix leg used a Temp user-data path, so the
		// shipped shape (dirsecurity's secured-directory
		// protocol on a ProgramData dir, paid by the daemon
		// at first start inside the service's readiness wait)
		// was exercised nowhere. Any stale dir from an
		// earlier run is removed first: the fresh-install
		// condition (dir does NOT exist at lantern.start)
		// is preserved, and the leg cleans up after itself.
		// CI fix round 2: a stale dir left by an earlier
		// POISON cycle can wear the fabricated owner + an
		// excluding DACL, which RemoveAll alone cannot
		// remove — the poison cleanup resets it first.
		dataDir := filepath.Join(os.Getenv("ProgramData"), "Lantern")
		_ = cleanupPoisonedLanternDir(dataDir)
		_ = os.RemoveAll(dataDir)
		defer os.RemoveAll(dataDir)
		_, err := probeCall(c, "lantern.start", map[string]interface{}{
			"exe": exe, "args": []string{"run", "--data-path", dataDir, "--log-path", filepath.Join(dataDir, "logs")},
			"env": map[string]string{}, "workDir": filepath.Dir(exe),
		})
		if err != nil {
			row.Verdict, row.Detail = "FAIL", "lantern.start: "+err.Error()
			add(row)
			return
		}
		defer func() { _, _ = probeCall(c, "lantern.stop", nil) }()
		// Fix round 3: poll lantern.call GET /vpn/status for
		// up to ~25 s until the daemon API ANSWERS (any HTTP
		// status — the call returning a lanternCallResult at
		// all is the proof the h2c transport works). Before
		// the h2c client fix every call died with EOF and this
		// leg still stamped SPAWN-ONLY; now an unanswered
		// window is a FAIL carrying the last call error
		// verbatim, and a daemon exit during the window is a
		// FAIL (fix round 2, kept).
		answered := false
		answerStatus := 0
		var lastCallErr error
		deadline := time.Now().Add(25 * time.Second)
		for time.Now().Before(deadline) {
			if ps := procStateOf(c, "lanternd"); ps.Exited && !ps.Running {
				row.Verdict = "FAIL"
				row.Detail = fmt.Sprintf("daemon exited code=%d during the 25 s window lastLine=%q — the daemon must stay up under the service driver; only a SESSION needs Lantern's external network, and a dead daemon never reaches one", ps.ExitCode, ps.LastErrorLine)
				add(row)
				return
			}
			raw, err := probeCall(c, "lantern.call", map[string]interface{}{"method": "GET", "path": "/vpn/status"})
			if err == nil {
				var res lanternCallResult
				if jerr := json.Unmarshal(raw, &res); jerr == nil {
					answered, answerStatus = true, res.Status
					break
				}
				lastCallErr = fmt.Errorf("unparsable lantern.call result %q", string(raw))
			} else {
				lastCallErr = err
			}
			time.Sleep(500 * time.Millisecond)
		}
		if answered {
			row.Verdict = "SPAWN-ONLY"
			row.Detail = fmt.Sprintf("daemon API answers over h2c (HTTP %d via lantern.call); a VPN session needs Lantern's external network", answerStatus)
		} else {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("daemon API never answered in the 25 s window; last lantern.call error: %v", lastCallErr)
		}
		add(row)
	}()

	// --- lanternd POISON (BUILD 2048, BLOCKING): the owner's
	// PC failure precondition, reproduced exactly. The fresh
	// leg above starts from a MISSING data dir; on the
	// owner's PC the dir already EXISTED at first launch,
	// created by the 2047 renderer's prepareLanternData
	// bridge in the user's context and therefore owned by
	// the user's (non-admin) SID — and radiance's
	// dirsecurity, judging for a SYSTEM daemon, trusts only
	// SYSTEM / Administrators owners, so lanternd exited
	// code 1 with "unsafe path: C:\ProgramData\Lantern is
	// owned by S-1-5-21-…" before its pipe ever appeared.
	// This leg pre-creates the same shipped data dir owned
	// by a fabricated non-admin SID with a full-control DACL
	// for that SID (fabricatePoisonedLanternDir — the
	// renderer/user-created shape), then drives the SAME lantern.start +
	// lantern.call GET /vpn/status poll as the fresh leg.
	// PASS (PROVEN) requires BOTH the daemon API answering
	// AND the service's repair line in service.log naming
	// this leg's fabricated previous owner — the 2048
	// prepare/repair is the only path from that precondition
	// to a live daemon. On the 2047 tree this leg FAILS with
	// the dirsecurity signature: the daemon exits during the
	// window and its exit + last line (the "unsafe path …
	// is owned by" line) land in the detail.
	func() {
		exe := exePath("lantern", "lanternd.exe")
		row := matrixRow{Engine: "lanternd-poison", Exe: "lantern/lanternd.exe", Proof: "pre-create %ProgramData%\\Lantern owned by fabricated non-admin SID " + poisonLanternSID + " (full-control DACL) -> lantern.start + poll lantern.call GET /vpn/status up to 25 s + 'ownership REPAIRED previous-owner=<fabricated SID>' asserted in service.log (BUILD 2048 BLOCKING)"}
		if !present(exe) {
			row.Verdict, row.Detail = "MISSING", "exe not in package tree"
			add(row)
			return
		}
		dataDir := filepath.Join(os.Getenv("ProgramData"), "Lantern")
		// CI fix round 2: a PREVIOUS run's poison cycle can
		// leave this dir owned by the fabricated SID with an
		// excluding DACL, which a plain RemoveAll cannot
		// remove — reset any such leftover to this process's
		// own SID + a permissive DACL (and remove it) first.
		_ = cleanupPoisonedLanternDir(dataDir)
		_ = os.RemoveAll(dataDir)
		// Cleanup discipline: after a successful start the
		// dir is SYSTEM-owned with Administrators full control
		// (the service's repair), so this RemoveAll works; it
		// is deferred first so it also runs when fabrication
		// itself fails midway. The poison cleanup is deferred
		// AFTER it (round 2): defers run LIFO, so the cleanup
		// — reset the owner/DACL, then remove — executes
		// BEFORE this RemoveAll, and a dir still wearing the
		// fabricated owner + excluding DACL (failed/repaired
		// cycle) is removable instead of leaking into the
		// next run.
		defer os.RemoveAll(dataDir)
		defer func() { _ = cleanupPoisonedLanternDir(dataDir) }()
		// The helper creates the dir itself and hands it the
		// fabricated owner + DACL, returning the owner it read
		// back. A fabrication failure names the probe token's
		// privilege reality (held/enabled per privilege) so a
		// repeat failure is self-diagnosing instead of a bare
		// exception — the first CI run died exactly there
		// (PrivilegeNotHeldException from the old PowerShell
		// fabrication, with no way to tell a not-held privilege
		// from a defective enable).
		fabricatedOwner, fabricatedDACL, ferr := fabricatePoisonedLanternDir(dataDir, poisonLanternSID)
		if ferr != nil {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("the poison precondition could not be fabricated, so this leg asserts nothing about the service: %v | probe token privileges: %s", ferr, poisonTokenPrivilegeSummary())
			add(row)
			return
		}
		if fabricatedOwner != poisonLanternSID {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("fabrication read back owner %q, want the fabricated %q — the precondition is not the one this leg claims | probe token privileges: %s", fabricatedOwner, poisonLanternSID, poisonTokenPrivilegeSummary())
			add(row)
			return
		}
		if fabricatedDACL == "" {
			row.Verdict = "FAIL"
			row.Detail = "fabrication returned no DACL read-back summary — the DACL half of the poison precondition is unverified (SCAN 2048 F-7)"
			add(row)
			return
		}
		marker := logMarker("lantern-poison")
		_, err := probeCall(c, "lantern.start", map[string]interface{}{
			"exe": exe, "args": []string{"run", "--data-path", dataDir, "--log-path", filepath.Join(dataDir, "logs")},
			"env": map[string]string{}, "workDir": filepath.Dir(exe),
		})
		if err != nil {
			row.Verdict, row.Detail = "FAIL", "lantern.start against the poisoned data dir: "+err.Error()
			add(row)
			return
		}
		defer func() { _, _ = probeCall(c, "lantern.stop", nil) }()
		answered := false
		answerStatus := 0
		var lastCallErr error
		deadline := time.Now().Add(25 * time.Second)
		for time.Now().Before(deadline) {
			if ps := procStateOf(c, "lanternd"); ps.Exited && !ps.Running {
				row.Verdict = "FAIL"
				row.Detail = fmt.Sprintf("daemon exited code=%d during the 25 s window against the poisoned data dir (owner %s) lastLine=%q — the owner's PC failure: radiance dirsecurity refuses a non-SYSTEM/non-Administrators owner and the 2048 prepare/repair did not save the start", ps.ExitCode, poisonLanternSID, ps.LastErrorLine)
				add(row)
				return
			}
			raw, err := probeCall(c, "lantern.call", map[string]interface{}{"method": "GET", "path": "/vpn/status"})
			if err == nil {
				var res lanternCallResult
				if jerr := json.Unmarshal(raw, &res); jerr == nil {
					answered, answerStatus = true, res.Status
					break
				}
				lastCallErr = fmt.Errorf("unparsable lantern.call result %q", string(raw))
			} else {
				lastCallErr = err
			}
			time.Sleep(500 * time.Millisecond)
		}
		if !answered {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("daemon API never answered in the 25 s window against the poisoned data dir (owner %s); last lantern.call error: %v", poisonLanternSID, lastCallErr)
			add(row)
			return
		}
		chunk, markerFound := logSince(marker)
		if !markerFound {
			row.Verdict = "BLOCKED"
			row.Detail = "the daemon API answered, but the probe's service.log marker never became readable (rotation or logging failure) — the repair-evidence assertion cannot be made for this window, so this leg asserts nothing"
			add(row)
			return
		}
		if !strings.Contains(chunk, "lantern data dir ownership REPAIRED") || !strings.Contains(chunk, "previous-owner="+poisonLanternSID) {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("daemon API answers (HTTP %d) but service.log carries no 'lantern data dir ownership REPAIRED … previous-owner=%s' line after the probe marker — the daemon is up without the 2048 repair having run, so the poison precondition was not what got fixed", answerStatus, poisonLanternSID)
			add(row)
			return
		}
		row.Verdict = "PROVEN"
		row.Detail = fmt.Sprintf("data dir pre-created owned by fabricated non-admin SID %s (%s — owner AND DACL read back, SCAN 2048 F-7); the service repaired the ownership (REPAIRED line in service.log naming that previous owner) and the daemon API answers over h2c (HTTP %d via lantern.call) — the owner's PC precondition no longer kills the daemon", poisonLanternSID, fabricatedDACL, answerStatus)
		add(row)
	}()

	// --- amneziawg: bare spawn (usage exit) + a wg.start
	// attempt with a generated local config.
	func() {
		exe := exePath("wireguard", "amneziawg.exe")
		row := matrixRow{Engine: "amneziawg", Exe: "wireguard/amneziawg.exe", Proof: "proc.start (bare) + wg.start/wg.state with a generated local conf"}
		if !present(exe) {
			row.Verdict, row.Detail = "MISSING", "exe not in package tree"
			add(row)
			return
		}
		if err := start("amneziawg", exe, []string{}, false); err != nil {
			row.Verdict, row.Detail = "FAIL", "proc.start: "+err.Error()
			add(row)
			return
		}
		ps := observeProc(c, "amneziawg", 8*time.Second)
		detail := fmt.Sprintf("bare spawn: running=%v exited=%v code=%d lastLine=%q", ps.Running, ps.Exited, ps.ExitCode, ps.LastErrorLine)
		conf := "[Interface]\nPrivateKey = " + wgPrivKey() + "\nAddress = 10.66.0.2/32\n\n[Peer]\nPublicKey = " + wgKey() + "\nEndpoint = 127.0.0.1:51820\nAllowedIPs = 0.0.0.0/0\n"
		// Fix round 2 (B2-residual): the wg.start outcome
		// DECIDES the verdict — round 1 stamped SPAWN-ONLY
		// unconditionally and merely appended a wg.start error
		// to the detail text, so a refused start shipped green.
		verdict := "SPAWN-ONLY"
		if _, err := probeCall(c, "wg.start", map[string]interface{}{"name": "ciprobe", "confText": conf}); err != nil {
			detail += " | wg.start: " + err.Error()
			verdict = "FAIL"
		} else {
			var stRaw json.RawMessage
			deadline := time.Now().Add(15 * time.Second)
			state := ""
			for time.Now().Before(deadline) {
				stRaw, _ = probeCall(c, "wg.state", map[string]interface{}{"name": "ciprobe"})
				var ws struct {
					State string `json:"state"`
				}
				_ = json.Unmarshal(stRaw, &ws)
				state = ws.State
				if state == "running" {
					break
				}
				time.Sleep(500 * time.Millisecond)
			}
			detail += " | wg.state after start: " + state + " (" + string(stRaw) + ")"
			if state != "running" {
				verdict = "FAIL"
				detail += " | wg.start returned no error but wg.state never reported running"
			}
			_, _ = probeCall(c, "wg.stop", map[string]interface{}{"name": "ciprobe"})
		}
		row.Verdict = verdict
		row.Detail = detail + " | BLOCKER for a traffic proof: the generated peer is a local endpoint with no WireGuard peer listening — a handshake needs a real peer (external)"
		add(row)
	}()

	// --- warp (BUILD 2047, extended 2048): the WARP page's
	// service path — warp.register mints/reuses the
	// Cloudflare identity service-side and returns it. On
	// the owner's PC this flow left NO trace at all; here it
	// is driven end-to-end and the service's "warp.register
	// OK" log line is asserted in service.log, so a silent
	// no-trace outcome can never ship again. BUILD 2048 adds
	// the second connect cycle asserting the register-once
	// invariant (see the weakening note inside the leg).
	// Registration talks to the external Cloudflare API: a
	// refusal there is BLOCKED with the verbatim error.
	func() {
		row := matrixRow{Engine: "warp", Exe: "(service driver)", Proof: "warp.register through the pipe (returns the profile) + 'warp.register OK' asserted in service.log after a probe marker + wg.start with the registered profile (conf mirrors warpProfile.confText incl. the AWG junk lines) reaching SCM running AND a direct fetch of http://cp.cloudflare.com/generate_204 returning 204 while the tunnel is up (OS-routed through it — SCAN 2048 F-3; SCM running alone is NOT proven) — in TWO connect cycles; cycle 2 registers with force=true and must be served from the store ('stored identity reused', NO fresh registration, full identity compared) (BUILD 2048 register-once)"}
		// BUILD 2048 weakening, stated plainly: the owner's
		// second failure happened after an app/service
		// RESTART, and a restart cycle is not drivable from
		// this probe — the service under test is a console
		// process owned by scripts/build-windows.ps1, and the
		// pipe protocol carries no restart verb. The
		// strongest equivalent the probe CAN drive is two
		// full connect cycles (register → conf → wg.start →
		// running → wg.stop) against the long-lived service,
		// the second registering with force=true — the exact
		// call shape that re-registered on the owner's PC and
		// died on his DNS hiccup. The reuse decision is a
		// pure function of the on-disk store's validity
		// (warp.go stored()), which a restarted service reads
		// identically, so the invariant proven here is the
		// one a restart exercises.
		//
		// H5 (kept): registration alone is not the WARP proof
		// — each cycle also runs the registered profile
		// through the wg driver, the shell's exact next step,
		// and requires the tunnel service to reach SCM
		// running.
		//
		// SCAN 2048 F-3: SCM running alone is NOT the proof
		// either — that was the owner's exact 2047 failure
		// ("WARP stamps connected but NOTHING loads") passing
		// as PROVEN. runCycle therefore also fetches
		// cp.cloudflare.com/generate_204 DIRECTLY (no proxy:
		// the OS routing table decides, and the profile's
		// AllowedIPs 0.0.0.0/0, ::/0 put the default route
		// through the tunnel while it is up) and returns the
		// proof note; an empty note + the reason means the
		// cycle reached SCM running with NO data plane, and
		// the row then reports SPAWN-ONLY, never PROVEN.
		// wg.state carries no handshake/byte counters, so a
		// handshake-recency assertion is not available from
		// the probe's position — the fetch is the proof.
		// runCycle returns (proof, noProofReason, err):
		// err != "" shape is a hard failure (refused start /
		// never running); proof == "" with err == nil means
		// SCM running was reached but no data plane was
		// proven, with noProofReason saying why.
		runCycle := func(p warpProbeProfile) (string, string, error) {
			if _, err := probeCall(c, "wg.start", map[string]interface{}{"name": "warp", "confText": warpProbeConfText(p)}); err != nil {
				return "", "", fmt.Errorf("wg.start with the registered WARP profile refused: %w", err)
			}
			state := ""
			deadline := time.Now().Add(20 * time.Second)
			for time.Now().Before(deadline) {
				stRaw, _ := probeCall(c, "wg.state", map[string]interface{}{"name": "warp"})
				var ws struct {
					State string `json:"state"`
				}
				_ = json.Unmarshal(stRaw, &ws)
				state = ws.State
				if state == "running" {
					break
				}
				time.Sleep(500 * time.Millisecond)
			}
			if state != "running" {
				_, _ = probeCall(c, "wg.stop", map[string]interface{}{"name": "warp"})
				return "", "", fmt.Errorf("wg.start accepted the WARP profile but the tunnel service never reached running (last state %q)", state)
			}
			// Through-tunnel proof: poll the direct 204
			// fetch while the tunnel is up (handshake +
			// route settle get a bounded window).
			fetchDeadline := time.Now().Add(45 * time.Second)
			var code int
			var ferr error
			for time.Now().Before(fetchDeadline) {
				if code, ferr = directGenerate204(); ferr == nil && code == 204 {
					return "direct fetch of http://cp.cloudflare.com/generate_204 returned 204 while the tunnel service was running (OS-routed through the tunnel)", "", nil
				}
				time.Sleep(1 * time.Second)
			}
			if ferr != nil {
				return "", fmt.Sprintf("the through-tunnel fetch failed while the tunnel service was SCM running: %v", ferr), nil
			}
			return "", fmt.Sprintf("the through-tunnel fetch returned HTTP %d while the tunnel service was SCM running, want 204", code), nil
		}
		stopAndSettle := func() {
			_, _ = probeCall(c, "wg.stop", map[string]interface{}{"name": "warp"})
			deadline := time.Now().Add(15 * time.Second)
			for time.Now().Before(deadline) {
				stRaw, _ := probeCall(c, "wg.state", map[string]interface{}{"name": "warp"})
				var ws struct {
					State string `json:"state"`
				}
				_ = json.Unmarshal(stRaw, &ws)
				if ws.State != "running" {
					return
				}
				time.Sleep(500 * time.Millisecond)
			}
		}
		marker := logMarker("warp")
		raw, err := probeCall(c, "warp.register", map[string]interface{}{"force": false})
		if err != nil {
			row.Verdict = "BLOCKED"
			row.Detail = "warp.register refused: " + err.Error() + " — registration depends on the external Cloudflare client API"
			add(row)
			return
		}
		var prof warpProbeProfile
		if jerr := json.Unmarshal(raw, &prof); jerr != nil || prof.PeerPublicKey == "" || prof.Endpoint == "" {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("warp.register answered but the profile is unusable (parse=%v peer=%q endpoint=%q)", jerr, prof.PeerPublicKey, prof.Endpoint)
			add(row)
			return
		}
		chunk, markerFound := logSince(marker)
		if !markerFound {
			row.Verdict = "BLOCKED"
			row.Detail = "the probe's service.log marker never became readable (rotation or logging failure) — the observability assertion cannot be made for this window"
			add(row)
			return
		}
		if !strings.Contains(chunk, "warp.register OK") {
			row.Verdict = "FAIL"
			row.Detail = "warp.register succeeded but service.log carries no 'warp.register OK' line after the probe marker — the 2047 observability fix is not in the running service"
			add(row)
			return
		}
		proof1, noProof1, err := runCycle(prof)
		if err != nil {
			row.Verdict, row.Detail = "FAIL", "connect cycle 1: "+err.Error()
			add(row)
			return
		}
		stopAndSettle()
		// Connect cycle 2 — the BUILD 2048 no-re-register
		// assertion. warp.register is called with force=true
		// (the call shape that re-registered on the owner's
		// PC while a valid profile existed); under the
		// register-once invariant it must be served from the
		// store: the SAME identity returned, the reuse line
		// in service.log after this cycle's marker, and NO
		// fresh-registration line anywhere in the window.
		marker2 := logMarker("warp-cycle2")
		raw2, err := probeCall(c, "warp.register", map[string]interface{}{"force": true})
		if err != nil {
			row.Verdict = "FAIL"
			row.Detail = "connect cycle 2: warp.register (force=true) against a valid stored identity refused: " + err.Error() + " — under the 2048 register-once invariant this call is served from the store with no network at all; a refusal here is the owner's DNS-hiccup failure shape (a needless re-registration breaking a working connect)"
			add(row)
			return
		}
		var prof2 warpProbeProfile
		if jerr := json.Unmarshal(raw2, &prof2); jerr != nil || warpIdentityMismatch(prof, prof2) != "" {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("connect cycle 2: warp.register returned a DIFFERENT identity (parse=%v, first differing field: %s; endpoint %q, want the stored %q) — a fresh registration happened under the hood despite a valid stored identity (SCAN 2048 F-7: PrivateKey/PublicKey/PeerPublicKey/Endpoint/AddressV4 all compared)", jerr, warpIdentityMismatch(prof, prof2), prof2.Endpoint, prof.Endpoint)
			add(row)
			return
		}
		chunk2, marker2Found := logSince(marker2)
		if !marker2Found {
			row.Verdict = "BLOCKED"
			row.Detail = "the probe's cycle-2 service.log marker never became readable (rotation or logging failure) — the no-re-register assertion cannot be made for this window"
			add(row)
			return
		}
		if strings.Contains(chunk2, "new identity registered") {
			row.Verdict = "FAIL"
			row.Detail = "connect cycle 2: service.log records a FRESH network registration ('new identity registered') after the cycle-2 marker, although a valid stored identity existed — the 2048 register-once invariant is not in the running service"
			add(row)
			return
		}
		if !strings.Contains(chunk2, "stored identity reused") {
			row.Verdict = "FAIL"
			row.Detail = "connect cycle 2: warp.register succeeded but service.log carries no 'stored identity reused' line after the cycle-2 marker — the registration was not observably served from the store"
			add(row)
			return
		}
		proof2, noProof2, err := runCycle(prof2)
		if err != nil {
			row.Verdict, row.Detail = "FAIL", "connect cycle 2: "+err.Error()
			add(row)
			return
		}
		stopAndSettle()
		if proof1 == "" || proof2 == "" {
			// SCAN 2048 F-3: SCM running in both cycles but
			// no through-tunnel data plane in at least one —
			// SPAWN-ONLY with the reason, never PROVEN.
			reason := noProof1
			which := "cycle 1"
			if proof1 != "" {
				reason, which = noProof2, "cycle 2"
			}
			row.Verdict = "SPAWN-ONLY"
			row.Detail = fmt.Sprintf("identity registered/reused (endpoint %s, v4 %s), attempt visible in service.log, the registered profile's tunnel service reached SCM running via wg.start in both cycles, and cycle 2's register was served from the store (same full identity, 'stored identity reused' logged, NO fresh registration) — but NO through-tunnel proof in %s: %s. SCM running alone is not a data plane (the owner's 2047 shape), so this row is SPAWN-ONLY, not PROVEN", prof.Endpoint, prof.AddressV4, which, reason)
			add(row)
			return
		}
		row.Verdict = "PROVEN"
		row.Detail = fmt.Sprintf("identity registered/reused (endpoint %s, v4 %s), attempt visible in service.log; cycle 1: wg.start reached SCM running and %s; cycle 2's warp.register (force=true) was served from the store — same full identity returned, 'stored identity reused' logged, NO fresh registration — wg.start reached running again and %s", prof.Endpoint, prof.AddressV4, proof1, proof2)
		add(row)
	}()

	// --- warp migration leg (BUILD 2049, study delta2049-warp.md
	// §6 T8): the owner's actual 2048 defect, driven end-to-end.
	// The service store is seeded with the exact 2047 shape
	// (structurally complete; NO deviceId, NO token, NO
	// warpEnabled marker). Cycle 1's register must HEAL it —
	// log the re-mint, return a NEW identity with provenance
	// "reminted", and leave a marked store on disk — and the
	// healed profile must run a tunnel cycle. Cycle 2
	// (force=true) must then reuse the HEALED identity with
	// provenance "verified", 'stored identity reused' logged
	// and NO second re-mint. On the pre-2049 service this leg
	// FAILs at the first assertion: register serves the seeded
	// legacy identity with zero network calls. The pre-seed
	// store is restored when the leg ends.
	func() {
		row := matrixRow{Engine: "warp (2047-store migration)", Exe: "(service driver)", Proof: "seed %ProgramData%\\Ralysnd Ember\\warp.json with the 2047 shape (no deviceId/token/marker) -> warp.register must log the re-mint and return a NEW identity (provenance 'reminted') leaving deviceId+warpEnabled on disk + wg.start cycle with a through-tunnel fetch attempt; cycle 2 (force=true) reuses the HEALED identity (provenance 'verified', 'stored identity reused', NO second re-mint) + wg.start cycle"}
		storePath := filepath.Join(os.Getenv("ProgramData"), "Ralysnd Ember", "warp.json")
		backup, backupErr := os.ReadFile(storePath)
		defer func() {
			if backupErr == nil {
				_ = os.WriteFile(storePath, backup, 0o600)
			} else {
				_ = os.Remove(storePath)
			}
		}()
		const legacyPriv = "legacy2047priv="
		seed, _ := json.Marshal(map[string]interface{}{
			"privateKey":    legacyPriv,
			"publicKey":     "legacy2047pub=",
			"addressV4":     "172.16.0.2",
			"peerPublicKey": "legacy2047peer=",
			"endpoint":      "engage.cloudflareclient.com:2408",
		})
		if err := os.MkdirAll(filepath.Dir(storePath), 0o755); err != nil {
			row.Verdict, row.Detail = "BLOCKED", "cannot create the store directory to seed the 2047-shaped identity: "+err.Error()
			add(row)
			return
		}
		if err := os.WriteFile(storePath, seed, 0o600); err != nil {
			row.Verdict, row.Detail = "BLOCKED", "cannot seed the 2047-shaped warp store: "+err.Error()
			add(row)
			return
		}
		runCycle := func(p warpProbeProfile) (string, string, error) {
			if _, err := probeCall(c, "wg.start", map[string]interface{}{"name": "warp", "confText": warpProbeConfText(p)}); err != nil {
				return "", "", fmt.Errorf("wg.start with the healed WARP profile refused: %w", err)
			}
			state := ""
			deadline := time.Now().Add(20 * time.Second)
			for time.Now().Before(deadline) {
				stRaw, _ := probeCall(c, "wg.state", map[string]interface{}{"name": "warp"})
				var ws struct {
					State string `json:"state"`
				}
				_ = json.Unmarshal(stRaw, &ws)
				state = ws.State
				if state == "running" {
					break
				}
				time.Sleep(500 * time.Millisecond)
			}
			if state != "running" {
				_, _ = probeCall(c, "wg.stop", map[string]interface{}{"name": "warp"})
				return "", "", fmt.Errorf("wg.start accepted the healed profile but the tunnel service never reached running (last state %q)", state)
			}
			fetchDeadline := time.Now().Add(45 * time.Second)
			var code int
			var ferr error
			for time.Now().Before(fetchDeadline) {
				if code, ferr = directGenerate204(); ferr == nil && code == 204 {
					return "direct fetch of http://cp.cloudflare.com/generate_204 returned 204 while the tunnel service was running", "", nil
				}
				time.Sleep(1 * time.Second)
			}
			if ferr != nil {
				return "", fmt.Sprintf("the through-tunnel fetch failed while the tunnel service was SCM running: %v", ferr), nil
			}
			return "", fmt.Sprintf("the through-tunnel fetch returned HTTP %d while the tunnel service was SCM running, want 204", code), nil
		}
		stopAndSettle := func() {
			_, _ = probeCall(c, "wg.stop", map[string]interface{}{"name": "warp"})
			deadline := time.Now().Add(15 * time.Second)
			for time.Now().Before(deadline) {
				stRaw, _ := probeCall(c, "wg.state", map[string]interface{}{"name": "warp"})
				var ws struct {
					State string `json:"state"`
				}
				_ = json.Unmarshal(stRaw, &ws)
				if ws.State != "running" {
					return
				}
				time.Sleep(500 * time.Millisecond)
			}
		}

		// Cycle 1 — the heal.
		marker := logMarker("warp-migration")
		raw, err := probeCall(c, "warp.register", map[string]interface{}{"force": false})
		if err != nil {
			row.Verdict = "BLOCKED"
			row.Detail = "warp.register over the seeded 2047 store refused: " + err.Error() + " — the heal's re-mint depends on the external Cloudflare client API"
			add(row)
			return
		}
		var healed warpProbeProfile
		if jerr := json.Unmarshal(raw, &healed); jerr != nil || healed.PeerPublicKey == "" {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("warp.register over the seeded 2047 store answered an unusable profile (parse=%v peer=%q)", jerr, healed.PeerPublicKey)
			add(row)
			return
		}
		if healed.PrivateKey == legacyPriv {
			row.Verdict = "FAIL"
			row.Detail = "warp.register SERVED THE SEEDED 2047 IDENTITY unchanged — the 2049 heal is not in the running service; this is the owner's exact 2048 defect (a pre-full-shape identity register-once serves forever)"
			add(row)
			return
		}
		if healed.IdentitySource != "reminted" {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("healed identity's provenance = %q, want %q (the register result must report that this identity was re-minted, study D5)", healed.IdentitySource, "reminted")
			add(row)
			return
		}
		chunk, markerFound := logSince(marker)
		if !markerFound {
			row.Verdict = "BLOCKED"
			row.Detail = "the probe's service.log marker never became readable (rotation or logging failure) — the heal assertion cannot be made for this window"
			add(row)
			return
		}
		if !strings.Contains(chunk, "predates the full registration shape") || !strings.Contains(chunk, "new identity registered") {
			row.Verdict = "FAIL"
			row.Detail = "service.log after the marker carries no re-mint record for the seeded legacy store (want the 'predates the full registration shape' heal line and a 'new identity registered' line) — the heal was not observably performed"
			add(row)
			return
		}
		onDisk, derr := os.ReadFile(storePath)
		if derr != nil {
			row.Verdict = "FAIL"
			row.Detail = "the warp store is unreadable after the heal: " + derr.Error()
			add(row)
			return
		}
		var diskProf warpProbeProfile
		if jerr := json.Unmarshal(onDisk, &diskProf); jerr != nil || diskProf.DeviceID == "" || !diskProf.WarpEnabled {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("the on-disk store after the heal is not a MARKED identity (parse=%v deviceId=%q warpEnabled=%v) — without the marker the next service start re-grades it unverified", jerr, diskProf.DeviceID, diskProf.WarpEnabled)
			add(row)
			return
		}
		proof1, noProof1, err := runCycle(healed)
		if err != nil {
			row.Verdict, row.Detail = "FAIL", "migration cycle 1: "+err.Error()
			add(row)
			return
		}
		stopAndSettle()

		// Cycle 2 — the healed identity is reused, not re-healed.
		marker2 := logMarker("warp-migration-cycle2")
		raw2, err := probeCall(c, "warp.register", map[string]interface{}{"force": true})
		if err != nil {
			row.Verdict = "FAIL"
			row.Detail = "migration cycle 2: warp.register (force=true) against the healed store refused: " + err.Error()
			add(row)
			return
		}
		var healed2 warpProbeProfile
		if jerr := json.Unmarshal(raw2, &healed2); jerr != nil || warpIdentityMismatch(healed, healed2) != "" {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("migration cycle 2: warp.register returned a DIFFERENT identity than the healed one (parse=%v, first differing field: %s) — the heal did not stick", jerr, warpIdentityMismatch(healed, healed2))
			add(row)
			return
		}
		if healed2.IdentitySource != "verified" {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("migration cycle 2 provenance = %q, want %q (the healed store is verified now)", healed2.IdentitySource, "verified")
			add(row)
			return
		}
		chunk2, marker2Found := logSince(marker2)
		if !marker2Found {
			row.Verdict = "BLOCKED"
			row.Detail = "the probe's cycle-2 service.log marker never became readable — the reuse assertion cannot be made for this window"
			add(row)
			return
		}
		if strings.Contains(chunk2, "new identity registered") || strings.Contains(chunk2, "predates the full registration shape") {
			row.Verdict = "FAIL"
			row.Detail = "migration cycle 2: service.log records ANOTHER re-mint after the cycle-2 marker — the healed identity was healed twice"
			add(row)
			return
		}
		if !strings.Contains(chunk2, "stored identity reused") {
			row.Verdict = "FAIL"
			row.Detail = "migration cycle 2: service.log carries no 'stored identity reused' line after the cycle-2 marker — the healed identity was not observably served from the store"
			add(row)
			return
		}
		proof2, noProof2, err := runCycle(healed2)
		if err != nil {
			row.Verdict, row.Detail = "FAIL", "migration cycle 2: "+err.Error()
			add(row)
			return
		}
		stopAndSettle()
		if proof1 == "" || proof2 == "" {
			reason := noProof1
			which := "cycle 1"
			if proof1 != "" {
				reason, which = noProof2, "cycle 2"
			}
			row.Verdict = "SPAWN-ONLY"
			row.Detail = fmt.Sprintf("the seeded 2047 store HEALED (new marked identity, provenance reminted -> verified, cycle 2 reused it with no second re-mint) and the healed profile's tunnel service reached SCM running in both cycles — but NO through-tunnel proof in %s: %s. SCM running alone is not a data plane, so this row is SPAWN-ONLY, not PROVEN", which, reason)
			add(row)
			return
		}
		row.Verdict = "PROVEN"
		row.Detail = fmt.Sprintf("the seeded 2047 store healed on cycle 1 (re-mint logged, NEW identity endpoint %s v4 %s, provenance 'reminted', deviceId+warpEnabled marker on disk) and %s; cycle 2 (force=true) reused the HEALED identity (provenance 'verified', 'stored identity reused', NO second re-mint) and %s", healed.Endpoint, healed.AddressV4, proof1, proof2)
		add(row)
	}()

	// --- ping/delay path (BUILD 2047, owner addendum 4.3):
	// the shell's per-config delay/speed test spawns a
	// scratch xray named 'xray-speedtest', feeds it a config
	// over stdin, waits for its SOCKS port and fetches through
	// it. On the owner's PC that proc produced no output and
	// was killed after the grace period with nothing proven.
	// This leg drives the identical shape (same proc name,
	// stdin config, SOCKS wait, fetch) against the local
	// target: the scratch port answers and the fetch returns
	// the target body, or the leg FAILs with the proc's last
	// line. (The scratch port here is a CI-local one; the
	// shell's own scratch port was moved off Psiphon's 10811
	// in this build — the collision class is what this leg
	// guards, by never sharing a port with another leg.)
	func() {
		exe := exePath("xray", "xray.exe")
		row := matrixRow{Engine: "ping-delay", Exe: "xray/xray.exe", Proof: "proc.start name=xray-speedtest (stdin config, SOCKS 18084) + SOCKS-answer wait + fetch to local HTTP target — the shell delay-test shape"}
		if !present(exe) {
			row.Verdict, row.Detail = "MISSING", "exe not in package tree"
			add(row)
			return
		}
		cfg := `{"log":{"loglevel":"warning"},"inbounds":[{"tag":"socks-in","listen":"127.0.0.1","port":18084,"protocol":"socks","settings":{"auth":"noauth","udp":false}}],"outbounds":[{"tag":"direct","protocol":"freedom"}]}`
		if err := start("xray-speedtest", exe, []string{"run", "-config", "stdin:"}, true); err != nil {
			row.Verdict, row.Detail = "FAIL", "proc.start xray-speedtest: "+err.Error()
			add(row)
			return
		}
		defer stop("xray-speedtest")
		for _, line := range strings.Split(cfg, "\n") {
			_, _ = probeCall(c, "proc.write", map[string]interface{}{"name": "xray-speedtest", "line": line})
		}
		_, _ = probeCall(c, "proc.close-stdin", map[string]interface{}{"name": "xray-speedtest"})
		deadline := time.Now().Add(15 * time.Second)
		var ferr error
		for time.Now().Before(deadline) {
			if ferr = socksFetch(18084, httpPort); ferr == nil {
				break
			}
			time.Sleep(400 * time.Millisecond)
		}
		ps := procStateOf(c, "xray-speedtest")
		if ferr == nil && ps.Running {
			row.Verdict, row.Detail = "PROVEN", "scratch xray answered on its SOCKS port and the fetch returned ember-ci-ok — the delay-test path works end-to-end at service level"
		} else {
			row.Verdict = "FAIL"
			row.Detail = fmt.Sprintf("scratch xray never served a fetch (err=%v running=%v exit=%d lastLine=%q) — the owner's dead speedtest signature", ferr, ps.Running, ps.ExitCode, ps.LastErrorLine)
		}
		add(row)
	}()

	// --- write the matrix file ---
	var b strings.Builder
	b.WriteString("# Engine matrix — BUILD 2048 CI leg (service level; fresh-install condition: engine work/data dirs do NOT exist before their spawns — except lanternd-poison, which pre-creates its data dir owned by a non-admin SID: the owner's PC condition)\n\n")
	b.WriteString("Generated by `ember-service matrixprobe` on the Windows CI runner against the CI-built package tree.\n\n")
	b.WriteString("| Engine | Exe | Proof | Verdict | Detail |\n|---|---|---|---|---|\n")
	for _, r := range rows {
		esc := func(s string) string {
			return strings.ReplaceAll(strings.ReplaceAll(s, "|", "\\|"), "\n", " ")
		}
		fmt.Fprintf(&b, "| %s | %s | %s | %s | %s |\n", esc(r.Engine), esc(r.Exe), esc(r.Proof), r.Verdict, esc(r.Detail))
	}
	if err := os.WriteFile(outFile, []byte(b.String()), 0o644); err != nil {
		fmt.Println("MATRIX HARNESS-FAIL: write matrix:", err)
		return 1
	}
	fmt.Println("MATRIX written to", outFile)
	// Exit logic (SCAN 2048 F-2): matrixFailureReason holds
	// the whole verdict — row count, the fully-local PROVEN
	// requirement, FAIL/MISSING, and BLOCKED failing for
	// every engine except the explicitly allowlisted
	// psiphon (environmental BLOCKED only).
	if reason := matrixFailureReason(rows); reason != "" {
		fmt.Println("MATRIX FAIL:", reason)
		return 1
	}
	fmt.Println("MATRIX OK: xray + sing-box + ping-delay PROVEN; no FAIL/MISSING rows; no non-allowlisted BLOCKED rows")
	return 0
}
