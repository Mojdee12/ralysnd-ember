//go:build windows

package main

import (
	"fmt"

	"golang.org/x/sys/windows"
)

// secureWarpStoreFile applies a restrictive DACL to the
// WARP identity file (BUILD 2045, analysis L-7): warp.json
// holds the account's WARP private key and license, and it
// used to rely on the inherited %ProgramData% ACLs — Go's
// 0600 mode sets no Windows ACL, so other local users could
// read it. The DACL is protected (inheritance cut) and
// grants full control to SYSTEM and BUILTIN\Administrators
// only — the same discipline as the WireGuard store
// (secureWGStoreDir), applied to the file itself because
// warp.json shares its folder with files the owner reads
// (service.log), which must stay readable.
func secureWarpStoreFile(path string) error {
	return applyProtectedDACL(path)
}

// applyProtectedDACL pins one file's DACL to SYSTEM +
// BUILTIN\Administrators with inheritance cut. Shared by
// the WARP identity store (L-7) and the OpenVPN management
// password file (M-2/H-2).
func applyProtectedDACL(path string) error {
	systemSID, err := windows.CreateWellKnownSid(windows.WinLocalSystemSid)
	if err != nil {
		return fmt.Errorf("system sid: %w", err)
	}
	adminsSID, err := windows.CreateWellKnownSid(windows.WinBuiltinAdministratorsSid)
	if err != nil {
		return fmt.Errorf("administrators sid: %w", err)
	}
	entry := func(sid *windows.SID, trusteeType windows.TRUSTEE_TYPE) windows.EXPLICIT_ACCESS {
		return windows.EXPLICIT_ACCESS{
			AccessPermissions: windows.GENERIC_ALL,
			AccessMode:        windows.GRANT_ACCESS,
			Inheritance:       0, // no inheritance: the grant is for this file only
			Trustee: windows.TRUSTEE{
				TrusteeForm:  windows.TRUSTEE_IS_SID,
				TrusteeType:  trusteeType,
				TrusteeValue: windows.TrusteeValueFromSID(sid),
			},
		}
	}
	acl, err := windows.ACLFromEntries([]windows.EXPLICIT_ACCESS{
		entry(systemSID, windows.TRUSTEE_IS_USER),
		entry(adminsSID, windows.TRUSTEE_IS_GROUP),
	}, nil)
	if err != nil {
		return fmt.Errorf("build the warp store DACL: %w", err)
	}
	if err := windows.SetNamedSecurityInfo(path, windows.SE_FILE_OBJECT,
		windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION,
		nil, nil, acl, nil); err != nil {
		return fmt.Errorf("apply the protected DACL: %w", err)
	}
	return nil
}

// warpStoreProtected reports whether the file's DACL is
// already protected (inheritance cut), so the heal at
// manager construction only rewrites ACLs that are not
// already in the target state — it must not mutate the
// owner's file on every service start (adversarial fix
// round, L-7).
func warpStoreProtected(path string) bool {
	sd, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return false
	}
	ctrl, _, err := sd.Control()
	if err != nil {
		return false
	}
	return ctrl&windows.SE_DACL_PROTECTED != 0
}
