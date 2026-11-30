'use strict';
/* BUILD 2050 (R-01, as amended by the Phase 1 fix record) —
 * panic containment for the in-process host. The Go service's
 * per-handler recover (server.go) has THREE successors here,
 * and the spawn-guard is only the spawn half:
 *
 *  (1) spawn-guard: an `error` listener is attached to every
 *      child_process the host spawns, so a missing binary or a
 *      failed spawn can never become an uncaught exception.
 *  (2) per-manager exception boundaries: every manager entry
 *      point (IPC handler, manager method) and every child-event
 *      callback runs inside a boundary that logs the throw to
 *      the host log with the manager + entry-point name, fails
 *      that ONE call honestly to its caller (entry points), or
 *      contains it (event callbacks — they have no caller), and
 *      leaves the manager's state machine untouched. A throwing
 *      engine callback can never take the host down.
 *  (3) a process-level last resort: uncaughtException /
 *      unhandledRejection log the stack, run the sync quit
 *      settle, and exit — never swallow-and-continue, because a
 *      host that has lost track of its own state must not keep
 *      owning tunnels (migration R-01 layer 3). */

function describe(e) { return String((e && e.stack) || (e && e.message) || e); }

/* createBoundary(log) — log: { log(line) } (the HostLog). */
function createBoundary(log) {
  const write = (line) => { try { log.log(line); } catch {} };
  return {
    /* Wrap a manager ENTRY POINT: a sync throw or a rejection
     * is logged with its origin, then re-thrown so the one call
     * fails honestly (the IPC layer turns it into the call's
     * error, exactly as a failed pipe verb did). */
    entry(manager, entryName, fn) {
      return function (...args) {
        let r;
        try { r = fn.apply(this, args); }
        catch (e) {
          write('ember-host: PANIC contained at ' + manager + '.' + entryName + ': ' + describe(e));
          throw e;
        }
        if (r && typeof r.catch === 'function') {
          return r.catch((e) => {
            write('ember-host: PANIC contained at ' + manager + '.' + entryName + ': ' + describe(e));
            throw e;
          });
        }
        return r;
      };
    },
    /* Wrap an event CALLBACK (child stdout/stderr/exit, line
     * hooks): a throw is logged and contained — the callback's
     * owner (the pump, the manager) keeps running. */
    callback(manager, cbName, fn) {
      return function (...args) {
        try { return fn.apply(this, args); }
        catch (e) {
          write('ember-host: PANIC contained at ' + manager + '.' + cbName + ': ' + describe(e));
          return undefined;
        }
      };
    },
    /* Run fn inside a boundary right now (callback semantics). */
    run(manager, cbName, fn) {
      try { return fn(); }
      catch (e) {
        write('ember-host: PANIC contained at ' + manager + '.' + cbName + ': ' + describe(e));
        return undefined;
      }
    },
  };
}

/* (1) The spawn-guard: attach a logging `error` listener to a
 * freshly spawned child. Returns the child. */
function spawnGuard(child, log, name) {
  if (!child || typeof child.on !== 'function') return child;
  child.on('error', (e) => {
    try { log.log('ember-service: proc spawn error name=' + String(name || '') + ': ' + String((e && e.message) || e)); } catch {}
  });
  return child;
}

/* (3) The last-resort policy. settle: a synchronous function
 * run before exit (the host's sync quit settle); exit defaults
 * to process.exit(1). Installed once; re-entry guarded. */
function installUncaughtPolicy(opts) {
  opts = opts || {};
  const log = opts.log || { log: () => {} };
  const settle = opts.settle || (() => {});
  const exit = opts.exit || ((code) => process.exit(code));
  const proc = opts.proc || process;
  let settling = false;
  const onFatal = (kind) => (e) => {
    if (settling) return;
    settling = true;
    try { log.log('ember-host: ' + kind + ' (last-resort policy — settle + exit): ' + describe(e)); } catch {}
    try { settle(); } catch (se) {
      try { log.log('ember-host: quit settle FAILED during ' + kind + ': ' + describe(se)); } catch {}
    }
    exit(1);
  };
  proc.on('uncaughtException', onFatal('uncaughtException'));
  proc.on('unhandledRejection', onFatal('unhandledRejection'));
  return { onFatal };
}

module.exports = { createBoundary, spawnGuard, installUncaughtPolicy };
