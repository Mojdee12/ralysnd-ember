package wfp

import (
	"errors"
	"fmt"
	"strings"
)

// BUILD 2055 (WS3, P-1) — the kill switch: STATIC WFP rules
// that keep traffic from leaving on the real interface when the
// tunnel is unexpectedly down (scan finding W-H1: with no kill
// switch, a dead tunnel leaks via the real IP).
//
// The semantics are Android Ember's (src2 CoreService.kt): when
// the core dies unexpectedly the path stays BLOCKED — traffic
// blackholes instead of leaking — and only a clean user stop
// releases it. On Windows the equivalent hold is a set of WFP
// filters in a STATIC session under Ember's own provider
// and sublayer (killswitch_windows.go): they survive the engine
// process dying AND the helper dying, and are removed by an
// explicit DisarmKillSwitch (the clean stop / setting off) or
// by a reboot, which stops BFE and clears static objects.
// BUILD 2059 Phase 4 (D-01, REBOOT-CLEARS) changed them from
// PERSISTENT (which survived reboots and stranded the owner's
// WiFi until the app opened) to STATIC. A crash without a
// reboot still leaves the path blocked until the app opens —
// static objects survive a crash exactly like persistent ones
// did; see killswitch_windows.go for why a dynamic session
// (true crash-leaks) is not implementable with the one-shot
// helper.
//
// This file is the platform-neutral half: the ruleset
// composition (which rules, in which order, with which
// conditions) and its validation, unit-testable on any OS. The
// Windows half only translates a []KillSwitchRule into FWPM
// calls, in wfp_windows.go's existing struct/FFI idiom.

// KillSwitchNamePrefix names every kill-switch object (provider
// display name aside, the sublayer and every filter carry it).
// Disarm and State identify Ember's kill-switch rules by the
// provider key first and this prefix second — never by weight
// or layer alone — so the Mozilla TUN containment filters (a
// DYNAMIC session under a random sublayer key, see Start) and
// anyone else's filters are never touched.
const KillSwitchNamePrefix = "Ralysnd Ember Kill Switch"

// KillSwitchRules is what ArmKillSwitch enforces on the ALE
// connect layers (IPv4 and IPv6), outbound:
//   - any program may connect on the tunnel Interface;
//   - the listed Programs may connect on any interface (the
//     engine core and this service, so the tunnel can
//     re-establish and be managed while the switch is armed);
//   - loopback may connect;
//   - everything else is blocked.
type KillSwitchRules struct {
	// Interface is the tunnel adapter's interface index.
	Interface uint32
	// Programs are executable paths allowed physical egress.
	Programs []string
}

// KillSwitch validation failures are NAMED sentinel errors, so
// a caller (the ember-service killswitch.arm verb) can return
// them verbatim and a test can tell them apart from a WFP
// failure with errors.Is.
var (
	ErrKillSwitchNoInterface = errors.New("killswitch: interfaceIndex must be the tunnel adapter's non-zero interface index")
	ErrKillSwitchNoPrograms  = errors.New("killswitch: programs must name at least one executable allowed physical egress")
)

// ValidateKillSwitchRules reports the named validation error
// for an unusable ruleset, or nil.
func ValidateKillSwitchRules(r KillSwitchRules) error {
	if r.Interface == 0 {
		return ErrKillSwitchNoInterface
	}
	if len(r.Programs) == 0 {
		return ErrKillSwitchNoPrograms
	}
	for _, p := range r.Programs {
		if strings.TrimSpace(p) == "" {
			return ErrKillSwitchNoPrograms
		}
	}
	return nil
}

// KillSwitchAction is a rule's verdict.
type KillSwitchAction int

const (
	KillSwitchPermit KillSwitchAction = iota
	KillSwitchBlock
)

// KillSwitchConditionKind is the single condition a rule
// matches on (the block-all rule matches on none).
type KillSwitchConditionKind int

const (
	KillSwitchConditionNone KillSwitchConditionKind = iota
	KillSwitchConditionProgram
	KillSwitchConditionLoopback
	KillSwitchConditionInterface
)

// KillSwitchRule is one composed filter, before translation to
// FWPM types. Every rule applies to BOTH ALE connect layers
// (V4 and V6) — the Windows half adds it once per layer.
type KillSwitchRule struct {
	Name      string
	Weight    uint8
	Action    KillSwitchAction
	Condition KillSwitchConditionKind
	// Program is the executable path for a
	// KillSwitchConditionProgram rule.
	Program string
	// Interface is the interface index for a
	// KillSwitchConditionInterface rule.
	Interface uint32
	// HardPermit marks the program permits: in FWPM terms the
	// filter carries FWPM_FILTER_FLAG_CLEAR_ACTION_RIGHT, so no
	// filter of a lower sublayer can block the engine's own
	// egress (the same treatment wfp_windows.go's Start gives
	// its program permits).
	HardPermit bool
}

// The kill-switch weights in its sublayer: the highest matching
// filter decides. Programs outrank the tunnel interface (an
// engine process must keep its physical egress even for the
// sockets it binds before the tunnel exists), loopback and the
// interface follow, and the block-all sits at the bottom.
const (
	ksWeightPrograms  = 15
	ksWeightLoopback  = 14
	ksWeightInterface = 13
	ksWeightBlockAll  = 1
)

// KillSwitchRuleSet composes the ruleset for r in evaluation
// order (highest weight first). It assumes r is valid
// (ValidateKillSwitchRules); ArmKillSwitch validates first.
func KillSwitchRuleSet(r KillSwitchRules) []KillSwitchRule {
	rules := make([]KillSwitchRule, 0, len(r.Programs)+3)
	for _, program := range r.Programs {
		rules = append(rules, KillSwitchRule{
			Name:       fmt.Sprintf("%s: permit program %s", KillSwitchNamePrefix, program),
			Weight:     ksWeightPrograms,
			Action:     KillSwitchPermit,
			Condition:  KillSwitchConditionProgram,
			Program:    program,
			HardPermit: true,
		})
	}
	rules = append(rules,
		KillSwitchRule{
			Name:      KillSwitchNamePrefix + ": permit loopback",
			Weight:    ksWeightLoopback,
			Action:    KillSwitchPermit,
			Condition: KillSwitchConditionLoopback,
		},
		KillSwitchRule{
			Name:      killSwitchInterfacePermitName,
			Weight:    ksWeightInterface,
			Action:    KillSwitchPermit,
			Condition: KillSwitchConditionInterface,
			Interface: r.Interface,
		},
		KillSwitchRule{
			Name:      killSwitchBlockAllName,
			Weight:    ksWeightBlockAll,
			Action:    KillSwitchBlock,
			Condition: KillSwitchConditionNone,
		},
	)
	return rules
}

// The two filter names that decide whether the switch is
// ARMED (see killSwitchStatusFromNames). Filter names encode
// roles — these are the exact names KillSwitchRuleSet composes
// above, named once here so the composition and the state read
// can never drift apart.
const (
	killSwitchBlockAllName        = KillSwitchNamePrefix + ": block all other outbound"
	killSwitchInterfacePermitName = KillSwitchNamePrefix + ": permit tunnel interface"
)

// killSwitchStatusFromNames composes the reported status from
// the names of the kill-switch filters ACTUALLY present in the
// filtering engine and the interface index read from the
// interface permit's condition. The switch is armed ONLY when
// the ruleset's two load-bearing filters are BOTH present: the
// unconditional block (without it, traffic leaks — nothing is
// being held) and the tunnel-interface permit (without it, the
// tunnel itself cannot pass — the "switch" is a brick, not a
// guard). A PARTIAL set — e.g. the block-all filter deleted
// out-of-band while the permits remain — therefore reports
// Armed:false, never the old any-filter-present true. The
// interface index is still reported whenever the interface
// permit is present, armed or not: it is what that permit
// says, and the shell's reconcile may want it.
func killSwitchStatusFromNames(names []string, interfaceIndex uint32) KillSwitchStatus {
	var blockAll, ifacePermit bool
	for _, n := range names {
		switch n {
		case killSwitchBlockAllName:
			blockAll = true
		case killSwitchInterfacePermitName:
			ifacePermit = true
		}
	}
	st := KillSwitchStatus{Armed: blockAll && ifacePermit}
	if ifacePermit {
		st.InterfaceIndex = interfaceIndex
	}
	return st
}

// KillSwitchStatus is what KillSwitchState reports, read back
// from the filters actually present in the filtering engine —
// never from a remembered flag: after a service restart,
// static rules installed by a previous life of the service
// must still report Armed (they survive a restart; only a
// reboot clears them — D-01), so the shell can reconcile. Armed
// means the COMPLETE guard is present (killSwitchStatusFromNames):
// the block-all filter AND the tunnel-interface permit; a
// partial ruleset reports Armed:false.
type KillSwitchStatus struct {
	Armed          bool
	InterfaceIndex uint32
}
