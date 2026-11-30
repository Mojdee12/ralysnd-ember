//go:build ci && windows

package main

import (
	"fmt"
	"os"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

// fabricatePoisonedLanternDir creates dir and hands it the
// renderer/user-created shape the owner's PC had (BUILD 2048
// lanternd-poison leg): owned by the fabricated non-admin SID
// sid, with a protected DACL granting that SID full control.
// Radiance's dirsecurity trusts only S-1-5-18 (SYSTEM) and
// S-1-5-32-544 (Administrators) as a data dir's owner when
// the daemon runs as SYSTEM, so ANY other owner is the exact
// distrust precondition the leg reproduces.
//
// This replaces the leg's original PowerShell fabrication,
// whose P/Invoke privilege enable was defective: it threw
// PrivilegeNotHeldException ("SeRestorePrivilege is not held
// by this process token") on the CI runner even though the
// elevated runner token holds the privilege DISABLED — the
// snippet never actually enabled it. Here the privileges are
// enabled the service's own way (enableLanternDirPrivileges
// in lantern_dir_windows.go: OpenProcessToken with
// TOKEN_ADJUST_PRIVILEGES|TOKEN_QUERY, LookupPrivilegeValue,
// AdjustTokenPrivileges, and the ERROR_NOT_ALL_ASSIGNED
// verdict honoured), then the owner + DACL are set through a
// handle opened BEFORE the security change (so the read-back
// below is not itself locked out by the DACL just applied),
// and the owner AND the DACL are READ BACK and returned:
// the leg asserts the precondition it created is the one it
// claims. (SCAN 2048 F-7: the pre-fix fabrication read back
// the owner only; the "DACL granting the fabricated SID
// full control, excluding the service" half of the
// precondition was asserted by construction — a single
// SetSecurityInfo call — and never verified.)
func fabricatePoisonedLanternDir(dir, sid string) (string, string, error) {
	if err := enableLanternDirPrivileges(); err != nil {
		return "", "", fmt.Errorf("enable SeRestorePrivilege/SeTakeOwnershipPrivilege: %w", err)
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", "", fmt.Errorf("create the Lantern data dir %s: %w", dir, err)
	}
	ownerSID, err := windows.StringToSid(sid)
	if err != nil {
		return "", "", fmt.Errorf("parse the fabricated owner SID %q: %w", sid, err)
	}
	sd, err := windows.SecurityDescriptorFromString("D:P(A;OICI;FA;;;" + sid + ")")
	if err != nil {
		return "", "", fmt.Errorf("build the fabricated owner's DACL: %w", err)
	}
	dacl, _, err := sd.DACL()
	if err != nil || dacl == nil {
		return "", "", fmt.Errorf("build the fabricated owner's DACL: %v", err)
	}
	handle, _, err := openLanternDirAccess(dir,
		windows.READ_CONTROL|windows.WRITE_OWNER|windows.WRITE_DAC,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE)
	if err != nil {
		return "", "", fmt.Errorf("open the Lantern data dir %s for fabrication: %w", dir, err)
	}
	defer windows.CloseHandle(handle)
	if err := windows.SetSecurityInfo(handle, windows.SE_FILE_OBJECT,
		windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION,
		ownerSID, nil, dacl, nil); err != nil {
		return "", "", fmt.Errorf("set the fabricated owner %s + full-control DACL on %s: %w", sid, dir, err)
	}
	got, err := lanternDirOwner(handle)
	if err != nil {
		return "", "", fmt.Errorf("read back the fabricated owner of %s: %w", dir, err)
	}
	if got != sid {
		return got, "", fmt.Errorf("owner read-back of %s is %s, want the fabricated %s — the poison precondition was not actually created", dir, got, sid)
	}
	daclSummary, err := lanternDirDACLReadback(handle, sid)
	if err != nil {
		return got, "", fmt.Errorf("read back the fabricated DACL of %s: %w", dir, err)
	}
	return got, daclSummary, nil
}

// lanternDirDACLReadback reads the DACL of an open dir
// handle back and verifies it grants the fabricated SID
// full control (FILE_ALL_ACCESS) through an allow ACE —
// the second half of the poison precondition. It returns a
// one-line summary of what was actually read (ACE count +
// the matching ACE's mask) for the leg's detail, and an
// error when no such ACE exists.
func lanternDirDACLReadback(handle windows.Handle, sid string) (string, error) {
	sd, err := windows.GetSecurityInfo(handle, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return "", err
	}
	dacl, _, err := sd.DACL()
	if err != nil {
		return "", err
	}
	if dacl == nil {
		return "", fmt.Errorf("the read-back DACL is null (unprotected) — the fabricated full-control DACL was not applied")
	}
	const fileAllAccess = 0x001F01FF // FILE_ALL_ACCESS (SDDL "FA")
	for i := uint32(0); i < uint32(dacl.AceCount); i++ {
		var ace *windows.ACCESS_ALLOWED_ACE
		if err := windows.GetAce(dacl, i, &ace); err != nil {
			return "", err
		}
		if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE {
			continue
		}
		aceSID := (*windows.SID)(unsafe.Pointer(&ace.SidStart))
		if aceSID.String() == sid && uint32(ace.Mask)&fileAllAccess == fileAllAccess {
			return fmt.Sprintf("DACL read back: %d ACE(s), incl. an allow ACE granting full control (mask 0x%08X) to %s", dacl.AceCount, uint32(ace.Mask), sid), nil
		}
	}
	return "", fmt.Errorf("the read-back DACL (%d ACE(s)) grants no full-control allow ACE to %s — the fabricated DACL was not applied", dacl.AceCount, sid)
}

// cleanupPoisonedLanternDir undoes the poison fabrication so
// the dir can actually be removed (BUILD 2048 CI fix round 2).
// After a failed or repaired poison cycle the dir can remain
// owned by the fabricated SID with a DACL granting ONLY that
// SID: the probe process is not in that DACL, so the leg's
// deferred os.RemoveAll — and the NEXT run's RemoveAll of the
// same shipped path — fail with access denied and the poison
// leaks across runs. This helper re-enables the same
// privileges the fabrication used (SeTakeOwnershipPrivilege /
// SeRestorePrivilege, via the service's own
// enableLanternDirPrivileges), opens the dir under backup
// semantics (openLanternDirAccess passes
// FILE_FLAG_BACKUP_SEMANTICS, so those privileges carry the
// open past the excluding DACL), resets the owner to the probe
// process's OWN user SID with a permissive DACL (own SID +
// SYSTEM + Administrators, full control), and then removes the
// dir outright. A dir that does not exist is already clean.
// Best-effort by contract: the leg ignores the result (a later
// RemoveAll remains as belt-and-braces), but every step that
// fails is reported in the returned error for the caller that
// wants it.
func cleanupPoisonedLanternDir(dir string) error {
	if _, err := os.Stat(dir); err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		// A stat failure on an existing poisoned dir must not
		// stop the reset attempt below — fall through.
	}
	if err := enableLanternDirPrivileges(); err != nil {
		return fmt.Errorf("enable SeRestorePrivilege/SeTakeOwnershipPrivilege for poison cleanup: %w", err)
	}
	ownSID, err := currentUserSID()
	if err != nil {
		return fmt.Errorf("read the probe process's own user SID for poison cleanup: %w", err)
	}
	ownerSID, err := windows.StringToSid(ownSID)
	if err != nil {
		return fmt.Errorf("parse the probe process's own user SID %q: %w", ownSID, err)
	}
	sd, err := windows.SecurityDescriptorFromString("D:(A;OICI;FA;;;" + ownSID + ")(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)")
	if err != nil {
		return fmt.Errorf("build the permissive cleanup DACL: %w", err)
	}
	dacl, _, err := sd.DACL()
	if err != nil || dacl == nil {
		return fmt.Errorf("build the permissive cleanup DACL: %v", err)
	}
	handle, _, err := openLanternDirAccess(dir,
		windows.READ_CONTROL|windows.WRITE_OWNER|windows.WRITE_DAC,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE)
	if err != nil {
		return fmt.Errorf("open the poisoned Lantern data dir %s for cleanup: %w", dir, err)
	}
	serr := windows.SetSecurityInfo(handle, windows.SE_FILE_OBJECT,
		windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION,
		ownerSID, nil, dacl, nil)
	_ = windows.CloseHandle(handle)
	if serr != nil {
		return fmt.Errorf("reset the poisoned Lantern data dir %s to owner %s with a permissive DACL: %w", dir, ownSID, serr)
	}
	if err := os.RemoveAll(dir); err != nil {
		return fmt.Errorf("remove the reset Lantern data dir %s: %w", dir, err)
	}
	return nil
}

// poisonTokenPrivilegeSummary reports the probe process
// token's reality for the two privileges the poison
// fabrication needs — held or not, enabled or not — via
// GetTokenInformation(TokenPrivileges). The lanternd-poison
// leg appends it to the row detail whenever fabrication
// fails, so a repeat CI failure is self-diagnosing (was the
// privilege absent from the token, or merely disabled and
// the enable at fault?) instead of a bare exception string.
func poisonTokenPrivilegeSummary() string {
	var token windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_QUERY, &token); err != nil {
		return fmt.Sprintf("token privileges unreadable (OpenProcessToken: %v)", err)
	}
	defer token.Close()
	var retLen uint32
	_ = windows.GetTokenInformation(token, windows.TokenPrivileges, nil, 0, &retLen)
	if retLen == 0 {
		return "token privileges unreadable (GetTokenInformation returned no data)"
	}
	buf := make([]byte, retLen)
	if err := windows.GetTokenInformation(token, windows.TokenPrivileges, &buf[0], uint32(len(buf)), &retLen); err != nil {
		return fmt.Sprintf("token privileges unreadable (GetTokenInformation: %v)", err)
	}
	privs := (*windows.Tokenprivileges)(unsafe.Pointer(&buf[0])).AllPrivileges()
	var parts []string
	for _, name := range []string{"SeRestorePrivilege", "SeTakeOwnershipPrivilege"} {
		state := "not held"
		namePtr, err := windows.UTF16PtrFromString(name)
		if err != nil {
			parts = append(parts, name+"=unreadable")
			continue
		}
		var luid windows.LUID
		if err := windows.LookupPrivilegeValue(nil, namePtr, &luid); err != nil {
			parts = append(parts, name+"=unreadable")
			continue
		}
		for _, p := range privs {
			if p.Luid.LowPart == luid.LowPart && p.Luid.HighPart == luid.HighPart {
				if p.Attributes&windows.SE_PRIVILEGE_ENABLED != 0 {
					state = "held, ENABLED"
				} else {
					state = "held, disabled"
				}
				break
			}
		}
		parts = append(parts, name+"="+state)
	}
	return strings.Join(parts, "; ")
}
