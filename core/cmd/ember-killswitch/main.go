// Command ember-killswitch is the one-shot host helper for
// the P-1 kill switch (BUILD 2055, WS3 re-scope): the
// elevated Electron host spawns it per verb — the host's
// proven one-shot-tool idiom (cf. how wg-manager drives
// wg.exe) — and it drives the PERSISTENT WFP ruleset in
// internal/wfp, then exits. There is no daemon and no pipe:
// the retired ember-service's killswitch verbs moved here
// when the scan found that package is not built or shipped
// (build2055-progress.md, 5e RE-SCOPE).
//
// Usage:
//
//	ember-killswitch arm --ifindex <n> --program <exe> [--program <exe>...]
//	ember-killswitch disarm
//	ember-killswitch state
//
// Contract: success prints exactly one JSON line to stdout —
// {"armed":<bool>,"interfaceIndex":<n>} — and exits 0. Arm
// VERIFIES: after arming it reads the state back from the
// filtering engine and prints THAT status — a read-back that
// does not report armed (a partial ruleset) is the named
// errArmVerificationFailed on stderr, exit 1, nothing on
// stdout; arm never echoes its own request as proof. Disarm
// reports armed:false; state reports the rules ACTUALLY
// present in the filtering engine (wfp.KillSwitchState
// queries them fresh, so rules left by a previous life still
// report armed). Any failure prints the error's text to
// stderr, exits 1, and prints nothing to stdout. Arm
// validates through internal/wfp's NAMED sentinels
// (ErrKillSwitchNoInterface / ErrKillSwitchNoPrograms), so a
// bad request is distinguishable from a WFP failure by text.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"

	"github.com/armanlife/firefox-vpn-client/core/internal/wfp"
)

// errArmVerificationFailed is the NAMED failure for an arm
// whose read-back does not report the switch armed: the arm
// call succeeded but the rules actually present in the
// filtering engine do not make the whole guard (see
// wfp.KillSwitchState's armed definition), so claiming
// success would be a lie the shell would act on.
var errArmVerificationFailed = errors.New("ember-killswitch: arm verification failed: the kill switch does not report armed after arming")

// The wfp calls execute drives, as package vars so the tests
// can stub the arm/read-back pair and pin the verification
// contract on any platform (the real WFP round-trip is the
// tier-(b) leg's proof). Production always uses internal/wfp.
var (
	armKillSwitchFn    = wfp.ArmKillSwitch
	disarmKillSwitchFn = wfp.DisarmKillSwitch
	killSwitchStateFn  = wfp.KillSwitchState
)

func main() {
	os.Exit(run(os.Args[1:], execute, os.Stdout, os.Stderr))
}

// statusJSON is the one-line success shape, shared by all
// three verbs. Field order is the wire order.
type statusJSON struct {
	Armed          bool   `json:"armed"`
	InterfaceIndex uint32 `json:"interfaceIndex"`
}

// executor runs one parsed verb against internal/wfp. The
// split exists so tests can pin run's output contract with a
// fake executor and never touch WFP.
type executor func(verb string, rules wfp.KillSwitchRules) (wfp.KillSwitchStatus, error)

// execute is the production executor.
func execute(verb string, rules wfp.KillSwitchRules) (wfp.KillSwitchStatus, error) {
	switch verb {
	case "arm":
		// Validate FIRST, through the wfp sentinels, so the
		// named validation text — not a platform or WFP
		// error — answers a bad request on every platform.
		if err := wfp.ValidateKillSwitchRules(rules); err != nil {
			return wfp.KillSwitchStatus{}, err
		}
		if err := armKillSwitchFn(rules); err != nil {
			return wfp.KillSwitchStatus{}, err
		}
		// VERIFY: read the state back from the filtering
		// engine and report THAT — never the request echoed
		// as proof. A read-back that does not report armed
		// is the named verification failure.
		st, err := killSwitchStateFn()
		if err != nil {
			return wfp.KillSwitchStatus{}, fmt.Errorf("ember-killswitch: arm verification failed: reading the kill switch state back: %w", err)
		}
		if !st.Armed {
			return wfp.KillSwitchStatus{}, errArmVerificationFailed
		}
		return st, nil
	case "disarm":
		// Disarming when not armed is a success no-op.
		if err := disarmKillSwitchFn(); err != nil {
			return wfp.KillSwitchStatus{}, err
		}
		return wfp.KillSwitchStatus{Armed: false}, nil
	case "state":
		return killSwitchStateFn()
	}
	return wfp.KillSwitchStatus{}, fmt.Errorf("ember-killswitch: unknown verb %q (want arm, disarm or state)", verb)
}

// run parses argv, executes, and renders the contract:
// one JSON line on stdout + exit 0, or the error text on
// stderr + exit 1 with nothing on stdout.
func run(args []string, exec executor, stdout, stderr io.Writer) int {
	verb, rules, err := parseArgs(args)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	st, err := exec(verb, rules)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	line, err := json.Marshal(statusJSON{Armed: st.Armed, InterfaceIndex: st.InterfaceIndex})
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	fmt.Fprintln(stdout, string(line))
	return 0
}

// parseArgs splits argv into the verb and, for arm, the
// rules. disarm/state take no arguments.
func parseArgs(args []string) (string, wfp.KillSwitchRules, error) {
	var rules wfp.KillSwitchRules
	if len(args) == 0 {
		return "", rules, fmt.Errorf("ember-killswitch: a verb is required (arm, disarm or state)")
	}
	verb, rest := args[0], args[1:]
	switch verb {
	case "disarm", "state":
		if len(rest) > 0 {
			return "", rules, fmt.Errorf("ember-killswitch: %s takes no arguments, got %q", verb, strings.Join(rest, " "))
		}
		return verb, rules, nil
	case "arm":
		for i := 0; i < len(rest); i++ {
			name, inline, hasInline := strings.Cut(rest[i], "=")
			value := func() (string, error) {
				if hasInline {
					return inline, nil
				}
				if i+1 >= len(rest) {
					return "", fmt.Errorf("ember-killswitch: %s needs a value", name)
				}
				i++
				return rest[i], nil
			}
			switch name {
			case "--ifindex":
				v, err := value()
				if err != nil {
					return "", rules, err
				}
				n, err := strconv.ParseUint(v, 10, 32)
				if err != nil {
					return "", rules, fmt.Errorf("ember-killswitch: --ifindex needs a numeric interface index, got %q", v)
				}
				rules.Interface = uint32(n)
			case "--program":
				v, err := value()
				if err != nil {
					return "", rules, err
				}
				rules.Programs = append(rules.Programs, v)
			default:
				return "", rules, fmt.Errorf("ember-killswitch: unknown arm argument %q (want --ifindex and --program)", rest[i])
			}
		}
		return verb, rules, nil
	}
	return "", rules, fmt.Errorf("ember-killswitch: unknown verb %q (want arm, disarm or state)", verb)
}
