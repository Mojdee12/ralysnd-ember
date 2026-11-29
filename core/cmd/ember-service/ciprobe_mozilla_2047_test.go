//go:build ci

package main

import (
	"strings"
	"testing"
)

// BUILD 2047 regression lock — the Mozilla matrix leg's raw
// dashboard requests must mirror the shell's net:httpLocal shape:
// a POST carries Content-Type: application/json and a "{}" body.
// The core's dashboard guard answers 415 "requests must be JSON"
// to anything else; the leg's first CI run (46277689186) sent no
// Content-Type, got 415, and reported the owner's failure
// signature for an instrument defect. This test goes RED if the
// POST shape loses the JSON content type or the body again.
func TestMozillaProbeRequestShape2047(t *testing.T) {
	post := mozillaProbeRequest("POST", "/api/session/link", "tok123")
	if !strings.HasPrefix(post, "POST /api/session/link HTTP/1.0\r\n") {
		t.Fatalf("POST request line wrong: %q", post)
	}
	if !strings.Contains(post, "X-Local-Token: tok123\r\n") {
		t.Fatalf("POST missing local token header: %q", post)
	}
	if !strings.Contains(post, "Content-Type: application/json\r\n") {
		t.Fatalf("POST missing JSON content type (core guard answers 415): %q", post)
	}
	if !strings.Contains(post, "Content-Length: 2\r\n") || !strings.HasSuffix(post, "\r\n\r\n{}") {
		t.Fatalf("POST must carry the \"{}\" body the shell sends: %q", post)
	}

	get := mozillaProbeRequest("GET", "/api/status", "tok123")
	if !strings.HasPrefix(get, "GET /api/status HTTP/1.0\r\n") {
		t.Fatalf("GET request line wrong: %q", get)
	}
	if strings.Contains(get, "Content-Type") || !strings.HasSuffix(get, "Content-Length: 0\r\n\r\n") {
		t.Fatalf("GET must stay bodyless (the core guard exempts GET): %q", get)
	}
}
