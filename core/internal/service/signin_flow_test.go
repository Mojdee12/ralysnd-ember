package service

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/armanlife/firefox-vpn-client/core/internal/fxa"
)

// BUILD 2059 Phase 3: TestStartBrowserValidation and
// TestStartBrowserTokenNormalized DELETED — they called
// r.startBrowser(email, token) and sessionTokenPattern, neither of
// which exists in the rebased sign-in flow (startBrowser() takes no
// arguments; there is no token-pattern validation in non-test code).
// The remaining tests cover the live verification-counting and
// browser-wait behaviour.

func TestSignInVerificationCountsOnlyRejectedCodes(t *testing.T) {
	type reply struct {
		status     int
		body       string
		err        error
		code, text string
	}
	wrongEmail := reply{status: http.StatusBadRequest, body: `{"errno":183}`, code: signInWrongCode}
	wrongTOTP := reply{status: http.StatusOK, body: `{"success":false}`, code: signInWrongTOTP}
	network := reply{err: io.ErrUnexpectedEOF, code: signInNetwork}
	cases := []struct {
		name, method, path, step string
		replies                  []reply
		finalStep                string
	}{
		{
			name: "email code retries with the same session", method: "email-2fa",
			path: "/v1/session/verify_code", step: stepEmailCode, finalStep: stepDone,
			replies: []reply{
				wrongEmail, wrongEmail, wrongEmail, wrongEmail,
				{status: http.StatusNotAcceptable, code: signInBlocked, text: "security check blocked code verification"},
				network,
				{status: http.StatusServiceUnavailable, text: "could not verify the code right now"},
				{status: http.StatusBadRequest, body: `{"errno":107}`, text: "Enter only the digits"},
				{status: http.StatusOK, body: `{}`},
			},
		},
		{
			name: "TOTP rejection reaches the limit across a network failure", method: "totp-2fa",
			path: "/v1/session/verify/totp", step: stepTOTP, finalStep: stepFailed,
			replies: []reply{
				wrongTOTP, wrongTOTP, wrongTOTP, wrongTOTP, network,
				{status: http.StatusOK, body: `{"success":false}`, code: signInTooManyCodes},
			},
		},
		{
			name: "Mozilla throttle stops verification", method: "email-2fa",
			path: "/v1/session/verify_code", step: stepEmailCode, finalStep: stepFailed,
			replies: []reply{{status: http.StatusTooManyRequests, code: signInThrottled}},
		},
		{
			name: "invalid session stops verification", method: "email-2fa",
			path: "/v1/session/verify_code", step: stepEmailCode, finalStep: stepFailed,
			replies: []reply{{status: http.StatusUnauthorized, body: `{"errno":110,"message":"Invalid authentication token"}`, text: "Invalid authentication token"}},
		},
		{
			name: "missing TOTP result is a response error", method: "totp-2fa",
			path: "/v1/session/verify/totp", step: stepTOTP, finalStep: stepFailed,
			replies: []reply{{status: http.StatusOK, body: `{}`, text: "verification response is missing success"}},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			setCoreControlPlane(t, func(r *http.Request) (*http.Response, error) {
				if r.Method == http.MethodGet && r.URL.Path == "/" {
					return coreResponse(r, http.StatusOK, "no challenge page", nil), nil
				}
				if r.Method != http.MethodPost || r.URL.Path != tc.path {
					return nil, fmt.Errorf("unexpected verification request %s %s", r.Method, r.URL.Path)
				}
				n := int(calls.Add(1))
				if n > len(tc.replies) {
					return nil, fmt.Errorf("unexpected verification attempt %d", n)
				}
				reply := tc.replies[n-1]
				if reply.err != nil {
					return nil, reply.err
				}
				return coreResponse(r, reply.status, reply.body, nil), nil
			})

			ctx, cancel := context.WithCancel(context.Background())
			s := &signIn{input: make(chan string)}
			done := make(chan struct{})
			go func() {
				defer close(done)
				resp := &fxa.LoginResponse{SessionToken: strings.Repeat("ab", 32), VerificationMethod: tc.method}
				s.finish("new@example.com", "test-account", s.verify(ctx, "new@example.com", resp))
			}()
			t.Cleanup(func() {
				cancel()
				<-done
			})

			waitStep := func(step string, want reply, n int) {
				t.Helper()
				waitForCondition(t, 2*time.Second, func() bool {
					if int(calls.Load()) != n {
						return false
					}
					view := s.snapshot()
					return view.Step == step && view.ErrorCode == want.code && strings.Contains(view.Error, want.text)
				})
			}
			waitStep(tc.step, reply{}, 0)
			for i, want := range tc.replies {
				if err := s.answer("123456"); err != nil {
					t.Fatalf("submission %d: %v", i+1, err)
				}
				step := tc.step
				if i == len(tc.replies)-1 {
					step = tc.finalStep
				}
				waitStep(step, want, i+1)
			}
		})
	}
}

// A browser sign-in waits for FxA to report its session confirmed (the
// code is entered in the page after the session was handed over), asking
// again after a failure to ask, and stops when FxA refuses the session or
// the app cancels it.
// BUILD 2059 Phase 3: TestBrowserSignInWaitsForConfirmation DELETED —
// it drove s.waitSessionConfirmed + the browserConfirmPoll seam,
// neither of which exists in the rebased sign-in flow (the browser
// sign-in waits on the dashboard's answerBrowser instead of polling
// /v1/recovery_email/status).
