package service

import (
	"encoding/json"
	"net/http"
	"sync"
)

// The relay key, in memory only (build 2181).
//
// The user's relay secret is stored by the app in its SecretStore vault
// and pushed to the core on loopback; the core never writes it to
// config.json (nor to any other file). A core restart loses it until the
// app pushes it again — the relay then answers 403, the fallback treats
// that as a relay failure and goes direct, and the bootstrap prepare
// pushes the key first. A config.json written before 2181 may still hold
// a BootstrapRelayKey; configureBootstrap falls back to it only while
// no pushed key is in memory, so old installs keep working and new
// saves never write one.
var (
	relayKeyMu sync.Mutex
	relayKey   string
)

// setRelayKey installs the relay key in memory ("" clears it).
func setRelayKey(key string) {
	relayKeyMu.Lock()
	relayKey = key
	relayKeyMu.Unlock()
}

// relayKeyValue returns the relay key in memory, "" when none was pushed.
func relayKeyValue() string {
	relayKeyMu.Lock()
	defer relayKeyMu.Unlock()
	return relayKey
}

// handleRelayKey pushes the relay key into memory: POST /api/relay/key
// {"key": "..."} — the app calls it at core start (after a restart the
// core has forgotten the key) and whenever the user saves a relay. The
// key is never written to config.json and never echoed back. An empty
// key clears the in-memory one. Both relay transports are rebuilt so
// the key takes effect at once.
func (s *dashboardServer) handleRelayKey(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Key string `json:"key"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	setRelayKey(body.Key)
	n := s.d.config().Network
	if err := configureAPIRelay(n); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := configureBootstrap(n); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "key_set": body.Key != ""})
}
