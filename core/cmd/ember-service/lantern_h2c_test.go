package main

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"testing"
)

// Regression lock for the Lantern h2c defect: radiance's IPC
// server speaks ONLY unencrypted HTTP/2, so lanternManager's
// client must negotiate h2c. This test stands up an h2c-only
// server (the daemon's exact Protocols shape) and proves
// lantern.call returns its answer; against the pre-fix
// HTTP/1.1 transport the daemon-shape server closes the call
// and this test fails.
func TestLanternCallOverH2COnlyServer(t *testing.T) {
	roots := newRootSet([]string{"/apps/ember"})
	events := newBroadcaster()
	mgr := newManager(fakeLauncher{children: map[string]*fakeChild{
		"lanternd.exe": newFakeChild(556, nil, 0),
	}}, events, roots)
	lm := newLanternManager(mgr)

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	var protocols http.Protocols
	protocols.SetUnencryptedHTTP2(true)
	srv := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprintf(w, `{"path":%q,"proto":%q}`, r.URL.Path, r.Proto)
		}),
		Protocols: &protocols,
	}
	go func() { _ = srv.Serve(ln) }()
	defer srv.Close()

	lm.authenticate = func(pid int, exePath string) error { return nil }
	lm.dial = func(ctx context.Context) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "tcp", ln.Addr().String())
	}

	if _, err := lm.start(lanternStartParams{Exe: "/apps/ember/lantern/lanternd.exe"}); err != nil {
		t.Fatal(err)
	}
	res, err := lm.call(lanternCallParams{Method: "GET", Path: "/vpn/status"})
	if err != nil {
		t.Fatalf("lantern.call against an h2c-only server: %v", err)
	}
	if res.Status != 200 {
		t.Fatalf("status = %d, want 200 (body %s)", res.Status, res.Body)
	}
	if got := string(res.Body); got != `{"path":"/vpn/status","proto":"HTTP/2.0"}` {
		t.Fatalf("body = %s, want the h2c server's HTTP/2 answer", got)
	}
}
