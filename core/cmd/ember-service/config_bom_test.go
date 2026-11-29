package main

// Regression locks for the 0–100 analysis M-1: a UTF-8 BOM in
// service.json (written by PowerShell 5.1's default UTF8
// encoding, among others) used to make json.Unmarshal fail
// silently, zeroing OwnerSID and turning the pipe owner gate
// OFF for every local user with no log line. The loader now
// tolerates the BOM, and a still-unparseable file fails
// CLOSED (ownerParseFailedSID) and is never silently
// rewritten by saveRoots.

import (
	"os"
	"path/filepath"
	"testing"
)

const bomTestSID = "S-1-5-21-1111111111-2222222222-3333333333-1001"

func writeServiceJSON(t *testing.T, body []byte) string {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("ProgramData", dir)
	sub := filepath.Join(dir, "Ralysnd Ember")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(sub, "service.json")
	if err := os.WriteFile(p, body, 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestServiceConfigBOMOwnerStillBound(t *testing.T) {
	body := append([]byte{0xEF, 0xBB, 0xBF},
		[]byte(`{"appRoots":["C:\\Apps\\Ember"],"ownerSid":"`+bomTestSID+`"}`)...)
	writeServiceJSON(t, body)
	if got := loadOwnerSID(); got != bomTestSID {
		t.Fatalf("BOM'd service.json: loadOwnerSID = %q, want the recorded SID %q (the BOM must not unbind the owner gate)", got, bomTestSID)
	}
	if !ownerSIDAllows(loadOwnerSID(), bomTestSID) {
		t.Fatal("the recorded owner must be admitted from a BOM'd config")
	}
	if ownerSIDAllows(loadOwnerSID(), "S-1-5-21-9999999999-8888888888-7777777777-1002") {
		t.Fatal("a different user must still be refused from a BOM'd config")
	}
}

func TestServiceConfigCorruptFailsClosed(t *testing.T) {
	writeServiceJSON(t, []byte("{ this is not json"))
	if got := loadOwnerSID(); got != ownerParseFailedSID {
		t.Fatalf("corrupt service.json: loadOwnerSID = %q, want the fail-closed sentinel %q (never empty = gate open)", got, ownerParseFailedSID)
	}
	if ownerSIDAllows(loadOwnerSID(), bomTestSID) {
		t.Fatal("a corrupt config must refuse every client, including a plausible owner SID")
	}
}

func TestServiceConfigPlainAndMissingUnchanged(t *testing.T) {
	writeServiceJSON(t, []byte(`{"ownerSid":"`+bomTestSID+`"}`))
	if got := loadOwnerSID(); got != bomTestSID {
		t.Fatalf("plain service.json: loadOwnerSID = %q, want %q", got, bomTestSID)
	}
	// Missing file: gate disabled by design (dev/console).
	dir := t.TempDir()
	t.Setenv("ProgramData", dir)
	if got := loadOwnerSID(); got != "" {
		t.Fatalf("missing service.json: loadOwnerSID = %q, want empty (check disabled by design)", got)
	}
}

func TestSaveRootsRefusesToRewriteCorruptConfig(t *testing.T) {
	corrupt := []byte("{ damaged")
	p := writeServiceJSON(t, corrupt)
	if err := saveRoots([]string{`C:\Apps\Ember`}); err == nil {
		t.Fatal("saveRoots must refuse to overwrite a damaged service.json (rewriting it ownerless would reopen the gate)")
	}
	after, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != string(corrupt) {
		t.Fatalf("the damaged file must be left untouched; got %q", after)
	}
}
