//go:build !ember_embed_setup

package main

// The no-payload stub (BUILD 2060): tree builds, `go test`, and
// `go vet` compile this file, so no setup_payload.exe is ever
// needed outside the Package stage's staging copy. See
// payload_embed.go for the real (tagged) implementation.
func embeddedSetupPayload() []byte { return nil }
