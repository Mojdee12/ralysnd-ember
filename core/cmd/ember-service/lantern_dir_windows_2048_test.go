//go:build windows

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unsafe"

	"golang.org/x/sys/windows"
)

// BUILD 2048 behavioural lock (CI runner, windows): the exact
// owner-PC poison — a Lantern data dir pre-created owned by a
// NON-ADMIN SID (BUILTIN\Users stands in for the owner's user
// SID) — must be REPAIRED by prepareLanternDataDir to radiance's
// shape FOR THE CURRENT PROCESS's principal: owner = the
// principal's owner (the process token user SID itself for the
// SYSTEM and plain-user classes; the Administrators group for
// an elevated administrator, per dirsecurity's
// currentPrincipals()), protected DACL, full access for the
// principal's grantee and Administrators only. Before 2048 the
// service spawned lanternd against this dir and the daemon
// exited code 1 with "unsafe path … is owned by S-1-5-…"; the
// first 2048 shape hardcoded owner=SYSTEM and CreateDirectory
// itself failed when the preparing process was not SYSTEM
// (CI run 46323055201, console mode as the runner admin).

const usersSID2048 = "S-1-5-32-545" // BUILTIN\Users

func enablePrivilege2048(t *testing.T, name string) {
	t.Helper()
	var token windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_ADJUST_PRIVILEGES|windows.TOKEN_QUERY, &token); err != nil {
		t.Skipf("open process token: %v", err)
	}
	privilege, err := windows.UTF16PtrFromString(name)
	if err != nil {
		token.Close()
		t.Fatal(err)
	}
	var luid windows.LUID
	if err := windows.LookupPrivilegeValue(nil, privilege, &luid); err != nil {
		token.Close()
		t.Skipf("look up %s: %v", name, err)
	}
	set := func(attributes uint32) error {
		privileges := windows.Tokenprivileges{PrivilegeCount: 1}
		privileges.Privileges[0] = windows.LUIDAndAttributes{Luid: luid, Attributes: attributes}
		return windows.AdjustTokenPrivileges(token, false, &privileges, 0, nil, nil)
	}
	if err := set(windows.SE_PRIVILEGE_ENABLED); err != nil {
		token.Close()
		t.Skipf("enable %s: %v", name, err)
	}
	t.Cleanup(func() {
		_ = set(0)
		token.Close()
	})
}

// setForeignOwner2048 makes BUILTIN\Users the owner of path —
// the pre-created-by-the-shell state from the owner's PC.
// Assigning an owner other than oneself needs
// SeRestorePrivilege, so the test skips without it (mirrors
// radiance's own dirsecurity test discipline).
func setForeignOwner2048(t *testing.T, path string) {
	t.Helper()
	enablePrivilege2048(t, "SeRestorePrivilege")
	owner, err := windows.StringToSid(usersSID2048)
	if err != nil {
		t.Fatal(err)
	}
	sd, err := windows.SecurityDescriptorFromString(`D:P(A;OICI;FA;;;` + usersSID2048 + `)(A;OICI;FA;;;BU)`)
	if err != nil {
		t.Fatal(err)
	}
	dacl, _, err := sd.DACL()
	if err != nil {
		t.Fatal(err)
	}
	if err := windows.SetNamedSecurityInfo(path, windows.SE_FILE_OBJECT,
		windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION,
		owner, nil, dacl, nil); err != nil {
		t.Skipf("cannot assign a foreign owner: %v", err)
	}
}

func dirSecurity2048(t *testing.T, path string) (owner string, control uint16, aceSIDs []string, aceMasks []uint32) {
	t.Helper()
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		t.Fatal(err)
	}
	h, err := windows.CreateFile(name, windows.READ_CONTROL|windows.FILE_READ_ATTRIBUTES,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, nil,
		windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(h)
	sd, err := windows.GetSecurityInfo(h, windows.SE_FILE_OBJECT,
		windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}
	o, _, err := sd.Owner()
	if err != nil || o == nil {
		t.Fatalf("owner: %v", err)
	}
	owner = o.String()
	ctl, _, err := sd.Control()
	if err != nil {
		t.Fatal(err)
	}
	control = uint16(ctl)
	dacl, _, err := sd.DACL()
	if err != nil || dacl == nil {
		t.Fatalf("dacl: %v", err)
	}
	for i := 0; i < int(dacl.AceCount); i++ {
		var ace *windows.ACCESS_ALLOWED_ACE
		if err := windows.GetAce(dacl, uint32(i), &ace); err != nil {
			t.Fatal(err)
		}
		sid := (*windows.SID)(unsafe.Pointer(&ace.SidStart))
		aceSIDs = append(aceSIDs, sid.String())
		aceMasks = append(aceMasks, uint32(ace.Mask))
	}
	return owner, control, aceSIDs, aceMasks
}

// currentPrincipals2048 resolves the principals of THIS test
// process and cross-checks them against the raw inputs (the
// token user SID and the elevation probe), so the shape
// assertions below are anchored to the process, not to the
// implementation's say-so alone — the class mapping itself is
// pinned independently in lantern_dir_2048_test.go.
func currentPrincipals2048(t *testing.T) lanternPrincipals {
	t.Helper()
	p, err := lanternCurrentPrincipals()
	if err != nil {
		t.Fatalf("lanternCurrentPrincipals: %v", err)
	}
	user, err := currentUserSID()
	if err != nil {
		t.Fatalf("currentUserSID: %v", err)
	}
	if p.user != user {
		t.Fatalf("principals user = %s, want the current process user SID %s", p.user, user)
	}
	want := lanternPrincipalsFor(user, lanternIsElevatedAdministrator())
	if p != want {
		t.Fatalf("principals = %+v, want %+v for user %s", p, want, user)
	}
	return p
}

func assertRadianceShape2048(t *testing.T, path string, p lanternPrincipals) {
	t.Helper()
	owner, control, sids, masks := dirSecurity2048(t, path)
	if owner != p.owner {
		t.Fatalf("owner = %s, want %s (the current process principal's owner)", owner, p.owner)
	}
	if control&uint16(windows.SE_DACL_PROTECTED) == 0 {
		t.Fatalf("DACL is not protected (control=%#x)", control)
	}
	if len(sids) != 2 {
		t.Fatalf("DACL ACEs = %v, want exactly the grantee + Administrators", sids)
	}
	joined := strings.Join(sids, ",")
	if !strings.Contains(joined, p.grantee) || !strings.Contains(joined, "S-1-5-32-544") {
		t.Fatalf("DACL ACE SIDs = %v, want %s and S-1-5-32-544", sids, p.grantee)
	}
	for _, m := range masks {
		// 0x001F01FF is FILE_ALL_ACCESS — the SDDL's "FA".
		if m != 0x001F01FF {
			t.Fatalf("ACE mask = %#x, want FILE_ALL_ACCESS (FA)", m)
		}
	}
}

func TestPrepareLanternDataDirRepairsForeignOwner2048(t *testing.T) {
	p := currentPrincipals2048(t)
	path := filepath.Join(t.TempDir(), "Lantern")
	if err := os.Mkdir(path, 0o755); err != nil {
		t.Fatal(err)
	}
	setForeignOwner2048(t, path)
	if owner, _, _, _ := dirSecurity2048(t, path); owner != usersSID2048 {
		t.Fatalf("precondition: owner = %s, want the foreign %s", owner, usersSID2048)
	}
	if err := prepareLanternDataDir(path); err != nil {
		t.Fatalf("prepareLanternDataDir(foreign-owned): %v", err)
	}
	// Repaired to the CURRENT PROCESS principal — on the
	// owner's PC (LocalSystem service) that is S-1-5-18; in
	// CI console mode it is the runner admin's own principal,
	// never a hardcoded SYSTEM the process cannot assign.
	assertRadianceShape2048(t, path, p)
	// Idempotent: a second prepare over the now-trusted dir
	// is a no-op success.
	if err := prepareLanternDataDir(path); err != nil {
		t.Fatalf("prepareLanternDataDir(trusted): %v", err)
	}
	assertRadianceShape2048(t, path, p)
}

// setUsersOnlyDACL2048 hands path the CI run 46326438269
// poison shape: owner BUILTIN\Users and a protected DACL
// granting ONLY BUILTIN\Users — the preparing process is
// neither the owner nor in the DACL, so a plain inspect open
// is denied ("inspect the Lantern data directory
// C:\ProgramData\Lantern: Access is denied") unless
// SeBackupPrivilege is enabled BEFORE that open and the open
// rides FILE_FLAG_BACKUP_SEMANTICS. The security is applied
// through a handle opened BEFORE the change (the ciprobe
// fabrication discipline), so the precondition read-back
// below is not itself locked out by the DACL just applied.
func setUsersOnlyDACL2048(t *testing.T, path string) {
	t.Helper()
	enablePrivilege2048(t, "SeRestorePrivilege")
	owner, err := windows.StringToSid(usersSID2048)
	if err != nil {
		t.Fatal(err)
	}
	sd, err := windows.SecurityDescriptorFromString(`D:P(A;OICI;FA;;;` + usersSID2048 + `)`)
	if err != nil {
		t.Fatal(err)
	}
	dacl, _, err := sd.DACL()
	if err != nil {
		t.Fatal(err)
	}
	handle, _, err := openLanternDirAccess(path,
		windows.READ_CONTROL|windows.WRITE_OWNER|windows.WRITE_DAC,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE)
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(handle)
	if err := windows.SetSecurityInfo(handle, windows.SE_FILE_OBJECT,
		windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION,
		owner, nil, dacl, nil); err != nil {
		t.Skipf("cannot assign the Users-only owner/DACL: %v", err)
	}
	got, err := lanternDirOwner(handle)
	if err != nil {
		t.Fatal(err)
	}
	if got != usersSID2048 {
		t.Fatalf("precondition: owner = %s, want the foreign %s", got, usersSID2048)
	}
	hsd, err := windows.GetSecurityInfo(handle, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}
	hdacl, _, err := hsd.DACL()
	if err != nil || hdacl == nil {
		t.Fatalf("precondition: dacl: %v", err)
	}
	if hdacl.AceCount != 1 {
		t.Fatalf("precondition: DACL ACE count = %d, want exactly 1 (BUILTIN\\Users only)", hdacl.AceCount)
	}
	var ace *windows.ACCESS_ALLOWED_ACE
	if err := windows.GetAce(hdacl, 0, &ace); err != nil {
		t.Fatal(err)
	}
	if sid := (*windows.SID)(unsafe.Pointer(&ace.SidStart)); sid.String() != usersSID2048 {
		t.Fatalf("precondition: sole DACL ACE SID = %s, want only %s", sid, usersSID2048)
	}
}

// The hard case of the privilege-order fix: with the DACL
// above, prepareLanternDataDir's FIRST inspect was denied
// before the repair's privilege enable could run (CI run
// 46326438269, lanternd-poison leg, prepare stage). Prepare
// must still inspect the dir (SeBackupPrivilege enabled up
// front + the backup-semantics open) and repair it to the
// principal shape.
func TestPrepareLanternDataDirRepairsExcludedDACL2048(t *testing.T) {
	p := currentPrincipals2048(t)
	path := filepath.Join(t.TempDir(), "Lantern")
	if err := os.Mkdir(path, 0o755); err != nil {
		t.Fatal(err)
	}
	setUsersOnlyDACL2048(t, path)
	if err := prepareLanternDataDir(path); err != nil {
		t.Fatalf("prepareLanternDataDir(DACL excludes this process): %v", err)
	}
	assertRadianceShape2048(t, path, p)
	// Idempotent: a second prepare over the now-trusted dir
	// is a no-op success.
	if err := prepareLanternDataDir(path); err != nil {
		t.Fatalf("prepareLanternDataDir(trusted): %v", err)
	}
	assertRadianceShape2048(t, path, p)
}

func TestPrepareLanternDataDirCreatesMissing2048(t *testing.T) {
	p := currentPrincipals2048(t)
	path := filepath.Join(t.TempDir(), "a", "Lantern")
	if err := prepareLanternDataDir(path); err != nil {
		t.Fatalf("prepareLanternDataDir(missing): %v", err)
	}
	info, err := os.Stat(path)
	if err != nil || !info.IsDir() {
		t.Fatalf("created path: info=%v err=%v", info, err)
	}
	// Created directly with the descriptor: never briefly
	// foreign-owned, so the owner is the current process
	// principal's owner from birth.
	assertRadianceShape2048(t, path, p)
}

func TestPrepareLanternDataDirRefusesFile2048(t *testing.T) {
	path := filepath.Join(t.TempDir(), "Lantern")
	if err := os.WriteFile(path, []byte("not a dir"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := prepareLanternDataDir(path); err == nil {
		t.Fatal("prepareLanternDataDir(file) = nil, want an honest error")
	}
	// And the file is untouched — no silent deletion.
	if b, err := os.ReadFile(path); err != nil || string(b) != "not a dir" {
		t.Fatalf("file at the data path was modified: %q, %v", b, err)
	}
}
