#!/usr/bin/env bash
# Contract-suite runner — BLOCKING gate (SCAN 2048 F-1,
# owner hardening 2026-11-30: the suite must RUN in the
# shipping pipeline, not just be described there).
#
# Invoked from scripts/build-windows.ps1's regression-locks
# section, which locates Git Bash on the Windows runner and
# throws when this script exits non-zero; also runnable
# host-side by hand. Exit code propagates — a red suite
# fails the build.
#
# Portability contract (the pre-hardening script sourced a
# host-only toolchain env and could not run on the runner):
#   - go and node come from PATH. On the runner that is
#     setup-go + the preinstalled node, reached through Git
#     Bash; on the host, whatever toolchain is on PATH (the
#     host env.sh / go1.27.4 tree is used ONLY as a fallback
#     when go is not already on PATH).
#   - The fake sidecars are tiny GO programs compiled here
#     with that same go, never node scripts named *.exe: a
#     Windows service cannot CreateProcess a shebang script,
#     so the old node fakes could only ever run on the host.
#   - Fixture paths handed to Windows binaries (the service,
#     node running contract-suite.cjs) are converted with
#     cygpath -w when it exists (Git Bash), so MSYS /tmp
#     paths never leak into Windows path handling.
set -u
cd "$(dirname "$0")/../.." || exit 2
ROOT="$PWD"

if ! command -v go >/dev/null 2>&1; then
  # Host fallback only: the developer machine's toolchain
  # tree. The Windows runner never takes this branch —
  # setup-go puts go on PATH before build-windows.ps1 runs.
  if [ -f "$HOME/workspace/ember-app/toolchain/env.sh" ]; then
    # shellcheck disable=SC1091
    source "$HOME/workspace/ember-app/toolchain/env.sh"
    export PATH="$HOME/workspace/ember-app/toolchain/go1.27.4/bin:$PATH"
  fi
fi
command -v go >/dev/null 2>&1 || { echo "contract suite: go not found on PATH"; exit 2; }
command -v node >/dev/null 2>&1 || { echo "contract suite: node not found on PATH"; exit 2; }

EXE=""
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) EXE=".exe" ;;
esac

FIX_UNIX="$(mktemp -d /tmp/ember-contract-XXXXXX)" || exit 2
FIX="$FIX_UNIX"
if command -v cygpath >/dev/null 2>&1; then
  FIX="$(cygpath -w "$FIX_UNIX")"
fi
cleanup() {
  [ -n "${SVC_PID:-}" ] && kill "$SVC_PID" 2>/dev/null
  rm -rf "$FIX_UNIX"
}
trap cleanup EXIT

mkdir -p "$FIX/app/core" "$FIX/app/xray" "$FIX/fakesrc"
(cd core && go build -o "$FIX/app/core/ember-service$EXE" ./cmd/ember-service/) || { echo "service build failed"; exit 2; }

# Fake xray: reads stdin to EOF, saves it verbatim (the
# contract's config-delivery proof), then serves a REAL
# SOCKS5 relay on 10808 plus the local target HTTP server
# on 18099 whose known body ("ember-contract-ok") check 23
# fetches THROUGH the relay (SCAN 2048 F-6: the pre-fix fake
# accepted a TCP connection and closed — no SOCKS existed).
cat > "$FIX/fakesrc/fake-xray.go" <<'EOF'
package main

import (
	"bufio"
	"fmt"
	"io"
	"net"
	"os"
)

func handleSocks(c net.Conn) {
	defer c.Close()
	br := bufio.NewReader(c)
	head := make([]byte, 2)
	if _, err := io.ReadFull(br, head); err != nil || head[0] != 5 {
		return
	}
	methods := make([]byte, int(head[1]))
	if _, err := io.ReadFull(br, methods); err != nil {
		return
	}
	if _, err := c.Write([]byte{5, 0}); err != nil {
		return
	}
	req := make([]byte, 4)
	if _, err := io.ReadFull(br, req); err != nil || req[0] != 5 || req[1] != 1 {
		return
	}
	var host string
	switch req[3] {
	case 1:
		b := make([]byte, 4)
		if _, err := io.ReadFull(br, b); err != nil {
			return
		}
		host = net.IP(b).String()
	case 3:
		lb := make([]byte, 1)
		if _, err := io.ReadFull(br, lb); err != nil {
			return
		}
		b := make([]byte, int(lb[0]))
		if _, err := io.ReadFull(br, b); err != nil {
			return
		}
		host = string(b)
	default:
		_, _ = c.Write([]byte{5, 8, 0, 1, 0, 0, 0, 0, 0, 0})
		return
	}
	pb := make([]byte, 2)
	if _, err := io.ReadFull(br, pb); err != nil {
		return
	}
	port := int(pb[0])<<8 | int(pb[1])
	up, err := net.Dial("tcp", net.JoinHostPort(host, fmt.Sprint(port)))
	if err != nil {
		_, _ = c.Write([]byte{5, 5, 0, 1, 0, 0, 0, 0, 0, 0})
		return
	}
	defer up.Close()
	if _, err := c.Write([]byte{5, 0, 0, 1, 127, 0, 0, 1, 0, 0}); err != nil {
		return
	}
	go func() { _, _ = io.Copy(up, br); up.Close() }()
	_, _ = io.Copy(c, up)
}

func serveTarget() {
	ln, err := net.Listen("tcp", "127.0.0.1:18099")
	if err != nil {
		return
	}
	for {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		go func(c net.Conn) {
			defer c.Close()
			br := bufio.NewReader(c)
			for {
				line, err := br.ReadString('\n')
				if err != nil || line == "\r\n" || line == "\n" {
					break
				}
			}
			body := "ember-contract-ok"
			fmt.Fprintf(c, "HTTP/1.1 200 OK\r\nContent-Length: %d\r\nConnection: close\r\n\r\n%s", len(body), body)
		}(c)
	}
}

func main() {
	data, _ := io.ReadAll(os.Stdin)
	_ = os.WriteFile(os.Getenv("FAKE_XRAY_OUT"), data, 0o644)
	go serveTarget()
	ln, err := net.Listen("tcp", "127.0.0.1:10808")
	if err != nil {
		os.Exit(1)
	}
	for {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		go handleSocks(c)
	}
}
EOF
# Fake TUN bridge: speaks the helper's UP line protocol, then idles.
cat > "$FIX/fakesrc/fake-bridge.go" <<'EOF'
package main

import (
	"fmt"
	"time"
)

func main() {
	fmt.Println("UP contract0 index=1 luid=1 proxy=127.0.0.1:10808")
	for {
		time.Sleep(time.Hour)
	}
}
EOF
(cd "$FIX/fakesrc" && go build -o "$FIX/app/xray/xray.exe" fake-xray.go) || { echo "fake xray build failed"; exit 2; }
(cd "$FIX/fakesrc" && go build -o "$FIX/app/core/ember-tun-bridge.exe" fake-bridge.go) || { echo "fake bridge build failed"; exit 2; }

export CONTRACT_FIXTURE_ROOT="$FIX/app"
export CONTRACT_RECEIVED_FILE="$FIX/received-config.json"
export FAKE_XRAY_OUT="$CONTRACT_RECEIVED_FILE"

"$FIX/app/core/ember-service$EXE" console > "$FIX/service.log" 2>&1 &
SVC_PID=$!
# Readiness is the suite client's own job: contract-suite.cjs
# retries its connect for a bounded window before failing
# (the transport differs per platform — named pipe on Windows,
# dev TCP elsewhere — so the retry lives next to the transport
# choice, not in a shell probe; the pre-2048-final shell probe
# both hard-coded the TCP form and fell through silently when
# the service never came up).

node electron/tools/contract-suite.cjs
RC=$?
if [ $RC -ne 0 ]; then echo "--- service log:"; cat "$FIX/service.log"; fi
exit $RC
