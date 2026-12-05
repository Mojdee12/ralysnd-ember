'use strict';
/* BUILD 2050 FIX ROUND 3 — the VALIDATING FAKE-KOFFI.
 *
 * A dependency-injection stand-in for koffi 3.3.8 that lets the
 * win32 FFI paths of the host modules (job-object,
 * protected-store, reap, lantern-manager, tun-manager) execute
 * on a non-Windows host while emulating the REAL library's
 * documented/observed semantics — the semantics the defective
 * code violated:
 *
 *   - koffi.encode(ptr, [offset], type, value, [len]) takes
 *     3–5 arguments, destination FIRST. Any other arity throws
 *     the real TypeError ("Expected 3 to 5 arguments, got N" —
 *     ffi.cc EncodeValue, reproduced verbatim from the
 *     installed koffi 3.3.8 and from a live call).
 *   - An out value comes back into JS ONLY when the parameter
 *     was declared _Out_/_Inout_ (or koffi.out()/inout()).
 *     Without the qualifier the native side writes into a
 *     koffi-owned transient cell and the value is DISCARDED —
 *     the caller's [x] array keeps its initial value (proven
 *     against the installed koffi + libc strtol/time/modf).
 *   - koffi.alloc(type, length) takes a NUMERIC element count
 *     and returns a BigInt pointer (never a Buffer, never an
 *     encoded value). A non-number length throws the real
 *     TypeError shape.
 *   - koffi bool is C99 bool: 1 byte. Windows BOOL/LPBOOL is a
 *     4-byte int. The fake sizes every reference cell from the
 *     DECLARED pointee type, and the native emulations write
 *     with the TRUE Windows widths — a 4-byte BOOL write
 *     through a 1-byte `bool *` cell is recorded as a heap
 *     overflow FAULT, a write through a NULL pointer as a
 *     NULL-deref FAULT, a SetNamedSecurityInfoW that would pin
 *     a NULL DACL as a security FAULT, LocalFree of an interior
 *     or already-freed pointer as a FAULT.
 *   - Buffer arguments are transient pointers: native writes
 *     land directly in the buffer (the sound idiom reap and
 *     tun-manager rely on), no copy-back involved.
 *   - (FIX ROUND 3b) The NAMED-type registry is process-global:
 *     struct(name, …) throws "Duplicate type name '<name>'" on
 *     a second registration (ffi.cc, verified live), and
 *     type(name) is the lookup that returns the already-
 *     registered type. Anonymous structs and lib.func()
 *     signature prototypes never register a name (verified
 *     live: redefining the same func signature does not throw).
 *
 * The native side emulates the Win32 APIs the host modules
 * call, with plausible handles/descriptors in a fake address
 * space. Every load/func/struct/encode/alloc call and every
 * native invocation is recorded; faults accumulate in
 * fake.faults and live LocalAlloc-style blocks in fake.leaks().
 * A correct product run leaves faults empty and leaks empty.
 */

const PRIM = {
  void: 0, bool: 1, char: 1, char16: 2, char32: 4,
  int8: 1, uint8: 1, int16: 2, uint16: 2, int32: 4, uint32: 4,
  int: 4, long: 4, uint: 4, int64: 8, uint64: 8,
  size_t: 8, uintptr: 8, float32: 4, float64: 8,
};
const TRUE_EXT_SIZE = 144;      // sizeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION), x64
const TRUE_PE32_SIZE = 568;     // sizeof(PROCESSENTRY32W), x64
const PRINCIPAL_SID = 'S-1-5-21-2050-4242-1001';

function typeKindOf(value) {
  if (value === null) return 'Null';
  if (Array.isArray(value)) return 'Array';
  const t = typeof value;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function createFakeKoffi() {
  const calls = [];        // {kind:'load'|'func'|'struct'|'encode'|'alloc'|'api', ...}
  const faults = [];
  const notes = [];
  const structs = new Map();   // name -> {name, fields:[{name,type,size,align,offset}], size, align}
  const protos = new Map();    // funcName -> parsed prototype
  const mem = new Map();       // addr(BigInt) -> entry {buf, kind, freed, ...}
  const bufferAddrs = new Map(); // Buffer -> addr
  let nextAddr = 0x200000n;

  const state = {
    principalSid: PRINCIPAL_SID,
    ownerSid: PRINCIPAL_SID,        // owner the fake FS reports for the Lantern dir
    dirExists: true,
    pipePid: 4242,
    pipeImage: 'C:\\ember\\lanternd.exe',
    protectedPaths: new Set(),
    snapshot: [
      { pid: 111, image: 'C:\\ember\\xray.exe' },
      { pid: 222, image: 'C:\\other\\thing.exe' },
    ],
    setInfoJob: [],                 // recorded SetInformationJobObject payloads
    terminated: [],                 // pids passed to TerminateProcess
    setNamed: [],                   // recorded SetNamedSecurityInfoW payloads
    queryImage: [],                 // recorded QueryFullProcessImageNameW drives {offered, imageLength, bufBytes}
    pipeHandles: [],                // TIER-(B) FIX 5 §H: BigInt addrs returned by CreateFileW (the pipe handle's provenance chain)
    closedHandles: [],              // TIER-(B) FIX 5 §H: ptr values passed to CloseHandle, in order
    pipePidHandle: null,            // TIER-(B) FIX 5 §H: the handle value GetNamedPipeServerProcessId consumed
    tokenInfo: null,                // last GetTokenInformation shape {required, sidOffset}
    lastError: 0,
  };

  /* ---------------- type machinery ---------------- */
  function alignUp(n, a) { return a <= 1 ? n : Math.ceil(n / a) * a; }

  function sizeAlignOf(spec) {
    if (spec && spec.__fakeArray) {
      const inner = sizeAlignOf(spec.__fakeArray.type);
      return { size: inner.size * spec.__fakeArray.count, align: inner.align };
    }
    if (spec && spec.__fakeStruct) {
      const def = structs.get(spec.__fakeStruct);
      if (!def) throw new Error('fake-koffi: unknown struct ' + spec.__fakeStruct);
      return { size: def.size, align: def.align };
    }
    if (typeof spec === 'string') {
      const s = spec.replace(/\s+/g, ' ').trim().replace(/^const /, '');
      if (s.endsWith('*')) return { size: 8, align: 8 };
      if (structs.has(s)) { const d = structs.get(s); return { size: d.size, align: d.align }; }
      if (s in PRIM) return { size: PRIM[s], align: Math.max(1, PRIM[s]) };
      throw new Error('fake-koffi: unknown type ' + spec);
    }
    throw new Error('fake-koffi: bad type spec ' + String(spec));
  }

  function struct(name, fields) {
    /* FIX ROUND 3b: koffi's type registry is PROCESS-GLOBAL and
     * a second registration of the same name throws — verified
     * against the installed koffi 3.3.8 (ffi.cc InsertOrGet:
     * "Duplicate type name '%1'", reproduced live for both
     * koffi.struct and koffi.proto). The fake models it so a
     * per-instance load() that re-registers NAMED types fails
     * here exactly as it failed on the runner (CI run 5:
     * foundation §D's win32 probe — "Duplicate type name
     * 'JOBOBJECT_BASIC_LIMIT_INFORMATION'"). */
    if (name && structs.has(name)) {
      throw new Error("Duplicate type name '" + name + "'");
    }
    let offset = 0, maxAlign = 1;
    const out = [];
    for (const [fname, fspec] of Object.entries(fields)) {
      const sa = sizeAlignOf(fspec);
      offset = alignUp(offset, sa.align);
      out.push({ name: fname, type: fspec, size: sa.size, align: sa.align, offset });
      offset += sa.size;
      maxAlign = Math.max(maxAlign, sa.align);
    }
    const def = { name, fields: out, size: alignUp(offset, maxAlign), align: maxAlign };
    structs.set(name, def);
    calls.push({ kind: 'struct', name, size: def.size });
    return { __fakeStruct: name };
  }

  function array(type, count) { return { __fakeArray: { type, count } }; }

  /* koffi.type(name) — the registry LOOKUP idiom koffi 3.3.8
   * provides (verified live: returns the identical type object
   * a previous struct() registered; throws "Unknown or invalid
   * type name '<name>'" when nothing is registered under it).
   * The product fix (host/koffi-types.js namedStruct) registers
   * once and reuses through this lookup. */
  function type(name) {
    if (typeof name === 'string' && structs.has(name)) return { __fakeStruct: name };
    throw new Error("Unknown or invalid type name '" + String(name) + "'");
  }

  function sizeof(spec) { return sizeAlignOf(spec).size; }

  /* ---------------- fake memory ---------------- */
  function memAlloc(size, kind, extra) {
    const addr = nextAddr;
    nextAddr += 0x1000n;
    mem.set(addr, Object.assign({ buf: Buffer.alloc(Math.max(size, 1)), kind, freed: false }, extra || {}));
    return addr;
  }
  function addrOfBuffer(buf) {
    if (!bufferAddrs.has(buf)) {
      const addr = nextAddr;
      nextAddr += 0x1000n;
      bufferAddrs.set(buf, addr);
      mem.set(addr, { buf, kind: 'buffer', freed: false });
    }
    return bufferAddrs.get(buf);
  }
  function entryOf(ptr) {
    if (Buffer.isBuffer(ptr)) return { buf: ptr, kind: 'buffer', freed: false };
    if (typeof ptr === 'bigint') return mem.get(ptr) || null;
    return null;
  }
  function leaks() {
    const out = [];
    for (const [addr, e] of mem) {
      if (e.kind === 'local' && !e.freed) out.push('0x' + addr.toString(16) + ' (' + e.label + ')');
    }
    return out;
  }

  /* ---------------- scalar encode/decode in a cell ---------------- */
  function pointeeInfo(param) {
    // param: {base, stars, rawType}
    if (param.stars === 0) return null;
    if (param.stars >= 2) {
      const inner = param.base + ' ' + '*'.repeat(param.stars - 1);
      // char ** / char16 ** out-params copy back as JS strings
      // in real koffi (verified against libc strtol's endptr).
      if (param.base === 'char16') return { raw: inner.trim(), size: 8, kind: 'string16' };
      if (param.base === 'char') return { raw: inner.trim(), size: 8, kind: 'string8' };
      return { raw: inner.trim(), size: 8, kind: 'pointer' };
    }
    const b = param.base;
    if (b === 'char16') return { raw: 'char16 *', size: 8, kind: 'string16' };
    if (b === 'char') return { raw: 'char *', size: 8, kind: 'string8' };
    if (structs.has(b)) return { raw: b, size: structs.get(b).size, kind: 'struct', structName: b };
    if (b in PRIM) return { raw: b, size: PRIM[b], kind: 'prim' };
    return { raw: b + ' *', size: 8, kind: 'pointer' }; // opaque pointer pointee
  }

  function writePrim(buf, off, base, value) {
    switch (base) {
      case 'bool': buf[off] = value ? 1 : 0; break;
      case 'uint8': case 'char': buf.writeUInt8(value & 0xff, off); break;
      case 'int8': buf.writeInt8(value, off); break;
      case 'uint16': case 'char16': buf.writeUInt16LE(value & 0xffff, off); break;
      case 'int16': buf.writeInt16LE(value, off); break;
      case 'uint32': case 'uint': buf.writeUInt32LE(value >>> 0, off); break;
      case 'int32': case 'int': case 'long': buf.writeInt32LE(value | 0, off); break;
      case 'uint64': case 'size_t': case 'uintptr': buf.writeBigUInt64LE(BigInt(value || 0), off); break;
      case 'int64': buf.writeBigInt64LE(BigInt(value || 0), off); break;
      default: throw new Error('fake-koffi: cannot write prim ' + base);
    }
  }
  function readPrim(buf, off, base) {
    switch (base) {
      case 'bool': return buf[off] !== 0;
      case 'uint8': case 'char': return buf.readUInt8(off);
      case 'int8': return buf.readInt8(off);
      case 'uint16': case 'char16': return buf.readUInt16LE(off);
      case 'int16': return buf.readInt16LE(off);
      case 'uint32': case 'uint': return buf.readUInt32LE(off);
      case 'int32': case 'int': case 'long': return buf.readInt32LE(off);
      case 'uint64': case 'size_t': case 'uintptr': return buf.readBigUInt64LE(off);
      case 'int64': return buf.readBigInt64LE(off);
      default: throw new Error('fake-koffi: cannot read prim ' + base);
    }
  }

  function encodeValueInto(buf, off, spec, value) {
    if (spec && spec.__fakeStruct) {
      const def = structs.get(spec.__fakeStruct);
      for (const f of def.fields) {
        if (value && value[f.name] !== undefined) encodeValueInto(buf, off + f.offset, f.type, value[f.name]);
      }
      return;
    }
    if (spec && spec.__fakeArray) {
      if (typeof value === 'string' && spec.__fakeArray.type === 'char16') {
        buf.write(value, off, spec.__fakeArray.count * 2, 'utf16le');
      }
      return;
    }
    if (typeof spec === 'string') {
      const s = spec.replace(/\s+/g, ' ').trim().replace(/^const /, '');
      if (s.endsWith('*')) { buf.writeBigUInt64LE(value ? BigInt(value) : 0n, off); return; }
      writePrim(buf, off, s, value);
      return;
    }
    throw new Error('fake-koffi: encode of unsupported spec');
  }
  function decodeValueFrom(buf, off, spec) {
    if (spec && spec.__fakeStruct) {
      const def = structs.get(spec.__fakeStruct);
      const obj = {};
      for (const f of def.fields) obj[f.name] = decodeValueFrom(buf, off + f.offset, f.type);
      return obj;
    }
    if (spec && spec.__fakeArray) {
      if (spec.__fakeArray.type === 'char16') {
        const slice = buf.subarray(off, off + spec.__fakeArray.count * 2);
        let end = 0;
        while (end + 2 <= slice.length && slice.readUInt16LE(end) !== 0) end += 2;
        return slice.subarray(0, end).toString('utf16le');
      }
      return undefined;
    }
    if (typeof spec === 'string') {
      const s = spec.replace(/\s+/g, ' ').trim().replace(/^const /, '');
      if (s.endsWith('*')) return buf.readBigUInt64LE(off);
      return readPrim(buf, off, s);
    }
    throw new Error('fake-koffi: decode of unsupported spec');
  }
  function decodeString(ptr, wide) {
    const e = entryOf(ptr);
    if (!e) throw new Error('fake-koffi: decode string of unknown pointer');
    if (e.str !== undefined) return e.str;
    const enc = wide ? 'utf16le' : 'utf8';
    const unit = wide ? 2 : 1;
    let end = 0;
    while (end + unit <= e.buf.length && e.buf.readUIntLE(end, unit) !== 0) end += unit;
    return e.buf.subarray(0, end).toString(enc);
  }

  /* ---------------- koffi.encode / decode / alloc / address ---------------- */
  function encode(...args) {
    calls.push({ kind: 'encode', argc: args.length });
    const hasOffset = args.length >= 2 && typeof args[1] === 'number';
    if (args.length < 3 + (hasOffset ? 1 : 0) || args.length > 5) {
      // ffi.cc EncodeValue, verbatim message shape.
      throw new TypeError('Expected ' + (3 + (hasOffset ? 1 : 0)) + ' to 5 arguments, got ' + args.length);
    }
    const ptr = args[0];
    const type = hasOffset ? args[2] : args[1];
    const value = hasOffset ? args[3] : args[2];
    const offset = hasOffset ? args[1] : 0;
    const e = entryOf(ptr);
    if (!e) throw new Error('fake-koffi: encode into unknown pointer');
    if (e.freed) faults.push('encode into freed memory');
    encodeValueInto(e.buf, offset, type, value);
  }
  function decode(...args) {
    let ptr, type, offset = 0;
    if (typeof args[1] === 'number') { ptr = args[0]; offset = args[1]; type = args[2]; }
    else { ptr = args[0]; type = args[1]; }
    if (type === 'str16' || type === 'str32') return decodeString(ptr, true);
    if (type === 'str') return decodeString(ptr, false);
    const e = entryOf(ptr);
    if (!e) throw new Error('fake-koffi: decode of unknown pointer');
    return decodeValueFrom(e.buf, offset, type);
  }
  function alloc(type, length) {
    calls.push({ kind: 'alloc', argc: arguments.length });
    if (length !== undefined && typeof length !== 'number') {
      // ffi.cc AllocValue, verbatim message shape.
      throw new TypeError('Unexpected ' + typeKindOf(length) + ' value for length, expected number');
    }
    const size = sizeAlignOf(type).size * (length === undefined ? 1 : length);
    return memAlloc(size, 'alloc', { label: 'koffi.alloc' });
  }
  function address(ptr) {
    if (Buffer.isBuffer(ptr)) return addrOfBuffer(ptr);
    if (typeof ptr === 'bigint') return ptr;
    if (ptr === null || ptr === undefined) return 0n;
    throw new Error('fake-koffi: address of unsupported value');
  }
  function as(value) { return value; }
  function free(ptr) {
    const e = typeof ptr === 'bigint' ? mem.get(ptr) : null;
    if (e) e.freed = true;
  }

  /* ---------------- prototype parsing ---------------- */
  function parseProto(sig) {
    const m = /^(.+?)\s+(?:__\w+\s+)?([A-Za-z_]\w*)\s*\(([\s\S]*)\)\s*$/.exec(sig.trim());
    if (!m) throw new Error('fake-koffi: cannot parse prototype: ' + sig);
    const name = m[2];
    const paramsRaw = m[3].trim();
    const params = [];
    if (paramsRaw && paramsRaw !== 'void') {
      for (const part of paramsRaw.split(',')) {
        let p = part.trim();
        let dir = 'in';
        if (/_Out_/.test(p)) dir = 'out';
        else if (/_Inout_/.test(p)) dir = 'inout';
        p = p.replace(/_Out_|_Inout_|_In_|_In_opt_|_Out_opt_/g, ' ').replace(/\bconst\b/g, ' ').replace(/\s+/g, ' ').trim();
        // The star may attach to the type ('void * x'), to the
        // name ('uint16 *pControl') or stand alone — count all
        // stars across tokens, then the last bare token (when
        // more than one remains) is the parameter name.
        const tokens = p.split(' ').filter(Boolean);
        const stars = tokens.reduce((n, t) => n + (t.match(/\*/g) || []).length, 0);
        const bare = tokens.map((t) => t.replace(/\*/g, '')).filter(Boolean);
        const pname = bare.length > 1 ? bare[bare.length - 1] : '';
        const base = (bare.length > 1 ? bare.slice(0, -1) : bare).join(' ');
        const typeStr = base + (stars ? ' ' + '*'.repeat(stars) : '');
        const param = { name: pname, rawType: typeStr, base, stars, dir };
        param.pointee = pointeeInfo(param);
        params.push(param);
      }
    }
    const proto = { name, ret: m[1].trim(), params, raw: sig };
    protos.set(name, proto);
    return proto;
  }

  /* ---------------- argument marshalling ---------------- */
  function marshal(proto, args) {
    if (args.length !== proto.params.length) {
      throw new TypeError('fake-koffi: ' + proto.name + ' expects ' + proto.params.length + ' arguments, got ' + args.length);
    }
    return proto.params.map((param, i) => {
      const value = args[i];
      const base = { param, value, isNull: value === null || value === undefined, copyBack: null };
      if (base.isNull) return Object.assign(base, { kind: 'null' });
      if (Array.isArray(value)) {
        const pt = param.pointee || { size: 8, kind: 'pointer', raw: 'void *' };
        // Slack beyond the declared size: a native write wider
        // than the declared pointee (the LPBOOL-through-bool*
        // overflow) must be RECORDED as a fault, not throw in
        // the harness — on Windows it corrupts heap silently.
        const cell = Buffer.alloc(Math.max(pt.size, 1) + 16);
        if (param.dir !== 'out' && value[0] !== null && value[0] !== undefined) {
          writeCell(cell, pt, value[0]);
        }
        const m = Object.assign(base, { kind: 'cell', cell, pointee: pt });
        if (param.dir === 'out' || param.dir === 'inout') {
          m.copyBack = () => { value[0] = readCell(cell, pt); };
        }
        return m;
      }
      if (Buffer.isBuffer(value)) return Object.assign(base, { kind: 'buffer', buf: value });
      if (typeof value === 'bigint') return Object.assign(base, { kind: 'mem', addr: value });
      return Object.assign(base, { kind: 'scalar' });
    });
  }
  function writeCell(cell, pt, v) {
    if (pt.kind === 'pointer' || pt.kind === 'string16' || pt.kind === 'string8') {
      if (typeof v === 'string') {
        const addr = memAlloc((v.length + 1) * 2, 'local', { label: 'string', str: v });
        const e = mem.get(addr);
        e.buf.write(v, 0, 'utf16le');
        cell.writeBigUInt64LE(addr, 0);
      } else {
        cell.writeBigUInt64LE(v ? BigInt(v) : 0n, 0);
      }
      return;
    }
    if (pt.kind === 'struct') { encodeValueInto(cell, 0, { __fakeStruct: pt.structName }, v); return; }
    writePrim(cell, 0, pt.raw, v);
  }
  function readCell(cell, pt) {
    if (pt.kind === 'pointer') return cell.readBigUInt64LE(0);
    if (pt.kind === 'string16' || pt.kind === 'string8') {
      const addr = cell.readBigUInt64LE(0);
      if (!addr) return null;
      const e = mem.get(addr);
      return e && e.str !== undefined ? e.str : addr;
    }
    if (pt.kind === 'struct') return decodeValueFrom(cell, 0, { __fakeStruct: pt.structName });
    return readPrim(cell, 0, pt.raw);
  }

  /* Resolve a marshalled pointer argument to {buf, entry} or null (NULL). */
  function memOf(m) {
    if (!m || m.kind === 'null') return null;
    if (m.kind === 'cell') return { buf: m.cell, entry: null, cell: m };
    if (m.kind === 'buffer') return { buf: m.buf, entry: null };
    if (m.kind === 'mem') {
      const e = mem.get(m.addr);
      if (!e) { faults.push('pointer 0x' + m.addr.toString(16) + ' does not designate any live allocation'); return null; }
      if (e.freed) faults.push('use of freed pointer 0x' + m.addr.toString(16));
      return { buf: e.buf, entry: e, addr: m.addr };
    }
    if (m.kind === 'scalar') {
      if (typeof m.value === 'bigint') {
        const e = mem.get(m.value);
        return e ? { buf: e.buf, entry: e, addr: m.value } : null;
      }
      return null;
    }
    return null;
  }
  function ptrValueOf(m) {
    if (!m || m.kind === 'null') return 0n;
    if (m.kind === 'mem') return m.addr;
    if (m.kind === 'buffer') return addrOfBuffer(m.buf);
    if (m.kind === 'scalar' && typeof m.value === 'bigint') return m.value;
    if (m.kind === 'cell') return m.cell.readBigUInt64LE(0);
    return 0n;
  }
  /* Native writes, with the TRUE Windows widths. */
  function writeThrough(m, width, write, what, fnName) {
    const target = memOf(m);
    if (!target) { faults.push(fnName + ': write through NULL pointer (' + what + ')'); return false; }
    if (m.kind === 'cell' && m.pointee && m.pointee.size < width) {
      faults.push(fnName + ': ' + width + '-byte write (' + what + ') through a ' + m.pointee.size +
        '-byte cell declared `' + m.param.rawType + '` — heap overflow (koffi bool is 1 byte; Windows BOOL is 4)');
    }
    write(target.buf);
    return true;
  }
  const writePtr = (m, addr, fn) => writeThrough(m, 8, (b) => b.writeBigUInt64LE(addr, 0), 'pointer', fn);
  const writeBOOL = (m, v, fn) => writeThrough(m, 4, (b) => b.writeUInt32LE(v ? 1 : 0, 0), 'BOOL', fn);
  const writeU32 = (m, v, fn) => writeThrough(m, 4, (b) => b.writeUInt32LE(v >>> 0, 0), 'DWORD', fn);
  const writeU16 = (m, v, fn) => writeThrough(m, 2, (b) => b.writeUInt16LE(v & 0xffff, 0), 'WORD', fn);

  function makeSd(ownerSidStr, control) {
    const addr = memAlloc(256, 'local', { label: 'security descriptor' });
    const e = mem.get(addr);
    e.sd = { ownerSidStr, control: control === undefined ? 0x0004 : control };
    e.daclAddr = addr + 64n;
    e.ownerAddr = addr + 128n;
    mem.set(e.daclAddr, { buf: e.buf.subarray(64, 128), kind: 'interior', freed: false });
    mem.set(e.ownerAddr, { buf: e.buf.subarray(128, 192), kind: 'sid', freed: false, sidStr: ownerSidStr });
    return addr;
  }
  function sidStrOf(ptr) {
    const e = typeof ptr === 'bigint' ? mem.get(ptr) : null;
    if (e && e.sidStr) return e.sidStr;
    if (e && e.sd) return e.sd.ownerSidStr;
    return null;
  }

  /* ---------------- native API emulations ---------------- */
  const natives = {
    /* kernel32 */
    CreateJobObjectW() { return memAlloc(8, 'handle', { label: 'job object' }); },
    SetInformationJobObject(api, a) {
      const info = memOf(a[2]);
      const cb = a[3].value;
      let flags = 0;
      if (info) flags = info.buf.readUInt32LE(16); // BASIC.LimitFlags offset in EXT
      state.setInfoJob.push({ cls: a[1].value, cb, limitFlags: flags });
      if (!info) { faults.push('SetInformationJobObject: NULL info buffer'); return false; }
      return cb === TRUE_EXT_SIZE;
    },
    OpenProcess(api, a) {
      return memAlloc(8, 'handle', { label: 'process', pid: a[2].value });
    },
    AssignProcessToJobObject(api, a) {
      const job = memOf(a[0]), proc = memOf(a[1]);
      return !!(job && proc && !job.entry?.freed && !proc.entry?.freed);
    },
    CloseHandle(api, a) {
      const p = ptrValueOf(a[0]);
      state.closedHandles.push(p);
      const e = mem.get(p);
      if (e) e.freed = true;
      return true;
    },
    LocalFree(api, a) {
      const p = ptrValueOf(a[0]);
      if (!p) return 0n;
      const e = mem.get(p);
      if (!e || e.kind !== 'local' || e.freed) {
        faults.push('LocalFree of ' + (!e ? 'an unknown pointer' : e.kind === 'local' ? 'an already-freed block' : 'an interior/non-LocalAlloc pointer 0x' + p.toString(16)));
        return 0n;
      }
      e.freed = true;
      return 0n;
    },
    GetLastError() { return state.lastError; },
    GetCurrentProcess() { return -1n; },
    CreateToolhelp32Snapshot() { return memAlloc(8, 'handle', { label: 'snapshot', cursor: 0 }); },
    Process32FirstW(api, a) { return fillEntry(a, true); },
    Process32NextW(api, a) { return fillEntry(a, false); },
    QueryFullProcessImageNameW(api, a) {
      /* FIX ROUND 1 / TIER-(B) FIX 4 — REAL _Inout_ semantics.
       * lpdwSize is _Inout_ in CHARACTERS: on entry it carries
       * the buffer's capacity in UTF-16 code units; on success
       * it returns the characters copied; when the image does
       * not fit, the call FAILS with ERROR_INSUFFICIENT_BUFFER
       * (122), copies nothing, and writes the REQUIRED size
       * back. The old emulation ignored the in-value entirely
       * and always "succeeded" — it could not express the
       * byte/character-confusion defect (offering the BYTE
       * count as the CHARACTER count), under which the real
       * API would happily write up to twice the caller's
       * buffer natively: heap corruption, the STATUS_
       * BREAKPOINT class. That shape is now a recorded FAULT. */
      const h = memOf(a[0]);
      const pid = h && h.entry ? h.entry.pid : null;
      const snap = state.snapshot.find((s) => s.pid === pid);
      const image = snap ? snap.image : state.pipeImage;
      const bufT = memOf(a[2]);
      if (!bufT) return false;
      const sizeCell = memOf(a[3]);
      const offered = sizeCell ? sizeCell.buf.readUInt32LE(0) : 0;
      state.queryImage.push({ offered, imageLength: image.length, bufBytes: bufT.buf.length });
      if (image.length > offered) {
        state.lastError = 122; // ERROR_INSUFFICIENT_BUFFER
        writeU32(a[3], image.length, 'QueryFullProcessImageNameW');
        return false;
      }
      if (image.length * 2 > bufT.buf.length) {
        faults.push('QueryFullProcessImageNameW: the image needs ' + image.length * 2 +
          ' bytes but the caller buffer is ' + bufT.buf.length + ' bytes while lpdwSize offered ' +
          offered + ' characters — a byte/character confusion in the _Inout_ size would write past the buffer natively (heap corruption)');
        return false;
      }
      bufT.buf.fill(0);
      bufT.buf.write(image, 0, 'utf16le');
      writeU32(a[3], image.length, 'QueryFullProcessImageNameW');
      state.lastError = 0;
      return true;
    },
    TerminateProcess(api, a) {
      const h = memOf(a[0]);
      if (h && h.entry && h.entry.pid !== undefined) state.terminated.push(h.entry.pid);
      return true;
    },
    CreateFileW() { const h = memAlloc(8, 'handle', { label: 'pipe', pid: state.pipePid }); state.pipeHandles.push(h); return h; },
    GetNamedPipeServerProcessId(api, a) { state.pipePidHandle = ptrValueOf(a[0]); writeU32(a[1], state.pipePid, 'GetNamedPipeServerProcessId'); return true; },
    /* BUILD 2057 (coordinator integration): like the real API,
     * GetFileAttributesW WRITES the last-error (0 on success, 2
     * when the path is missing) — the pre-2057 fake left whatever
     * an earlier call had set (e.g. the principal probe's 122),
     * which forced lantern-manager's inspect to treat 122 as a
     * stale-code class of its own. */
    GetFileAttributesW() { state.lastError = state.dirExists ? 0 : 2; return state.dirExists ? 0x10 : 0xFFFFFFFF; },
    CreateDirectoryW(api, a) {
      const sa = memOf(a[1]);
      if (sa) {
        const nLength = sa.buf.readUInt32LE(0);
        const sdPtr = sa.buf.readBigUInt64LE(8);
        const sdEntry = mem.get(sdPtr);
        if (nLength !== 24 || !sdEntry || !sdEntry.sd) {
          faults.push('CreateDirectoryW: SECURITY_ATTRIBUTES malformed (nLength=' + nLength + ', lpSecurityDescriptor ' + (sdEntry && sdEntry.sd ? 'ok' : 'does not designate a security descriptor') + ')');
          return false;
        }
      }
      state.dirExists = true;
      return true;
    },
    /* advapi32 */
    ConvertStringSecurityDescriptorToSecurityDescriptorW(api, a) {
      const sddl = typeof a[0].value === 'string' ? a[0].value : '';
      const om = /O:(S-[0-9-]+)/.exec(sddl);
      const sd = makeSd(om ? om[1] : state.principalSid);
      writePtr(a[2], sd, 'ConvertStringSecurityDescriptorToSecurityDescriptorW');
      if (a[3].kind !== 'null') writeU32(a[3], 256, 'ConvertStringSecurityDescriptorToSecurityDescriptorW');
      return true;
    },
    GetSecurityDescriptorDacl(api, a) {
      const t = memOf(a[0]);
      if (!t || !t.entry || !t.entry.sd) {
        faults.push('GetSecurityDescriptorDacl: pSecurityDescriptor is NULL/invalid — the descriptor header would be dereferenced natively (the CI run-4 hard-crash shape)');
        return false;
      }
      writeBOOL(a[1], 1, 'GetSecurityDescriptorDacl');
      writePtr(a[2], t.entry.daclAddr, 'GetSecurityDescriptorDacl');
      writeBOOL(a[3], 0, 'GetSecurityDescriptorDacl');
      return true;
    },
    GetSecurityDescriptorOwner(api, a) {
      const t = memOf(a[0]);
      if (!t || !t.entry || !t.entry.sd) {
        faults.push('GetSecurityDescriptorOwner: pSecurityDescriptor is NULL/invalid — native dereference of a NULL descriptor');
        return false;
      }
      writePtr(a[1], t.entry.ownerAddr, 'GetSecurityDescriptorOwner');
      writeBOOL(a[2], 0, 'GetSecurityDescriptorOwner');
      return true;
    },
    GetSecurityDescriptorControl(api, a) {
      const t = memOf(a[0]);
      if (!t || !t.entry || !t.entry.sd) {
        faults.push('GetSecurityDescriptorControl: pSecurityDescriptor is NULL/invalid — native dereference of a NULL descriptor');
        return false;
      }
      writeU16(a[1], t.entry.sd.control, 'GetSecurityDescriptorControl');
      writeU32(a[2], 1, 'GetSecurityDescriptorControl');
      return true;
    },
    GetNamedSecurityInfoW(api, a) {
      const p = typeof a[0].value === 'string' ? a[0].value : '';
      const control = 0x0004 | (state.protectedPaths.has(p) ? 0x1000 : 0);
      const sd = makeSd(state.ownerSid, control);
      writePtr(a[7], sd, 'GetNamedSecurityInfoW');
      return 0;
    },
    SetNamedSecurityInfoW(api, a) {
      const p = typeof a[0].value === 'string' ? a[0].value : '';
      const info = a[2].value >>> 0;
      const ownerPtr = ptrValueOf(a[3]);
      const daclPtr = ptrValueOf(a[5]);
      state.setNamed.push({ path: p, info, ownerPtr, daclPtr });
      if ((info & 0x00000004) && !daclPtr) {
        faults.push('SetNamedSecurityInfoW: DACL_SECURITY_INFORMATION with a NULL pDacl — would pin a NULL DACL (full access to everyone) on ' + p);
        return 87;
      }
      if (ownerPtr) {
        const s = sidStrOf(ownerPtr);
        if (s) state.ownerSid = s;
      }
      if ((info & 0x00000004) && (info & 0x80000000)) state.protectedPaths.add(p);
      return 0;
    },
    ConvertSidToStringSidW(api, a) {
      const sidPtr = ptrValueOf(a[0]);
      const s = sidStrOf(sidPtr);
      if (!s) { faults.push('ConvertSidToStringSidW: SID pointer does not designate a SID'); return false; }
      const addr = memAlloc((s.length + 1) * 2, 'local', { label: 'sid string', str: s });
      mem.get(addr).buf.write(s, 0, 'utf16le');
      writePtr(a[1], addr, 'ConvertSidToStringSidW');
      return true;
    },
    OpenProcessToken(api, a) {
      const tok = memAlloc(8, 'handle', { label: 'token' });
      writePtr(a[2], tok, 'OpenProcessToken');
      return true;
    },
    LookupPrivilegeValueW(api, a) {
      const t = memOf(a[2]);
      if (!t) return false;
      t.buf.writeBigUInt64LE(0x2050n, 0);
      return true;
    },
    AdjustTokenPrivileges(api, a) {
      const tok = ptrValueOf(a[0]);
      const e = mem.get(tok);
      if (!e || e.label !== 'token' || e.freed) {
        notes.push('AdjustTokenPrivileges called with a non-token handle (0x' + tok.toString(16) + ') — fails on Windows');
        state.lastError = 6;
        return false;
      }
      state.lastError = 0;
      return true;
    },
    GetTokenInformation(api, a) {
      /* TIER-(B) FIX 4 — the REAL variable-length shape. A
       * TokenUser result is a TOKEN_USER header (SID_AND_
       * ATTRIBUTES: pointer + DWORD + padding = 16 bytes on
       * x64) followed IN THE SAME BUFFER by the SID itself,
       * and the header's Sid pointer addresses that interior
       * offset — the required length therefore depends on the
       * SID (8 + 4 × subauthority count). The old emulation
       * returned a fixed 16 and pointed the header at a
       * SEPARATE allocation: a caller that trusted the size
       * or the pointer provenance differently than the
       * product happens to could not be convicted by it. */
      const tok = ptrValueOf(a[0]);
      const e = mem.get(tok);
      const subAuths = Math.max(0, state.principalSid.split('-').length - 3);
      const sidBytes = 8 + 4 * subAuths;
      const required = 16 + sidBytes;
      state.tokenInfo = { required, sidOffset: 16, sidBytes };
      writeU32(a[4], required, 'GetTokenInformation');
      if (!e || e.label !== 'token') { state.lastError = 6; return false; }
      const t = memOf(a[2]);
      if (!t || a[3].value < required) { state.lastError = 122; return false; }
      const base = addrOfBuffer(t.buf);
      const sidAddr = base + 16n;
      mem.set(sidAddr, { buf: t.buf.subarray(16, 16 + sidBytes), kind: 'sid-interior', freed: false, sidStr: state.principalSid });
      t.buf.writeBigUInt64LE(sidAddr, 0);
      t.buf.writeUInt32LE(0, 8); // SE_GROUP_ENABLED etc. — attributes word, unused by callers
      return true;
    },
    CreateWellKnownSid(api, a) {
      const t = memOf(a[2]);
      if (!t) return false;
      t.buf.fill(0x5a, 0, 68);
      writeU32(a[3], 68, 'CreateWellKnownSid');
      return true;
    },
    CheckTokenMembership(api, a) {
      writeBOOL(a[2], 1, 'CheckTokenMembership');
      return true;
    },
    /* iphlpapi */
    GetIfEntry2(api, a) {
      const t = memOf(a[0]);
      if (!t) return 5;
      /* BUILD 2057 (M-1): the REAL MIB_IF_ROW2 offsets,
       * pinned by a Go offsetof print against the pinned
       * golang.org/x/sys v0.49.0 windows.MibIfRow2:
       * InOctets at 1208, OutOctets at 1280. (Pre-2057 this
       * fixture wrote at 56/88 — inside the Alias string —
       * the same wrong offsets tun-manager read, so the
       * suite structurally could not catch the defect.) */
      t.buf.writeBigUInt64LE(123456n, 1208);   // InOctets
      t.buf.writeBigUInt64LE(654321n, 1280);   // OutOctets
      return 0;
    },
  };

  function makeFunc(dll, proto) {
    return function fakeNative(...args) {
      calls.push({ kind: 'api', dll, name: proto.name, argc: args.length });
      const marshalled = marshal(proto, args);
      let result;
      if (proto.name === 'Process32FirstW' || proto.name === 'Process32NextW') {
        result = fillProcessEntry(marshalled, proto.name === 'Process32FirstW');
      } else {
        const impl = natives[proto.name];
        if (!impl) throw new Error('fake-koffi: no native emulation for ' + proto.name);
        result = impl({ dll, proto }, marshalled);
      }
      for (const m of marshalled) if (m.copyBack) m.copyBack();
      return result;
    };
  }

  function fillProcessEntry(a, first) {
    const snapEntry = memOf(a[0]);
    const target = memOf(a[1]);
    if (!snapEntry || !snapEntry.entry || !target) return false;
    if (first) snapEntry.entry.cursor = 0;
    const idx = snapEntry.entry.cursor;
    if (idx >= state.snapshot.length) return false;
    const rec = state.snapshot[idx];
    snapEntry.entry.cursor = idx + 1;
    const dwSize = target.buf.readUInt32LE(0);
    if (dwSize !== TRUE_PE32_SIZE) {
      notes.push('PROCESSENTRY32W dwSize=' + dwSize + ' (true sizeof is ' + TRUE_PE32_SIZE + ') — Process32FirstW fails on Windows');
      return false;
    }
    target.buf.fill(0);
    target.buf.writeUInt32LE(dwSize, 0);
    target.buf.writeUInt32LE(rec.pid, 8);            // th32ProcessID
    target.buf.write(rec.image.split('\\').pop(), 44, 'utf16le'); // szExeFile
    return true;
  }

  function load(dll) {
    calls.push({ kind: 'load', dll });
    return {
      func(sig) {
        const proto = parseProto(sig);
        calls.push({ kind: 'func', dll, name: proto.name, raw: sig });
        return makeFunc(dll, proto);
      },
    };
  }

  return {
    load, struct, type, array, sizeof, encode, decode, alloc, address, as, free,
    // Surface the audit trail to the suite.
    __fake: { calls, faults, notes, protos, state, leaks, mem },
  };
}

module.exports = { createFakeKoffi, TRUE_EXT_SIZE, TRUE_PE32_SIZE, PRINCIPAL_SID };
