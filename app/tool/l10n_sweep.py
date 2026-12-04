#!/usr/bin/env python3
"""Build 2167 WS4 — l10n extraction / audit sweep for the Ember UI.

Scans Dart sources under lib/ui/ for string literals, classifies each as
  UI      — user-visible copy candidate (must be routed via AppLocalizations)
  ALLOW   — non-UI literal (URL, asset path, key/token, protocol token,
            journal/log text, format string) with a reason code
and can emit:
  inventory  JSON list of every literal with file/line/kind
  audit      the UI leftovers NOT present in the allowlist file
             (tool/l10n_allowlist.txt, one `file<TAB>literal<TAB>reason`
             per line) — acceptance target: ZERO.

Usage:
  python3 tool/l10n_sweep.py inventory  > /tmp/inv.json
  python3 tool/l10n_sweep.py audit [--md PATH]
"""
import json
import os
import re
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SCOPE_DIRS = [os.path.join(ROOT, "lib", "ui")]
# Build 2167 finisher: user-visible producers OUTSIDE lib/ui, added to
# the sweep scope at integration (see the audit addendum in
# build2167-l10n-audit.md). Their remaining literals are the justified
# no-locale English fallbacks + data tokens in the allowlist.
SCOPE_FILES = [
    os.path.join(ROOT, "lib", "xray", "problem_report.dart"),
    os.path.join(ROOT, "lib", "net", "filtering_probe.dart"),
    os.path.join(ROOT, "lib", "xray", "wg_conf.dart"),
    os.path.join(ROOT, "lib", "regionhop", "regionhop_client.dart"),
]
ALLOWLIST = os.path.join(ROOT, "tool", "l10n_allowlist.txt")


def scan_strings(src):
    """Yield (start, end, raw_inner, quote) for each string literal.

    Handles '..' ".." '''..''' \"\"\"..\"\"\" r'..' and ${} interpolation
    nesting (quotes inside interpolation are skipped by brace tracking).
    """
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        # line comment
        if c == "/" and i + 1 < n and src[i + 1] == "/":
            j = src.find("\n", i)
            i = n if j < 0 else j + 1
            continue
        if c == "/" and i + 1 < n and src[i + 1] == "*":
            j = src.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        raw = False
        if c == "r" and i + 1 < n and src[i + 1] in "'\"":
            raw = True
            i += 1
            c = src[i]
        if c in "'\"":
            q = c
            triple = src[i : i + 3] == q * 3
            start = i
            i += 3 if triple else 1
            depth = 0
            buf_start = i
            while i < n:
                ch = src[i]
                if not raw and ch == "\\":
                    i += 2
                    continue
                if not raw and ch == "$" and i + 1 < n and src[i + 1] == "{":
                    depth += 1
                    i += 2
                    continue
                if depth > 0:
                    if ch == "{":
                        depth += 1
                    elif ch == "}":
                        depth -= 1
                    i += 1
                    continue
                if triple:
                    if src[i : i + 3] == q * 3:
                        yield (start, i + 3, src[buf_start:i], q)
                        i += 3
                        break
                else:
                    if ch == q:
                        yield (start, i + 1, src[buf_start:i], q)
                        i += 1
                        break
                    if ch == "\n":
                        break
                i += 1
            else:
                return
            continue
        i += 1


NON_UI_RES = [
    ("url", re.compile(r"https?://|www\.")),
    ("asset-path", re.compile(r"^(assets/|package:|\.\.?/|/)")),
    ("key-token", re.compile(r"^[a-z0-9][a-z0-9_\.\-/:]*$")),
    ("format-string", re.compile(r"^%[0-9]*[sd@%]")),
    ("empty-or-symbol", re.compile(r"^[^A-Za-z]*$")),
]
WORD = re.compile(r"[A-Za-z]{2,}")
# Calls whose string arguments are log/journal content, not UI copy.
LOG_CALL = re.compile(
    r"(journal|logLine|debugPrint|print|log|_log|addLog|record)\s*\([^)]*$", re.S
)
UI_HINT = re.compile(
    r"(Text|TextSpan|label|title|subtitle|hintText|labelText|tooltip|"
    r"content:|header:|message|semanticLabel|text:)\s*\(?\s*$"
)


def classify(path, src, start, inner):
    line_start = src.rfind("\n", 0, start) + 1
    before = src[max(0, start - 220) : start]
    text = inner.replace("\\n", " ").replace("\\'", "'").replace('\\"', '"')
    if not WORD.search(text):
        return "ALLOW", "empty-or-symbol"
    for reason, rx in NON_UI_RES:
        if rx.search(text.strip()):
            return "ALLOW", reason
    if LOG_CALL.search(before):
        return "ALLOW", "log-journal"
    if UI_HINT.search(before):
        return "UI", "ui-hint"
    if "${" in text:
        return "UI", "ui-interp"
    if " " not in text.strip() and re.search(r"[\[\]{}*+?^$|\\]", text):
        return "ALLOW", "regex-or-glob"
    # ALL-CAPS / short protocol-ish tokens (VLESS, REALITY, WireGuard…)
    if " " not in text.strip() and len(text.strip()) <= 24:
        return "ALLOW", "short-token"
    return "UI", "ui-text"


def inventory():
    out = []
    paths = []
    for base in SCOPE_DIRS:
        for dirpath, _dirs, files in os.walk(base):
            for fn in sorted(files):
                if fn.endswith(".dart"):
                    paths.append(os.path.join(dirpath, fn))
    paths.extend(p for p in SCOPE_FILES if os.path.exists(p))
    for path in sorted(paths):
        rel = os.path.relpath(path, ROOT)
        src = open(path, encoding="utf-8").read()
        for start, _end, inner, _q in scan_strings(src):
            line = src.count("\n", 0, start) + 1
            kind, reason = classify(rel, src, start, inner)
            out.append(
                {
                    "file": rel,
                    "line": line,
                    "literal": inner,
                    "kind": kind,
                    "reason": reason,
                }
            )
    return out


def _norm(text):
    return " ".join(text.split())


def load_allowlist():
    allow = set()
    if os.path.exists(ALLOWLIST):
        for ln in open(ALLOWLIST, encoding="utf-8"):
            ln = ln.rstrip("\n")
            if not ln or ln.startswith("#"):
                continue
            parts = ln.split("\t")
            if len(parts) >= 2:
                allow.add((parts[0], _norm(parts[1])))
    return allow


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "audit"
    inv = inventory()
    if mode == "inventory":
        json.dump(inv, sys.stdout, ensure_ascii=False, indent=1)
        return
    allow = load_allowlist()
    leftovers = [
        e
        for e in inv
        if e["kind"] == "UI" and (e["file"], _norm(e["literal"])) not in allow
    ]
    by_file = {}
    for e in leftovers:
        by_file.setdefault(e["file"], []).append(e)
    lines = [
        "# Build 2167 — WS4 l10n audit",
        "",
        f"Scope: lib/ui/** — UI-candidate literals remaining: **{len(leftovers)}**",
        f"Allowlisted (non-UI, justified in tool/l10n_allowlist.txt): "
        f"{sum(1 for e in inv if e['kind'] == 'ALLOW')}",
        "",
    ]
    for f in sorted(by_file):
        lines.append(f"## {f} ({len(by_file[f])})")
        for e in by_file[f]:
            lit = e["literal"].replace("\n", "\\n")
            lines.append(f"- L{e['line']}: `{lit[:110]}`")
        lines.append("")
    md = "\n".join(lines)
    if "--md" in sys.argv:
        p = sys.argv[sys.argv.index("--md") + 1]
        open(p, "w", encoding="utf-8").write(md)
    print(md)
    sys.exit(1 if leftovers else 0)


if __name__ == "__main__":
    main()
