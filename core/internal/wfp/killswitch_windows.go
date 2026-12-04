package wfp

import (
	"errors"
	"fmt"
	"runtime"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

// BUILD 2055 (WS3, P-1) — the Windows half of the kill switch
// (killswitch.go has the semantics and the ruleset). The rules
// live in a PERSISTENT session under Ember's own provider and
// sublayer, with FWPM_FILTER_FLAG_PERSISTENT on every filter:
// they survive the engine process dying and this service dying
// — that survival is the point of a kill switch — and are
// removed only by DisarmKillSwitch. This is the deliberate
// counterpart of Start's DYNAMIC session above (the Mozilla
// TUN containment), whose behaviour is unchanged.

// Ember's kill-switch provider and sublayer keys: fixed
// forever, generated once for this purpose. They are the
// identity DisarmKillSwitch and KillSwitchState use to find
// exactly Ember's rules and no one else's.
var (
	killSwitchProviderKey = windows.GUID{Data1: 0x39d4a7b2, Data2: 0x6c1e, Data3: 0x4f8a, Data4: [8]byte{0x9b, 0x27, 0x51, 0xd0, 0x84, 0x3e, 0xc6, 0x19}}
	killSwitchSublayerKey = windows.GUID{Data1: 0x51be08d4, Data2: 0x93a7, Data3: 0x42c5, Data4: [8]byte{0x8f, 0x6d, 0x2a, 0xb9, 0x70, 0x14, 0xe5, 0x3c}}
)

// ArmKillSwitch installs the kill-switch ruleset, replacing
// any kill-switch rules already present (re-arm is idempotent:
// our own prior rules are removed first, inside the same
// transaction, so a changed interface index or program list
// never leaves a stale generation behind).
func ArmKillSwitch(r KillSwitchRules) error {
	if err := ValidateKillSwitchRules(r); err != nil {
		return err
	}
	engine, err := openKillSwitchEngine()
	if err != nil {
		return err
	}
	defer func() { _ = call(procFwpmEngineClose0, uintptr(engine)) }()
	if err := call(procFwpmTransactionBegin0, uintptr(engine), 0); err != nil {
		return fmt.Errorf("starting a filter transaction: %w", err)
	}
	commit := false
	defer func() {
		if !commit {
			_ = call(procFwpmTransactionAbort0, uintptr(engine))
		}
	}()
	if err := removeKillSwitchLocked(engine); err != nil {
		return err
	}
	if err := ensureKillSwitchProvider(engine); err != nil {
		return err
	}
	if err := addKillSwitchSublayer(engine); err != nil {
		return err
	}
	if err := addKillSwitchFilters(engine, r); err != nil {
		return err
	}
	if err := call(procFwpmTransactionCommit0, uintptr(engine)); err != nil {
		return fmt.Errorf("committing the kill-switch filters: %w", err)
	}
	commit = true
	return nil
}

// DisarmKillSwitch removes exactly Ember's kill-switch rules
// (the filters carrying our provider key, then our sublayer).
// Disarming when nothing is armed is a success no-op.
func DisarmKillSwitch() error {
	engine, err := openKillSwitchEngine()
	if err != nil {
		return err
	}
	defer func() { _ = call(procFwpmEngineClose0, uintptr(engine)) }()
	if err := call(procFwpmTransactionBegin0, uintptr(engine), 0); err != nil {
		return fmt.Errorf("starting a filter transaction: %w", err)
	}
	commit := false
	defer func() {
		if !commit {
			_ = call(procFwpmTransactionAbort0, uintptr(engine))
		}
	}()
	if err := removeKillSwitchLocked(engine); err != nil {
		return err
	}
	if err := call(procFwpmTransactionCommit0, uintptr(engine)); err != nil {
		return fmt.Errorf("committing the kill-switch removal: %w", err)
	}
	commit = true
	return nil
}

// KillSwitchState reports the rules ACTUALLY present in the
// filtering engine, queried fresh on every call: the filters
// carrying our provider key. Persistent rules installed by a
// previous life of the service therefore report Armed after a
// restart, with the tunnel interface index read back from the
// interface permit's own condition. Armed is NOT "any of our
// filters exists": killSwitchStatusFromNames requires BOTH
// the block-all filter and the tunnel-interface permit, so a
// partial ruleset (a filter deleted out-of-band) honestly
// reports Armed:false.
func KillSwitchState() (KillSwitchStatus, error) {
	engine, err := openKillSwitchEngine()
	if err != nil {
		return KillSwitchStatus{}, err
	}
	defer func() { _ = call(procFwpmEngineClose0, uintptr(engine)) }()
	found, err := listKillSwitchFilters(engine)
	if err != nil {
		return KillSwitchStatus{}, err
	}
	names := make([]string, 0, len(found))
	var ifaceIndex uint32
	for _, f := range found {
		names = append(names, f.name)
		if f.name == killSwitchInterfacePermitName {
			if idx, ok := f.interfaceIndex(); ok {
				ifaceIndex = idx
			}
		}
	}
	return killSwitchStatusFromNames(names, ifaceIndex), nil
}

// openKillSwitchEngine opens a NON-dynamic session (flags 0 —
// contrast Start's fwpmSessionFlagDynamic): objects created
// with the persistent flag outlive the session that made them.
func openKillSwitchEngine() (windows.Handle, error) {
	name, _ := windows.UTF16PtrFromString(KillSwitchNamePrefix)
	session := fwpmSession0{
		displayData: fwpmDisplayData0{name: name},
		flags:       0,
	}
	var engine windows.Handle
	if err := call(procFwpmEngineOpen0, 0, rpcCAuthnWinNT, 0, uintptr(unsafe.Pointer(&session)), uintptr(unsafe.Pointer(&engine))); err != nil {
		return 0, fmt.Errorf("opening the filtering engine: %w", err)
	}
	return engine, nil
}

func ensureKillSwitchProvider(engine windows.Handle) error {
	var existing *fwpmProvider0
	err := call(procFwpmProviderGetByKey0, uintptr(engine),
		uintptr(unsafe.Pointer(&killSwitchProviderKey)),
		uintptr(unsafe.Pointer(&existing)))
	if err == nil {
		freeMemory(unsafe.Pointer(existing))
		return nil
	}
	if !isWFPError(err, fwpEProviderNotFound) {
		return fmt.Errorf("reading the kill-switch provider: %w", err)
	}
	name, _ := windows.UTF16PtrFromString("Ralysnd Ember")
	description, _ := windows.UTF16PtrFromString("Ralysnd Ember kill switch (build 2055, WS3)")
	provider := fwpmProvider0{
		providerKey: killSwitchProviderKey,
		displayData: fwpmDisplayData0{name: name, description: description},
		flags:       fwpmProviderFlagPersistent,
	}
	if err := call(procFwpmProviderAdd0, uintptr(engine), uintptr(unsafe.Pointer(&provider)), 0); err != nil {
		return fmt.Errorf("adding the kill-switch provider: %w", err)
	}
	return nil
}

func addKillSwitchSublayer(engine windows.Handle) error {
	name, _ := windows.UTF16PtrFromString(KillSwitchNamePrefix)
	description, _ := windows.UTF16PtrFromString("Block all outbound traffic except the tunnel interface, loopback and the engine programs")
	sublayer := fwpmSublayer0{
		subLayerKey: killSwitchSublayerKey,
		displayData: fwpmDisplayData0{name: name, description: description},
		flags:       fwpmSublayerFlagPersistent,
		providerKey: &killSwitchProviderKey,
		weight:      0xffff,
	}
	if err := call(procFwpmSubLayerAdd0, uintptr(engine), uintptr(unsafe.Pointer(&sublayer)), 0); err != nil {
		return fmt.Errorf("adding the kill-switch sublayer: %w", err)
	}
	return nil
}

func addKillSwitchFilters(engine windows.Handle, r KillSwitchRules) error {
	both := []windows.GUID{fwpmLayerALEAuthConnectV4, fwpmLayerALEAuthConnectV6}
	for _, rule := range KillSwitchRuleSet(r) {
		var conditions []fwpmFilterCondition0
		switch rule.Condition {
		case KillSwitchConditionProgram:
			blob, err := appID(rule.Program)
			if err != nil {
				return fmt.Errorf("the application ID of %s: %w", rule.Program, err)
			}
			conditions = []fwpmFilterCondition0{{
				fieldKey:       fwpmConditionALEAppID,
				matchType:      fwpMatchEqual,
				conditionValue: fwpValue0{typ: fwpByteBlobType, value: uintptr(unsafe.Pointer(blob))},
			}}
			defer freeMemory(unsafe.Pointer(blob))
		case KillSwitchConditionLoopback:
			conditions = []fwpmFilterCondition0{{
				fieldKey:       fwpmConditionFlags,
				matchType:      fwpMatchFlagsAllSet,
				conditionValue: fwpValue0{typ: fwpUint32, value: fwpConditionFlagIsLoopback},
			}}
		case KillSwitchConditionInterface:
			conditions = []fwpmFilterCondition0{{
				fieldKey:       fwpmConditionLocalInterfaceIndex,
				matchType:      fwpMatchEqual,
				conditionValue: fwpValue0{typ: fwpUint32, value: uintptr(rule.Interface)},
			}}
		case KillSwitchConditionNone:
			conditions = nil
		}
		action := uint32(fwpActionBlock)
		if rule.Action == KillSwitchPermit {
			action = fwpActionPermit
		}
		flags := uint32(fwpmFilterFlagPersistent)
		if rule.HardPermit {
			flags |= fwpmFilterFlagClearActionRight
		}
		for _, layer := range both {
			filterName, _ := windows.UTF16PtrFromString(rule.Name)
			f := fwpmFilter0{
				displayData: fwpmDisplayData0{name: filterName},
				flags:       flags,
				providerKey: &killSwitchProviderKey,
				layerKey:    layer,
				subLayerKey: killSwitchSublayerKey,
				weight:      fwpValue0{typ: fwpUint8, value: uintptr(rule.Weight)},
				action:      fwpmAction0{typ: action},
			}
			if len(conditions) > 0 {
				f.numFilterConditions = uint32(len(conditions))
				f.filterCondition = &conditions[0]
			}
			var id uint64
			err := call(procFwpmFilterAdd0, uintptr(engine), uintptr(unsafe.Pointer(&f)), 0, uintptr(unsafe.Pointer(&id)))
			runtime.KeepAlive(conditions)
			if err != nil {
				return fmt.Errorf("adding the filter %q: %w", rule.Name, err)
			}
		}
	}
	return nil
}

// removeKillSwitchLocked deletes every filter carrying our
// provider key and then our sublayer. The caller holds the
// transaction. The provider registration itself is left in
// place: it carries no rules, and it is the identity marker the
// enumeration keys on. NOT_FOUND at any step is the not-armed
// shape, not an error.
func removeKillSwitchLocked(engine windows.Handle) error {
	found, err := listKillSwitchFilters(engine)
	if err != nil {
		return err
	}
	for _, f := range found {
		err := call(procFwpmFilterDeleteById0, uintptr(engine), uintptr(f.id))
		if err != nil && !isWFPError(err, fwpEFilterNotFound) {
			return fmt.Errorf("deleting a kill-switch filter: %w", err)
		}
	}
	err = call(procFwpmSubLayerDeleteByKey0, uintptr(engine), uintptr(unsafe.Pointer(&killSwitchSublayerKey)))
	if err != nil && !isWFPError(err, fwpESublayerNotFound) {
		return fmt.Errorf("deleting the kill-switch sublayer: %w", err)
	}
	return nil
}

// killSwitchFilter is the read-back shape of one enumerated
// filter: the values listKillSwitchFilters copies out before
// the engine's enumeration memory is freed.
type killSwitchFilter struct {
	id         uint64
	name       string
	conditions []fwpmFilterCondition0
}

// interfaceIndex returns the tunnel interface index this
// filter permits, when it is the interface permit.
func (f killSwitchFilter) interfaceIndex() (uint32, bool) {
	for _, c := range f.conditions {
		if c.fieldKey == fwpmConditionLocalInterfaceIndex {
			return uint32(c.conditionValue.value), true
		}
	}
	return 0, false
}

// killSwitchEnumTemplate selects on the provider key alone:
// no layer, no conditions, and — load-bearing — actionMask all
// ones. MSDN (FWPM_FILTER_ENUM_TEMPLATE0.actionMask): "Only
// filters whose action type contains at least one of the bits
// in actionMask will be returned… 0xFFFFFFFF: ignore the
// filter's action type when enumerating." A zero mask matches
// NOTHING, and the engine rejects the whole template with
// FWP_E_NEVER_MATCH ("the enumeration template… will never
// match any objects") — the first CI run of build 2055 proved
// exactly that against the real engine. enumType is
// FWP_FILTER_ENUM_FULLY_CONTAINED (0, fwptypes.h; OVERLAPPING
// is 1): with zero conditions the fully-contained test is
// vacuous, so the sweep enumerates the provider's whole set.
// The template is a constructor so wfp_windows_test.go can
// pin every field without an engine.
func killSwitchEnumTemplate() fwpmFilterEnumTemplate0 {
	return fwpmFilterEnumTemplate0{
		providerKey: &killSwitchProviderKey,
		enumType:    fwpFilterEnumFullyContained,
		actionMask:  fwpActionMaskIgnore,
	}
}

// listKillSwitchFilters enumerates the filters carrying our
// provider key (the enum template's providerKey), then
// re-checks each returned filter's provider key AND name
// prefix in code before trusting it — belt and braces, so a
// filter that is not ours can never be reported, and never be
// deleted by removeKillSwitchLocked.
func listKillSwitchFilters(engine windows.Handle) ([]killSwitchFilter, error) {
	template := killSwitchEnumTemplate()
	var handle windows.Handle
	if err := call(procFwpmFilterCreateEnumHandle0, uintptr(engine),
		uintptr(unsafe.Pointer(&template)), uintptr(unsafe.Pointer(&handle))); err != nil {
		return nil, fmt.Errorf("creating a kill-switch filter enumeration: %w", err)
	}
	defer func() { _ = call(procFwpmFilterDestroyEnumHandle0, uintptr(engine), uintptr(handle)) }()

	var out []killSwitchFilter
	for {
		var entries **fwpmFilter0
		var returned uint32
		err := call(procFwpmFilterEnum0, uintptr(engine), uintptr(handle), 64,
			uintptr(unsafe.Pointer(&entries)), uintptr(unsafe.Pointer(&returned)))
		if err != nil {
			return nil, fmt.Errorf("enumerating the kill-switch filters: %w", err)
		}
		if returned == 0 {
			return out, nil
		}
		list := unsafe.Slice(entries, int(returned))
		for _, f := range list {
			if f == nil || f.providerKey == nil || *f.providerKey != killSwitchProviderKey {
				continue
			}
			name := ""
			if f.displayData.name != nil {
				name = windows.UTF16PtrToString(f.displayData.name)
			}
			if !strings.HasPrefix(name, KillSwitchNamePrefix) {
				continue
			}
			kf := killSwitchFilter{id: f.filterID, name: name}
			if f.numFilterConditions > 0 && f.filterCondition != nil {
				conds := unsafe.Slice(f.filterCondition, int(f.numFilterConditions))
				kf.conditions = append(kf.conditions, conds...)
			}
			out = append(out, kf)
		}
		freeMemory(unsafe.Pointer(entries))
	}
}

// isWFPError reports whether err is the filtering engine's
// error with the given FWP_E_* code (the engine returns its
// codes as the call's DWORD, which call() surfaces as a
// windows.Errno).
func isWFPError(err error, code uint32) bool {
	var errno windows.Errno
	return errors.As(err, &errno) && uint32(errno) == code
}

// The FWP_E_* codes the kill switch tolerates as "not there"
// (fwperr.h), and the persistent-object flags (fwpmtypes.h).
const (
	fwpEFilterNotFound          = 0x80320003
	fwpEProviderNotFound        = 0x80320005
	fwpESublayerNotFound        = 0x80320007
	fwpmProviderFlagPersistent  = 0x1
	fwpmSublayerFlagPersistent  = 0x1
	fwpmFilterFlagPersistent    = 0x1
	fwpFilterEnumFullyContained = 0
	fwpActionMaskIgnore         = 0xFFFFFFFF
)

var (
	procFwpmProviderAdd0             = fwpuclnt.NewProc("FwpmProviderAdd0")
	procFwpmProviderGetByKey0        = fwpuclnt.NewProc("FwpmProviderGetByKey0")
	procFwpmSubLayerDeleteByKey0     = fwpuclnt.NewProc("FwpmSubLayerDeleteByKey0")
	procFwpmFilterDeleteById0        = fwpuclnt.NewProc("FwpmFilterDeleteById0")
	procFwpmFilterCreateEnumHandle0  = fwpuclnt.NewProc("FwpmFilterCreateEnumHandle0")
	procFwpmFilterEnum0              = fwpuclnt.NewProc("FwpmFilterEnum0")
	procFwpmFilterDestroyEnumHandle0 = fwpuclnt.NewProc("FwpmFilterDestroyEnumHandle0")
)

// FWPM_PROVIDER0 (fwpmtypes.h), laid out as in C on 64-bit
// Windows: key, display data, flags, provider data, service
// name GUID.
type fwpmProvider0 struct {
	providerKey  windows.GUID
	displayData  fwpmDisplayData0
	flags        uint32
	providerData fwpByteBlob
	serviceName  windows.GUID
}

// FWPM_FILTER_ENUM_TEMPLATE0 (fwpmtypes.h), laid out as in C
// on 64-bit Windows.
type fwpmFilterEnumTemplate0 struct {
	providerKey             *windows.GUID
	layerKey                windows.GUID
	enumType                uint32
	flags                   uint32
	providerContextTemplate *fwpmProviderContextEnumTemplate0
	numFilterConditions     uint32
	filterCondition         *fwpmFilterCondition0
	actionMask              uint32
	calloutKey              *windows.GUID
}

type fwpmProviderContextEnumTemplate0 struct {
	providerKey         *windows.GUID
	providerContextType windows.GUID
}
