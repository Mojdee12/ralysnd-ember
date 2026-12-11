// Command ember-sysproxy is the one-shot host helper for the
// system proxy (BUILD 2062, H-7): the elevated Electron host
// spawns it per verb — the host's proven one-shot-tool idiom
// (cf. ember-killswitch) — and it drives the user's Internet
// Settings in core/internal/desktop, then exits. There is no
// daemon and no pipe.
//
// Usage:
//
//	ember-sysproxy set --server <proxy>     (ProxyServer value, e.g. socks=127.0.0.1:10808)
//	ember-sysproxy restore --server <proxy> (back to the setting from before this program's)
//	ember-sysproxy clear                    (turn the system proxy off, whoever set it)
//	ember-sysproxy state --server <proxy>   (read the current setting)
//
// Contract: success prints exactly one JSON line to stdout —
// {"enabled":<bool>,"server":<string>,"ours":<bool>,"taken":<bool>,"takenBy":<string>}
// — and exits 0. Any failure prints the error's text to stderr
// and exits 1 with nothing on stdout. Set/restore VERIFY: after
// the write they read the state back from the registry and
// print THAT — never the request echoed as proof.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"

	"github.com/armanlife/firefox-vpn-client/core/internal/desktop"
)

func main() {
	os.Exit(run(os.Args[1:], execute, os.Stdout, os.Stderr))
}

// statusJSON is the one-line success shape, shared by all four
// verbs. Field order is the wire order.
type statusJSON struct {
	Enabled bool   `json:"enabled"`
	Server  string `json:"server"`
	Ours    bool   `json:"ours"`
	Taken   bool   `json:"taken"`
	TakenBy string `json:"takenBy"`
}

// executor runs one parsed verb against internal/desktop. The
// split exists so tests can pin run's output contract with a
// fake executor and never touch the registry.
type executor func(verb string, server string) (statusJSON, error)

// execute is the production executor.
func execute(verb string, server string) (statusJSON, error) {
	switch verb {
	case "set":
		if server == "" {
			return statusJSON{}, fmt.Errorf("ember-sysproxy: set needs --server <proxy>")
		}
		if err := desktop.SetSystemProxy(server); err != nil {
			return statusJSON{}, err
		}
	case "restore":
		if server == "" {
			return statusJSON{}, fmt.Errorf("ember-sysproxy: restore needs --server <proxy>")
		}
		if err := desktop.RestoreSystemProxy(server); err != nil {
			return statusJSON{}, err
		}
	case "clear":
		if err := desktop.ClearSystemProxy(); err != nil {
			return statusJSON{}, err
		}
	case "state":
		// Read-only: no write, just the read-back below.
	default:
		return statusJSON{}, fmt.Errorf("ember-sysproxy: unknown verb %q (want set, restore, clear or state)", verb)
	}
	// VERIFY: read the state back from the registry and report
	// THAT — never the request echoed as proof.
	enabled, current, ours, taken, takenBy := desktop.SystemProxyState(server)
	return statusJSON{Enabled: enabled, Server: current, Ours: ours, Taken: taken, TakenBy: takenBy}, nil
}

// run parses argv, executes, and renders the contract:
// one JSON line on stdout + exit 0, or the error text on
// stderr + exit 1 with nothing on stdout.
func run(args []string, exec executor, stdout, stderr io.Writer) int {
	verb, server, err := parseArgs(args)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	st, err := exec(verb, server)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	line, err := json.Marshal(st)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	fmt.Fprintln(stdout, string(line))
	return 0
}

// parseArgs validates argv before anything touches the
// registry, so the named validation text — not a platform
// error — answers a bad request on every platform.
func parseArgs(args []string) (string, string, error) {
	if len(args) < 1 {
		return "", "", fmt.Errorf("ember-sysproxy: a verb is required (set, restore, clear or state)")
	}
	verb := args[0]
	switch verb {
	case "set", "restore", "clear", "state":
	default:
		return "", "", fmt.Errorf("ember-sysproxy: unknown verb %q (want set, restore, clear or state)", verb)
	}
	fs := flag.NewFlagSet("ember-sysproxy", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	server := fs.String("server", "", "ProxyServer value")
	if err := fs.Parse(args[1:]); err != nil {
		return "", "", fmt.Errorf("ember-sysproxy: %v", err)
	}
	if fs.NArg() > 0 {
		return "", "", fmt.Errorf("ember-sysproxy: %q takes no positional arguments", verb)
	}
	if verb == "clear" && *server != "" {
		return "", "", fmt.Errorf("ember-sysproxy: clear takes no --server")
	}
	return verb, *server, nil
}
