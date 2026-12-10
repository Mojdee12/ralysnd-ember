package guardian

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/armanlife/firefox-vpn-client/core/internal/controlplane"
)

// Build 2181 (F1): contract tests for the Guardian region recovery
// merged into guardianDo's transport call (doWithRecovery). The
// control-plane transport is stubbed per test and restored after.

type recoveryStub struct {
	// answers are served in order, one per controlplane.Do call.
	answers []stubAnswer
	calls   []*http.Request
}

type stubAnswer struct {
	status int
	body   string
	err    error
}

func (s *recoveryStub) RoundTrip(req *http.Request) (*http.Response, error) {
	s.calls = append(s.calls, req)
	if len(s.answers) == 0 {
		return nil, errors.New("stub exhausted")
	}
	a := s.answers[0]
	s.answers = s.answers[1:]
	if a.err != nil {
		return nil, a.err
	}
	return &http.Response{
		Status:     http.StatusText(a.status),
		StatusCode: a.status,
		Header:     http.Header{},
		Body:       io.NopCloser(strings.NewReader(a.body)),
		Request:    req,
	}, nil
}

func installRecoveryStub(t *testing.T, stub *recoveryStub) {
	t.Helper()
	controlplane.SetTransport(stub)
	t.Cleanup(func() {
		controlplane.SetTransport(nil)
		SetRegionRecovery(nil)
	})
}

func guardianTestRequest(t *testing.T) *http.Request {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, DefaultEndpoint+"/api/v1/fpn/token", nil)
	if err != nil {
		t.Fatal(err)
	}
	return req
}

// A 451 is first retried directly with a doubled path before any
// relay is involved.
func TestRegionRecovery451DoubledPath(t *testing.T) {
	stub := &recoveryStub{answers: []stubAnswer{
		{status: http.StatusUnavailableForLegalReasons, body: "blocked"},
		{status: http.StatusOK, body: `{"token":"x"}`},
	}}
	installRecoveryStub(t, stub)
	resp, err := doWithRecovery(guardianTestRequest(t))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("doubled-path retry must recover, got %d", resp.StatusCode)
	}
	if len(stub.calls) != 2 {
		t.Fatalf("expected 2 calls (direct + doubled), got %d", len(stub.calls))
	}
	if stub.calls[1].URL.Path != "//api/v1/fpn/token" {
		t.Fatalf("second call must double the path, got %q", stub.calls[1].URL.Path)
	}
}

// An unreachable Guardian (never arrived) recovers through the
// configured retry — the doubled path is not tried, the path is
// not the issue.
func TestRegionRecoveryUnreachableUsesRetry(t *testing.T) {
	stub := &recoveryStub{answers: []stubAnswer{
		{err: errors.New("dial tcp: i/o timeout")},
	}}
	installRecoveryStub(t, stub)
	recovered := false
	SetRegionRecovery(func(req *http.Request) (*http.Response, error) {
		recovered = true
		return &http.Response{
			Status:     "200 OK",
			StatusCode: http.StatusOK,
			Header:     http.Header{},
			Body:       io.NopCloser(strings.NewReader(`{"token":"y"}`)),
			Request:    req,
		}, nil
	})
	resp, err := doWithRecovery(guardianTestRequest(t))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !recovered {
		t.Fatalf("unreachable must recover through the retry, status=%d recovered=%v", resp.StatusCode, recovered)
	}
	if len(stub.calls) != 1 {
		t.Fatalf("unreachable must not try the doubled path, got %d calls", len(stub.calls))
	}
}

// With no recovery configured, a 451 stays a 451 (after the doubled
// path also refuses) and any other status passes through untouched.
func TestRegionRecoveryNoRetryLeavesOriginal(t *testing.T) {
	stub := &recoveryStub{answers: []stubAnswer{
		{status: http.StatusUnavailableForLegalReasons, body: "blocked"},
		{status: http.StatusUnavailableForLegalReasons, body: "blocked"},
	}}
	installRecoveryStub(t, stub)
	resp, err := doWithRecovery(guardianTestRequest(t))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusUnavailableForLegalReasons {
		t.Fatalf("a 451 with no recovery must stay a 451, got %d", resp.StatusCode)
	}

	stub2 := &recoveryStub{answers: []stubAnswer{
		{status: http.StatusOK, body: `{"token":"z"}`},
	}}
	installRecoveryStub(t, stub2)
	resp2, err := doWithRecovery(guardianTestRequest(t))
	if err != nil {
		t.Fatal(err)
	}
	defer resp2.Body.Close()
	if resp2.StatusCode != http.StatusOK || len(stub2.calls) != 1 {
		t.Fatalf("a normal answer must pass through with one call, got %d/%d", resp2.StatusCode, len(stub2.calls))
	}
}

// A cancelled request is never recovered: the caller's cancellation
// is not a region refusal.
func TestRegionRecoveryCancelledNotRecovered(t *testing.T) {
	stub := &recoveryStub{answers: []stubAnswer{
		{err: context.Canceled},
	}}
	installRecoveryStub(t, stub)
	called := false
	SetRegionRecovery(func(req *http.Request) (*http.Response, error) {
		called = true
		return nil, nil
	})
	req := guardianTestRequest(t)
	_, err := doWithRecovery(req)
	if err == nil || called {
		t.Fatalf("a cancelled request must return its error unrecovered, err=%v called=%v", err, called)
	}
}

// doubledPathRequest refuses an already-doubled path and a
// body that cannot be replayed.
func TestDoubledPathRequestGuards(t *testing.T) {
	req, _ := http.NewRequest(http.MethodGet, DefaultEndpoint+"//api/v1/fpn/token", nil)
	if _, ok := doubledPathRequest(req); ok {
		t.Fatal("an already-doubled path must not double again")
	}
	req2, _ := http.NewRequest(http.MethodPost, DefaultEndpoint+"/api/v1/fpn/token", strings.NewReader("x"))
	req2.GetBody = nil
	if _, ok := doubledPathRequest(req2); ok {
		t.Fatal("a non-replayable body must not double")
	}
	req3, _ := http.NewRequest(http.MethodGet, DefaultEndpoint+"/api/v1/fpn/token", nil)
	doubled, ok := doubledPathRequest(req3)
	if !ok || doubled.URL.Path != "//api/v1/fpn/token" {
		t.Fatalf("a plain path must double, got %v %v", ok, doubled)
	}
}
