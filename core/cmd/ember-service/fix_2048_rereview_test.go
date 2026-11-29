package main

import (
	"bytes"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// BUILD 2048 focused re-review — mini fix round locks.
// The re-review closed every Blocker; these pin the
// residual items:
//
//   A-4  real `tapctl list` output is exactly 3 lines per
//        adapter (GUID, name, driver description) — there
//        is NO media-status line, so the old Busy fiction
//        is gone: provisioning order is reuse-own →
//        CREATE own → adopt a foreign adapter ONLY when
//        creation fails (keeping the driver parsed from
//        the listing).
//   A-2  validateLanternDataPath pins the EXACT leaf
//        <ProgramData>\Lantern, not anywhere under
//        ProgramData.
//   A-1  ovpn.start fails CLOSED on a nil root set: the
//        exe validation must never be skipped.
//   A-3  warp.register validates the MINTED profile
//        (non-empty PeerPublicKey / Endpoint / AddressV4,
//        the same set stored() requires) before storing
//        or returning it; an incomplete mint stores
//        nothing.
//   tailLog panic guard: a panicking tailer still closes
//        tailDone (so finishSessionFiles can never hang a
//        stop) and leaves a PANIC line in the log.

// ---- A-4: create-own before adopt-foreign, real fixtures ----

// Real `tapctl list` shape: exactly three lines per
// adapter — GUID, name, driver description — blocks
// separated by blank lines. No status line exists.
const rereviewForeignTap = "{AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE}\r\nLocal Area Connection 2\r\nTAP-Windows Adapter V9\r\n\r\n"
const rereviewOwnWintun = "{11111111-2222-3333-4444-555555555555}\r\nRalysnd Ember OpenVPN\r\nWintun\r\n\r\n"

// Foreign adapter present, ours absent: provisioning must
// CREATE Ember's own adapter (tapctl create --hwid wintun
// --name "Ralysnd Ember OpenVPN") and return it — never
// adopt the foreign one while creation is possible.
func TestRereviewA4CreateOwnBeforeAdoptingForeign(t *testing.T) {
	old := tapctlRunner
	defer func() { tapctlRunner = old }()
	lists := []string{rereviewForeignTap, rereviewForeignTap + rereviewOwnWintun}
	var createArgs []string
	tapctlRunner = func(path string, args ...string) (string, error) {
		if len(args) > 0 && args[0] == "create" {
			createArgs = append([]string(nil), args...)
			return "", nil
		}
		if len(lists) == 0 {
			return "", nil
		}
		out := lists[0]
		lists = lists[1:]
		return out, nil
	}
	a, err := provisionOvpnAdapter("tapctl.exe")
	if err != nil {
		t.Fatal(err)
	}
	if createArgs == nil {
		t.Fatalf("provision adopted the foreign adapter %+v without attempting to create Ember's own", a)
	}
	joined := strings.Join(createArgs, " ")
	if !strings.Contains(joined, "--hwid wintun") || !strings.Contains(joined, "--name "+ovpnAdapterName) {
		t.Fatalf("create args = %q, want --hwid wintun --name %q", joined, ovpnAdapterName)
	}
	if a.Name != ovpnAdapterName || a.Driver != "wintun" {
		t.Fatalf("adapter = %+v, want Ember's own {%s wintun}", a, ovpnAdapterName)
	}
}

// Creation FAILS: only then may provisioning fall back to
// adopting a foreign adapter — with the driver parsed
// from its own listing line, never assumed.
func TestRereviewA4AdoptForeignOnlyWhenCreateFails(t *testing.T) {
	old := tapctlRunner
	defer func() { tapctlRunner = old }()
	createTried := false
	tapctlRunner = func(path string, args ...string) (string, error) {
		if len(args) > 0 && args[0] == "create" {
			createTried = true
			return "tapctl: cannot create", errTestProtect
		}
		return rereviewForeignTap, nil
	}
	a, err := provisionOvpnAdapter("tapctl.exe")
	if err != nil {
		t.Fatalf("provision failed even though a foreign adapter was adoptable after the create failure: %v", err)
	}
	if !createTried {
		t.Fatal("the foreign adapter was adopted without trying to create Ember's own first")
	}
	if a.Name != "Local Area Connection 2" || a.Driver != "tap-windows6" {
		t.Fatalf("adapter = %+v, want the foreign adapter with its listed driver {Local Area Connection 2 tap-windows6}", a)
	}
}

// Creation fails and there is NOTHING to adopt: the
// create failure is the honest provisioning error.
func TestRereviewA4CreateFailureWithNoForeignStillErrors(t *testing.T) {
	old := tapctlRunner
	defer func() { tapctlRunner = old }()
	tapctlRunner = func(path string, args ...string) (string, error) {
		if len(args) > 0 && args[0] == "create" {
			return "tapctl: cannot create", errTestProtect
		}
		return "", nil
	}
	if _, err := provisionOvpnAdapter("tapctl.exe"); err == nil {
		t.Fatal("provision succeeded with no own adapter, a failed create, and no foreign adapter to adopt")
	}
}

// The parser reads the real 3-line shape, and the Busy
// fiction (a status line tapctl never prints) is gone
// from the provisioning code entirely.
func TestRereviewA4ParserReadsRealThreeLineOutput(t *testing.T) {
	adapters := parseTapctlList(rereviewForeignTap + rereviewOwnWintun)
	if len(adapters) != 2 {
		t.Fatalf("parsed %d adapters from real 3-line tapctl output, want 2: %+v", len(adapters), adapters)
	}
	if adapters[0].Name != "Local Area Connection 2" || adapters[0].Driver != "tap-windows6" {
		t.Fatalf("adapter[0] = %+v, want {Local Area Connection 2 tap-windows6}", adapters[0])
	}
	if adapters[1].Name != ovpnAdapterName || adapters[1].Driver != "wintun" {
		t.Fatalf("adapter[1] = %+v, want {%s wintun}", adapters[1], ovpnAdapterName)
	}
	src, err := os.ReadFile("ovpn.go")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(src), "Busy") {
		t.Fatal("ovpn.go still carries the Busy status-line fiction — real tapctl output has no status line to parse")
	}
}

// ---- A-2: the Lantern leaf is pinned exactly ----

func TestRereviewA2LanternLeafPinnedExactly(t *testing.T) {
	t.Setenv("ProgramData", `C:\ProgramData`)
	for _, bad := range []string{
		`C:\ProgramData\SomeOtherApp`, // under ProgramData, wrong leaf
		`C:\ProgramData\Lantern\Sub`,  // below the leaf is not the leaf
		`C:\ProgramData\Lantern2`,     // sibling sharing the prefix
	} {
		if err := validateLanternDataPath(bad); err == nil {
			t.Fatalf("validateLanternDataPath(%q) accepted a path that is not exactly <ProgramData>\\Lantern — SYSTEM prepare could seize an arbitrary directory", bad)
		}
	}
	for _, good := range []string{
		`C:\ProgramData\Lantern`,
		`c:\programdata\lantern`, // case variant — Windows paths fold case
		`C:\ProgramData\LANTERN`,
	} {
		if err := validateLanternDataPath(good); err != nil {
			t.Fatalf("validateLanternDataPath(%q) refused the exact Lantern leaf: %v", good, err)
		}
	}
}

// ---- A-1: nil roots fail closed ----

// Every manager construction in the tree carries a root
// set (newServer is always handed newRootSet's result;
// the tests all pass one), so a nil root set is never
// legitimate: ovpn.start must refuse BEFORE adapter
// provisioning or any spawn, not skip the exe check.
func TestRereviewA1NilRootsRefusesOvpnStart(t *testing.T) {
	o, launcher, _ := ovpnTestManager(t, func(conn net.Conn) { conn.Close() })
	o.mgr.roots = nil
	var adapterCalls int32
	o.ensureAdapter = func(string) (ovpnAdapter, error) {
		atomic.AddInt32(&adapterCalls, 1)
		return ovpnAdapter{Driver: "wintun"}, nil
	}
	_, err := o.start(ovpnStartParams{
		Name: "rootless", Exe: "/apps/ember/openvpn/openvpn.exe",
		ConfigPath: "/apps/ember/openvpn/test.ovpn",
	})
	if err == nil {
		t.Fatal("ovpn start with a nil root set succeeded — the exe validation was skipped (fail-open)")
	}
	if n := atomic.LoadInt32(&adapterCalls); n != 0 {
		t.Fatalf("adapter provisioning ran %d times for a rootless manager, want 0 (refusal must precede adapterFor)", n)
	}
	if launcher.spec.Exe != "" {
		t.Fatalf("a daemon was spawned for a rootless manager: %+v", launcher.spec)
	}
}

// ---- A-3: the mint itself is validated before storing ----

type rereviewWarpTransport struct{ reply string }

func (f *rereviewWarpTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	return &http.Response{
		StatusCode: http.StatusOK,
		Status:     "200 OK",
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(strings.NewReader(f.reply)),
		Request:    req,
	}, nil
}

// A registration reply that affirms warp_enabled (so no
// PATCH is involved) but mints an INCOMPLETE profile —
// missing the peer key, the endpoint, or the v4 address
// (the same set stored() requires) — must fail the
// registration and store nothing. Before this lock the
// mint path stored it unchecked, and register-once then
// served the broken identity forever.
func TestRereviewA3IncompleteMintFailsAndStoresNothing(t *testing.T) {
	for _, tc := range []struct {
		name  string
		reply string
	}{
		{"no peer public key", `{
			"id": "dev-1", "token": "tok-1", "warp_enabled": true,
			"account": {"id": "acct", "license": "lic"},
			"config": {"client_id": "oem=",
				"peers": [{"public_key": "", "endpoint": {"host": "engage.cloudflareclient.com:2408"}}],
				"interface": {"addresses": {"v4": "172.16.0.2", "v6": "fd01::2"}}}
		}`},
		{"no endpoint", `{
			"id": "dev-1", "token": "tok-1", "warp_enabled": true,
			"account": {"id": "acct", "license": "lic"},
			"config": {"client_id": "oem=",
				"peers": [{"public_key": "peer=", "endpoint": {"host": ""}}],
				"interface": {"addresses": {"v4": "172.16.0.2", "v6": "fd01::2"}}}
		}`},
		{"no v4 address", `{
			"id": "dev-1", "token": "tok-1", "warp_enabled": true,
			"account": {"id": "acct", "license": "lic"},
			"config": {"client_id": "oem=",
				"peers": [{"public_key": "peer=", "endpoint": {"host": "engage.cloudflareclient.com:2408"}}],
				"interface": {"addresses": {"v4": "", "v6": "fd01::2"}}}
		}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := filepath.Join(t.TempDir(), "warp.json")
			wm := &warpManager{http: &http.Client{Transport: &rereviewWarpTransport{reply: tc.reply}}, store: store}
			if _, err := wm.register(false); err == nil {
				t.Fatal("register accepted an incomplete mint — the broken identity would be stored and served forever under register-once")
			}
			if _, err := os.Stat(store); !os.IsNotExist(err) {
				t.Fatalf("an incomplete mint was stored (stat err = %v)", err)
			}
		})
	}
}

// The WarpEnabled field comment must describe the shipped
// fail-closed rule (an ABSENT warp_enabled is treated as
// not-enabled), not the pre-tightening "absent ≠ false"
// reading. Source pin, in the fix_2045 style.
func TestRereviewA3NoStaleAbsentComment(t *testing.T) {
	src, err := os.ReadFile("warp.go")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(src), "does not say it") {
		t.Fatal("warp.go still carries the stale pre-tightening comment claiming an absent warp_enabled 'does not say' false — the shipped check treats absent as not-enabled (fail-closed)")
	}
}

// ---- tailLog: a panic still closes tailDone ----

// A tailer that panics mid-drain must still close
// tailDone — finishSessionFiles waits on it, so an
// unclosed tailDone hangs every stop forever — and the
// panic must land in the log in the service's format.
// The panic here is real: a nil broadcaster's emit
// dereferences it on the first drained line.
func TestRereviewTailLogPanicClosesTailDone(t *testing.T) {
	var buf bytes.Buffer
	var mu sync.Mutex
	old := log.Writer()
	log.SetOutput(&lockedWriter{mu: &mu, w: &buf})
	defer log.SetOutput(old)

	logFile := filepath.Join(t.TempDir(), "ember-ovpn-tailpanic.log")
	if err := os.WriteFile(logFile, []byte("daemon line that reaches the tailer\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	o := &ovpnManager{events: nil}
	s := &ovpnSession{
		name:     "tailpanic",
		procName: "ovpn-tailpanic",
		logFile:  logFile,
		done:     make(chan struct{}),
		tailDone: make(chan struct{}),
	}
	go o.tailLog(s)
	select {
	case <-s.tailDone:
	case <-time.After(5 * time.Second):
		t.Fatal("tailDone never closed after the tailer panicked — finishSessionFiles would hang a stop forever")
	}
	mu.Lock()
	out := buf.String()
	mu.Unlock()
	if !strings.Contains(out, "PANIC recovered") {
		t.Fatalf("the tailer panic left no PANIC line in the log:\n%s", out)
	}
}
