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
// 2048). The service runs as SYSTEM, and dirsecurity — for a
// SYSTEM principal — trusts ONLY a SYSTEM or Administrators
// owner (protect_windows.go trusts()). A dir the shell created
// in the user's context is owned by the user's SID and the
// daemon exits code 1 on it ("unsafe path"), which is what the
// owner's PC hit. So: a missing dir is created directly with
// radiance's security shape, a trusted dir is left alone, and
// an untrusted owner's dir is REPAIRED to that same shape —
// the ACL scheme is radiance's own (lanternDirSDDL), mounted
// here, not reinvented. A non-directory or reparse point at
// the path is an honest error; nothing is ever deleted.
func prepareLanternDataDir(path string) error {
	handle, info, err := openLanternDir(path)
	switch {
	case err == nil:
		defer windows.CloseHandle(handle)
		return checkAndRepairLanternDir(path, handle, info)
	case errors.Is(err, windows.ERROR_FILE_NOT_FOUND) || errors.Is(err, windows.ERROR_PATH_NOT_FOUND):
		created, cerr := createLanternDataDir(path)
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
		return checkAndRepairLanternDir(path, handle, info)
	default:
		return fmt.Errorf("inspect the Lantern data directory %s: %w", path, err)
	}
}

func checkAndRepairLanternDir(path string, handle windows.Handle, info windows.ByHandleFileInformation) error {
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
	if trustedLanternOwner(owner) {
		return nil
	}
	if err := repairLanternDataDir(path, info); err != nil {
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
func createLanternDataDir(path string) (bool, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return false, fmt.Errorf("create the Lantern data directory's parents: %w", err)
	}
	sd, err := windows.SecurityDescriptorFromString(lanternDirSDDL())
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
	log.Printf("ember-service: lantern data dir CREATED path=%s owner=S-1-5-18", path)
	return true, nil
}

// repairLanternDataDir takes ownership of a foreign-owned dir
// and resets it to radiance's shape — dirsecurity's
// resetDirectory (protect_windows.go) carried over: an
// exclusive MAXIMUM_ALLOWED open, an identity check against
// the first inspection, then SetSecurityInfo with the owner
// and protected DACL from the same SDDL. The two privileges
// are what let a SYSTEM service do this to a dir it does not
// yet own; radiance itself refuses such dirs, and this repair
// is the service-side answer the 2048 scope orders.
func repairLanternDataDir(path string, info windows.ByHandleFileInformation) error {
	if err := enableLanternDirPrivileges(); err != nil {
		return err
	}
	owner, dacl, err := lanternDirSecurityParts()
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
	if !trustedLanternOwner(now) {
		return fmt.Errorf("the repaired directory is still owned by %s", now)
	}
	return nil
}

func enableLanternDirPrivileges() error {
	var token windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_ADJUST_PRIVILEGES|windows.TOKEN_QUERY, &token); err != nil {
		return fmt.Errorf("open the service process token: %w", err)
	}
	defer token.Close()
	for _, name := range []string{"SeTakeOwnershipPrivilege", "SeRestorePrivilege"} {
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
// the SDDL, for SetSecurityInfo.
func lanternDirSecurityParts() (*windows.SID, *windows.ACL, error) {
	sd, err := windows.SecurityDescriptorFromString(lanternDirSDDL())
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
