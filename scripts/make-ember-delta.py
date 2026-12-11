#!/usr/bin/env python3
"""EMBERDELTA publisher/verifier (build 2184, M-1).

The in-app delta format is defined by
app/lib/xray/delta_update.dart; this tool is its
byte-compatible twin for the release pipeline.

Why v2: the 2183 v1 format (same-offset 4 KiB chunk
replacements) measured on the real 2182 -> 2183 APKs
produced a 248,054,185-byte delta for a 248,054,121-byte
APK — larger than the whole download, because zip entry
offsets shift between builds and every block differs.
287 of 298 zip entries are byte-identical between those
builds, just at shifted offsets, so v2 chunks can COPY a
segment from anywhere in the base:

  magic   8 bytes  "EMBERDL2"
  total   u64 BE   the patched APK's byte length
  sha256  32 bytes the patched APK's SHA-256
  count   u32 BE   number of chunks
  per chunk: kind u8 (0 literal, 1 copy),
             offset u64 BE, length u32 BE,
             literal: [length] bytes
             copy:    baseOffset u64 BE

Chunks are in strictly increasing offset order, never
overlap, and stay inside [total]; copy sources stay
inside the base. The app's applyEmberDelta accepts v1
and v2; a wrong base or tampered delta fails the
trailing SHA-256 and the updater falls back to the full
download. The declared patched size is bounded before
allocation (expected size when known, else a 512 MiB
ceiling — adversarial M-a, mirroring the app).

The builder is zip-aware (an APK is a zip): unchanged
entries become one copy chunk each wherever they moved,
changed/new entries and the signing block + central
directory are literal. Non-zip inputs fall back to
same-offset 4 KiB copy/literal runs. Measured on the
real 2182 -> 2183 pair the v2 delta is ~21 MB (~8.5%
of the APK); CI re-measures and self-verifies
(build + apply + SHA-256 compare) on every release, so
a format drift fails the build instead of shipping an
inert asset.

Usage:
  make-ember-delta.py build <base.apk> <target.apk> <out.delta>
  make-ember-delta.py apply <base.apk> <in.delta> <out.apk>
"""

import hashlib
import struct
import sys

MAGIC_V1 = b"EMBERDL1"
MAGIC_V2 = b"EMBERDL2"
BLOCK = 4096
HEADER = 8 + 8 + 32 + 4
LITERAL, COPY = 0, 1
# Build 2184 (adversarial M-a): hard ceiling on a delta's
# declared patched size, checked BEFORE allocation —
# the twin of emberDeltaMaxPatchedBytes /
# emberUpdateApkMaxBytes (512 MiB) in the app. A header
# claiming more is a clean ValueError, never a
# multi-GB bytearray attempt.
MAX_PATCHED_BYTES = 512 * 1024 * 1024


def _zip_entries(data):
    """[(name, record_start, core_end)] for sequential local
    records, or None when data is not a plain zip stream
    (data descriptors, zip64, truncation). core_end is the
    end of the compressed data; alignment padding after it
    belongs to the following gap."""
    entries = []
    i = 0
    while data[i : i + 4] == b"PK\x03\x04":
        if i + 30 > len(data):
            return None
        flag = struct.unpack("<H", data[i + 6 : i + 8])[0]
        comp_size = struct.unpack("<I", data[i + 18 : i + 22])[0]
        name_len, extra_len = struct.unpack("<HH", data[i + 26 : i + 30])
        if flag & 0x08 or comp_size == 0xFFFFFFFF:
            return None  # data descriptor / zip64: sizes not inline
        data_start = i + 30 + name_len + extra_len
        core_end = data_start + comp_size
        if core_end > len(data):
            return None
        name = data[i + 30 : i + 30 + name_len]
        entries.append((name, i, core_end))
        i = core_end
        # Skip zipalign padding up to the next local record.
        nxt = data.find(b"PK\x03\x04", i)
        if nxt == -1:
            break
        # Padding is zeroes; anything else means the tail
        # (signing block / central directory) has begun.
        if any(data[i:nxt]):
            break
        i = nxt
    return entries or None


def _segments(base, target):
    """[(kind, target_off, length, base_off_or_None)] covering
    the whole target, in order."""
    base_entries = _zip_entries(base)
    target_entries = _zip_entries(target)
    segs = []

    def literal(start, end):
        if end > start:
            segs.append((LITERAL, start, end - start, None))

    if base_entries and target_entries:
        by_name = {}
        for name, start, end in base_entries:
            by_name.setdefault(name, []).append((start, end))
        pos = 0
        for name, start, end in target_entries:
            literal(pos, start)  # alignment padding gap
            match = None
            for cand in by_name.get(name, []):
                if base[cand[0] : cand[1]] == target[start:end]:
                    match = cand
                    break
            if match:
                segs.append((COPY, start, end - start, match[0]))
            else:
                literal(start, end)
            pos = end
        literal(pos, len(target))  # signing block + CD + EOCD
    else:
        i = 0
        while i < len(target):
            end = min(i + BLOCK, len(target))
            if base[i:end] == target[i:end] and end <= len(base):
                segs.append((COPY, i, end - i, i))
            else:
                literal(i, end)
            i = end
    # Merge adjacent literals and contiguous copies.
    merged = []
    for seg in segs:
        if merged:
            pk, po, pl, pb = merged[-1]
            if (
                seg[0] == pk == LITERAL
                and po + pl == seg[1]
            ) or (
                seg[0] == pk == COPY
                and po + pl == seg[1]
                and pb + pl == seg[3]
            ):
                merged[-1] = (pk, po, pl + seg[2], pb)
                continue
        merged.append(seg)
    return merged


def build(base: bytes, target: bytes) -> bytes:
    segs = _segments(base, target)
    out = bytearray()
    out += MAGIC_V2
    out += struct.pack(">Q", len(target))
    out += hashlib.sha256(target).digest()
    out += struct.pack(">I", len(segs))
    for kind, offset, length, base_off in segs:
        out += struct.pack(">BQI", kind, offset, length)
        if kind == COPY:
            out += struct.pack(">Q", base_off)
        else:
            out += target[offset : offset + length]
    return bytes(out)


def apply(base: bytes, delta: bytes, expected_size=None) -> bytes:
    if len(delta) < HEADER or delta[:8] not in (MAGIC_V1, MAGIC_V2):
        raise ValueError("not an EMBERDELTA file")
    version = 1 if delta[:8] == MAGIC_V1 else 2
    total = struct.unpack(">Q", delta[8:16])[0]
    # M-a: bound the declared size before allocating.
    # When the caller knows the target size it must match
    # exactly; the 512 MiB ceiling applies regardless.
    if total <= 0 or total > MAX_PATCHED_BYTES:
        raise ValueError(
            f"declared patched size {total} outside "
            f"1..{MAX_PATCHED_BYTES} bytes"
        )
    if expected_size is not None and expected_size > 0 \
            and total != expected_size:
        raise ValueError(
            f"declared patched size {total} != "
            f"expected {expected_size}"
        )
    expected = delta[16:48]
    count = struct.unpack(">I", delta[48:52])[0]
    patched = bytearray(total)
    keep = min(total, len(base))
    patched[:keep] = base[:keep]
    pos = HEADER
    prev_end = -1
    for c in range(count):
        if version == 1:
            if pos + 12 > len(delta):
                raise ValueError("truncated chunk header")
            kind = LITERAL
            offset, length = struct.unpack(">QI", delta[pos : pos + 12])
            pos += 12
        else:
            if pos + 13 > len(delta):
                raise ValueError("truncated chunk header")
            kind = delta[pos]
            offset, length = struct.unpack(">QI", delta[pos + 1 : pos + 13])
            pos += 13
            if kind not in (LITERAL, COPY):
                raise ValueError("unknown chunk kind")
        if offset > total or length > total - offset:
            raise ValueError("chunk out of range")
        if c > 0 and offset <= prev_end:
            raise ValueError("chunks overlap or out of order")
        prev_end = offset + length - 1
        if kind == COPY:
            if pos + 8 > len(delta):
                raise ValueError("truncated copy source")
            base_off = struct.unpack(">Q", delta[pos : pos + 8])[0]
            pos += 8
            if base_off > len(base) or length > len(base) - base_off:
                raise ValueError("copy source out of range")
            patched[offset : offset + length] = base[
                base_off : base_off + length
            ]
        else:
            if pos + length > len(delta):
                raise ValueError("truncated chunk body")
            patched[offset : offset + length] = delta[pos : pos + length]
            pos += length
    if pos != len(delta):
        raise ValueError("trailing bytes after last chunk")
    if hashlib.sha256(patched).digest() != expected:
        raise ValueError("patched SHA-256 does not match the delta")
    return bytes(patched)


def main(argv):
    if len(argv) != 5 or argv[1] not in ("build", "apply"):
        print(__doc__, file=sys.stderr)
        return 2
    mode, first, second, out_path = argv[1], argv[2], argv[3], argv[4]
    with open(first, "rb") as f:
        base = f.read()
    with open(second, "rb") as f:
        other = f.read()
    try:
        result = build(base, other) if mode == "build" else apply(base, other)
    except ValueError as e:
        print(f"make-ember-delta: {e}", file=sys.stderr)
        return 1
    with open(out_path, "wb") as f:
        f.write(result)
    print(
        f"{out_path}: {len(result)} bytes "
        f"sha256={hashlib.sha256(result).hexdigest()}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
