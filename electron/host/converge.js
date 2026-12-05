'use strict';
/* BUILD 2050 (R-40, study §2.6) — converge-on-start: the
 * ordered, journal-backed startup pass that succeeds the
 * dropped boot orphan reap (R-12) and SCM residency (R-39).
 * MLM P5 discipline, verbatim:
 *   - every machine change writes its PRE-CHANGE state to a
 *     journal file BEFORE the change is made (a killed host
 *     cannot run code; the next launch observes and repairs);
 *   - every launch OBSERVES the machine and repairs what a
 *     journal says we changed — it never trusts a "clean exit"
 *     flag;
 *   - the chain is ONE ordered chain (no two steps change the
 *     same thing at once), run NOT awaited before first paint:
 *     the integrator calls runConverge() after first paint and
 *     does not await it.
 *
 * The 8 steps (the single enumeration, identical in study
 * §2.6 and migration R-40):
 *   1. aether-guard journal restore (firewall/DNS snapshots
 *      this run's predecessor wrote, freshness-checked);
 *   2. stranded system-proxy release — released ONLY if it is
 *      ours (EVERY entry of the proxy value is a loopback host
 *      on the setter-note port or a known local SOCKS port —
 *      host AND port, fix round 2) and the port serves nobody;
 *      a foreign proxy is left exactly as found;
 *   3. surviving engine children of a previous run, NAMED by
 *      image + PID in the host log — attempt-with-
 *      SeDebugPrivilege first (the normative orphan behaviour,
 *      study §2.6/§2.8 + R-40), then the kill; a child that
 *      still cannot be killed is occupied evidence, never an
 *      adoptable session;
 *   4. stranded TUN sessions / orphan capture-adapter state;
 *   5. AWG/OpenVPN residue (leftover tunnel state whose conf
 *      is gone, adapter leftovers — a RUNNING vendor tunnel
 *      with its conf intact is DEV-10 survival, not residue);
 *   6. OpenVPN mgmt password/log residue sweep in %TEMP%
 *      (sweepOvpnResidue, R-18);
 *   7. warp.json.tmp* sweep + DACL re-apply on the two
 *      ProgramData stores (WarpManager.converge, R-23; WG
 *      store DACL verify + re-apply, R-21);
 *   8. Lantern residue — lanternd proc state re-read; a live
 *      daemon is adopted per the ensure-spawn discipline
 *      (named, left running for lantern-manager to reuse), a
 *      dead one leaves its data dir untouched (R-24
 *      never-delete) and the divergence is logged, never
 *      silently "cleaned".
 *
 * Every machine-touching operation is an injected seam
 * (deps.*) so the stub suite drives fixtures; the integrator
 * wires the real seams (registry/PowerShell reads, the
 * process snapshot, the managers' hooks). A step whose seam
 * is absent is skipped and logged — never faked. A step that
 * throws is logged and the chain continues: one bad step must
 * not strand the repairs behind it.
 *
 * Journal: <stateDir>/converge-journal.json —
 * { version:1, entries:[{ id, ts, step, kind, preState,
 * status:'pending'|'applied'|'restored' }] }. A clean run
 * (nothing to change) does not create or modify the file, so
 * a second run over a clean journal is a no-op. */
const fs = require('fs');
const path = require('path');

/* How old an aether-guard journal entry may be and still be
 * honoured (MLM's FRESH_MS discipline: only a snapshot this
 * run's predecessor actually wrote, never an ancient backup). */
const AETHER_JOURNAL_FRESH_MS = 24 * 60 * 60 * 1000;
const JOURNAL_FILE = 'converge-journal.json';

function defaultStateDir(env) {
  const e = env || process.env;
  if (e.ProgramData) return path.join(e.ProgramData, 'Ralysnd Ember');
  if (process.platform === 'win32') return 'C:\\ProgramData\\Ralysnd Ember';
  return path.join(require('os').tmpdir(), 'Ralysnd Ember');
}

/* Journal — the on-disk pre-change record. All writes are
 * synchronous on purpose: the write must be durable BEFORE
 * the change it describes, and converge runs off the paint
 * path (the §2.5 nothing-sync rule governs connect paths and
 * the render loop, not this not-awaited startup pass; MLM's
 * journal writes are likewise direct). */
class Journal {
  constructor(filePath, now, log) {
    this.path = filePath;
    this.now = now || Date.now;
    this.log = log || null;   // M-10 (2057): the host log seam — every journal degradation is named there
    this.data = null;      // loaded lazily
    this.dirty = false;
    this.seq = 0;
  }
  _log(line) {
    try {
      if (this.log && typeof this.log.log === 'function') this.log.log(line);
      else if (typeof this.log === 'function') this.log(line);
    } catch {}
  }
  load() {
    if (this.data) return this.data;
    let raw = null;
    try {
      raw = fs.readFileSync(this.path, 'utf8');
    } catch (e) {
      /* M-10 (2057): a MISSING journal is the normal first-run
       * state and stays silent; an UNREADABLE one (permissions,
       * I/O) is a degradation — the pre-change states it held
       * are lost, and that loss is named in the host log, never
       * folded silently into "empty". */
      if (!e || e.code !== 'ENOENT') {
        this._log('ember-host: converge journal: journal at ' + this.path +
          ' is UNREADABLE (' + String((e && e.message) || e) +
          ') — treated as empty; any pre-change state it held is LOST');
      }
      this.data = { version: 1, entries: [] };
      return this.data;
    }
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) {
      this._log('ember-host: converge journal: journal at ' + this.path +
        ' is CORRUPT (' + String((e && e.message) || e) +
        ') — treated as empty; any pre-change state it held is LOST');
      this.data = { version: 1, entries: [] };
      return this.data;
    }
    if (parsed && Array.isArray(parsed.entries)) {
      /* BUILD 2058 (M-1): validate entries at load — a
       * null/non-object entry (or one without string step /
       * status) would throw later in pending() and silently
       * skip recovery. Drop invalid entries with a log line. */
      const valid = [];
      let dropped = 0;
      for (const e of parsed.entries) {
        if (e && typeof e === 'object' && !Array.isArray(e) &&
            typeof e.step === 'string' && typeof e.status === 'string') valid.push(e);
        else dropped++;
      }
      if (dropped) this._log('ember-host: converge journal: dropped ' + dropped +
        ' invalid entr' + (dropped === 1 ? 'y' : 'ies') + ' from journal at ' + this.path + ' at load');
      parsed.entries = valid;
      this.data = parsed; return this.data;
    }
    this._log('ember-host: converge journal: journal at ' + this.path +
      ' has an unexpected shape (no entries array) — treated as empty; ' +
      'any pre-change state it held is LOST');
    this.data = { version: 1, entries: [] };
    return this.data;
  }
  /* pending(step) → the unrestored entries for a step. */
  pending(step) {
    return this.load().entries.filter((e) => e.step === step && e.status === 'pending');
  }
  /* record(step, kind, preState) → entry | null — THE journal-
   * before-change write: the entry is persisted (status
   * 'pending') BEFORE the caller makes the change it
   * describes. M-10 (2057): a failed save returns null — the
   * caller MUST NOT make the change, because the journal-
   * before-change guarantee does not hold for it. On failure
   * the in-memory entry is rolled back so memory never claims
   * a record the disk does not hold. */
  record(step, kind, preState) {
    const data = this.load();
    const entry = { id: (++this.seq) + '-' + this.now(), ts: this.now(),
      step, kind, preState: preState === undefined ? null : preState, status: 'pending' };
    data.entries.push(entry);
    if (!this._save()) {
      const i = data.entries.indexOf(entry);
      if (i >= 0) data.entries.splice(i, 1);
      return null;
    }
    return entry;
  }
  settle(entry, status) {
    if (!entry) return false;
    /* BUILD 2058 (M-2): mirror record()'s rollback — if the
     * save fails, restore the in-memory status so memory
     * never claims settled while disk still says pending. */
    const prev = entry.status;
    entry.status = status;
    if (!this._save()) { entry.status = prev; return false; }
    return true;
  }
  /* _save() → bool. M-10 (2057): a failed write is LOGGED and
   * reported to the caller — it still never throws (a journal
   * that cannot be written must not crash startup), but it is
   * never silent either. */
  _save() {
    try {
      fs.mkdirSync(path.dirname(this.path), { recursive: true });
      const tmp = this.path + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
      fs.renameSync(tmp, this.path);
      this.dirty = true;
      return true;
    } catch (e) {
      this._log('ember-host: converge journal: journal SAVE FAILED at ' + this.path +
        ' (' + String((e && e.message) || e) +
        ') — the journal-before-change guarantee does NOT hold for this entry');
      return false;
    }
  }
}

class Converge {
  /* deps (all seams injectable; absent seam = step skipped):
   * { log, journalPath, stateDir, now,
   *   // step 1
   *   restoreAetherGuard(preState) → Promise|any,
   *   aetherFreshMs,
   *   // step 2
   *   readSystemProxy() → {enabled, server, port} | null,
   *   proxyNotePort() → int | null   (our setter's note),
   *   isListening(port) → Promise<bool>|bool,
   *   releaseSystemProxy() → Promise|any,
   *   // step 3
   *   listProcesses() → [{pid, image}] | Map<pid, image>,
   *   engineImages: [basename, ...]  (default: core-paths exe names),
   *   ownedPids() → Set<int>         (this host's live children),
   *   enableDebugPrivilege() → Promise<bool>|bool,
   *   killProcess(pid) → Promise<bool>|bool,
   *   // step 4
   *   tunResidue() → [{id, detail}], clearTunResidue(item),
   *   // step 5
   *   awgResidue() → [{id, detail}], clearAwgResidue(item),
   *   ovpnAdapterResidue() → [{id, detail}], clearOvpnAdapterResidue(item),
   *   // step 6
   *   sweepOvpnResidue() → int,
   *   // step 7
   *   warpConverge() → {swept, daclReapplied},
   *   wgStoreState() → {exists, protected} ,
   *   wgStoreSecure() → err|null,
   *   // step 8
   *   lanternState() → procState {running, pid},
   * } */
  constructor(deps) {
    deps = deps || {};
    this.deps = deps;
    this.log = deps.log || { log: () => {} };
    this.now = deps.now || Date.now;
    const jp = deps.journalPath || path.join(deps.stateDir || defaultStateDir(), JOURNAL_FILE);
    this.journal = new Journal(jp, this.now, deps.log);
    this.aetherFreshMs = deps.aetherFreshMs != null ? deps.aetherFreshMs : AETHER_JOURNAL_FRESH_MS;
    this._ran = false;
  }
  _log(line) { try { this.log.log(line); } catch {} }

  /* SCAN 2050 F-06: a skip is a host-log EVENT, not only a
   * summary token — every step that skips writes its OWN line
   * at the moment it skips, naming the step and the cause, so
   * "nothing to do" and "no seam exists" are distinguishable
   * in the log the owner reads. */
  _skip(rec, why) {
    rec.skipped = true;
    this._log('ember-host: converge ' + rec.step + ': SKIPPED — ' + why);
  }

  /* runConverge() → summary. Ordered, sequential, never
   * throws. The integrator calls it after first paint and
   * does not await it. */
  async runConverge() {
    const summary = { steps: [], occupied: [], adoptedLantern: false };
    const steps = [
      ['aether-guard', (rec) => this._stepAetherGuard(rec)],
      ['system-proxy', (rec) => this._stepSystemProxy(rec)],
      ['orphans', (rec) => this._stepOrphans(rec, summary)],
      ['tun-residue', (rec) => this._stepTunResidue(rec)],
      ['engine-residue', (rec) => this._stepEngineResidue(rec)],
      ['ovpn-sweep', (rec) => this._stepOvpnSweep(rec)],
      ['stores', (rec) => this._stepStores(rec)],
      ['lantern', (rec) => this._stepLantern(rec, summary)],
    ];
    this._log('ember-host: converge-on-start: beginning the 8-step pass');
    for (const [name, fn] of steps) {
      const rec = { step: name, changed: 0, skipped: false };
      summary.steps.push(rec);
      try { await fn(rec); }
      catch (e) {
        this._log('ember-host: converge step ' + name + ' FAILED: ' + String((e && e.message) || e) +
          ' — continuing the chain');
        rec.error = String((e && e.message) || e);
      }
    }
    this._ran = true;
    this._log('ember-host: converge-on-start: done (' +
      summary.steps.map((s) => s.step + (s.skipped ? '=skipped' : '=' + s.changed)).join(' ') + ')' +
      (summary.occupied.length
        ? ' occupied: ' + summary.occupied.map((o) => o.image + '/' + o.pid).join(', ') : ''));
    return summary;
  }

  /* Step 1 — aether-guard journal restore: honour only a
   * PENDING entry this run's predecessor wrote, and only
   * while fresh. A stale entry is settled as expired and
   * never replayed (MLM's shipped-bug lesson). */
  async _stepAetherGuard(rec) {
    const d = this.deps;
    const pending = this.journal.pending('aether-guard');
    if (!pending.length) { this._skip(rec, 'no pending aether-guard journal entry — nothing to restore'); return; }
    if (!d.restoreAetherGuard) { this._skip(rec, 'no restoreAetherGuard seam exists in this build (skip-and-log)'); return; }
    for (const entry of pending) {
      /* L-20 (2057): a non-finite ts (corrupt-but-parseable
       * journal, e.g. ts:"abc") makes now() - ts NaN and the
       * stale comparison false — the entry would read as FRESH
       * and its preState replayed. A non-finite ts is invalid:
       * the entry is stale, never replayed. */
      const ts = Number(entry.ts);
      if (!Number.isFinite(ts)) {
        this._log('ember-host: converge aether-guard: journal entry has a non-numeric ts (' +
          String(entry.ts) + ') — treated as stale/invalid, NOT restored');
        this.journal.settle(entry, 'expired');
        continue;
      }
      if (this.now() - ts > this.aetherFreshMs) {
        this._log('ember-host: converge aether-guard: journal entry from ' +
          new Date(ts).toISOString() + ' is stale — NOT restored');
        this.journal.settle(entry, 'expired');
        continue;
      }
      await d.restoreAetherGuard(entry.preState);
      this.journal.settle(entry, 'restored');
      rec.changed++;
      this._log('ember-host: converge aether-guard: restored the pre-change state journalled at ' +
        new Date(entry.ts).toISOString());
    }
  }

  /* Step 2 — stranded system proxy: release only if ours
   * AND the port serves nobody now. Journal-before-change:
   * the proxy's current state is recorded before release.
   * FIX ROUND 2 (B-5 residue): "ours" is an ENDPOINT test —
   * host AND port. Every entry of the ProxyServer value must
   * parse to a LOOPBACK host (127.0.0.1 / localhost / ::1)
   * AND a port that is either the legacy setter note's port
   * or one of Ember's KNOWN local SOCKS ports (the fixed
   * port block, study §2.7: knownSocksPorts). A foreign host
   * on a block port (a corporate hostname, a LAN IP) is NOT
   * Ember's shape and is never touched; a per-protocol value
   * is judged per entry, never last-port-wins; an entry that
   * does not parse fails the test closed. */
  async _stepSystemProxy(rec) {
    const d = this.deps;
    if (!d.readSystemProxy || !d.releaseSystemProxy) { this._skip(rec, 'no system-proxy seam is wired in this build (skip-and-log)'); return; }
    const proxy = await d.readSystemProxy();
    if (!proxy || !proxy.enabled) return;
    const endpoints = parseProxyEndpoints(proxy.server);
    if (!endpoints || !endpoints.length) {
      if (proxy.port || proxy.server) {
        this._log('ember-host: converge system-proxy: the system proxy value (' +
          (proxy.server || proxy.port) + ') does not parse to a loopback endpoint — ' +
          'ownership unprovable, left exactly as found');
      }
      return;
    }
    let notePort = null;
    if (typeof d.proxyNotePort === 'function') notePort = await d.proxyNotePort();
    const block = Array.isArray(d.knownSocksPorts) ? d.knownSocksPorts.map(Number) : [];
    const ours = endpoints.every((e) => LOOPBACK_HOSTS.has(e.host) &&
      ((notePort != null && Number(notePort) === e.port) || block.includes(e.port)));
    if (!ours) {
      this._log('ember-host: converge system-proxy: a system proxy points at ' +
        endpoints.map((e) => e.host + ':' + e.port).join(', ') +
        ' but it is not ours (not an Ember loopback SOCKS endpoint) — left exactly as found');
      return;
    }
    if (d.isListening) {
      for (const e of endpoints) {
        if (await d.isListening(e.port)) return;   // still served: not stranded
      }
    } else {
      /* L-18 (2057): the liveness test this step's contract
       * wants cannot run — the release proceeds as before, but
       * NEVER silently: the absent seam is named in the log. */
      this._log('ember-host: converge system-proxy: isListening seam ABSENT — ' +
        'releasing our stranded proxy (' + (proxy.server || endpoints[0].port) +
        ') WITHOUT the liveness test (no seam exists to prove the port serves nobody)');
    }
    const entry = this.journal.record('system-proxy', 'release-stranded-proxy',
      { enabled: proxy.enabled, server: proxy.server || '', port: endpoints[0].port });
    if (!entry) {
      /* M-10 (2057): no durable journal record — the change
       * must NOT be made (journal-before-change). */
      rec.error = 'journal record failed — stranded proxy NOT released';
      this._log('ember-host: converge system-proxy: journal record FAILED — ' +
        'our stranded proxy (' + (proxy.server || endpoints[0].port) +
        ') was NOT released (journal-before-change does not hold)');
      return;
    }
    /* FIX ROUND 2 (B-5): the release seam is HONEST — a
     * rejected release (or one returned as an Error) leaves
     * the journal entry PENDING (the step-7 pattern) and the
     * step reports the failure; it never settles 'applied'
     * over a proxy that is still set. */
    let relErr = null;
    try {
      const r = await d.releaseSystemProxy();
      if (r instanceof Error) relErr = r;
    } catch (e) { relErr = e; }
    if (relErr) {
      this.journal.settle(entry, 'pending');
      rec.error = String((relErr && relErr.message) || relErr);
      this._log('ember-host: converge system-proxy: release of our stranded proxy (' +
        (proxy.server || endpoints[0].port) + ') FAILED: ' + rec.error +
        ' — journal entry left pending, proxy unchanged');
      return;
    }
    this.journal.settle(entry, 'applied');
    rec.changed++;
    this._log('ember-host: converge system-proxy: released our stranded proxy (' +
      (proxy.server || endpoints[0].port) + ') — nothing serves that port');
  }

  /* Step 3 — surviving engine children. NORMATIVE orphan
   * behaviour: enable SeDebugPrivilege on our own token
   * FIRST, only then attempt the kill; name every survivor by
   * image + PID whether or not the kill succeeds; a child
   * that still cannot be killed is occupied evidence — its
   * ports/state are never treated as free or adoptable. */
  async _stepOrphans(rec, summary) {
    const d = this.deps;
    if (!d.listProcesses || !d.killProcess) { this._skip(rec, 'no process seam (listProcesses/killProcess) is wired in this build (skip-and-log)'); return; }
    const images = await d.listProcesses();
    const list = images instanceof Map
      ? [...images.entries()].map(([pid, image]) => ({ pid, image }))
      : (images || []);
    const wanted = new Set((d.engineImages || []).map((s) => String(s).toLowerCase()));
    const owned = d.ownedPids ? await d.ownedPids() : new Set();
    const survivors = list.filter((p) => {
      if (!p || p.pid === process.pid || (owned && owned.has(p.pid))) return false;
      const base = String(p.image || '').replace(/\\/g, '/').split('/').pop().toLowerCase();
      /* H-3 (2057): an EMPTY wanted list matches NOTHING —
       * never everything. An empty whitelist means "kill
       * nothing"; the old `wanted.size === 0 ||` arm inverted
       * it into "every process is a kill candidate". */
      return wanted.has(base);
    });
    if (!survivors.length) return;
    for (const s of survivors) {
      this._log('ember-host: converge orphans: surviving engine child ' + s.image +
        ' pid ' + s.pid + ' from a previous run');
    }
    let priv = false;
    if (d.enableDebugPrivilege) {
      try { priv = !!(await d.enableDebugPrivilege()); } catch { priv = false; }
    }
    this._log('ember-host: converge orphans: SeDebugPrivilege ' + (priv ? 'enabled' : 'NOT enabled') +
      ' on this token before the kill attempts');
    for (const s of survivors) {
      let killed = false;
      try { killed = !!(await d.killProcess(s.pid)); } catch { killed = false; }
      if (killed) {
        rec.changed++;
        this._log('ember-host: converge orphans: killed ' + s.image + ' pid ' + s.pid);
      } else {
        rec.occupied = true;
        summary.occupied.push({ image: s.image, pid: s.pid });
        this._log('ember-host: converge orphans: ' + s.image + ' pid ' + s.pid +
          ' could NOT be killed — treated as occupied evidence, never adopted');
      }
    }
  }

  /* Step 4 — stranded TUN sessions / orphan capture state. */
  async _stepTunResidue(rec) {
    const d = this.deps;
    if (!d.tunResidue || !d.clearTunResidue) { this._skip(rec, 'no stranded-TUN observation seam exists in this build (skip-and-log)'); return; }
    for (const item of (await d.tunResidue()) || []) {
      const entry = this.journal.record('tun-residue', 'clear-stranded-tun', item);
      if (!entry) {
        /* M-10 (2057): no durable journal record — skip the change. */
        this._log('ember-host: converge tun-residue: journal record FAILED — stranded TUN session ' +
          (item.id || item.detail || '') + ' was NOT cleared (journal-before-change does not hold)');
        continue;
      }
      await d.clearTunResidue(item);
      this.journal.settle(entry, 'applied');
      rec.changed++;
      this._log('ember-host: converge tun-residue: cleared stranded TUN session ' +
        (item.id || item.detail || ''));
    }
  }

  /* Step 5 — AWG/OpenVPN residue (never a live vendor tunnel
   * with its conf intact — that is DEV-10 survival). */
  async _stepEngineResidue(rec) {
    const d = this.deps;
    let any = false;
    if (d.awgResidue && d.clearAwgResidue) {
      any = true;
      for (const item of (await d.awgResidue()) || []) {
        const entry = this.journal.record('engine-residue', 'clear-awg-residue', item);
        if (!entry) {
          /* M-10 (2057): no durable journal record — skip the change. */
          this._log('ember-host: converge engine-residue: journal record FAILED — AWG residue ' +
            (item.id || item.detail || '') + ' was NOT cleared (journal-before-change does not hold)');
          continue;
        }
        await d.clearAwgResidue(item);
        this.journal.settle(entry, 'applied');
        rec.changed++;
        this._log('ember-host: converge engine-residue: cleared AWG residue ' + (item.id || item.detail || ''));
      }
    }
    if (d.ovpnAdapterResidue && d.clearOvpnAdapterResidue) {
      any = true;
      for (const item of (await d.ovpnAdapterResidue()) || []) {
        const entry = this.journal.record('engine-residue', 'clear-ovpn-adapter-residue', item);
        if (!entry) {
          /* M-10 (2057): no durable journal record — skip the change. */
          this._log('ember-host: converge engine-residue: journal record FAILED — OpenVPN adapter residue ' +
            (item.id || item.detail || '') + ' was NOT cleared (journal-before-change does not hold)');
          continue;
        }
        await d.clearOvpnAdapterResidue(item);
        this.journal.settle(entry, 'applied');
        rec.changed++;
        this._log('ember-host: converge engine-residue: cleared OpenVPN adapter residue ' +
          (item.id || item.detail || ''));
      }
    }
    if (!any) this._skip(rec, 'no AWG/OpenVPN residue enumeration seam exists in this build (skip-and-log)');
  }

  /* Step 6 — OpenVPN mgmt pw/log residue sweep (R-18 hook). */
  async _stepOvpnSweep(rec) {
    const d = this.deps;
    if (!d.sweepOvpnResidue) { this._skip(rec, 'no OpenVPN residue sweep is wired in this build (skip-and-log)'); return; }
    const n = await d.sweepOvpnResidue();
    rec.changed = n || 0;
    if (n) this._log('ember-host: converge ovpn-sweep: swept ' + n + ' mgmt pw/log residue file(s) from %TEMP%');
  }

  /* Step 7 — the two ProgramData stores: warp tmp sweep +
   * DACL re-apply (WarpManager.converge, R-23); WG store DACL
   * verify, re-applying when a write left it unprotected
   * (R-21's verify-after-write discipline, at startup). The
   * WG re-apply is journal-before-change: the observed
   * pre-change protection state is recorded first. */
  async _stepStores(rec) {
    const d = this.deps;
    let any = false;
    if (d.warpConverge) {
      any = true;
      const r = await d.warpConverge();
      if (r && (r.swept || r.daclReapplied)) {
        rec.changed++;
        this._log('ember-host: converge stores: warp store converged (swept ' + (r.swept || 0) +
          ' tmp, DACL re-applied: ' + !!r.daclReapplied + ')');
      }
    }
    if (d.wgStoreState) {
      any = true;
      const st = await d.wgStoreState();
      if (st && st.exists && st.known && !st.protected && !d.wgStoreSecure) {
        /* L-18 (2057): the store IS unprotected and the repair
         * seam is absent — that skip is named loudly, never
         * silent: the WG store is left unrepaired. */
        this._log('ember-host: converge stores: wgStoreSecure seam ABSENT — ' +
          'the WG store exists and is NOT protected, but no seam exists to re-apply its DACL; ' +
          'store left UNREPAIRED');
      }
      if (st && st.exists && st.known && !st.protected && d.wgStoreSecure) {
        const entry = this.journal.record('stores', 'wg-store-dacl-reapply', { protected: false });
        if (!entry) {
          /* M-10 (2057): no durable journal record — skip the change. */
          this._log('ember-host: converge stores: journal record FAILED — WG store DACL was NOT ' +
            're-applied (journal-before-change does not hold)');
          return;
        }
        const err = await d.wgStoreSecure();
        this.journal.settle(entry, err ? 'pending' : 'applied');
        if (err) {
          this._log('ember-host: converge stores: WG store DACL re-apply FAILED: ' +
            String((err && err.message) || err));
        } else {
          rec.changed++;
          this._log('ember-host: converge stores: WG store DACL re-applied (it was not protected)');
        }
      }
    }
    if (!any) this._skip(rec, 'neither store seam (warpConverge / wgStoreState) is wired in this build (skip-and-log)');
  }

  /* Step 8 — Lantern residue: naming only. A live daemon is
   * adopted per the ensure-spawn discipline (left running;
   * lantern-manager's start reuses it); a dead one leaves the
   * data dir exactly as found (R-24 never-delete) and the
   * divergence is logged. This step NEVER touches the Lantern
   * data dir. */
  async _stepLantern(rec, summary) {
    const d = this.deps;
    if (!d.lanternState) { this._skip(rec, 'no Lantern state seam is wired in this build (skip-and-log)'); return; }
    const st = await d.lanternState();
    if (st && st.running) {
      summary.adoptedLantern = true;
      this._log('ember-host: converge lantern: lanternd is already running (pid ' + st.pid +
        ') — adopted per the ensure-spawn discipline, left running for lantern-manager');
    } else {
      this._log('ember-host: converge lantern: no live lanternd — its data dir is left untouched ' +
        '(R-24 never-delete); any routes/DNS divergence inside the daemon is its own black box (U-4)');
    }
  }
}

/* Ember's known local SOCKS endpoints — the fixed port block
 * (study §2.7): fronts + second block + UR CLI. A WinINET proxy
 * pointing at 127.0.0.1:<one of these> is Ember's own stranded
 * shape; anything else is foreign. */
const EMBER_KNOWN_SOCKS_PORTS = [10808, 10809, 10810, 10811, 11811, 10812,
  20810, 20862, 20864, 20890, 20891];

/* The loopback hosts of the Ember shape (fix round 2, B-5
 * residue): a block port on any other host — a corporate
 * hostname, a LAN IP — is a FOREIGN proxy. */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

/* parseProxyEndpoints(server) → [{host, port}] | null.
 * Parses a WinINET ProxyServer value PER ENTRY: a plain
 * "host:port", a scheme-prefixed "http://host:port" /
 * "socks=host:port", or a per-protocol list
 * "http=h:1;https=h:2". IPv6 hosts may be bracketed
 * ("[::1]:10811") or bare. Returns null when ANY entry does
 * not parse — the caller fails closed. */
function parseProxyEndpoints(server) {
  if (typeof server !== 'string' || !server.trim()) return null;
  const out = [];
  for (const rawEntry of server.split(';')) {
    let entry = rawEntry.trim();
    if (!entry) continue;
    const eq = entry.indexOf('=');
    if (eq > 0 && !entry.slice(0, eq).includes(':')) entry = entry.slice(eq + 1).trim();
    entry = entry.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
    let host = null, port = null;
    if (entry.startsWith('[')) {
      const close = entry.indexOf(']');
      if (close < 0 || entry[close + 1] !== ':') return null;
      host = entry.slice(1, close);
      port = Number(entry.slice(close + 2));
    } else {
      const first = entry.indexOf(':');
      const last = entry.lastIndexOf(':');
      if (last < 0) return null;
      /* bare IPv6: more than one colon — the port follows the LAST one */
      host = entry.slice(0, last);
      port = Number(entry.slice(last + 1));
      if (first !== last && !/^[0-9a-f:]+$/i.test(host)) return null;
    }
    host = String(host || '').trim().toLowerCase();
    if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
    out.push({ host, port });
  }
  return out.length ? out : null;
}

module.exports = { Converge, Journal, AETHER_JOURNAL_FRESH_MS, JOURNAL_FILE, defaultStateDir,
  EMBER_KNOWN_SOCKS_PORTS, LOOPBACK_HOSTS, parseProxyEndpoints };
