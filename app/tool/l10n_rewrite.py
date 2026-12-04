#!/usr/bin/env python3
"""Build 2167 WS4 — rewrite hardcoded UI literals to AppLocalizations.

Reads tool/l10n_translations.json:
  { "<en template with {ph} placeholders>":
      {"key": "emberXxx", "fa": "<fa template>"} }
and for each Dart file given on the command line:
  * finds string-literal expressions (incl. adjacent-literal concatenation)
    whose template matches a translations entry,
  * replaces them with AppLocalizations.of(context).<key>(args...),
  * strips `const` keywords on the ancestor-expression chain of each
    replaced expression (a localized getter is not a const value),
  * adds the app_localizations import if missing.
Entries are merged into lib/l10n/app_en.arb / app_fa.arb (en EXACT).
Unmatched / unsafe sites are reported, never silently changed.

Usage: python3 tool/l10n_rewrite.py lib/ui/ember/ember_home.dart [...]
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from l10n_sweep import scan_strings, ROOT  # noqa: E402

TRANS = os.path.join(ROOT, "tool", "l10n_translations.json")
EN_ARB = os.path.join(ROOT, "lib", "l10n", "app_en.arb")
FA_ARB = os.path.join(ROOT, "lib", "l10n", "app_fa.arb")


def parse_segments(inner, raw=False):
    """Split a literal's inner text into ('text', str) / ('expr', src)."""
    segs, buf, i, n = [], [], 0, len(inner)
    while i < n:
        ch = inner[i]
        if not raw and ch == "\\" and i + 1 < n:
            nxt = inner[i + 1]
            buf.append({"n": "\n", "t": "\t", "r": "\r"}.get(nxt, nxt))
            i += 2
            continue
        if not raw and ch == "$" and i + 1 < n:
            if inner[i + 1] == "{":
                depth, j = 1, i + 2
                while j < n and depth:
                    if inner[j] == "{":
                        depth += 1
                    elif inner[j] == "}":
                        depth -= 1
                    j += 1
                if buf:
                    segs.append(("text", "".join(buf)))
                    buf = []
                segs.append(("expr", inner[i + 2 : j - 1].strip()))
                i = j
                continue
            m = re.match(r"[A-Za-z_]\w*", inner[i + 1 :])
            if m:
                if buf:
                    segs.append(("text", "".join(buf)))
                    buf = []
                segs.append(("expr", m.group(0)))
                i += 1 + len(m.group(0))
                continue
        buf.append(ch)
        i += 1
    if buf:
        segs.append(("text", "".join(buf)))
    return segs


def ph_name(expr, used):
    if re.fullmatch(r"[A-Za-z_][\w.]*", expr):
        base = expr.split(".")[-1]
    else:
        m = re.match(r"([A-Za-z_]\w*)\s*\(", expr)
        base = m.group(1) if m else "value"
    base = re.sub(r"[^A-Za-z0-9_]", "", base) or "value"
    if base[0].isdigit():
        base = "v" + base
    name, k = base, 2
    while name in used:
        name = f"{base}{k}"
        k += 1
    used.add(name)
    return name


GAP_OK = re.compile(r"(\s|//[^\n]*|/\*.*?\*/)*", re.S)


def group_literals(src):
    """Group adjacent literals (whitespace/comments between) into one
    expression — Dart concatenates adjacent string literals."""
    lits = list(scan_strings(src))
    groups = []
    for lit in lits:
        if groups and GAP_OK.fullmatch(src[groups[-1][-1][1] : lit[0]]):
            groups[-1].append(lit)
        else:
            groups.append([lit])
    return groups


def template_of(group, src):
    parts, args, used = [], [], set()
    for start, _end, inner, _q in group:
        raw = start > 0 and src[start - 1] == "r"
        for kind, val in parse_segments(inner, raw):
            if kind == "text":
                parts.append(val)
            else:
                name = ph_name(val, used)
                parts.append("{" + name + "}")
                args.append((name, val))
    return "".join(parts), args


def ancestor_consts(src, pos):
    """Positions of `const` keywords on the ancestor chain of pos.

    Walks outward through balanced brackets collecting `const` modifiers
    of ancestor constructor/list expressions. unsafe=True when the
    outermost ancestor is the initializer of a const/final/var variable
    declaration, a case label, or an annotation — those sites have no
    BuildContext and must be rewritten by hand.
    """
    consts = []
    i = pos
    outermost = pos
    while True:
        depth = 0
        j = i - 1
        start = None
        while j >= 0:
            ch = src[j]
            if ch in ")]}":
                depth += 1
            elif ch in "([{":
                if depth == 0:
                    start = j
                    break
                depth -= 1
            elif depth == 0 and ch == ";":
                break
            j -= 1
        if start is None:
            break
        outermost = start
        # token before the bracket (constructor / callee name)
        k = start - 1
        while k >= 0 and src[k] in " \t\r\n":
            k -= 1
        end = k + 1
        while k >= 0 and (src[k].isalnum() or src[k] in "_$."):
            k -= 1
        word = src[k + 1 : end]
        # one token further back (may be `const`)
        m = k
        while m >= 0 and src[m] in " \t\r\n":
            m -= 1
        e2 = m + 1
        while m >= 0 and (src[m].isalnum() or src[m] == "_"):
            m -= 1
        prev = src[m + 1 : e2]
        if prev == "const":
            consts.append((m + 1, e2))
            i = m + 1
        elif word == "const":
            consts.append((k + 1, end))
            i = k + 1
        else:
            i = start
        if i <= 0:
            break
    b = max(
        src.rfind(";", 0, outermost),
        src.rfind("{", 0, outermost),
        src.rfind("}", 0, outermost),
    )
    prefix = src[b + 1 : outermost]
    if re.search(
        r"(static\s+)?(const|final|late|var)\s+[\w<>\[\],\. ]*=\s*(const\s*)?$",
        prefix,
    ):
        return consts, True
    if prefix.strip().startswith("case "):
        return consts, True
    return consts, False


def wrap_arg(expr):
    if expr.startswith(("'", '"')):
        return expr
    return f"({expr}).toString()"


def main():
    trans = json.load(open(TRANS, encoding="utf-8"))
    en = json.load(open(EN_ARB, encoding="utf-8"))
    fa = json.load(open(FA_ARB, encoding="utf-8"))
    used_keys = set()
    report = {"replaced": 0, "manual": [], "unmatched": []}
    for rel in sys.argv[1:]:
        path = os.path.join(ROOT, rel)
        src = open(path, encoding="utf-8").read()
        edits = []  # (start, end, replacement)
        removals = []
        for group in group_literals(src):
            tmpl, args = template_of(group, src)
            if not re.search(r"[A-Za-z]{2,}", tmpl):
                continue
            entry = trans.get(tmpl)
            if entry is None:
                continue
            start, end = group[0][0], group[-1][1]
            consts, unsafe = ancestor_consts(src, start)
            if unsafe:
                report["manual"].append((rel, src.count("\n", 0, start) + 1, tmpl[:70]))
                continue
            key = entry["key"]
            used_keys.add(key)
            call = f"AppLocalizations.of(context).{key}"
            if args:
                # this project's gen-l10n emits POSITIONAL parameters
                call += "(" + ", ".join(wrap_arg(e) for _n, e in args) + ")"
            edits.append((start, end, call))
            removals.extend(consts)
            report["replaced"] += 1
        if not edits:
            continue
        # apply removals (const keywords) + edits, back to front.
        # SAFETY: a removal span must cover exactly the word `const` and
        # an edit span must start/end at a quote — anything else means
        # the walker mis-computed a span; skip it and let analyze flag
        # the site instead of corrupting the file.
        safe_removals = []
        for s, e in removals:
            if src[s:e] == "const":
                safe_removals.append((s, e))
            else:
                print(f"  SPAN-SKIP {rel}: removal @{s} covers {src[s:e]!r}")
        safe_edits = []
        for s, e, rep in edits:
            if src[s] in "'\"" and src[e - 1] in "'\"":
                safe_edits.append((s, e, rep))
            else:
                print(f"  SPAN-SKIP {rel}: edit @{s} covers {src[s:e][:40]!r}")
        spans = [(s, e, "") for s, e in safe_removals] + safe_edits
        # sibling literals share ancestor consts — dedupe identical spans
        spans = list({(s, e): (s, e, r) for s, e, r in spans}.values())
        spans.sort(key=lambda t: t[0], reverse=True)
        last = None
        for s, e, _r in spans:
            if last is not None and e > last:
                print(f"  SPAN-OVERLAP {rel}: ({s},{e}) overlaps previous")
            last = s
        for s, e, rep in spans:
            src = src[:s] + rep + src[e:]
        if "app_localizations.dart" not in src:
            depth = rel.count("/") - 1  # lib/ui/x.dart -> 1, lib/ui/ember/x -> 2
            imp = "../" * depth + "l10n/app_localizations.dart"
            m = re.search(r"^import [^\n]*\n", src, re.M)
            if m:
                src = src[: m.end()] + f"import '{imp}';\n" + src[m.end() :]
            else:
                src = f"import '{imp}';\n" + src
        open(path, "w", encoding="utf-8").write(src)
        print(f"{rel}: {len(edits)} replaced")
    # merge ARB entries for used keys
    by_key = {}
    for tmpl, entry in trans.items():
        by_key[entry["key"]] = (tmpl, entry)
    for key in sorted(used_keys):
        tmpl, entry = by_key[key]
        if key in en and en[key] != tmpl:
            print(f"KEY COLLISION {key}: arb has {en[key]!r} vs {tmpl!r}")
            continue
        en[key] = tmpl
        fa[key] = entry["fa"]
        phs = re.findall(r"\{(\w+)\}", tmpl)
        if phs:
            en["@" + key] = {
                "placeholders": {p: {"type": "String"} for p in phs}
            }
    json.dump(en, open(EN_ARB, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    json.dump(fa, open(FA_ARB, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(f"replaced total: {report['replaced']}; keys used: {len(used_keys)}")
    for f, ln, t in report["manual"]:
        print(f"MANUAL {f}:{ln}: {t}")


if __name__ == "__main__":
    main()
