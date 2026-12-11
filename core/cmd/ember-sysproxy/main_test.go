package main

import (
	"bytes"
	"errors"
	"strings"
	"testing"
)

// BUILD 2062 (H-7) — the ember-sysproxy contract: argv
// parsing, the set/restore/clear/state verbs, and the
// one-JSON-line success shape. The parse / execute / render
// split keeps every test off the registry: a fake executor
// pins run's output contract, and the real executor is never
// exercised here (registry writes are the tier-(b) leg's
// proof, on a real Windows runner).

func TestParseSet(t *testing.T) {
	verb, server, err := parseArgs([]string{"set", "--server", "socks=127.0.0.1:10808"})
	if err != nil {
		t.Fatalf("parse set: %v", err)
	}
	if verb != "set" || server != "socks=127.0.0.1:10808" {
		t.Errorf("parse set: got verb=%q server=%q", verb, server)
	}

	// The --flag=value spelling parses identically.
	_, server, err = parseArgs([]string{"set", "--server=socks=127.0.0.1:20862"})
	if err != nil || server != "socks=127.0.0.1:20862" {
		t.Errorf("parse set (= form): server=%q err=%v", server, err)
	}
}

func TestParseRejectsBadArgv(t *testing.T) {
	for _, tc := range []struct {
		args []string
		want string
	}{
		{nil, "a verb is required"},
		{[]string{"bogus"}, `unknown verb "bogus"`},
		{[]string{"set", "extra"}, "takes no positional arguments"},
		{[]string{"clear", "--server", "socks=127.0.0.1:10808"}, "clear takes no --server"},
		{[]string{"set", "--bogus", "1"}, "flag provided but not defined"},
	} {
		if _, _, err := parseArgs(tc.args); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("parseArgs(%v): err = %v, want text containing %q", tc.args, err, tc.want)
		}
	}
}

func fakeExecutor(t *testing.T, wantVerb, wantServer string, st statusJSON, err error) executor {
	t.Helper()
	return func(verb string, server string) (statusJSON, error) {
		if verb != wantVerb || server != wantServer {
			t.Errorf("executor: got verb=%q server=%q, want %q %q", verb, server, wantVerb, wantServer)
		}
		return st, err
	}
}

func TestRunPrintsOneJSONLine(t *testing.T) {
	var out, errOut bytes.Buffer
	code := run([]string{"state", "--server", "socks=127.0.0.1:10808"},
		fakeExecutor(t, "state", "socks=127.0.0.1:10808",
			statusJSON{Enabled: true, Server: "socks=127.0.0.1:10808", Ours: true}, nil),
		&out, &errOut)
	if code != 0 {
		t.Fatalf("run state: exit %d, stderr %q", code, errOut.String())
	}
	if got := strings.TrimSpace(out.String()); got != `{"enabled":true,"server":"socks=127.0.0.1:10808","ours":true,"taken":false,"takenBy":""}` {
		t.Errorf("run state: stdout = %q", got)
	}
	if errOut.Len() != 0 {
		t.Errorf("run state: stderr = %q, want empty", errOut.String())
	}
}

func TestRunReportsExecutorErrorOnStderr(t *testing.T) {
	var out, errOut bytes.Buffer
	code := run([]string{"set", "--server", "socks=127.0.0.1:10808"},
		fakeExecutor(t, "set", "socks=127.0.0.1:10808", statusJSON{}, errors.New("boom")),
		&out, &errOut)
	if code != 1 {
		t.Errorf("run set with a failing executor: exit %d, want 1", code)
	}
	if out.Len() != 0 {
		t.Errorf("run set with a failing executor: stdout = %q, want empty", out.String())
	}
	if !strings.Contains(errOut.String(), "boom") {
		t.Errorf("run set with a failing executor: stderr = %q, want the error text", errOut.String())
	}
}

func TestExecuteRejectsSetWithoutServer(t *testing.T) {
	if _, err := execute("set", ""); err == nil || !strings.Contains(err.Error(), "needs --server") {
		t.Errorf("execute set with no server: err = %v", err)
	}
	if _, err := execute("restore", ""); err == nil || !strings.Contains(err.Error(), "needs --server") {
		t.Errorf("execute restore with no server: err = %v", err)
	}
	if _, err := execute("bogus", ""); err == nil || !strings.Contains(err.Error(), "unknown verb") {
		t.Errorf("execute bogus: err = %v", err)
	}
}
