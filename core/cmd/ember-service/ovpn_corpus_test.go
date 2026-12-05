package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// BUILD 2057 (H-1) parity lock: the shared corpus at
// electron/tools/fixtures/ovpn-blocked-corpus.txt is consumed
// by BOTH sanitizer suites — this Go leg drives
// checkOvpnConfigText (ovpn.go) and the JS leg drives the
// mirror set in electron/host/openvpn-manager.js. Any verdict
// divergence between the two implementations fails parity.
//
// Corpus format (see the file's own header): a case starts
// with a "# case: <name>" line, followed by a "# expect:"
// line ("accept" or "reject <directive>"); every line after
// that, up to the next "# case:" line or EOF, is the profile
// body verbatim.

type ovpnCorpusCase struct {
	name   string
	reject string // "" means the case must be accepted
	body   string
}

func parseOvpnCorpus(t *testing.T, text string) []ovpnCorpusCase {
	t.Helper()
	var cases []ovpnCorpusCase
	var cur *ovpnCorpusCase
	var body []string
	flush := func() {
		if cur != nil {
			cur.body = strings.Join(body, "\n")
			cases = append(cases, *cur)
		}
		body = nil
	}
	for _, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(line, "# case:") {
			flush()
			cur = &ovpnCorpusCase{name: strings.TrimSpace(strings.TrimPrefix(line, "# case:"))}
			continue
		}
		if cur == nil {
			continue // corpus header comment
		}
		if strings.HasPrefix(line, "# expect:") && body == nil {
			expect := strings.TrimSpace(strings.TrimPrefix(line, "# expect:"))
			if expect == "accept" {
				cur.reject = ""
			} else if d, ok := strings.CutPrefix(expect, "reject "); ok {
				cur.reject = strings.TrimSpace(d)
			} else {
				t.Fatalf("corpus case %q: bad expect line %q", cur.name, line)
			}
			body = []string{}
			continue
		}
		body = append(body, line)
	}
	flush()
	return cases
}

func TestOvpnCorpusBlockedDirectives2057(t *testing.T) {
	path := filepath.Join("..", "..", "..", "electron", "tools", "fixtures", "ovpn-blocked-corpus.txt")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read shared corpus %s: %v", path, err)
	}
	cases := parseOvpnCorpus(t, string(data))
	// The corpus as delivered holds 26 cases (3 accept, 23
	// reject) — the build file's "27 cases" count is off by
	// one; every one of the 20 blocked directives is still
	// covered at least once. Reported to the coordinator
	// 2026-12-05; the corpus itself is not edited here.
	if len(cases) != 26 {
		t.Fatalf("corpus holds %d cases, want 26 (3 accept, 23 reject)", len(cases))
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := checkOvpnConfigText(c.body)
			if c.reject == "" {
				if err != nil {
					t.Fatalf("case %s: want accept, got refusal: %v", c.name, err)
				}
				return
			}
			if err == nil {
				t.Fatalf("case %s: want reject naming %q, got accept", c.name, c.reject)
			}
			if !strings.Contains(err.Error(), "\""+c.reject+"\"") {
				t.Fatalf("case %s: refusal %q does not name the expected directive %q", c.name, err.Error(), c.reject)
			}
		})
	}
}
