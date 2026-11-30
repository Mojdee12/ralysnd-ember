package main

import (
	"bytes"
	"log"
	"strings"
	"testing"
)

// AUDIT 2048 A-8 regression lock: a panicking line hook must
// be recovered AND logged (through logRecoveredPanic, the
// service's own panic logger used by server.go/ovpn.go) —
// the pre-fix guard at manager.go's handleLine recovered
// silently (`_ = recover()`), so a panicking TUN/mozilla
// hook would fail invisibly on every line, forever. The
// recovery itself is load-bearing (2041 audit A3: the pump
// goroutine must survive), so this lock also proves the
// line still reaches the NEXT hook after the panicking one.
func TestLineHookPanicIsRecoveredAndLogged(t *testing.T) {
	var buf bytes.Buffer
	old := log.Writer()
	log.SetOutput(&buf)
	defer log.SetOutput(old)

	mgr := newManager(&captureLauncher{child: newFakeChild(1, nil, 0)}, newBroadcaster(), newRootSet([]string{"/apps/ember"}))
	mgr.addLineHook(func(name, stream, line string) {
		panic("linehook boom 2048")
	})
	secondRan := false
	mgr.addLineHook(func(name, stream, line string) {
		secondRan = true
	})

	rec := &procRecord{state: procState{Name: "xray"}}
	mgr.handleLine(rec, "stdout", "hello line")

	if !secondRan {
		t.Fatal("handleLine did not reach the hook after the panicking one — recovery broke the hook loop")
	}
	out := buf.String()
	if !strings.Contains(out, "PANIC recovered") || !strings.Contains(out, "linehook boom 2048") {
		t.Fatalf("panicking line hook was recovered SILENTLY (audit 2048 A-8): log output %q does not carry the recovered panic", out)
	}
}
