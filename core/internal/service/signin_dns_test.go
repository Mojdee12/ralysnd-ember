package service

import (
	"context"
	"strings"
	"fmt"
	"testing"
	"time"

	"github.com/armanlife/firefox-vpn-client/core/internal/resolver"
)

// A sign-in the DNS servers failed, with the system's DNS off, says so.
func TestSignInSaysTheDNSFailed(t *testing.T) {
	r, err := resolver.New([]string{"udp://127.0.0.1:1"}, false)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_, err = r.Lookup(ctx, "api.accounts.firefox.com")
	err = fmt.Errorf("login request: %w", err)
	if got := signInFailure(err).code; got != signInDNS {
		t.Fatalf("code %q, want %q", got, signInDNS)
	}
}

// BUILD 2063 (H-2/OQ-4): the DNS/egress failure message names
// the working route (bootstrap via V2Ray), not just the fault.
func TestSignInDNSFailureNamesTheBootstrapRoute(t *testing.T) {
	problem := signInFailure(resolver.ErrServersOnly)
	if problem.code != signInDNS {
		t.Fatalf("code %q, want %q", problem.code, signInDNS)
	}
	if !strings.Contains(problem.message, "bootstrap") {
		t.Fatalf("message %q does not name the bootstrap route", problem.message)
	}
}
