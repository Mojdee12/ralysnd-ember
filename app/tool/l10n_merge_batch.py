#!/usr/bin/env python3
"""Merge a {template: fa} batch into tool/l10n_translations.json,
auto-assigning ember<Page><Slug> keys (stable, collision-suffixed)."""
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from l10n_sweep import ROOT
TRANS = os.path.join(ROOT, "tool", "l10n_translations.json")
DUMP = sys.argv[1]      # cluster dump json (template -> {files})
BATCH = sys.argv[2]     # {template: fa}
trans = json.load(open(TRANS, encoding="utf-8")) if os.path.exists(TRANS) else {}
dump = json.load(open(DUMP, encoding="utf-8"))
batch = json.load(open(BATCH, encoding="utf-8"))
used = {v["key"] for v in trans.values()}
def page_of(t):
    f = dump.get(t, {}).get("files", ["misc"])[0]
    base = os.path.basename(f).replace(".dart", "")
    base = re.sub(r"^ember_", "", base)
    return "".join(w.capitalize() for w in re.split(r"[_\-]", base) if w)
def slug(t):
    words = re.findall(r"[A-Za-z0-9]+", re.sub(r"\{[^}]*\}", " ", t))
    s = "".join(w.capitalize() for w in words[:4])
    return s or "Text"
for t, fa in batch.items():
    if t in trans:
        trans[t]["fa"] = fa
        continue
    key = "ember" + page_of(t) + slug(t)
    base, n = key, 2
    while key in used:
        key = f"{base}{n}"; n += 1
    used.add(key)
    trans[t] = {"key": key, "fa": fa}
json.dump(trans, open(TRANS, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(f"translations now: {len(trans)}")
