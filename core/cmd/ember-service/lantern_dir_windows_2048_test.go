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
// shape: owner SYSTEM, protected DACL, full access for SYSTEM
// and Administrators only. Before 2048 the service spawned
// lanternd against this dir and the daemon exited code 1 with
// "unsafe path … is owned by S-1-5-…".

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

func assertRadianceShape2048(t *testing.T, path string) {
	t.Helper()
	owner, control, sids, masks := dirSecurity2048(t, path)
	if owner != "S-1-5-18" {
		t.Fatalf("owner = %s, want S-1-5-18 (SYSTEM)", owner)
	}
	if control&uint16(windows.SE_DACL_PROTECTED) == 0 {
		t.Fatalf("DACL is not protected (control=%#x)", control)
	}
	if len(sids) != 2 {
		t.Fatalf("DACL ACEs = %v, want exactly SYSTEM + Administrators", sids)
	}
	joined := strings.Join(sids, ",")
	if !strings.Contains(joined, "S-1-5-18") || !strings.Contains(joined, "S-1-5-32-544") {
		t.Fatalf("DACL ACE SIDs = %v, want S-1-5-18 and S-1-5-32-544", sids)
	}
	for _, m := range masks {
		// 0x001F01FF is FILE_ALL_ACCESS — the SDDL's "FA".
		if m != 0x001F01FF {
			t.Fatalf("ACE mask = %#x, want FILE_ALL_ACCESS (FA)", m)
		}
	}
}

func TestPrepareLanternDataDirRepairsForeignOwner2048(t *testing.T) {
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
	assertRadianceShape2048(t, path)
	// Idempotent: a second prepare over the now-trusted dir
	// is a no-op success.
	if err := prepareLanternDataDir(path); err != nil {
		t.Fatalf("prepareLanternDataDir(trusted): %v", err)
	}
	assertRadianceShape2048(t, path)
}

func TestPrepareLanternDataDirCreatesMissing2048(t *testing.T) {
	path := filepath.Join(t.TempDir(), "a", "Lantern")
	if err := prepareLanternDataDir(path); err != nil {
		t.Fatalf("prepareLanternDataDir(missing): %v", err)
	}
	info, err := os.Stat(path)
	if err != nil || !info.IsDir() {
		t.Fatalf("created path: info=%v err=%v", info, err)
	}
	// Created directly with the descriptor: never briefly
	// user-owned, so the owner is SYSTEM from birth.
	assertRadianceShape2048(t, path)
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
