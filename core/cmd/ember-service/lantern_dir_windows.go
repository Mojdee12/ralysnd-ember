//go:build windows

package main

import (
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

// prepareLanternDataDir makes the daemon's data dir safe for
// radiance's dirsecurity BEFORE lanternd is spawned (BUILD
// 2048). dirsecurity shapes the dir for the DAEMON'S OWN
// principal and trusts only that principal, SYSTEM and
// Administrators as its owner (protect_windows.go
// currentPrincipals()/trusts()); the daemon is spawned by
// this service, so the principal is the service process's
// own token user — LocalSystem in production, the runner
// admin in CI console mode (the CI fix round: the original
// shape hardcoded the SYSTEM class, and assigning owner
// SYSTEM from a non-SYSTEM process fails). A dir the shell
// created in the user's context is owned by the user's SID
// and a daemon whose principal does not trust it exits code
// 1 on it ("unsafe path"), which is what the owner's PC hit.
// So: a missing dir is created directly with radiance's
// security shape FOR THIS PRINCIPAL, a trusted dir is left
// alone, and an untrusted owner's dir is REPAIRED to that
// same shape — the ACL scheme is radiance's own
// (lanternPrincipals.directorySecurity), mounted here, not
// reinvented. A non-directory or reparse point at the path
// is an honest error; nothing is ever deleted.
func prepareLanternDataDir(path string) error {
	// The token privileges go on BEFORE the first inspect of
	// an existing dir, not only inside the repair path: a
	// poisoned dir's DACL may grant ONLY a foreign owner SID,
	// so a process that is neither the owner nor in the DACL
	// (the CI console admin; any non-SYSTEM context) is denied
	// the inspect itself — before the repair could ever seize
	// the dir — unless SeBackupPrivilege is already enabled
	// for the openLanternDir open, which rides
	// FILE_FLAG_BACKUP_SEMANTICS (radiance's openPath shape).
	// The enable is idempotent, so the repair path's own
	// enable below is unaffected, and its NOT_ALL_ASSIGNED
	// discipline is unchanged: a token that does not HOLD one
	// of the privileges fails here, up front.
	if err := enableLanternDirPrivileges(); err != nil {
		return err
	}
	p, err := lanternCurrentPrincipals()
	if err != nil {
		return fmt.Errorf("read the service process principal: %w", err)
	}
	handle, info, err := openLanternDir(path)
	switch {
	case err == nil:
		defer windows.CloseHandle(handle)
		return checkAndRepairLanternDir(path, handle, info, p)
	case errors.Is(err, windows.ERROR_FILE_NOT_FOUND) || errors.Is(err, windows.ERROR_PATH_NOT_FOUND):
		created, cerr := createLanternDataDir(path, p)
		if cerr != nil {
			return cerr
		}
		if created {
			return nil
		}
		// The dir appeared concurrently: fall into the
		// exists path and judge what is actually there.
		handle, info, err = openLanternDir(path)
		if err != nil {
			return fmt.Errorf("inspect the Lantern data directory %s: %w", path, err)
		}
		defer windows.CloseHandle(handle)
		return checkAndRepairLanternDir(path, handle, info, p)
	default:
		return fmt.Errorf("inspect the Lantern data directory %s: %w", path, err)
	}
}

// lanternCurrentPrincipals resolves this process's
// dirsecurity principals: the token user SID (currentUserSID,
// install_windows.go — windows.GetCurrentProcessToken().
// GetTokenUser()) plus the elevated-administrator probe,
// mirrored from protect_windows.go's currentPrincipals() and
// isElevatedAdministrator().
func lanternCurrentPrincipals() (lanternPrincipals, error) {
	user, err := currentUserSID()
	if err != nil {
		return lanternPrincipals{}, err
	}
	return lanternPrincipalsFor(user, lanternIsElevatedAdministrator()), nil
}

func lanternIsElevatedAdministrator() bool {
	sid, err := windows.CreateWellKnownSid(windows.WinBuiltinAdministratorsSid)
	if err != nil {
		return false
	}
	member, err := windows.Token(0).IsMember(sid)
	return err == nil && member
}

func checkAndRepairLanternDir(path string, handle windows.Handle, info windows.ByHandleFileInformation, p lanternPrincipals) error {
	if info.FileAttributes&windows.FILE_ATTRIBUTE_DIRECTORY == 0 {
		return fmt.Errorf("the Lantern data path %s is not a directory; refusing to touch it", path)
	}
	if info.FileAttributes&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 {
		return fmt.Errorf("the Lantern data path %s is a reparse point; refusing to secure it", path)
	}
	owner, err := lanternDirOwner(handle)
	if err != nil {
		return fmt.Errorf("read the owner of the Lantern data directory %s: %w", path, err)
	}
	if p.trusts(owner) {
		return nil
	}
	if err := repairLanternDataDir(path, info, p); err != nil {
		return fmt.Errorf("repair the Lantern data directory %s (owned by %s): %w", path, owner, err)
	}
	log.Printf("ember-service: lantern data dir ownership REPAIRED path=%s previous-owner=%s", path, owner)
	return nil
}

// createLanternDataDir creates path (with parents) carrying
// radiance's security descriptor from birth, so it is never
// briefly user-owned — a mirror of dirsecurity's
// createRestricted (protect_windows.go). created=false means
// the dir already existed by the time of the call.
func createLanternDataDir(path string, p lanternPrincipals) (bool, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return false, fmt.Errorf("create the Lantern data directory's parents: %w", err)
	}
	sd, err := windows.SecurityDescriptorFromString(p.directorySecurity())
	if err != nil {
		return false, err
	}
	sa := windows.SecurityAttributes{Length: uint32(unsafe.Sizeof(windows.SecurityAttributes{})), SecurityDescriptor: sd}
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return false, err
	}
	if err := windows.CreateDirectory(name, &sa); err != nil {
		if errors.Is(err, windows.ERROR_ALREADY_EXISTS) {
			return false, nil
		}
		return false, fmt.Errorf("create the Lantern data directory %s with the daemon's security shape: %w", path, err)
	}
	log.Printf("ember-service: lantern data dir CREATED path=%s owner=%s", path, p.owner)
	return true, nil
}

// repairLanternDataDir takes ownership of a foreign-owned dir
// and resets it to radiance's shape for THIS process's
// principal — dirsecurity's resetDirectory (protect_windows.go)
// carried over: an exclusive MAXIMUM_ALLOWED open, an identity
// check against the first inspection, then SetSecurityInfo
// with the owner (the principal's owner — SYSTEM in
// production, the Administrators group for an elevated admin,
// the process user otherwise; never a hardcoded SYSTEM) and
// protected DACL from the same SDDL. The privileges are
// what let the service do this to a dir it does not yet own;
// radiance itself refuses such dirs, and this repair is the
// service-side answer the 2048 scope orders.
func repairLanternDataDir(path string, info windows.ByHandleFileInformation, p lanternPrincipals) error {
	if err := enableLanternDirPrivileges(); err != nil {
		return err
	}
	owner, dacl, err := lanternDirSecurityParts(p)
	if err != nil {
		return err
	}
	exclusive, lockedInfo, err := openLanternDirAccess(path, windows.MAXIMUM_ALLOWED, windows.FILE_SHARE_READ)
	if err != nil {
		return fmt.Errorf("open for repair: %w", err)
	}
	defer windows.CloseHandle(exclusive)
	if info.VolumeSerialNumber != lockedInfo.VolumeSerialNumber ||
		info.FileIndexHigh != lockedInfo.FileIndexHigh ||
		info.FileIndexLow != lockedInfo.FileIndexLow {
		return fmt.Errorf("%s changed while being repaired", path)
	}
	if err := windows.SetSecurityInfo(exclusive, windows.SE_FILE_OBJECT,
		windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION,
		owner, nil, dacl, nil); err != nil {
		return err
	}
	now, err := lanternDirOwner(exclusive)
	if err != nil {
		return fmt.Errorf("verify the repaired owner: %w", err)
	}
	if now != p.owner {
		return fmt.Errorf("the repaired directory is still owned by %s, want the service principal %s", now, p.owner)
	}
	return nil
}

// enableLanternDirPrivileges enables the three privileges
// the inspect + repair sequence rides on: SeBackupPrivilege
// lets the FILE_FLAG_BACKUP_SEMANTICS inspect open and its
// owner read succeed regardless of the dir's DACL,
// SeTakeOwnershipPrivilege + SeRestorePrivilege let the
// repair seize and re-own a foreign-owned dir. Enabling an
// already-enabled privilege is a no-op, so callers may (and
// prepareLanternDataDir + repairLanternDataDir both do) call
// this more than once.
func enableLanternDirPrivileges() error {
	var token windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_ADJUST_PRIVILEGES|windows.TOKEN_QUERY, &token); err != nil {
		return fmt.Errorf("open the service process token: %w", err)
	}
	defer token.Close()
	for _, name := range []string{"SeTakeOwnershipPrivilege", "SeRestorePrivilege", "SeBackupPrivilege"} {
		if err := enableTokenPrivilege(token, name); err != nil {
			return err
		}
	}
	return nil
}

func enableTokenPrivilege(token windows.Token, name string) error {
	privilege, err := windows.UTF16PtrFromString(name)
	if err != nil {
		return err
	}
	var luid windows.LUID
	if err := windows.LookupPrivilegeValue(nil, privilege, &luid); err != nil {
		return fmt.Errorf("look up %s: %w", name, err)
	}
	privs := windows.Tokenprivileges{PrivilegeCount: 1}
	privs.Privileges[0] = windows.LUIDAndAttributes{Luid: luid, Attributes: windows.SE_PRIVILEGE_ENABLED}
	if err := windows.AdjustTokenPrivileges(token, false, &privs, 0, nil, nil); err != nil {
		return fmt.Errorf("enable %s: %w", name, err)
	}
	// AdjustTokenPrivileges reports success even when the
	// privilege is not held; ERROR_NOT_ALL_ASSIGNED is the
	// real verdict and must not pass silently.
	if errno, ok := windows.GetLastError().(windows.Errno); ok && errno == windows.ERROR_NOT_ALL_ASSIGNED {
		return fmt.Errorf("enable %s: the privilege is not held by the service token", name)
	}
	return nil
}

// openLanternDir opens path without following a reparse point
// — dirsecurity's openPath shape (protect_windows.go) — with
// read access for inspection.
func openLanternDir(path string) (windows.Handle, windows.ByHandleFileInformation, error) {
	return openLanternDirAccess(path, windows.READ_CONTROL|windows.FILE_READ_ATTRIBUTES,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE)
}

func openLanternDirAccess(path string, access, share uint32) (windows.Handle, windows.ByHandleFileInformation, error) {
	var info windows.ByHandleFileInformation
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return 0, info, err
	}
	handle, err := windows.CreateFile(name, access, share, nil, windows.OPEN_EXISTING,
		windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return 0, info, err
	}
	if err := windows.GetFileInformationByHandle(handle, &info); err != nil {
		windows.CloseHandle(handle)
		return 0, info, err
	}
	return handle, info, nil
}

// lanternDirOwner mirrors dirsecurity's objectOwner
// (protect_windows.go): the owner SID of an open handle.
func lanternDirOwner(handle windows.Handle) (string, error) {
	sd, err := windows.GetSecurityInfo(handle, windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION)
	if err != nil {
		return "", err
	}
	owner, _, err := sd.Owner()
	if err != nil || owner == nil {
		return "", errors.New("object has no owner")
	}
	return owner.String(), nil
}

// lanternDirSecurityParts mirrors dirsecurity's securityParts
// (protect_windows.go): the owner SID and DACL parsed out of
// the principal's SDDL, for SetSecurityInfo.
func lanternDirSecurityParts(p lanternPrincipals) (*windows.SID, *windows.ACL, error) {
	sd, err := windows.SecurityDescriptorFromString(p.directorySecurity())
	if err != nil {
		return nil, nil, err
	}
	owner, _, err := sd.Owner()
	if err != nil {
		return nil, nil, err
	}
	dacl, _, err := sd.DACL()
	if err != nil {
		return nil, nil, err
	}
	return owner, dacl, nil
}
