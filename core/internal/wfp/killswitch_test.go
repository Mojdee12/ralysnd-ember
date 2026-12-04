package wfp

import (
	"errors"
	"strings"
	"testing"
)

// BUILD 2055 (WS3, P-1) — the ruleset composition is pure, so
// it is proven here on any OS: which rules, in which order,
// with which conditions. The Windows translation is exercised
// by the tier-(b) real-service leg, not by these tests.

func TestKillSwitchRuleSetComposition(t *testing.T) {
	rules := KillSwitchRuleSet(KillSwitchRules{
		Interface: 7,
		Programs:  []string{`C:\ember\core\firefox-vpn-core.exe`, `C:\ember\core\ember-service.exe`},
	})
	if len(rules) != 5 {
		t.Fatalf("ruleset has %d rules, want 5 (2 programs + loopback + interface + block)", len(rules))
	}
	// Programs first, in the order given, hard permits on the
	// program condition.
	for i, want := range []string{`C:\ember\core\firefox-vpn-core.exe`, `C:\ember\core\ember-service.exe`} {
		r := rules[i]
		if r.Action != KillSwitchPermit || r.Condition != KillSwitchConditionProgram || r.Program != want {
			t.Errorf("rule %d = %+v, want a program permit for %s", i, r, want)
		}
		if !r.HardPermit {
			t.Errorf("rule %d (%s): program permits must be hard permits", i, r.Name)
		}
	}
	if r := rules[2]; r.Action != KillSwitchPermit || r.Condition != KillSwitchConditionLoopback {
		t.Errorf("rule 2 = %+v, want the loopback permit", r)
	}
	if r := rules[3]; r.Action != KillSwitchPermit || r.Condition != KillSwitchConditionInterface || r.Interface != 7 {
		t.Errorf("rule 3 = %+v, want the interface permit for index 7", r)
	}
	if r := rules[4]; r.Action != KillSwitchBlock || r.Condition != KillSwitchConditionNone {
		t.Errorf("rule 4 = %+v, want the unconditional block", r)
	}
	// Weights never ascend (program permits share the top
	// weight by design — same class, same verdict), and the
	// classes strictly descend: a program permit outranks the
	// loopback and interface permits, which outrank the block.
	for i := 1; i < len(rules); i++ {
		if rules[i-1].Weight < rules[i].Weight {
			t.Errorf("weights ascend at %d: %d then %d", i, rules[i-1].Weight, rules[i].Weight)
		}
	}
	if !(rules[0].Weight > rules[3].Weight && rules[3].Weight > rules[4].Weight) {
		t.Errorf("class weights do not descend: program %d, interface %d, block %d",
			rules[0].Weight, rules[3].Weight, rules[4].Weight)
	}
	// Every rule carries the kill-switch name prefix: the
	// second identity marker Disarm/State check.
	for _, r := range rules {
		if !strings.HasPrefix(r.Name, KillSwitchNamePrefix) {
			t.Errorf("rule name %q lacks the kill-switch prefix", r.Name)
		}
	}
}

func TestKillSwitchStatusFromNamesRequiresTheWholeGuard(t *testing.T) {
	// (name composed the way KillSwitchRuleSet composes it)
	program := KillSwitchNamePrefix + ": permit program " + `C:\a.exe`
	loopback := KillSwitchNamePrefix + ": permit loopback"
	full := []string{program, loopback, killSwitchInterfacePermitName, killSwitchBlockAllName}
	for _, tc := range []struct {
		name      string
		names     []string
		iface     uint32
		wantArmed bool
		wantIface uint32
	}{
		{"nothing present", nil, 0, false, 0},
		{"the full ruleset", full, 7, true, 7},
		{"block-all only", []string{killSwitchBlockAllName}, 0, false, 0},
		{"interface permit only", []string{killSwitchInterfacePermitName}, 7, false, 7},
		{"block-all deleted out-of-band", []string{program, loopback, killSwitchInterfacePermitName}, 7, false, 7},
		{"interface permit deleted out-of-band", []string{program, loopback, killSwitchBlockAllName}, 0, false, 0},
		{"permits only, no block", []string{program, loopback}, 0, false, 0},
	} {
		st := killSwitchStatusFromNames(tc.names, tc.iface)
		if st.Armed != tc.wantArmed || st.InterfaceIndex != tc.wantIface {
			t.Errorf("%s: got %+v, want armed=%v interfaceIndex=%d", tc.name, st, tc.wantArmed, tc.wantIface)
		}
	}
	// The deciding names are exactly the names the composed
	// ruleset carries for its interface permit and block-all —
	// the composition and the state read cannot drift apart.
	rules := KillSwitchRuleSet(KillSwitchRules{Interface: 3, Programs: []string{"a.exe"}})
	names := make([]string, 0, len(rules))
	for _, r := range rules {
		names = append(names, r.Name)
	}
	if st := killSwitchStatusFromNames(names, 3); !st.Armed || st.InterfaceIndex != 3 {
		t.Errorf("the composed ruleset must read back armed: got %+v", st)
	}
}

func TestKillSwitchValidationIsNamed(t *testing.T) {
	if err := ValidateKillSwitchRules(KillSwitchRules{Programs: []string{"a.exe"}}); !errors.Is(err, ErrKillSwitchNoInterface) {
		t.Errorf("zero interface: err = %v, want ErrKillSwitchNoInterface", err)
	}
	if err := ValidateKillSwitchRules(KillSwitchRules{Interface: 3}); !errors.Is(err, ErrKillSwitchNoPrograms) {
		t.Errorf("no programs: err = %v, want ErrKillSwitchNoPrograms", err)
	}
	if err := ValidateKillSwitchRules(KillSwitchRules{Interface: 3, Programs: []string{"  "}}); !errors.Is(err, ErrKillSwitchNoPrograms) {
		t.Errorf("blank program: err = %v, want ErrKillSwitchNoPrograms", err)
	}
	if err := ValidateKillSwitchRules(KillSwitchRules{Interface: 3, Programs: []string{"a.exe"}}); err != nil {
		t.Errorf("valid ruleset: err = %v, want nil", err)
	}
	// The two named errors must be distinguishable from each
	// other — the service returns them verbatim and the shell
	// (and tests) tell a bad index from a bad program list.
	if errors.Is(ErrKillSwitchNoInterface, ErrKillSwitchNoPrograms) || errors.Is(ErrKillSwitchNoPrograms, ErrKillSwitchNoInterface) {
		t.Error("the named validation errors are not distinguishable")
	}
}
