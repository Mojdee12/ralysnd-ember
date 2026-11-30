package main

import (
	"bufio"
	"encoding/json"
	"net"
	"strings"
	"testing"
	"time"
)

// BUILD 2049 — Item 4, G-1 (delta study delta2049-lantern.md
// D-5): the service dispatched requests SERIALLY per
// connection — handle() was `for sc.Scan() { write(dispatch) }`
// — so one blocking verb (a 70 s lantern.call) wedged every
// later verb on the shell's only connection: state polls,
// stops, other engines. The owner's word for it: "it sticks".
//
// This test parks a lantern.call inside dispatch (via the
// dispatchHook test seam) and proves a proc.state request on
// the SAME connection is answered while the long call is
// still in flight. RED on the serial tree by construction:
// the state response can only be written after the blocked
// dispatch returns.
func TestDispatchBlockedVerbDoesNotWedgeStateVerb(t *testing.T) {
	srv := newServer(newRootSet([]string{"/apps/ember"}))
	release := make(chan struct{})
	entered := make(chan struct{}, 1)
	srv.dispatchHook = func(method string) {
		if method != "lantern.call" {
			return
		}
		select {
		case entered <- struct{}{}:
		default:
		}
		<-release
	}

	client, serverConn := net.Pipe()
	go srv.handle(serverConn)
	defer client.Close()

	// Both requests in ONE write, so the serial loop's
	// scanner has the second request buffered before the
	// first dispatch blocks — the wedge cannot be blamed on
	// the client not having sent it.
	reqs := "{\"v\":1,\"id\":1,\"method\":\"lantern.call\",\"params\":{\"method\":\"POST\",\"path\":\"/vpn/connect\"}}\n" +
		"{\"v\":1,\"id\":2,\"method\":\"proc.state\",\"params\":{\"name\":\"xray\"}}\n"
	go func() { _, _ = client.Write([]byte(reqs)) }()

	lines := make(chan string, 8)
	go func() {
		sc := bufio.NewScanner(client)
		for sc.Scan() {
			lines <- sc.Text()
		}
	}()

	// The blocked verb must actually be in flight before the
	// state answer counts as concurrent.
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("the lantern.call dispatch never started")
	}

	seen := map[int]bool{}
	deadline := time.After(5 * time.Second)
	for !seen[2] {
		select {
		case line := <-lines:
			if strings.Contains(line, `"event"`) {
				continue // unsolicited event frame, not a response
			}
			var resp struct {
				ID int `json:"id"`
			}
			if err := json.Unmarshal([]byte(line), &resp); err == nil {
				seen[resp.ID] = true
			}
		case <-deadline:
			t.Fatalf("proc.state (id 2) was NOT answered while lantern.call (id 1) was blocked in dispatch — the serial handle loop wedges every verb behind one slow call (responses seen: %v)", seen)
		}
	}

	// Release the blocked verb; its own response must still
	// arrive (an error frame is fine — no daemon runs here —
	// what matters is that it is answered, not dropped).
	close(release)
	deadline = time.After(5 * time.Second)
	for !seen[1] {
		select {
		case line := <-lines:
			var resp struct {
				ID int `json:"id"`
			}
			if err := json.Unmarshal([]byte(line), &resp); err == nil {
				seen[resp.ID] = true
			}
		case <-deadline:
			t.Fatal("the released lantern.call was never answered")
		}
	}
}

// BUILD 2049 adversarial fix round, M-6: the concurrent
// dispatch's post-loop drain was an unconditional
// inflight.Wait(). When the client disconnects, the scan
// loop ends — but Wait() then parked handle() behind the
// LONGEST in-flight verb (the lantern connect context runs
// to 300 s): a renderer that goes away left the handler
// goroutine, and the connection's whole teardown (conn
// close, event unsubscribe), parked with it.
//
// This test parks a lantern.call in dispatch (same hook
// seam as G-1), disconnects the client, and requires
// handle() to return promptly WITHOUT the verb being
// released. RED on the pre-fix tree: handle() is still
// parked in inflight.Wait() when the bound expires.
func TestDispatchHandleReturnsPromptlyOnDisconnect(t *testing.T) {
	srv := newServer(newRootSet([]string{"/apps/ember"}))
	release := make(chan struct{})
	entered := make(chan struct{}, 1)
	srv.dispatchHook = func(method string) {
		if method != "lantern.call" {
			return
		}
		select {
		case entered <- struct{}{}:
		default:
		}
		<-release
	}

	client, serverConn := net.Pipe()
	handleDone := make(chan struct{})
	go func() {
		srv.handle(serverConn)
		close(handleDone)
	}()

	req := "{\"v\":1,\"id\":1,\"method\":\"lantern.call\",\"params\":{\"method\":\"POST\",\"path\":\"/vpn/connect\"}}\n"
	go func() { _, _ = client.Write([]byte(req)) }()

	// The verb must be genuinely in flight before the
	// disconnect, or the drain has nothing to park behind.
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("the lantern.call dispatch never started")
	}

	// The client goes away while the verb is still blocked.
	if err := client.Close(); err != nil {
		t.Fatalf("client close: %v", err)
	}

	// handle() must return within a short bound even though
	// the in-flight verb is STILL blocked (release is only
	// closed after this select, in the cleanup below).
	select {
	case <-handleDone:
	case <-time.After(3 * time.Second):
		close(release) // unpark the pre-fix Wait() so the test binary can exit
		t.Fatal("handle() did not return within 3s of the client disconnecting — it is parked behind the blocked in-flight verb (M-6)")
	}

	// Cleanup + write-path exercise: releasing the verb lets
	// its dispatch goroutine finish in the background and
	// attempt its response write against the now-closed
	// connection. That write must fail silently (no panic,
	// no wedge) — if it panicked, dispatch's recover turns
	// it into a frame and the write retries the dead conn,
	// still silently; a hang here would surface as a test
	// timeout. Give it a moment to run its course.
	close(release)
	time.Sleep(200 * time.Millisecond)
}
