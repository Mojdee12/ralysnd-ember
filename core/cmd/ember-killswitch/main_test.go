package main

import (
	"bytes"
	"errors"
	"strings"
	"testing"

	"github.com/armanlife/firefox-vpn-client/core/internal/wfp"
)

// BUILD 2055 (WS3 re-scope) — the ember-killswitch contract:
// argv parsing, the wfp NAMED validation sentinels surfacing
// verbatim, and the one-JSON-line success shape. The parse /
// execute / render split keeps every test off WFP itself: a
// fake executor pins run's output contract, and the real
// executor is exercised only where the !windows wfp stub
// makes it deterministic (validation first, state not-armed,
// disarm no-op). The real arm round-trip against WFP is the
// tier-(b) leg's proof.

func TestParseArm(t *testing.T) {
	verb, rules, err := parseArgs([]string{"arm", "--ifindex", "11", "--program", `C:\ember\xray.exe`, "--program", `C:\ember\core\firefox-vpn-core.exe`})
	if err != nil {
		t.Fatalf("parse arm: %v", err)
	}
	if verb != "arm" || rules.Interface != 11 || len(rules.Programs) != 2 ||
		rules.Programs[0] != `C:\ember\xray.exe` || rules.Programs[1] != `C:\ember\core\firefox-vpn-core.exe` {
		t.Errorf("parse arm: got verb=%q rules=%+v", verb, rules)
	}

	// The --flag=value spelling parses identically.
	_, rules, err = parseArgs([]string{"arm", "--ifindex=7", "--program=C:\\a.exe"})
	if err != nil || rules.Interface != 7 || len(rules.Programs) != 1 {
		t.Errorf("parse arm (= form): rules=%+v err=%v", rules, err)
	}
}

func TestParseRejectsBadArgv(t *testing.T) {
	for _, tc := range []struct {
		args []string
		want string
	}{
		{nil, "a verb is required"},
		{[]string{"bogus"}, `unknown verb "bogus"`},
		{[]string{"disarm", "extra"}, "takes no arguments"},
		{[]string{"state", "--ifindex", "3"}, "takes no arguments"},
		{[]string{"arm", "--ifindex"}, "needs a value"},
		{[]string{"arm", "--ifindex", "abc"}, "numeric interface index"},
		{[]string{"arm", "--bogus", "1"}, "unknown arm argument"},
	} {
		if _, _, err := parseArgs(tc.args); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("parseArgs(%v): err = %v, want text containing %q", tc.args, err, tc.want)
		}
	}
}

func TestExecuteArmValidationIsTheNamedSentinels(t *testing.T) {
	// Missing / zero ifindex → ErrKillSwitchNoInterface,
	// verbatim, before any platform or WFP call.
	_, err := execute("arm", wfp.KillSwitchRules{Programs: []string{`C:\a.exe`}})
	if !errors.Is(err, wfp.ErrKillSwitchNoInterface) {
		t.Errorf("arm with no ifindex: err = %v, want ErrKillSwitchNoInterface", err)
	}
	// No programs → ErrKillSwitchNoPrograms.
	_, err = execute("arm", wfp.KillSwitchRules{Interface: 9})
	if !errors.Is(err, wfp.ErrKillSwitchNoPrograms) {
		t.Errorf("arm with no programs: err = %v, want ErrKillSwitchNoPrograms", err)
	}
	// A blank program is the same named failure.
	_, err = execute("arm", wfp.KillSwitchRules{Interface: 9, Programs: []string{"  "}})
	if !errors.Is(err, wfp.ErrKillSwitchNoPrograms) {
		t.Errorf("arm with a blank program: err = %v, want ErrKillSwitchNoPrograms", err)
	}
}

// stubWFP replaces the wfp seams execute drives and restores
// them at test end, so the arm read-back contract is pinned
// on any platform (off Windows the real ArmKillSwitch is the
// platform error, which would mask the verification logic).
func stubWFP(t *testing.T, arm func(wfp.KillSwitchRules) error, state func() (wfp.KillSwitchStatus, error)) {
	t.Helper()
	oldArm, oldState := armKillSwitchFn, killSwitchStateFn
	armKillSwitchFn, killSwitchStateFn = arm, state
	t.Cleanup(func() { armKillSwitchFn, killSwitchStateFn = oldArm, oldState })
}

func TestExecuteArmVerifiesByReadBack(t *testing.T) {
	// Arm succeeds; the read-back — NOT the request — is the
	// reported status: the state answers with a DIFFERENT
	// interface index than requested, and that is what
	// execute returns.
	stubWFP(t,
		func(wfp.KillSwitchRules) error { return nil },
		func() (wfp.KillSwitchStatus, error) { return wfp.KillSwitchStatus{Armed: true, InterfaceIndex: 9}, nil })
	st, err := execute("arm", wfp.KillSwitchRules{Interface: 11, Programs: []string{`C:\a.exe`}})
	if err != nil {
		t.Fatalf("arm with an armed read-back: %v", err)
	}
	if !st.Armed || st.InterfaceIndex != 9 {
		t.Errorf("arm returned %+v, want the READ-BACK status {armed:true, interfaceIndex:9}", st)
	}
}

func TestExecuteArmReadBackNotArmedIsTheNamedError(t *testing.T) {
	// Arm "succeeds" but the rules actually present do not
	// make the whole guard: the named verification failure,
	// never a success echoing armed:true.
	stubWFP(t,
		func(wfp.KillSwitchRules) error { return nil },
		func() (wfp.KillSwitchStatus, error) { return wfp.KillSwitchStatus{Armed: false}, nil })
	_, err := execute("arm", wfp.KillSwitchRules{Interface: 11, Programs: []string{`C:\a.exe`}})
	if !errors.Is(err, errArmVerificationFailed) {
		t.Errorf("arm with a not-armed read-back: err = %v, want errArmVerificationFailed", err)
	}

	// A read-back that itself fails is also a verification
	// failure (exit-1 class), carrying the read error.
	boom := errors.New("wfp boom")
	stubWFP(t,
		func(wfp.KillSwitchRules) error { return nil },
		func() (wfp.KillSwitchStatus, error) { return wfp.KillSwitchStatus{}, boom })
	_, err = execute("arm", wfp.KillSwitchRules{Interface: 11, Programs: []string{`C:\a.exe`}})
	if err == nil || !errors.Is(err, boom) || !strings.Contains(err.Error(), "arm verification failed") {
		t.Errorf("arm with a failing read-back: err = %v, want an arm-verification failure wrapping %v", err, boom)
	}
}

func TestRunArmVerificationFailureGoesToStderrOnly(t *testing.T) {
	// The full run contract for a failed verification, driven
	// through the REAL execute with stubbed wfp seams: exit
	// 1, the named error on stderr, NOTHING on stdout.
	stubWFP(t,
		func(wfp.KillSwitchRules) error { return nil },
		func() (wfp.KillSwitchStatus, error) { return wfp.KillSwitchStatus{Armed: false}, nil })
	var out, serr bytes.Buffer
	code := run([]string{"arm", "--ifindex", "11", "--program", `C:\a.exe`}, execute, &out, &serr)
	if code != 1 {
		t.Errorf("run arm (read-back not armed): exit %d, want 1", code)
	}
	if out.Len() != 0 {
		t.Errorf("run arm (read-back not armed) stdout = %q, want empty", out.String())
	}
	if got := serr.String(); got != errArmVerificationFailed.Error()+"\n" {
		t.Errorf("run arm (read-back not armed) stderr = %q, want the named error %q", got, errArmVerificationFailed.Error())
	}
}

func TestExecuteStateAndDisarmOnTheStub(t *testing.T) {
	// The !windows wfp stub: state is honestly not-armed and
	// disarm is a success no-op. (On Windows these read the
	// real filtering engine; the round-trip is tier-(b).)
	st, err := execute("state", wfp.KillSwitchRules{})
	if err != nil || st.Armed {
		t.Errorf("state: got %+v, %v — want not-armed, no error", st, err)
	}
	st, err = execute("disarm", wfp.KillSwitchRules{})
	if err != nil || st.Armed {
		t.Errorf("disarm: got %+v, %v — want not-armed, no error", st, err)
	}
}

func TestRunPrintsExactlyOneJSONLine(t *testing.T) {
	// The fake executor stands in for execute, whose arm
	// result IS the verified read-back status (pinned against
	// the real execute in TestExecuteArmVerifiesByReadBack) —
	// run's job is only to render what the executor proved.
	fake := func(verb string, rules wfp.KillSwitchRules) (wfp.KillSwitchStatus, error) {
		if verb != "arm" || rules.Interface != 11 || len(rules.Programs) != 1 {
			t.Errorf("executor got verb=%q rules=%+v", verb, rules)
		}
		return wfp.KillSwitchStatus{Armed: true, InterfaceIndex: rules.Interface}, nil
	}
	var out, serr bytes.Buffer
	code := run([]string{"arm", "--ifindex", "11", "--program", `C:\a.exe`}, fake, &out, &serr)
	if code != 0 {
		t.Fatalf("run arm: exit %d, stderr %q", code, serr.String())
	}
	if got, want := out.String(), "{\"armed\":true,\"interfaceIndex\":11}\n"; got != want {
		t.Errorf("run arm stdout = %q, want exactly %q", got, want)
	}
	if serr.Len() != 0 {
		t.Errorf("run arm stderr = %q, want empty", serr.String())
	}
}

func TestRunFailureGoesToStderrOnly(t *testing.T) {
	boom := errors.New("killswitch: programs must name at least one executable allowed physical egress")
	fake := func(string, wfp.KillSwitchRules) (wfp.KillSwitchStatus, error) {
		return wfp.KillSwitchStatus{}, boom
	}
	var out, serr bytes.Buffer
	code := run([]string{"state"}, fake, &out, &serr)
	if code != 1 {
		t.Errorf("run failure: exit %d, want 1", code)
	}
	if out.Len() != 0 {
		t.Errorf("run failure stdout = %q, want empty", out.String())
	}
	if got := serr.String(); got != boom.Error()+"\n" {
		t.Errorf("run failure stderr = %q, want the error text %q", got, boom.Error())
	}

	// A parse failure follows the same contract and never
	// reaches the executor.
	called := false
	never := func(string, wfp.KillSwitchRules) (wfp.KillSwitchStatus, error) {
		called = true
		return wfp.KillSwitchStatus{}, nil
	}
	out.Reset()
	serr.Reset()
	if code := run(nil, never, &out, &serr); code != 1 || called || out.Len() != 0 || serr.Len() == 0 {
		t.Errorf("run with no verb: code=%d called=%v stdout=%q stderr=%q", code, called, out.String(), serr.String())
	}
}
