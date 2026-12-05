package proxy

import (
	"net/url"
	"strings"
	"testing"
)

// BUILD 2058 (L-1): NewController must reject a nil cfg.Pass
// with a clean error instead of dereferencing it.
func TestNewControllerNilPass2058(t *testing.T) {
	u, err := url.Parse("https://proxy.example:443")
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if r := recover(); r != nil {
			t.Fatalf("NewController panicked on nil Pass: %v", r)
		}
	}()
	_, err = NewController(ControllerConfig{ProxyURL: u, Pass: nil})
	if err == nil {
		t.Fatal("NewController with nil Pass returned no error")
	}
	if !strings.Contains(err.Error(), "no pass") {
		t.Fatalf("error should name the missing pass, got: %v", err)
	}
}
