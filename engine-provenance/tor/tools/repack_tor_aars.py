#!/usr/bin/env python3
"""Build 2172 (Tor face): repackage the two pinned Tor AARs for Ember.

Inputs (verified in pf2172/tor/RESULT.md):
  tor-android-0.4.9.18.1.aar  sha256 85083f2e...
  IPtProxy-5.9.0.aar          sha256 cf2e3398...

tor-android trim (plan §3.6):
  - drop jni/x86_64 (x86_64 Tor is not shipped; start fails honestly there)
  - drop res/raw/geoip6 (16,784,893 B; torrc carries no GeoIPv6File line)
  - keep jni/arm64-v8a + jni/armeabi-v7a, res/raw/geoip, classes.jar,
    AndroidManifest.xml, R.txt, aar-metadata.

IPtProxy trim + SHADE:
  - drop jni/x86_64, keep arm64-v8a + armeabi-v7a.
  - The AAR bundles the gomobile runtime package `go` (go/Seq,
    go/Universe, go/error) and a native lib named libgojni.so — the
    EXACT same package and library name as the Mozilla core AAR
    (libs/core.aar). Two gomobile runtimes cannot coexist in one APK
    (duplicate classes, duplicate jniLibs entry, clashing
    Java_go_* JNI exports). The tree's proven fix is the URnetwork /
    Psiphon shading (build2156 / build2008): rename the package
    go -> tg and the library gojni -> tgjni. Both renames are
    SAME-LENGTH, so class constant pools and ELF string tables keep
    their layout; the ELF .gnu.hash is rebuilt for the renamed
    Java_tg_* exports and every defined dynamic symbol is proven
    findable by a faithful GNU-hash lookup simulation before the
    file is written (the fix_shade_so.py discipline).
  - jni/<abi>/libgojni.so is renamed jni/<abi>/libtgjni.so inside
    the AAR, and go.Seq's LDC library name "gojni" -> "tgjni".

Usage: repack_tor_aars.py <pf-tor-dir> <out-libs-dir>
Prints original/trimmed sizes + sha256 for the provenance README.
"""
import hashlib
import io
import struct
import sys
import zipfile

OLD_PKG, NEW_PKG = b"go/", b"tg/"
OLD_LIB, NEW_LIB = b"gojni", b"tgjni"
SO_STRINGS = [(b"go/Seq", b"tg/Seq"), (b"go/Universe", b"tg/Universe"),
              (b"go/error", b"tg/error")]
SO_DYNSTR = [(b"Java_go_Seq", b"Java_tg_Seq"),
             (b"Java_go_Universe", b"Java_tg_Universe")]


def sha256(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


# ---------------------------------------------------------------- classes.jar

def shade_class(data: bytes) -> bytes:
    """Constant-pool Utf8 rewrite only (the shade_ur.py method):
    indices never move, the rest of the file is copied verbatim."""
    assert data[:4] == b"\xca\xfe\xba\xbe"
    pos = 8
    cp_count = struct.unpack_from(">H", data, pos)[0]
    pos += 2
    out = bytearray(data[:pos])
    i = 1
    while i < cp_count:
        tag = data[pos]
        if tag == 1:  # Utf8
            ln = struct.unpack_from(">H", data, pos + 1)[0]
            raw = data[pos + 3: pos + 3 + ln]
            new = raw
            if new.startswith(OLD_PKG):
                new = NEW_PKG + new[len(OLD_PKG):]
            if b"Lgo/" in new:
                new = new.replace(b"Lgo/", b"Ltg/")
            if new == OLD_LIB:
                new = NEW_LIB
            out += b"\x01" + struct.pack(">H", len(new)) + new
            pos += 3 + ln
        elif tag in (5, 6):
            out += data[pos:pos + 9]
            pos += 9
            i += 1
        elif tag in (3, 4, 9, 10, 11, 12, 17, 18):
            out += data[pos:pos + 5]
            pos += 5
        elif tag in (7, 8, 16, 19, 20):
            out += data[pos:pos + 3]
            pos += 3
        elif tag == 15:
            out += data[pos:pos + 4]
            pos += 4
        else:
            raise ValueError(f"unknown cp tag {tag} at {pos}")
        i += 1
    out += data[pos:]
    return bytes(out)


def shade_jar(jar_bytes: bytes) -> bytes:
    zin = zipfile.ZipFile(io.BytesIO(jar_bytes))
    buf = io.BytesIO()
    zout = zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED)
    for item in zin.infolist():
        data = zin.read(item.filename)
        name = item.filename
        if name.endswith(".class"):
            data = shade_class(data)
            if name.startswith("go/"):
                name = "tg/" + name[3:]
        zout.writestr(name, data)
    zout.close()
    zin.close()
    return buf.getvalue()


# ---------------------------------------------------------------- native .so

def gnu_hash(name: bytes) -> int:
    h = 5381
    for c in name:
        h = ((h * 33) + c) & 0xFFFFFFFF
    return h


class Elf:
    def __init__(self, data: bytearray):
        assert data[:4] == b"\x7fELF" and data[5] == 1  # LE
        self.is64 = data[4] == 2
        if self.is64:
            self.shoff = struct.unpack_from("<Q", data, 0x28)[0]
            self.shentsize = struct.unpack_from("<H", data, 0x3A)[0]
            self.shnum = struct.unpack_from("<H", data, 0x3C)[0]
            fmt = "<IIQQQQIIQQ"
        else:
            self.shoff = struct.unpack_from("<I", data, 0x20)[0]
            self.shentsize = struct.unpack_from("<H", data, 0x2E)[0]
            self.shnum = struct.unpack_from("<H", data, 0x30)[0]
            fmt = "<IIIIIIIIII"
        self.sections = []
        for i in range(self.shnum):
            off = self.shoff + i * self.shentsize
            vals = struct.unpack_from(fmt, data, off)
            keys = ["name", "type", "flags", "addr", "offset", "size",
                    "link", "info", "align", "entsize"]
            self.sections.append(dict(zip(keys, vals)))

    def sec(self, typ):
        return [s for s in self.sections if s["type"] == typ]


def shade_so(raw: bytes) -> bytes:
    data = bytearray(raw)
    elf = Elf(data)
    is64 = elf.is64
    word = 8 if is64 else 4

    for old, new in SO_STRINGS:
        assert len(old) == len(new)
        n = data.count(old)
        print(f"    strings {old.decode()} -> {new.decode()}: {n}")
        data[:] = data.replace(old, new)

    dynsym = elf.sec(11)[0]
    dynstr = elf.sections[dynsym["link"]]
    gnuhash = elf.sec(0x6FFFFFF6)[0]
    nsyms = dynsym["size"] // dynsym["entsize"]

    def sym_name(i):
        if is64:
            noff = struct.unpack_from("<I", data, dynsym["offset"] + i * dynsym["entsize"])[0]
        else:
            noff = struct.unpack_from("<I", data, dynsym["offset"] + i * dynsym["entsize"])[0]
        end = data.index(b"\x00", dynstr["offset"] + noff)
        return bytes(data[dynstr["offset"] + noff:end])

    def sym_defined(i):
        # Elf64_Sym: st_shndx at +6; Elf32_Sym: st_name/value/size (12 B)
        # then st_info/st_other, so st_shndx is at +14.
        off = dynsym["offset"] + i * dynsym["entsize"] + (6 if is64 else 14)
        shndx = struct.unpack_from("<H", data, off)[0]
        return shndx != 0

    renamed = 0
    lo, hi = dynstr["offset"], dynstr["offset"] + dynstr["size"]
    for old, new in SO_DYNSTR:
        pos = lo
        while True:
            idx = data.find(old, pos, hi)
            if idx < 0:
                break
            data[idx:idx + len(old)] = new
            renamed += 1
            pos = idx + len(new)
    print(f"    dynstr renamed JNI prefixes: {renamed}")
    assert renamed == 6, renamed  # 4x Seq + 2x Universe, as in the UR/Psiphon shades

    names = [sym_name(i) for i in range(nsyms)]
    gh = gnuhash["offset"]
    nbuckets0, symndx, bloom_size, bloom_shift = struct.unpack_from("<IIII", data, gh)
    hashed = [i for i in range(symndx, nsyms) if names[i]]

    def build_table(nbuckets):
        bloom = [0] * bloom_size
        buckets = [0] * nbuckets
        chain = [0] * (nsyms - symndx)
        hs = {i: gnu_hash(names[i]) for i in hashed}
        bits = 64 if is64 else 32
        for i in hashed:
            h = hs[i]
            w = (h // bits) % bloom_size
            bloom[w] |= (1 << (h % bits)) | (1 << ((h >> bloom_shift) % bits))
        for i in hashed:
            b = hs[i] % nbuckets
            if buckets[b] == 0:
                buckets[b] = i
        last = {}
        for i in hashed:
            last[hs[i] % nbuckets] = i
        for i in hashed:
            h = hs[i]
            chain[i - symndx] = (h & ~1) | (1 if last[h % nbuckets] == i else 0)
        return bloom, buckets, chain

    def simulate(name, bloom, buckets, chain):
        h = gnu_hash(name)
        bits = 64 if is64 else 32
        w = bloom[(h // bits) % bloom_size]
        if not (w >> (h % bits)) & 1 or not (w >> ((h >> bloom_shift) % bits)) & 1:
            return None
        i = buckets[h % len(buckets)]
        if i == 0:
            return None
        while True:
            ch = chain[i - symndx]
            if (ch | 1) == (h | 1) and names[i] == name:
                return i
            if ch & 1:
                return None
            i += 1

    def try_layout(nbuckets):
        layout = build_table(nbuckets)
        bad = [names[i] for i in range(nsyms)
               if sym_defined(i) and names[i]
               and simulate(names[i], *layout) is None]
        return layout, bad

    layout, bad = try_layout(nbuckets0)
    if bad:
        print(f"    natural gnu.hash leaves {len(bad)} unreachable -> nbuckets=1")
        layout, bad = try_layout(1)
        assert not bad, bad
    bloom, buckets, chain = layout
    need = 16 + bloom_size * word + len(buckets) * 4 + len(chain) * 4
    assert need <= gnuhash["size"], (need, gnuhash["size"])
    struct.pack_into("<IIII", data, gh, len(buckets), symndx, bloom_size, bloom_shift)
    p = gh + 16
    for w in bloom:
        struct.pack_into("<Q" if is64 else "<I", data, p, w)
        p += word
    for b in buckets:
        struct.pack_into("<I", data, p, b)
        p += 4
    for c in chain:
        struct.pack_into("<I", data, p, c)
        p += 4
    total = sum(1 for i in range(nsyms) if sym_defined(i) and names[i])
    print(f"    gnu.hash rebuilt (nbuckets={len(buckets)}); all {total} defined named symbols resolve")
    assert len(data) == len(raw)
    return bytes(data)


# ---------------------------------------------------------------- AAR repack

def repack(src_path, dst_path, drop_prefixes, transform):
    raw = open(src_path, "rb").read()
    print(f"{src_path}: {len(raw)} B sha256 {sha256(raw)}")
    zin = zipfile.ZipFile(io.BytesIO(raw))
    buf = io.BytesIO()
    zout = zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED)
    for item in zin.infolist():
        name = item.filename
        if any(name.startswith(p) for p in drop_prefixes):
            print(f"  drop {name} ({item.file_size} B)")
            continue
        data = zin.read(name)
        name, data = transform(name, data)
        zout.writestr(name, data)
    zout.close()
    zin.close()
    out = buf.getvalue()
    open(dst_path, "wb").write(out)
    print(f"-> {dst_path}: {len(out)} B sha256 {sha256(out)}")


def main():
    pf, outdir = sys.argv[1], sys.argv[2]

    def tor_transform(name, data):
        return name, data

    repack(f"{pf}/tor-android-0.4.9.18.1.aar", f"{outdir}/tor-android.aar",
           ["jni/x86_64/", "res/raw/geoip6"], tor_transform)

    def ipt_transform(name, data):
        if name == "classes.jar":
            return name, shade_jar(data)
        if name.endswith("/libgojni.so"):
            print(f"  shade {name}")
            return name.replace("libgojni.so", "libtgjni.so"), shade_so(data)
        return name, data

    repack(f"{pf}/IPtProxy-5.9.0.aar", f"{outdir}/iptproxy.aar",
           ["jni/x86_64/"], ipt_transform)


if __name__ == "__main__":
    main()
