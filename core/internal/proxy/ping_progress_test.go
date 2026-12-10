package proxy

import (
	"context"
	"reflect"
	"sync"
	"testing"
	"time"
)

// The progress variant reports every location as it completes, in
// completion order, and returns exactly what the batch call returns.
func TestPingLocationsProgressReportsInCompletionOrder(t *testing.T) {
	targets := PingTargets(pingTestCountries())
	// Delays make the completion order deterministic and different
	// from both the target order and the sorted order.
	delay := map[string]time.Duration{
		"us.example:2499": 320 * time.Millisecond,
		"de.example:2499": 120 * time.Millisecond,
		"jp.example:2499": 220 * time.Millisecond,
		"fr.example:2499": 20 * time.Millisecond,
	}
	meter := func(_ context.Context, target Candidate) (time.Duration, error) {
		d := delay[target.Addr]
		time.Sleep(d)
		return d, nil
	}
	var mu sync.Mutex
	var reported []LocationPing
	results := PingLocations(context.Background(), targets, PingRun{Meter: meter, OnUpdate: func(p LocationPing) {
		mu.Lock()
		defer mu.Unlock()
		reported = append(reported, p)
	}})
	if len(reported) != len(targets) {
		t.Fatalf("callback heard %d locations, want %d", len(reported), len(targets))
	}
	var order []string
	for _, p := range reported {
		order = append(order, p.Code)
	}
	if got := order; !reflect.DeepEqual(got, []string{"FR", "DE", "JP", "US"}) {
		t.Fatalf("completion order = %v, want FR,DE,JP,US", got)
	}
	batch := PingLocations(context.Background(), targets, PingRun{Meter: meter})
	if !reflect.DeepEqual(results, batch) {
		t.Fatalf("progress result %+v != batch result %+v", results, batch)
	}
	// Every reported result is one of the returned results.
	byCode := make(map[string]LocationPing, len(results))
	for _, r := range results {
		byCode[r.Code] = r
	}
	for _, p := range reported {
		if byCode[p.Code] != p {
			t.Fatalf("reported %+v differs from the returned result %+v", p, byCode[p.Code])
		}
	}
}
