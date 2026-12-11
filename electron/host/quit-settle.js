'use strict';
/* BUILD 2050 (R-39 + study §2.6) — the quit settle: the host's
 * shutdown discipline, MLM P6's shape. SCM supervision is
 * dropped (R-39); what replaces it at quit is this module:
 *
 *   - settleForQuit() — the ASYNC settle for the held
 *     before-quit path: (1) disconnect-then-stop Lantern via
 *     LanternManager.settleForQuit() (R-27 — a plain disconnect
 *     never stops the daemon; the quit settle does, after the
 *     disconnect), then (2) proc-manager's SERIAL stopAll for
 *     the proc-family children (R-11 — stdin-close → 1.5 s
 *     grace → kill → 2 s wait each). BOUNDED: a hard deadline
 *     (SETTLE_DEADLINE_MS) caps the whole settle; if it fires,
 *     the sync settle finishes the job immediately and
 *     settleForQuit resolves — quit is never held hostage by a
 *     wedged child.
 *   - syncSettle() — the SESSION-END path (Windows shutdown /
 *     logoff, where before-quit does not fire) and the R-01
 *     layer-3 last resort (uncaughtException): synchronous,
 *     minimal, no awaits, safe to run when settleForQuit never
 *     fired, safe to run twice. It ends every running
 *     proc-family child via proc-manager's killAllSync
 *     (stdin-close + kill); the Job Object (R-09) is the hard
 *     guarantee behind it. lanternd is a proc-family child, so
 *     it is ended here too — without the disconnect courtesy,
 *     which is exactly the session-end trade §2.6 records. */
const SETTLE_DEADLINE_MS = 10000;   // the P6 bound on the whole async settle

class QuitSettle {
  /* deps: { proc, lantern, log, deadlineMs, setTimeoutImpl,
   *         clearTimeoutImpl, killswitch, sysproxy } — proc is
   *         the host proc-manager; lantern (optional) is
   *         anything with settleForQuit(); killswitch
   *         (optional) is anything with disarm() → Promise
   *         (async settle) and/or disarmSync() (sync settle).
   *         BUILD 2062 (H-3): the settle disarms the kill
   *         switch LAST — the block held while the tunnels came
   *         down, then nothing is left behind after quit (no
   *         persistent firewall rule, per the Dec 9 security
   *         constraint). Before this, an armed switch outlived
   *         quit and the machine had no internet until reboot
   *         or relaunch. sysproxy (optional, BUILD 2062 H-7)
   *         is anything with restore() → Promise and/or
   *         restoreSync() — the system proxy is restored
   *         AFTER the kill-switch disarm, so no application is
   *         left pointed at a closed local port after quit. */
  constructor(deps) {
    deps = deps || {};
    this.proc = deps.proc || null;
    this.lantern = deps.lantern || null;
    this.killswitch = deps.killswitch || null;
    this.sysproxy = deps.sysproxy || null;
    this.ping = deps.ping || null; // H-R3: cancel ping batches/cores at quit
    this.log = deps.log || { log: () => {} };
    this.deadlineMs = deps.deadlineMs != null ? deps.deadlineMs : SETTLE_DEADLINE_MS;
    this._setTimeout = deps.setTimeoutImpl || setTimeout;
    this._clearTimeout = deps.clearTimeoutImpl || clearTimeout;
    this._settled = false;       // the async settle completed (or the sync one ran)
    this._inFlight = null;        // a settleForQuit already running
  }
  _log(line) { try { this.log.log(line); } catch {} }

  /* settleForQuit() → { lanternStopped, timedOut, syncFinished }.
   * Never rejects, never runs past the deadline (+ the sync
   * finish, which is itself immediate). A second call joins
   * the in-flight settle; a call after a completed settle is
   * a no-op. */
  settleForQuit() {
    if (this._settled) return Promise.resolve({ alreadySettled: true });
    if (this._inFlight) return this._inFlight;
    this._inFlight = this._run();
    return this._inFlight;
  }

  async _run() {
    const result = { lanternStopped: false, timedOut: false, syncFinished: false, killSwitchDisarmed: false, sysproxyRestored: false };
    let timer = null;
    const deadline = new Promise((resolve) => {
      timer = this._setTimeout(() => resolve('deadline'), this.deadlineMs);
    });
    const work = (async () => {
      // (0) BUILD 2063 fix (H-R3): cancel ping runs FIRST —
      // throwaway ping cores die while the rest settles, and
      // no batch keeps spawning during shutdown. Leaves
      // behind: nothing (children killed + job object).
      if (this.ping && typeof this.ping.cancel === 'function') {
        try { await this.ping.cancel(); } catch {}
      }
      // (1) Lantern: disconnect-then-stop (R-27).
      if (this.lantern && typeof this.lantern.settleForQuit === 'function') {
        try {
          const r = await this.lantern.settleForQuit();
          result.lanternStopped = !!(r && r.stopped);
        } catch (e) {
          this._log('ember-host: quit settle: Lantern settle FAILED: ' +
            String((e && e.message) || e) + ' — proc stopAll still runs');
        }
      }
      // (2) proc-family children, serially (R-11).
      if (this.proc && typeof this.proc.stopAll === 'function') {
        try { await this.proc.stopAll(); } catch {}
      }
      // (3) BUILD 2062 (H-3): disarm the kill switch LAST — the
      // block held while the tunnels came down; nothing is left
      // behind after quit. Best-effort, logged, never throws.
      if (this.killswitch && typeof this.killswitch.disarm === 'function') {
        try {
          const r = await this.killswitch.disarm();
          result.killSwitchDisarmed = !!(r && r.armed === false);
          this._log('ember-host: quit settle: kill switch disarmed (armed=' + String(r && r.armed) + ')');
        } catch (e) {
          this._log('ember-host: quit settle: kill-switch disarm FAILED: ' +
            String((e && e.message) || e) + ' — the block may survive until reboot or relaunch');
        }
      }
      // (4) BUILD 2062 (H-7): restore the system proxy AFTER
      // the kill-switch disarm — the tunnels are down, so no
      // application is left pointed at a closed local port.
      // Best-effort, logged, never throws; the restore is a
      // no-op when no proxy was set this session.
      if (this.sysproxy && typeof this.sysproxy.restore === 'function') {
        try {
          const r = await this.sysproxy.restore();
          /* BUILD 2062 FIX (scan L-4 / review W-10): the helper
           * JSON carries no `restored` field ({enabled, server,
           * ours, taken, takenBy}), so `r.restored !== false`
           * was true for EVERY result — success, failure, or a
           * proxy held by another program. The flag keys off
           * `ours === false` (our setting is gone) — the same
           * predicate the sync helper returns, and the mirror of
           * the killswitch line (r.armed === false). The
           * no-server restore in main.js returns ours:false too,
           * so the no-op path still reports restored. */
          result.sysproxyRestored = !!(r && r.ours === false);
          this._log('ember-host: quit settle: system proxy restored (ours=' + String(r && r.ours) + ')');
        } catch (e) {
          this._log('ember-host: quit settle: system-proxy restore FAILED: ' +
            String((e && e.message) || e) + ' — the proxy may still point at the closed local port');
        }
      }
      return 'done';
    })();
    const which = await Promise.race([work, deadline]);
    if (timer !== null) { try { this._clearTimeout(timer); } catch {} }
    if (which === 'deadline') {
      result.timedOut = true;
      this._log('ember-host: quit settle: the ' + this.deadlineMs +
        ' ms deadline fired — the sync settle finishes the job');
      this.syncSettle();
      result.syncFinished = true;
    }
    this._settled = true;
    return result;
  }

  /* syncSettle() — the session-end / last-resort path.
   * Synchronous and total: every running proc-family child
   * gets stdin-close + kill NOW. Safe when before-quit never
   * fired; safe to call again after settleForQuit (the
   * children are already gone — killAllSync skips non-running
   * records). */
  syncSettle() {
    this._settled = true;
    if (this.ping && typeof this.ping.cancelSync === 'function') {
      try { this.ping.cancelSync(); } catch {}
    }
    if (this.proc && typeof this.proc.killAllSync === 'function') {
      try { this.proc.killAllSync(); } catch {}
    }
    /* BUILD 2062 (H-3): sync disarm for the session-end path —
     * same reason as the async step, best-effort, never throws. */
    if (this.killswitch && typeof this.killswitch.disarmSync === 'function') {
      try { this.killswitch.disarmSync(); } catch {}
    }
    /* BUILD 2062 (H-7): sync system-proxy restore for the
     * session-end path — same reason as the async step,
     * best-effort, never throws. */
    if (this.sysproxy && typeof this.sysproxy.restoreSync === 'function') {
      try { this.sysproxy.restoreSync(); } catch {}
    }
  }
}

module.exports = { QuitSettle, SETTLE_DEADLINE_MS };
