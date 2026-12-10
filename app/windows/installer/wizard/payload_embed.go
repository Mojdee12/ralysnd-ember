//go:build ember_embed_setup

package main

import _ "embed"

// The embedded Inno setup.exe payload (BUILD 2060 packaging fix).
//
// The primary Setup exe IS the wizard: this binary carries the
// Inno setup.exe embedded and extracts it to Temp at startup
// (main_windows.go), so the single file the user downloads
// always shows the approved wizard — never the stock Inno
// wizard. The payload file setup_payload.exe exists ONLY in the
// Package stage's staging copy (scripts/build-windows.ps1 copies
// the built Inno setup exe there under this name and builds with
// -tags ember_embed_setup); it is NEVER in the tree — a
// checked-in payload would be a ~180 MB blob in the repo, and
// TestEmbeddedPayloadNotInTree locks that. Without the tag the
// stub (payload_stub.go) is compiled and this file is ignored,
// so tree builds, `go test`, and `go vet` never need the file.

//go:embed setup_payload.exe
var embeddedSetupPayloadBytes []byte

// embeddedSetupPayload returns the embedded Inno setup.exe bytes.
func embeddedSetupPayload() []byte { return embeddedSetupPayloadBytes }
