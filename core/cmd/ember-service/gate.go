package main

import (
	"errors"
	"fmt"
	"io"
	"strings"
	"time"
)

// The pipe owner gate's admission decision (2042 adversarial
// C2 boundary), factored platform-neutral so it is testable on
// any host: serve_windows.go's listener supplies the recorded
// owner SID and an identify function for the accepted
// connection; this function decides and, on refusal, words the
// reason for the service log.
//
// 2043: identification must NOT depend on the client having
// written anything yet. The 2042 identifier impersonated the
// pipe client at Accept time, and impersonation is only
// possible after the client's first message — so on a loaded
// machine the accept thread reliably won the race against the
// client's first write and refused the legitimate owner on
// every retry (the 2042 install failure: service RUNNING, hello
// never answered, rollback). The Windows identifier is now the
// client's process identity (serve_windows.go pipeClientSID),
// which is fixed at connect time; this decision function only
// requires that identify() can resolve it whenever it is
// called.
func admitPipeClient(recorded string, identify func() (string, error)) (bool, string) {
	if strings.TrimSpace(recorded) == "" {
		// No recorded owner (dev/console/portable): the
		// check is disabled and the identifier is never
		// consulted.
		return true, ""
	}
	sid, err := identify()
	if err != nil {
		return false, fmt.Sprintf("cannot identify pipe client: %v", err)
	}
	if !ownerSIDAllows(recorded, sid) {
		return false, fmt.Sprintf("pipe client SID %s does not match the install owner %s", strings.TrimSpace(sid), strings.TrimSpace(recorded))
	}
	return true, ""
}

// helloAttemptClass buckets one failed verifyPipeHello attempt
// so the install's failure message can say WHAT kept failing
// instead of only that the budget expired (2043): a dial that
// never connects, a connection the service closes without
// answering (the refusal shape), and an answered-but-failed
// hello are different diseases with different fixes.
type helloAttemptClass int

const (
	helloDialFailed helloAttemptClass = iota
	helloClosedByService
	helloCallFailed
)

func (c helloAttemptClass) describe() string {
	switch c {
	case helloDialFailed:
		return "dial failure (the pipe could not be connected)"
	case helloClosedByService:
		return "connection closed by the service without answering"
	default:
		return "hello call failed"
	}
}

// classifyHelloError buckets one attempt's error. stage is
// "dial" for the connect step, "call" once a connection
// existed. A call that ends with EOF / "connection closed" /
// a closing-pipe error means the far end hung up on us — the
// owner gate's refusal shape.
func classifyHelloError(stage string, err error) helloAttemptClass {
	if stage == "dial" {
		return helloDialFailed
	}
	msg := err.Error()
	if errors.Is(err, io.EOF) ||
		strings.Contains(msg, "connection closed") ||
		strings.Contains(msg, "pipe is being closed") ||
		strings.Contains(msg, "pipe has been ended") ||
		strings.Contains(msg, "broken pipe") {
		return helloClosedByService
	}
	return helloCallFailed
}

// helloTimeoutError builds verifyPipeHello's failure: the
// historical leading sentence (other tooling greps for it),
// then the attempt tally and the LAST failure's class and
// error, then where the diagnosable record lives.
func helloTimeoutError(timeout time.Duration, attempts int, lastClass helloAttemptClass, lastErr error) error {
	return fmt.Errorf("the service is RUNNING but its pipe did not answer a hello within %s (%d attempts; last failure: %s: %v) — the service's own log is at %%ProgramData%%\\Ralysnd Ember\\service.log",
		timeout, attempts, lastClass.describe(), lastErr)
}
