package service

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/armanlife/firefox-vpn-client/core/internal/proxy"
)

// Build 2055: with no accounts and no engine, a measurement — batch or
// streaming — fails naming the pass state ("no usable pass"), and the
// streaming endpoint answers that failure as one whole 409 response:
// no NDJSON stream starts.
func TestPingWithoutAccountsNamesThePassState(t *testing.T) {
	d := newTestDaemon(t)
	if _, _, err := d.PingAll(context.Background(), nil, false, PingProgress{}); err == nil || !strings.Contains(err.Error(), "no usable pass") {
		t.Fatalf("PingAll err = %v, want it to name the pass state", err)
	}
	reported := false
	if _, _, err := d.PingAll(context.Background(), nil, false, PingProgress{Update: func(p proxy.LocationPing) {
		reported = true
	}}); err == nil || !strings.Contains(err.Error(), "no usable pass") {
		t.Fatalf("PingAll (streaming) err = %v, want it to name the pass state", err)
	}
	if reported {
		t.Fatal("no result may be reported when the pass cannot be resolved")
	}
	rec := newDashboardClient(t, d).do(http.MethodPost, "/api/locations/ping", map[string]any{})
	if rec.Code != http.StatusConflict {
		t.Fatalf("streaming ping without a pass: got %d %s, want 409", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "no usable pass") {
		t.Fatalf("the 409 text must name the pass state: %s", rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); strings.Contains(ct, "ndjson") {
		t.Fatalf("a failed ping must not start an NDJSON stream, Content-Type %q", ct)
	}
}

// The success path streams: HTTP 200, application/x-ndjson, one line
// per location, then the final done line. The fixture upstream refuses
// the ping target, so the location line carries its error — a streamed
// per-location failure is exactly what the stream exists for.
//
// BUILD 2059 Phase 3: the stream is now opt-in ({stream:true} in the
// body, the Phase 3 upstream contract); the test posts it explicitly.
// The batch shape (no stream) is a whole JSON {locations} answer —
// see TestPingBatchAnswersWholeJSON.
func TestPingStreamsNDJSONLines(t *testing.T) {
	d, _ := runLazyDaemon(t)
	d.SetOn(false)
	waitMessage(t, d, PhaseOff, "Proxy off")
	rec := newDashboardClient(t, d).do(http.MethodPost, "/api/locations/ping", map[string]any{"stream": true})
	if rec.Code != http.StatusOK {
		t.Fatalf("streaming ping: got %d %s, want 200", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/x-ndjson" {
		t.Fatalf("Content-Type = %q, want application/x-ndjson", ct)
	}
	lines := strings.Split(strings.TrimRight(rec.Body.String(), "\n"), "\n")
	if len(lines) != 2 {
		t.Fatalf("streamed %d lines, want 1 location + 1 done: %q", len(lines), rec.Body.String())
	}
	var loc proxy.LocationPing
	if err := json.Unmarshal([]byte(lines[0]), &loc); err != nil || loc.Code != "NL" {
		t.Fatalf("location line = %q (%v, %+v)", lines[0], err, loc)
	}
	var done struct {
		Done     bool   `json:"done"`
		PingedAt string `json:"pinged_at"`
		Measured int    `json:"measured"`
	}
	if err := json.Unmarshal([]byte(lines[1]), &done); err != nil || !done.Done || done.Measured != 1 || done.PingedAt == "" {
		t.Fatalf("done line = %q (%v, %+v)", lines[1], err, done)
	}
	// The streamed results were merged into the kept measurement.
	if pings, _ := d.lastPings(); len(pings) != 1 || pings[0].Code != "NL" {
		t.Fatalf("kept measurement after the stream = %+v", pings)
	}
}

// BUILD 2059 Phase 3 (regression lock for the merged ping shape):
// without stream the same endpoint answers ONE whole JSON object
// with a locations array — this is what the renderer's batch
// fallback feeds through onPing. A whole NDJSON body here would
// break the fallback (it has no locations array to feed).
func TestPingBatchAnswersWholeJSON(t *testing.T) {
	d, _ := runLazyDaemon(t)
	d.SetOn(false)
	waitMessage(t, d, PhaseOff, "Proxy off")
	rec := newDashboardClient(t, d).do(http.MethodPost, "/api/locations/ping", map[string]any{})
	if rec.Code != http.StatusOK {
		t.Fatalf("batch ping: got %d %s, want 200", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") || strings.Contains(ct, "ndjson") {
		t.Fatalf("batch ping Content-Type = %q, want whole JSON, not NDJSON", ct)
	}
	var body struct {
		Locations []proxy.LocationPing `json:"locations"`
		PingedAt  string               `json:"pinged_at"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("batch ping body = %q (%v)", rec.Body.String(), err)
	}
	if len(body.Locations) != 1 || body.Locations[0].Code != "NL" {
		t.Fatalf("batch ping locations = %+v, want one NL entry", body.Locations)
	}
	if body.PingedAt == "" {
		t.Fatal("batch ping has no pinged_at")
	}
}
