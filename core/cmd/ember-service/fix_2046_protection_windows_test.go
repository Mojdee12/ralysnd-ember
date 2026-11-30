//go:build windows

package main

import (
	"os"
	"testing"
	"unsafe"

	"golang.org/x/sys/windows"
)

// checkFinalPwProtection (Windows side of the S45-1 lock
// in TestStageMgmtPwFileOrderAndResidue): Unix mode bits
// protect nothing on Windows — Go reports 0666 for every
// regular file — so the "protection carried through the
// rename" assertion is made against the real thing: the
// pinned DACL. The main test's run uses a recording fake
// for the DACL step (to prove ORDER), so this side re-runs
// the staging path with the REAL secureOvpnPwFile and
// reads the final file's security descriptor back: it must
// be exactly the product's protected DACL — inheritance
// cut (SE_DACL_PROTECTED), exactly two allow ACEs, SYSTEM
// (S-1-5-18) and BUILTIN\Administrators (S-1-5-32-544),
// each with full control. stageMgmtPwFile applies the step
// ONLY to the staging path (pinned by
// TestPinOvpnPwFileStagedPublish and the order assertions),
// so a DACL present on the final file could only have
// arrived via the rename.
func checkFinalPwProtection(t *testing.T, _ string) {
	t.Helper()
	final, err := stageMgmtPwFile("s45-1-test-pw", secureOvpnPwFile)
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(final)

	name, err := windows.UTF16PtrFromString(final)
	if err != nil {
		t.Fatal(err)
	}
	h, err := windows.CreateFile(name, windows.READ_CONTROL|windows.FILE_READ_ATTRIBUTES,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, nil,
		windows.OPEN_EXISTING, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(h)
	sd, err := windows.GetSecurityInfo(h, windows.SE_FILE_OBJECT,
		windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}
	ctl, _, err := sd.Control()
	if err != nil {
		t.Fatal(err)
	}
	if uint16(ctl)&uint16(windows.SE_DACL_PROTECTED) == 0 {
		t.Fatalf("final file DACL is not protected (control=%#x) — inheritance not cut", uint16(ctl))
	}
	dacl, _, err := sd.DACL()
	if err != nil || dacl == nil {
		t.Fatalf("final file DACL: %v", err)
	}
	if dacl.AceCount != 2 {
		t.Fatalf("final file DACL has %d ACEs, want exactly 2 (SYSTEM + Administrators)", dacl.AceCount)
	}
	want := map[string]bool{"S-1-5-18": false, "S-1-5-32-544": false}
	for i := 0; i < int(dacl.AceCount); i++ {
		var ace *windows.ACCESS_ALLOWED_ACE
		if err := windows.GetAce(dacl, uint32(i), &ace); err != nil {
			t.Fatal(err)
		}
		if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE {
			t.Fatalf("ACE %d type = %d, want ACCESS_ALLOWED", i, ace.Header.AceType)
		}
		sid := (*windows.SID)(unsafe.Pointer(&ace.SidStart))
		s := sid.String()
		if _, ok := want[s]; !ok {
			t.Fatalf("final file DACL grants %s — want exactly SYSTEM + Administrators", s)
		}
		want[s] = true
		// Full control: the product grants GENERIC_ALL;
		// Windows may store it as the generic bit or mapped
		// to FILE_ALL_ACCESS — accept either full shape,
		// nothing less.
		if mask := uint32(ace.Mask); mask&uint32(windows.GENERIC_ALL) == 0 && mask&0x001F01FF != 0x001F01FF {
			t.Fatalf("ACE for %s mask = %#x, want full control", s, mask)
		}
	}
	for s, seen := range want {
		if !seen {
			t.Fatalf("final file DACL is missing the %s ACE", s)
		}
	}
}
