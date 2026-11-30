'use strict';
/* BUILD 2050 FIX ROUND 3b — process-safe NAMED-type
 * registration for koffi.
 *
 * koffi's type registry is PROCESS-GLOBAL: a named type
 * (koffi.struct('NAME', …), koffi.proto('NAME', …)) may be
 * registered ONCE per process; a second registration throws
 * "Duplicate type name '<name>'" (koffi 3.3.8 ffi.cc
 * InsertOrGet — verified live against the installed package).
 * The host's win32 backends are constructed MANY times in the
 * one Electron main process (proc-manager, converge seams,
 * suites — main.js alone builds a reaper AND a process seam,
 * and the seam builds a second reap instance internally), so
 * any per-instance load() that registers named structs makes
 * the SECOND instance throw. CI run 5 (46527807958) proved it
 * in production shape: foundation2050 §D's win32 probe failed
 * with "Job Object UNAVAILABLE: load kernel32 via koffi:
 * Duplicate type name 'JOBOBJECT_BASIC_LIMIT_INFORMATION'".
 *
 * namedStruct(koffi, name, fields) is the register-once
 * idiom: it first asks the registry for the existing type via
 * koffi.type(name) — 3.3.8's own lookup, which returns the
 * identical type object a previous registration created and
 * throws "Unknown or invalid type name" only when the name is
 * not yet registered — and registers the struct only on that
 * miss. Every instance in the process therefore ends up with
 * the SAME type object, and registration happens exactly once
 * no matter how many backends are constructed.
 *
 * The names registered through here are the canonical Windows
 * struct names with their canonical layouts (JOBOBJECT_*,
 * PROCESSENTRY32W); the inventory in 2050-fix-round-3.md
 * (round 3b) shows the name sets are disjoint across modules,
 * so reuse-by-name can never hand a module another module's
 * differently-shaped type.
 *
 * A koffi stand-in without a type() lookup (older hand stubs
 * in the suites) falls back to a plain struct() call, which is
 * exactly the pre-3b behaviour for a single-instance stub. */
function namedStruct(koffi, name, fields) {
  if (koffi && typeof koffi.type === 'function') {
    try { return koffi.type(name); } catch { /* not registered yet — register below */ }
  }
  return koffi.struct(name, fields);
}

module.exports = { namedStruct };
