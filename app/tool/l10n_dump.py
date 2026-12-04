#!/usr/bin/env python3
"""Dump unique UI templates for the given files as a JSON skeleton."""
import json, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from l10n_rewrite import group_literals, template_of
from l10n_sweep import classify, ROOT
out = {}
for rel in sys.argv[1:]:
    src = open(os.path.join(ROOT, rel), encoding='utf-8').read()
    for g in group_literals(src):
        kind, reason = classify(rel, src, g[0][0], g[0][2])
        t, args = template_of(g, src)
        if kind == 'UI' or (len(t) > 12 and ' ' in t):
            out.setdefault(t, {"key": "", "fa": "", "files": []})
            if rel not in out[t]["files"]:
                out[t]["files"].append(rel)
print(json.dumps(out, ensure_ascii=False, indent=1))
print(f"// {len(out)} templates", file=sys.stderr)
