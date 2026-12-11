#!/usr/bin/env bash
# check-2182-gomobile.sh — packaging gate for the 2182 launch-crash fix.
#
# The 2181 APK shipped TWO gomobile runtimes in the main dex
# (core.aar + libbox.aar both define go.*), and the main dex's
# go.Seq was libbox's copy (loading "box", not "gojni"):
# mobile.Mobile's static init threw UnsatisfiedLinkError
# before the first frame — black screen, no error. The 2182
# fix restores the un-stripped core.aar and ships libbox only
# as asset plugin dexes loaded in the :bridge process.
#
# Usage: check-2182-gomobile.sh <apk> | <exploded-apk-dir>
#   <apk> is a built APK (CI artifact or local debug build).
#   A directory is accepted for local verification against
#   assembled dex outputs (classes*.dex + assets/ + lib/).
# Exit 0 only when every check passes; prints one line per
# check with its number.
#
# Checks (all on the MAIN dexes, classes*.dex):
#   (a) exactly ONE defined Lgo/Seq; class
#   (b) the main dex contains the string "gojni"
#       (core's go/Seq loads libgojni.so)
#   (c) ZERO defined Lio/nekohasekai/libbox/ classes
#       (they live only in assets/libbox-plugin.dex)
#   (d) lib/arm64-v8a/libgojni.so exports
#       Java_mobile_Mobile__1init
# Plus asset checks: both plugin dexes are present, the
# plugin dex defines go.* + libbox.* (222 classes), and the
# bridge dex defines bridgeplugin classes only.
# Plus (e), build 2183 (L4): the recorded gomobile AARs are
# pinned by sha256 (see EXPECTED_AARS below) — the counts
# above pin the shape, not the provenance: a different AAR
# with the same counts used to pass.
set -eu
APK="${1:-}"
[ -n "$APK" ] || { echo "usage: $0 <apk>|<exploded-apk-dir>" >&2; exit 2; }
[ -e "$APK" ] || { echo "not found: $APK" >&2; exit 2; }

python3 - "$APK" <<'PYEOF'
import struct, sys, zipfile, os, subprocess, tempfile, hashlib

target = sys.argv[1]
failures = []

def fail(msg):
    print(f"FAIL: {msg}")
    failures.append(msg)

def ok(msg):
    print(f"PASS: {msg}")

def read_dex(data):
    """Return (defined_classes, strings) for one dex blob."""
    if len(data) < 112 or data[:4] != b'dex\n':
        raise ValueError("not a dex file")
    (string_ids_size, string_ids_off,
     type_ids_size, type_ids_off,
     proto_ids_size, proto_ids_off,
     field_ids_size, field_ids_off,
     method_ids_size, method_ids_off,
     class_defs_size, class_defs_off) = struct.unpack_from('<12I', data, 56)
    def uleb(off):
        v, s = 0, 0
        while True:
            b = data[off]; off += 1
            v |= (b & 0x7F) << s
            if not (b & 0x80):
                return v, off
            s += 7
    strings = []
    for i in range(string_ids_size):
        (off,) = struct.unpack_from('<I', data, string_ids_off + 4 * i)
        _n, p = uleb(off)
        end = data.index(b'\x00', p)
        strings.append(data[p:end].decode('utf-8', 'replace'))
    types = []
    for i in range(type_ids_size):
        (sidx,) = struct.unpack_from('<I', data, type_ids_off + 4 * i)
        types.append(strings[sidx])
    defined = []
    for i in range(class_defs_size):
        (cidx,) = struct.unpack_from('<I', data, class_defs_off + 32 * i)
        defined.append(types[cidx])
    return defined, strings

def load_main_dexes():
    """Yield (name, bytes) for every main dex in the target."""
    if os.path.isdir(target):
        for name in sorted(os.listdir(target)):
            if name.startswith('classes') and name.endswith('.dex'):
                with open(os.path.join(target, name), 'rb') as f:
                    yield name, f.read()
    else:
        with zipfile.ZipFile(target) as z:
            for name in sorted(z.namelist()):
                if name.startswith('classes') and name.endswith('.dex'):
                    yield name, z.read(name)

def load_asset(name):
    if os.path.isdir(target):
        p = os.path.join(target, name)
        return open(p, 'rb').read() if os.path.isfile(p) else None
    with zipfile.ZipFile(target) as z:
        return z.read(name) if name in z.namelist() else None

def load_lib(name):
    if os.path.isdir(target):
        p = os.path.join(target, name)
        return open(p, 'rb').read() if os.path.isfile(p) else None
    with zipfile.ZipFile(target) as z:
        return z.read(name) if name in z.namelist() else None

main_defined, main_strings = [], []
for name, blob in load_main_dexes():
    try:
        d, s = read_dex(blob)
    except ValueError as e:
        fail(f"{name}: {e}")
        continue
    main_defined += d
    main_strings += s
print(f"main dex classes defined: {len(main_defined)}")

# (a) exactly ONE Lgo/Seq;
n_seq = sum(1 for c in main_defined if c == 'Lgo/Seq;')
if n_seq == 1:
    ok(f"(a) exactly one Lgo/Seq; defined in main dex (count={n_seq})")
else:
    fail(f"(a) Lgo/Seq; defined {n_seq} times in main dex (want 1)")

# (b) the main dex contains the "gojni" string
n_gojni = sum(1 for s in main_strings if s == 'gojni')
if n_gojni >= 1:
    ok(f"(b) main dex string table contains \"gojni\" (count={n_gojni})")
else:
    fail('(b) main dex string table has no "gojni" (core go/Seq would load the wrong .so)')

# (c) ZERO libbox classes in the main dex
n_libbox = sum(1 for c in main_defined if c.startswith('Lio/nekohasekai/libbox/'))
if n_libbox == 0:
    ok("(c) zero io.nekohasekai.libbox classes in main dex")
else:
    fail(f"(c) {n_libbox} io.nekohasekai.libbox classes in main dex (must live only in the plugin dex)")
    for c in sorted(set(x for x in main_defined if x.startswith('Lio/nekohasekai/libbox/')))[:10]:
        print(f"      e.g. {c}")

# Bridge plugin classes must not be in the main dex either.
n_bridge = sum(1 for c in main_defined if c.startswith('Lcom/ralysnd/ember/bridgeplugin/'))
if n_bridge == 0:
    ok("(c2) zero com.ralysnd.ember.bridgeplugin classes in main dex")
else:
    fail(f"(c2) {n_bridge} bridgeplugin classes in main dex (must live only in libbox-bridge.dex)")

# (d) Java_mobile_Mobile__1init present in libgojni.so
so = load_lib('lib/arm64-v8a/libgojni.so')
if so is None:
    fail("(d) lib/arm64-v8a/libgojni.so missing from APK")
else:
    try:
        with tempfile.NamedTemporaryFile(suffix='.so', delete=False) as f:
            f.write(so)
            path = f.name
    except OSError as e:
        fail(f"(d) cannot stage libgojni.so for nm: {e}")
        path = None
    if path is not None:
        try:
            nm = subprocess.run(['nm', '-D', '--defined-only', path],
                                capture_output=True, text=True)
            syms = nm.stdout
            if 'Java_mobile_Mobile__1init' in syms:
                ok("(d) Java_mobile_Mobile__1init exported by libgojni.so (nm)")
            elif b'Java_mobile_Mobile__1init' in so:
                ok("(d) Java_mobile_Mobile__1init present in libgojni.so (strings fallback; nm found no dynamic symbols)")
            else:
                fail("(d) Java_mobile_Mobile__1init NOT in libgojni.so")
        finally:
            os.unlink(path)

# (e) Recorded AAR provenance (build 2183, L4). Hashes
# measured 2026-12-11 from the committed files in
# app/android/app/libs/ (the AARs the 2182 fix rests on);
# re-measure with `sha256sum` and update both hashes here
# whenever either AAR is legitimately replaced, and say so
# in the commit — a silent AAR swap must fail the gate.
# The check runs when the AAR files are findable next to
# the checkout (CI runs from the repo root, where they are
# committed); a bare-APK run elsewhere prints SKIP, never
# fails — the APK-side checks above already cover the
# packaging there.
EXPECTED_AARS = {
    'core.aar': 'c85408d9e53fa8e6a9b41329aeb611cc2271a10697a06bc03bcf1d1dd441935e',
    'libbox.aar': '9a519f119768380794eb30c69bb084df946175867411b30e07030b8850330e1b',
}

def find_aar(name):
    here = os.path.abspath(os.getcwd())
    for _ in range(4):
        p = os.path.join(here, 'app', 'android', 'app', 'libs', name)
        if os.path.isfile(p):
            return p
        parent = os.path.dirname(here)
        if parent == here:
            break
        here = parent
    return None

for aar_name, want in EXPECTED_AARS.items():
    aar_path = find_aar(aar_name)
    if aar_path is None:
        print(f"SKIP: (e) {aar_name} not found next to this checkout; provenance unchecked")
        continue
    with open(aar_path, 'rb') as f:
        got = hashlib.sha256(f.read()).hexdigest()
    if got == want:
        ok(f"(e) {aar_name} sha256 matches the recorded 2183 AAR ({aar_path})")
    else:
        fail(f"(e) {aar_name} sha256 {got} != recorded {want} ({aar_path})")

# Asset dexes
plugin = load_asset('assets/libbox-plugin.dex')
bridge = load_asset('assets/libbox-bridge.dex')
if plugin is None:
    fail("asset assets/libbox-plugin.dex missing")
else:
    d, _ = read_dex(plugin)
    n_go = sum(1 for c in d if c.startswith('Lgo/'))
    n_lb = sum(1 for c in d if c.startswith('Lio/nekohasekai/libbox/'))
    n_other = len(d) - n_go - n_lb
    if len(d) == 222 and n_go == 12 and n_lb == 210 and n_other == 0:
        ok(f"asset libbox-plugin.dex defines 222 classes (go={n_go}, libbox={n_lb}, other={n_other})")
    else:
        fail(f"asset libbox-plugin.dex defines {len(d)} classes (go={n_go}, libbox={n_lb}, other={n_other}; want 222/12/210/0)")
if bridge is None:
    fail("asset assets/libbox-bridge.dex missing")
else:
    d, _ = read_dex(bridge)
    n_bp = sum(1 for c in d if c.startswith('Lcom/ralysnd/ember/bridgeplugin/'))
    if n_bp == len(d) and len(d) >= 3:
        ok(f"asset libbox-bridge.dex defines {len(d)} classes, all bridgeplugin")
    else:
        fail(f"asset libbox-bridge.dex defines {len(d)} classes, {n_bp} bridgeplugin (want all bridgeplugin, >=3)")

libbox_so = load_lib('lib/arm64-v8a/libbox.so')
if libbox_so is None:
    fail("asset lib/arm64-v8a/libbox.so missing (the :bridge loader needs it)")
else:
    ok(f"lib/arm64-v8a/libbox.so present ({len(libbox_so)} B)")

print(f"check-2182-gomobile: {'PASS' if not failures else 'FAIL'} ({len(failures)} failures)")
sys.exit(1 if failures else 0)
PYEOF
