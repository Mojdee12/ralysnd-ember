//go:build !windows

package wfp

import "errors"

// BUILD 2055 (WS3, P-1) — the kill switch is a Windows
// Filtering Platform feature; off Windows there is nothing to
// arm, nothing to remove, and nothing armed. Arm fails with a
// NAMED platform error (never a fake success); Disarm is the
// success no-op the verb contract promises; State honestly
// reports not-armed. These stubs also keep the ember-service
// dispatch — and its validation tests — buildable and testable
// on Linux.

var errKillSwitchPlatform = errors.New("killswitch: the Windows Filtering Platform is unavailable on this platform")

func ArmKillSwitch(r KillSwitchRules) error {
	if err := ValidateKillSwitchRules(r); err != nil {
		return err
	}
	return errKillSwitchPlatform
}

func DisarmKillSwitch() error { return nil }

func KillSwitchState() (KillSwitchStatus, error) { return KillSwitchStatus{}, nil }
