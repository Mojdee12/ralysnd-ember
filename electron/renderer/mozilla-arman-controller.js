'use strict';

/**
 * Mozilla renderer controller — armanlife/firefox-vpn-client, ported to JS.
 *
 * SOURCE: armanlife/firefox-vpn-client @ feb27ff ("1.0.21"), primary reference
 * ~/workspace/ember-app/mozilla-ref/arman. Full delta table:
 * ~/workspace/ember-app/build2060-mozilla-delta.md (BLOCKING GATE).
 *
 * Arman anchors: core_controller.dart (poll + actions), signin_dialog.dart
 * (sign-in flow), servers_page.dart (locations + ping), models.dart
 * (SignInState steps / errors). Each method carries its anchor.
 *
 * FROZEN EMBER-ONLY contracts carried verbatim in behaviour (no arman
 * equivalent — delta study §4): the PKCE-code browser sign-in (flow contract
 * §2), the bootstrap drive (delta2049 D1–D9), the traffic proof (2054 F2),
 * the sign-in-partition clear on sign-out (2048 G5 L5), the ping gate
 * (2056 WS-A A2), the deliberate-DELETE-only cancel rule (2053 M4).
 *
 * NOT in this module: auto-connect (forbidden, standing law), autostart,
 * telemetry, activity/destination logging, DNS changes (DNS stays v2rayNG
 * verbatim — the driver never touches it).
 *
 * DEPENDENCY INJECTION: the controller never imports Electron, the host, or
 * the other engines. The coordinator supplies `deps`:
 *   deps.api — MozillaCoreApi surface (or the host HTTP bridge with the same
 *     methods): status, accounts, test, restartProxy, activateAccount,
 *     setAccountEnabled, refreshAccount, removeAccount, setAccountOrder,
 *     startSignInPassword, startSignInAgain, startBrowserSignInPKCE,
 *     signInState, answerSignIn, answerBrowserSignIn, cancelSignIn,
 *     setSystemProxy, setPower, retry, exitCore, loginLink, locations,
 *     setLocation, pingLocationsLive, logs, settings, saveSettings,
 *     prepareBootstrap, saveBootstrapRelay.
 *   deps.donorWaitMs — optional test seam for the donor wait bound.
 *   deps.ensureCoreRunning() — start/adopt the core, then resolve.
 *   deps.openSignInView(authUrl) — open the app-controlled sign-in view
 *     (main.js sign-in view, shared predicate); resolves {code,state,error}
 *     on intercept, null when the user backs out, {superseded:true} when
 *     superseded. The view itself is the coordinator's (shared file).
 *   deps.promptAnswer(step, state) — ask the user for a need_* answer;
 *     resolves the typed string, or null when dismissed.
 *   deps.getBootstrapChoice() — persisted donor choice
 *     ('off'|'psiphon'|'v2ray'|'warp'|'relay'), default 'off'.
 *   deps.donorStart(donor) — start the donor engine; resolves a face
 *     { isUp: () => boolean }.
 *   deps.donorStop(donor, face) — stop a donor the handoff started.
 *   deps.donorSocksAddress(donor) — live-derived loopback SOCKS address
 *     ('127.0.0.1:<port>') or null; never a hardcoded literal in this file.
 *   deps.tcpProbe(host, port) — resolves true when a TCP connect succeeds.
 *   deps.trafficProof() — one real HTTPS fetch through the core's proxy +
 *     status confirmation; resolves evidence, rejects with named words.
 *   deps.clearSignInStorage() — clear the ember-mozilla-signin partition.
 *   deps.onStatus(status, accounts) — optional; called after each poll.
 *   deps.now() — optional; defaults to Date.now.
 *
 * The module is framework-free and loads in Node (tests) and in the
 * renderer (UMD export at the bottom).
 */

const MOZILLA_CREDIT_TEXT = 'Mozilla VPN engine by armanlife — firefox-vpn-client';

// arman: models.dart SignInStep / SignInError (steps verbatim; 'need_browser'
// is the Ember-only extra step — vendored signin_flow.go:42 stepBrowser).
const SIGN_IN_STEPS = Object.freeze({
  working: 'working',
  needBrowser: 'need_browser',
  needEmailCode: 'need_email_code',
  needTotp: 'need_totp',
  needUnblockCode: 'need_unblock_code',
  needCaptcha: 'need_captcha',
  needEmailLink: 'need_email_link',
  done: 'done',
  failed: 'failed',
  cancelled: 'cancelled',
});

const SIGN_IN_ERRORS = Object.freeze({
  noAccount: 'no_account',
  wrongPassword: 'wrong_password',
  noPassword: 'no_password',
  tooManyAttempts: 'too_many_attempts',
  unblockCodeRejected: 'unblock_code_rejected',
  wrongCode: 'wrong_code',
  wrongTotp: 'wrong_totp',
  tooManyCodes: 'too_many_codes',
  timedOut: 'timed_out',
  network: 'network',
  blocked: 'blocked',
  tokenBlocked: 'token_blocked',
});

const FINISHED_STEPS = new Set([
  SIGN_IN_STEPS.done, SIGN_IN_STEPS.failed, SIGN_IN_STEPS.cancelled,
]);

const NEEDS_ANSWER_STEPS = new Set([
  SIGN_IN_STEPS.needEmailCode,
  SIGN_IN_STEPS.needTotp,
  SIGN_IN_STEPS.needUnblockCode,
  SIGN_IN_STEPS.needCaptcha,
]);

// arman: core_controller.dart:15-16 pollInterval = 2 s.
const STATUS_POLL_MS = 2000;
// arman: signin_dialog.dart + browser_signin.dart — sign-in state poll 1 s.
const SIGN_IN_POLL_MS = 1000;
// arman: core_controller.dart:249-268 setOn confirm loop 20 x 150 ms.
const SET_ON_POLL_COUNT = 20;
const SET_ON_POLL_MS = 150;
// Frozen Ember bootstrap (delta2049 §1.5/§1.7): freshness >= 5 min; donor
// dual-proof wait 60 s / 600 ms.
const PASS_FRESH_MS = 5 * 60 * 1000;
const DONOR_WAIT_MS = 60 * 1000;
const DONOR_POLL_MS = 600;
// Frozen Ember traffic proof (2054 F2): 45 s bound.
const TRAFFIC_PROOF_MS = 45 * 1000;
// arman: core_controller.dart _retestFirst 5 s, _retestMax 1 min.
const RETEST_FIRST_MS = 5 * 1000;
const RETEST_MAX_MS = 60 * 1000;
// Bootstrap prepare timeout class: slow 60 s (delta2049 §2 non-deltas).
const BOOTSTRAP_TIMEOUT_MS = 60 * 1000;

// arman: models.dart CoreStatus.proxyOn (DERIVED — the status JSON has no
// proxy_on / proxy.on field; the vendored core's StatusView carries
// connect_pending, connect_failure and state.phase instead):
//   connectPending || (connectFailure is empty && state.phase != 'off')
function mozillaProxyOn(status) {
  if (!status || typeof status !== 'object') return false;
  if (status.connect_pending === true) return true;
  const failure = typeof status.connect_failure === 'string' ? status.connect_failure : '';
  const phase = status.state && typeof status.state.phase === 'string' ? status.state.phase : '';
  return failure === '' && phase !== 'off';
}

// arman: models.dart CoreStatus.confirmedBy / isCurrentTest. A test confirms
// the running proxy when it passed since the proxy started, with no
// connection to Mozilla failing after it.
function mozillaConfirmedBy(status, test) {
  if (!status || !test) return false;
  if (status.connect_pending === true) return false;
  if (!mozillaProxyOn(status)) return false;
  const phase = status.state && typeof status.state.phase === 'string' ? status.state.phase : '';
  if (phase !== 'running') return false;
  const proxy = status.proxy;
  if (!proxy || typeof proxy !== 'object') return false;
  const at = test.at ? Date.parse(test.at) : NaN;
  if (Number.isNaN(at)) return false;
  if (test.ok !== true) return false;
  if (status.no_network === true) return false;
  const started = proxy.started_at ? Date.parse(proxy.started_at) : NaN;
  if (!Number.isNaN(started) && at < started) return false;
  const changed = status.network_changed_at ? Date.parse(status.network_changed_at) : NaN;
  if (!Number.isNaN(changed) && at < changed) return false;
  const wakeError = typeof proxy.wake_error === 'string' ? proxy.wake_error : '';
  const failedAt = proxy.wake_failed_at ? Date.parse(proxy.wake_failed_at) : NaN;
  if (wakeError !== '' && !Number.isNaN(failedAt) && failedAt > at) return false;
  return true;
}
// Shared freshness predicate (delta2049 D6): the same predicate gates the
// connect handoff and paints the page copy, so they cannot disagree.
function mozillaPassFreshEnough(passExpiresAt, nowMs) {
  const exp = Number(passExpiresAt) || 0;
  if (exp <= 0) return false;
  return exp * 1000 - (nowMs || Date.now()) >= PASS_FRESH_MS;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class MozillaArmanController {
  constructor(deps) {
    this.deps = deps || {};
    this.api = this.deps.api || null;
    this.status = null;
    this.accounts = null;
    this.unavailable = null;
    this._statusTimer = null;
    this._quickTimer = null;
    this._polling = false;
    this._tick = 0;
    this._failures = 0;
    this._disposed = false;
    // Sign-in flow state (arman: signin_dialog.dart _SignInDialogState).
    this._signInFlow = null; // one in-flight mozillaSignInFlow at a time
    this._deletedSignInIds = new Set(); // exactly one DELETE per flow (2053 M4)
    this._promptedSteps = new Map(); // step instance key -> prompt count
    // Bootstrap state (delta2049 §1.7, mobile mozilla_bootstrap.dart).
    this._bootstrapGen = 0;
    this._bootstrapCancelEpoch = 0; // bumped ONLY by explicit cancel (Moz-2)
    this._prepareFlight = null; // single-flight join handle {force, promise}
    this._startingDonor = null;
    this._activeDonorFace = null;
    // Connection-test retest backoff (arman: core_controller _retest*).
    this._test = null;
    this._retestAt = null;
    this._retestDelay = RETEST_FIRST_MS;
    this._seenConnection = null;
    this.testing = false;
    this.switchingProxy = false;
    // Ping single-flight (arman: servers_page.dart _test run id).
    this._pingRunId = 0;
    this._pingCancel = null;
  }

  // -- credit ---------------------------------------------------------------
  creditLine() { return MOZILLA_CREDIT_TEXT; }
  creditData() {
    return {
      engine: 'Mozilla',
      source: 'armanlife/firefox-vpn-client',
      commit: 'feb27ff',
      licence: 'GPL-3.0',
      text: MOZILLA_CREDIT_TEXT,
    };
  }

  nowMs() {
    return typeof this.deps.now === 'function' ? this.deps.now() : Date.now();
  }

  _requireApi() {
    if (!this.api) throw new Error('Mozilla core is not available');
    return this.api;
  }

  // -- status polling (arman: core_controller.dart start/refresh) ----------
  // Reads the status, and the accounts every third tick (the core reads them
  // from disk). One failed read while the core answered is retried at once.
  startStatusPolling() {
    if (this._statusTimer) return;
    this._statusTimer = setInterval(() => { this.refresh().catch(() => {}); }, STATUS_POLL_MS);
    this.refresh().catch(() => {});
  }

  stopStatusPolling() {
    if (this._statusTimer) { clearInterval(this._statusTimer); this._statusTimer = null; }
    if (this._quickTimer) { clearTimeout(this._quickTimer); this._quickTimer = null; }
  }

  async refresh({ accountsToo = false } = {}) {
    if (this._polling || this._disposed) return;
    this._polling = true;
    try {
      const api = this._requireApi();
      const next = await api.status();
      const readAccounts = accountsToo || this.accounts === null || this._tick % 3 === 0;
      this._tick += 1;
      this.status = next;
      this._retestUnconfirmed(next);
      if (readAccounts) this.accounts = await api.accounts();
      this.unavailable = null;
      this._failures = 0;
    } catch (err) {
      const status = err && err.statusCode;
      if (status === 401 || status === 403) {
        // The token changed (another core took the address); find it again.
        this._lost({ problem: 'refused', detail: err.message || '' });
      } else if (this.unavailable === null && this.status !== null && this._failures === 0) {
        this._failures += 1;
      } else {
        this._lost({ problem: 'notAnswering', detail: err && err.message ? err.message : String(err) });
      }
    } finally {
      this._polling = false;
      if (!this._disposed) {
        if (typeof this.deps.onStatus === 'function') {
          try { this.deps.onStatus(this.status, this.accounts); } catch { /* page paint must not break the poll */ }
        }
        if ((this.unavailable && this.unavailable.problem === 'starting') || this._failures > 0) {
          if (this._quickTimer) clearTimeout(this._quickTimer);
          this._quickTimer = setTimeout(() => { this.refresh().catch(() => {}); }, 250);
        }
      }
    }
  }

  _lost(problem) {
    this._failures = 0;
    this.unavailable = problem;
  }

  // -- core ensure (delta2049 D7) ------------------------------------------
  // The account paint path ensures the core is running first; "did not
  // answer" is then reserved for a core that genuinely fails after start.
  async ensureCoreRunning() {
    if (typeof this.deps.ensureCoreRunning === 'function') {
      await this.deps.ensureCoreRunning();
    }
    await this.refresh({ accountsToo: true });
  }

  async guardianStatus() {
    await this.ensureCoreRunning();
    return this._requireApi().status();
  }

  // -- connection test + retest (arman: core_controller runTest /
  // _retestUnconfirmed / _refreshDelay without delay(): POST /api/delay does
  // not exist in the vendored core, so no re-measure call is made here) -----
  async runTest() {
    this.testing = true;
    try {
      this._test = await this._requireApi().test();
      return this._test;
    } finally {
      this.testing = false;
      this._retestAt = Date.now() + (this._retestAt === null
        ? RETEST_FIRST_MS
        : Math.floor(this._retestDelay / 2));
    }
  }

  _confirmedBy(status) {
    const test = this._test || (status && status.last_test) || null;
    return mozillaConfirmedBy(status, test);
  }

  _retestUnconfirmed(status) {
    if (!status) return;
    const phase = status.state && status.state.phase;
    const connection = phase === 'running' && status.proxy && status.proxy.started_at
      ? `${status.proxy.started_at}|${status.network_changed_at || ''}`
      : null;
    if (connection !== this._seenConnection) {
      this._seenConnection = connection;
      this._retestAt = null;
      this._retestDelay = RETEST_FIRST_MS;
    }
    const proxyOn = mozillaProxyOn(status);
    if (!proxyOn || phase !== 'running' || this.testing || this.switchingProxy) return;
    if (status.no_network) return;
    if (status.auto_connecting || status.connect_pending) return;
    if (this._confirmedBy(status)) {
      this._retestAt = null;
      this._retestDelay = RETEST_FIRST_MS;
      return;
    }
    const now = Date.now();
    if (this._retestAt !== null && now < this._retestAt) return;
    this._retestAt = now + this._retestDelay;
    const doubled = this._retestDelay * 2;
    this._retestDelay = doubled > RETEST_MAX_MS ? RETEST_MAX_MS : doubled;
    this.runTest().catch(() => {});
  }

  async retryNow() {
    try { await this._requireApi().retry(); } catch { /* next poll says so */ }
  }

  async restartProxy() {
    await this._requireApi().restartProxy();
    await this.refresh({ accountsToo: true });
  }

  // -- power / connect (arman: core_controller.dart setOn) ------------------
  // Turns the proxy on or off and waits, briefly, until the core reports it
  // (20 x 150 ms) or a connect failure.
  async setOn(on) {
    this.switchingProxy = true;
    try {
      const api = this._requireApi();
      await api.setPower(on);
      for (let i = 0; i < SET_ON_POLL_COUNT; i += 1) {
        const next = await api.status();
        this.status = next;
        // arman: core_controller.dart setOn — break when the core reports
        // the requested power state, or a connect failure while turning on.
        // proxyOn is the DERIVED getter (models.dart), not a JSON field.
        const failure = next.connect_failure || '';
        if (mozillaProxyOn(next) === on || (on && failure !== '')) break;
        await sleep(SET_ON_POLL_MS); // eslint-disable-line no-await-in-loop
      }
    } finally {
      this.switchingProxy = false;
      await this.refresh({ accountsToo: true }).catch(() => {});
    }
  }

  async setSystemProxy(mode) {
    await this._requireApi().setSystemProxy(mode);
    await this.refresh({ accountsToo: true });
  }

  // -- connect with the frozen handoff (delta2049 D1) ----------------------
  // Connect tap: prepareIfNeeded() BEFORE the core is told to connect.
  // failed -> abort with the verdict sentence; cancelled -> quiet abort.
  // Connected is earned only on the traffic proof (2054 F2).
  async connect() {
    /* BUILD 2067 fix ADV5-1 (audit sibling): the cancel epoch
     * is captured before prepare and rechecked after every
     * await before setOn(true) — a cancel landing during the
     * ensureCoreRunning await after a proceed verdict used to
     * turn the proxy on after the cancelling stop's
     * disconnect (the outer stale teardown disconnected it
     * again, but the proxy-on-after-cancel window was real).
     * The epoch (not _bootstrapGen) is the predicate: prepare
     * itself bumps the generation, only an explicit cancel /
     * cascade bumps the epoch. */
    const epoch = this._bootstrapCancelEpoch;
    const verdict = await this.prepareIfNeeded();
    if (verdict.status === 'failed') {
      throw new Error(verdict.message || 'Bootstrap failed.');
    }
    if (verdict.status === 'cancelled' || epoch !== this._bootstrapCancelEpoch) {
      return { connected: false, cancelled: true };
    }
    await this.ensureCoreRunning();
    if (epoch !== this._bootstrapCancelEpoch) {
      return { connected: false, cancelled: true };
    }
    await this.setOn(true);
    const evidence = await this._trafficProof();
    return { connected: true, evidence };
  }

  async disconnect() {
    await this.setOn(false);
    return { connected: false };
  }

  // Frozen Ember traffic proof (2054 F2): one real HTTPS fetch through the
  // core's proxy + status confirmation, 45 s bound. The host performs the
  // fetch (deps.trafficProof); this controller only requires it.
  async _trafficProof() {
    if (typeof this.deps.trafficProof !== 'function') {
      throw new Error('Traffic proof is not available.');
    }
    const proof = await Promise.race([
      this.deps.trafficProof(),
      sleep(TRAFFIC_PROOF_MS).then(() => {
        throw new Error('Traffic proof timed out after 45 seconds.');
      }),
    ]);
    if (!proof || proof.ok !== true) {
      throw new Error((proof && proof.error) || 'Traffic proof failed.');
    }
    return proof;
  }

  // -- bootstrap drive (delta2049 D1-D9; arman has NONE of this) ------------
  bootstrapDonor() {
    const choice = typeof this.deps.getBootstrapChoice === 'function'
      ? this.deps.getBootstrapChoice()
      : 'off';
    return ['off', 'psiphon', 'v2ray', 'warp', 'relay'].includes(choice) ? choice : 'off';
  }

  passFreshEnough(passExpiresAt, nowMs) {
    return mozillaPassFreshEnough(passExpiresAt, nowMs === undefined ? this.nowMs() : nowMs);
  }

  bootstrapStatusLine(status) {
    const st = status || this.status;
    const exp = st && typeof st.pass_expires_at === 'number' ? st.pass_expires_at : 0;
    const fresh = this.passFreshEnough(exp);
    const donor = this.bootstrapDonor();
    if (exp <= 0) return `No Guardian pass stored. Bootstrap via ${donor}.`;
    if (fresh) return `Guardian pass fresh. Bootstrap via ${donor}.`;
    return `Guardian pass expires soon. Bootstrap via ${donor}.`;
  }

  // prepareIfNeeded({force}) — the port of mobile mozilla_bootstrap.dart:210.
  // Call sites: connect tap (gated), "Prepare now" (force), Settings
  // "Guardian pass" row (force), manual ping gate. Never at core start,
  // app launch, page-open auto-ping (Moz-2: opening the page must not
  // start a donor), or before/during sign-in.
  // BUILD 2065 F2c (Moz-2): concurrent prepares JOIN one flight instead
  // of each bumping _bootstrapGen and cancelling the other (manual ping
  // vs connect tap silently aborting each other). A force caller joining
  // a non-force flight waits for it to settle, re-checks the cancel
  // epoch AFTER the wait, then re-runs forced — two queued forces
  // collapse (the second joins the first's forced flight). Explicit
  // cancel still wins: it bumps the epoch, so a queued force never
  // starts a donor after the user stopped.
  async prepareIfNeeded({ force = false } = {}) {
    const flight = this._prepareFlight;
    if (flight) {
      /* BUILD 2067 fix ADV5-1 (audit sibling): a flight that
       * started BEFORE the latest cancel is doomed — its
       * verdict is already cancelled whatever it returns, and
       * a caller arriving after the cancel (the reconnect tap)
       * joining it would inherit that cancelled verdict and
       * silently never connect. Such a caller queues behind
       * the doomed flight exactly like a force caller joining
       * a non-force flight: wait for it to settle, re-check
       * the epoch (a cancel during the wait is this caller's
       * own cancel), then re-run fresh. */
      const doomed = flight.epoch !== this._bootstrapCancelEpoch;
      if (!doomed && (!force || flight.force)) return flight.promise;
      const epoch = this._bootstrapCancelEpoch;
      await flight.promise.catch(() => {});
      if (epoch !== this._bootstrapCancelEpoch) return { status: 'cancelled' };
      return this.prepareIfNeeded({ force });
    }
    const promise = this._prepareIfNeededInner({ force });
    const mine = { force: !!force, promise, epoch: this._bootstrapCancelEpoch };
    this._prepareFlight = mine;
    try { return await promise; }
    finally { if (this._prepareFlight === mine) this._prepareFlight = null; }
  }

  async _prepareIfNeededInner({ force = false } = {}) {
    const gen = ++this._bootstrapGen;
    const cancelled = () => gen !== this._bootstrapGen;
    try {
      await this.ensureCoreRunning();
      if (cancelled()) return { status: 'cancelled' };
      const status = await this._requireApi().status();
      /* BUILD 2067 fix ADV5-1 (round-5 High): the status read
       * is an await boundary too — without this recheck a
       * cancel landing during it still returned 'proceed'
       * from the donor-off and fresh-pass returns below (and
       * the forced donor-off proceed/failed pair), and the
       * funnel started the connect after the user's cancel
       * and its Idle paint. Every return reachable from here
       * without another await is covered by this one check;
       * the relay/donor paths recheck after their own awaits. */
      if (cancelled()) return { status: 'cancelled' };
      const donor = this.bootstrapDonor();
      if (!force && donor === 'off') return { status: 'proceed' };
      if (!force && this.passFreshEnough(status.pass_expires_at)) {
        return { status: 'proceed' };
      }
      if (donor === 'relay') {
        const prepared = await this._prepareRelay();
        if (cancelled()) return { status: 'cancelled' };
        return prepared;
      }
      if (donor === 'off') {
        /* BUILD 2060 (Low-3): the connect gate (force=false)
         * already returned 'proceed' above, so reaching here
         * means a FORCED (manual) prepare. With a fresh pass
         * there is nothing to do (proceed); with a STALE pass
         * and no donor there is no egress to bootstrap through
         * — fail honestly and name the donor choice, never a
         * false "prepared". Regression lock: repair2049e Low-3. */
        if (this.passFreshEnough(status.pass_expires_at)) return { status: 'proceed' };
        return { status: 'failed', message: 'Bootstrap via off failed: no donor is chosen to prepare through.' };
      }
      return await this._prepareViaDonor(donor, gen);
    } catch (err) {
      if (cancelled()) return { status: 'cancelled' };
      // Build 2074: CoreApiException and any other throw collapse to the
      // plain sentence; raw core text stays in core diagnostics.
      return { status: 'failed', message: `Bootstrap via ${this.bootstrapDonor()} failed.` };
    }
  }

  // The donor lifecycle (delta2049 §1.7): start the donor -> dual-proof
  // wait (reported-up AND TCP-accept on its SOCKS, 60 s / 600 ms) ->
  // prepare -> stop the donor in a finally. A borrowed live donor is never
  // stopped (2054 F2).
  async _prepareViaDonor(donor, gen) {
    const cancelled = () => gen !== this._bootstrapGen;
    let face = null;
    let owned = false;
    let result;
    try {
      const started = await this._startDonor(donor);
      face = started.face;
      owned = started.owned;
      if (cancelled()) result = { status: 'cancelled' };
      else {
        const socks = typeof this.deps.donorSocksAddress === 'function'
          ? this.deps.donorSocksAddress(donor, face)
          : null;
        if (!socks) result = { status: 'failed', message: `Bootstrap via ${donor} failed.` };
        else {
          await this._waitForDonor(donor, face, socks);
          if (cancelled()) result = { status: 'cancelled' };
          else {
            await this._prepare({ socks });
            result = cancelled() ? { status: 'cancelled' } : { status: 'proceed' };
          }
        }
      }
    } finally {
      if (face && owned) {
        await this._stopDonor(donor, face).catch(() => {});
      }
    }
    /* BUILD 2067 fix ADV5-1 (audit: every await in prepare):
     * the owned-donor stop in the finally is itself an await
     * boundary — a verdict computed before it (proceed, or
     * the no-socks failed) used to be delivered after a
     * cancel landing during the donor stop. The verdict is
     * only final once the finally has settled; a cancel by
     * then overrides it, exactly as the catch path does.
     * (Throws still propagate through the finally to the
     * caller's catch, which rechecks cancelled there.) */
    if (cancelled()) return { status: 'cancelled' };
    return result;
  }

  async _startDonor(donor) {
    if (typeof this.deps.donorStart !== 'function') {
      throw new Error(`Bootstrap via ${donor} failed.`);
    }
    /* BUILD 2060 (Blocker): the exemption window must open
     * BEFORE the await — the donor's own cascade fires DURING
     * its start (the hook runs the donor's start, which emits
     * the cascade), and the old code set _startingDonor only
     * after the await returned, so the exemption never applied
     * and every self-cascade cancelled the prepare.
     * Regression lock: repair2049's self-cascade leg. */
    this._startingDonor = donor;
    let face;
    try {
      face = await this.deps.donorStart(donor);
    } catch (e) {
      if (this._startingDonor === donor) this._startingDonor = null;
      throw e;
    }
    // The hook reports whether the donor was already live (borrowed) or was
    // started by this handoff (owned). Borrowed donors are never stopped.
    const owned = !(face && face.borrowed === true);
    this._activeDonorFace = face;
    return { face, owned };
  }

  async _stopDonor(donor, face) {
    if (typeof this.deps.donorStop === 'function') {
      await this.deps.donorStop(donor, face);
    }
    if (this._activeDonorFace === face) this._activeDonorFace = null;
    if (this._startingDonor === donor) this._startingDonor = null;
  }

  // arman: core_controller.dart _waitForDonor equivalent is the bootstrap
  // dual-proof wait (delta2049 §1.7): 60 s / 600 ms. donorWaitMs is a test
  // seam (the old controller had donorWaitMs/donorPollMs seams).
  async _waitForDonor(donor, face, socks) {
    const waitMs = typeof this.deps.donorWaitMs === 'number' ? this.deps.donorWaitMs : DONOR_WAIT_MS;
    const deadline = Date.now() + waitMs;
    const [host, portText] = String(socks).split(':');
    const port = Number.parseInt(portText, 10);
    for (;;) {
      const up = face && typeof face.isUp === 'function' ? face.isUp() : false;
      let accepts = false;
      if (typeof this.deps.tcpProbe === 'function') {
        try { accepts = await this.deps.tcpProbe(host || '127.0.0.1', port); } catch { accepts = false; }
      }
      if (up && accepts) return;
      if (Date.now() >= deadline) {
        throw new Error(`Bootstrap via ${donor} failed.`);
      }
      await sleep(DONOR_POLL_MS); // eslint-disable-line no-await-in-loop
    }
  }

  // ONLY send is {socks} or {relay:true}; a bare {} is NEVER sent (D2).
  // The core refuses a bare {} with 400 "choose a bootstrap egress...".
  async _prepare(body) {
    const api = this._requireApi();
    const res = await withTimeoutMs(api.prepareBootstrap(body), BOOTSTRAP_TIMEOUT_MS);
    if (!res || res.ok !== true) {
      const message = (res && res.error) || 'Bootstrap failed.';
      throw new Error(message);
    }
    return res;
  }

  async _prepareRelay() {
    try {
      await this._prepare({ relay: true });
      return { status: 'proceed' };
    } catch (err) {
      // The relay's precondition 400 surfaces verbatim (delta2049 §1.2).
      const message = err && err.message ? err.message : '';
      if (/no Worker relay is saved/i.test(message)) return { status: 'failed', message };
      return { status: 'failed', message: 'Bootstrap via relay failed.' };
    }
  }

  async saveRelay(url, key) {
    const api = this._requireApi();
    return api.saveBootstrapRelay(url, key);
  }

  // Cancellation (delta2049 D9): generation bump; every await re-checks.
  // cancelFromCascade: a cascade from the donor engine itself during its own
  // start must NOT abort the prepare (2098 V-1); any other cascade cancels.
  cancelPrepare() { this._bootstrapGen += 1; this._bootstrapCancelEpoch += 1; }

  cancelPrepareFromCascade(fromEngine) {
    if (fromEngine && fromEngine === this._startingDonor) return;
    this._bootstrapGen += 1; this._bootstrapCancelEpoch += 1;
  }

  // -- sign-in flow (arman: signin_dialog.dart; frozen PKCE contract) -------
  // One user act -> one session -> poll it at 1 s and answer it in place ->
  // cancel only when the user closes the sign-in surface (or deliberately
  // re-logs-in inside it). Anything else does not exist in the reference.
  async mozillaSignInFlow({ openSignInView, answerPrompt, onState } = {}) {
    if (this._signInFlow) return this._signInFlow.promise;
    const flow = { promise: null, cancelled: false };
    flow.promise = this._runSignInFlow({
      openSignInView: openSignInView || this.deps.openSignInView,
      answerPrompt: answerPrompt || this.deps.promptAnswer,
      onState,
    }).finally(() => {
      if (this._signInFlow === flow) this._signInFlow = null;
    });
    this._signInFlow = flow;
    return flow.promise;
  }

  async _runSignInFlow({ openSignInView, answerPrompt, onState }) {
    const api = this._requireApi();
    await this.ensureCoreRunning();
    // Start exactly one session for this user act.
    const started = await api.startBrowserSignInPKCE();
    const id = started && started.id;
    if (!id) throw new Error('Sign-in did not start.');
    const ctx = { id, viewResult: undefined, viewDone: false, superseded: false, viewOpenError: null };
    if (typeof onState === 'function') {
      try { onState(started); } catch { /* paint must not break the flow */ }
    }
    const authUrl = started.auth_url || '';
    // Open the app-controlled view on the core's auth_url. The view
    // intercepts the success-prefix navigation and returns {code,state} or
    // {error}; null when the user backs out. (No URL gate here: the old
    // /oauth/authorize gate is the 2052 bug — the core issues
    // /authorization, and the shared predicate in signin-view-gate.cjs is
    // the only gate, in main.js.)
    // No view function at all: the session is left to the core's own
    // 15-minute bound — NO DELETE here, because no user act cancelled it
    // (S-5: the core ends abandoned sign-ins itself).
    if (authUrl && typeof openSignInView !== 'function') {
      throw new Error('Sign-in view is not available.');
    }
    let viewPromise = null;
    let viewOpened = false;
    if (typeof openSignInView === 'function' && authUrl) {
      viewOpened = true;
      viewPromise = openSignInView(authUrl).then(
        (result) => { ctx.viewResult = result; ctx.viewDone = true; return result; },
        /* BUILD 2060 (M4): a view that FAILS TO OPEN is a host
         * failure, not a user back-out — keep the rejection so
         * the poll loop throws it WITHOUT a session DELETE
         * (the old code mapped every rejection to null, so a
         * refused open DELETEs the session like a deliberate
         * cancel). A null RESULT (user closed the view) still
         * takes the back-out branch below. */
        (err) => { ctx.viewOpenError = err; ctx.viewDone = true; return null; },
      );
    } else {
      ctx.viewDone = true;
    }
    try {
      for (;;) {
        // 1 s poll until a terminal step (arman: signin_dialog _read).
        // A read that throws is retried on the next tick.
        let state = null;
        try {
          state = await api.signInState(id);
        } catch (err) {
          if (err && err.statusCode === 404) {
            // The session ended core-side (15-min bound / retention).
            return { status: 'failed', error: 'timed_out', message: 'The sign-in session ended.' };
          }
          await sleep(SIGN_IN_POLL_MS);
          continue; // eslint-disable-line no-continue
        }
        if (typeof onState === 'function') {
          try { onState(state); } catch { /* paint must not break the flow */ }
        }
        if (state.step === SIGN_IN_STEPS.done) {
          await this.refresh({ accountsToo: true }).catch(() => {});
          return { status: 'done', accountId: state.account_id || '', email: state.email || '' };
        }
        if (state.step === SIGN_IN_STEPS.failed) {
          return {
            status: 'failed',
            error: state.error_code || '',
            message: state.error || 'Sign-in failed.',
          };
        }
        if (state.step === SIGN_IN_STEPS.cancelled) {
          return { status: 'cancelled' };
        }
        if (state.step === SIGN_IN_STEPS.needBrowser && ctx.viewDone) {
          /* BUILD 2060 (M4): the view never opened — fail with
           * the host's own words, no session DELETE. */
          if (ctx.viewOpenError) throw ctx.viewOpenError;
          // The view settled: hand the intercepted result to the core.
          // (Only reachable when a view was actually opened; without a view
          // the flow throws above instead of cancelling a session nobody
          // closed.)
          const result = ctx.viewResult;
          if (!viewOpened) {
            await sleep(SIGN_IN_POLL_MS);
            continue; // eslint-disable-line no-continue
          }
          if (result === null || result === undefined) {
            // The user backed out: deliberate cancel (S-5 site 1).
            await this._deleteSignInSession(id);
            return { status: 'cancelled' };
          }
          if (result && result.superseded) {
            ctx.superseded = true;
            await this._deleteSignInSession(id);
            return { status: 'cancelled' };
          }
          await api.answerBrowserSignIn(id, result);
          ctx.viewDone = false; // keep polling for the exchange outcome
          ctx.viewResult = undefined;
          // Re-open the view only if the core asks for the browser again.
          viewPromise = null;
        }
        if (NEEDS_ANSWER_STEPS.has(state.step)) {
          const key = `${id}:${state.step}`;
          const count = this._promptedSteps.get(key) || 0;
          // need_* prompts once per step instance + one re-prompt (2053).
          if (count < 2 && typeof answerPrompt === 'function') {
            this._promptedSteps.set(key, count + 1);
            const value = await answerPrompt(state.step, state);
            if (value === null || value === undefined || String(value).trim() === '') {
              // Prompt dismissed: deliberate cancel (S-5 site 3).
              await this._deleteSignInSession(id);
              return { status: 'cancelled' };
            }
            try {
              await api.answerSignIn(id, String(value).trim());
            } catch (err) {
              // 409 (not waiting) or a wrong answer: the next poll shows
              // the core's own step; a wrong code re-prompts once (count).
              if (err && err.statusCode !== 409) throw err;
            }
          }
        }
        await sleep(SIGN_IN_POLL_MS);
      }
    } finally {
      if (viewPromise && typeof viewPromise.cancel === 'function') {
        try { viewPromise.cancel(); } catch { /* view already gone */ }
      }
    }
  }

  // Exactly one DELETE per flow (2053 M4). Deliberate user acts only.
  async _deleteSignInSession(id) {
    if (!id || this._deletedSignInIds.has(id)) return;
    this._deletedSignInIds.add(id);
    try {
      await this._requireApi().cancelSignIn(id);
    } catch {
      // The core ends abandoned sign-ins itself (arman: signin_dialog _close).
    }
  }

  // Close the sign-in surface. Cancellation is driven by the view result
  // itself (null on user back-out -> one DELETE in _runSignInFlow); this
  // hook deliberately issues NO DELETE of its own, so a page close can never
  // become a second cancel. When the page closes, the host closes the view,
  // the view resolves null, and the flow DELETEs exactly once.
  async closeSignInFlow() {
    return Promise.resolve();
  }

  // Lifecycle teardown when the page is left: NEVER DELETEs (arman:
  // dispose() only stops the poll timer; the core ends abandoned sign-ins
  // itself). The in-flight flow is left to finish on its own poll.
  abandonSignInFlow() {
    return Promise.resolve();
  }

  // Password sign-in through the same poll/answer machinery.
  async signInWithPassword(email, password, { answerPrompt, onState } = {}) {
    const api = this._requireApi();
    await this.ensureCoreRunning();
    const started = await api.startSignInPassword(email, password);
    return this._followSignIn(started, { answerPrompt, onState });
  }

  // Re-sign-in with the stored password; 409 when the core has none.
  async signInAgain(accountId, { answerPrompt, onState } = {}) {
    const api = this._requireApi();
    await this.ensureCoreRunning();
    const started = await api.startSignInAgain(accountId);
    return this._followSignIn(started, { answerPrompt, onState });
  }

  async _followSignIn(started, { answerPrompt, onState } = {}) {
    const api = this._requireApi();
    const id = started && started.id;
    if (!id) throw new Error('Sign-in did not start.');
    const prompt = answerPrompt || this.deps.promptAnswer;
    for (;;) {
      let state = null;
      try {
        state = await api.signInState(id);
      } catch (err) {
        if (err && err.statusCode === 404) {
          return { status: 'failed', error: 'timed_out', message: 'The sign-in session ended.' };
        }
        await sleep(SIGN_IN_POLL_MS);
        continue; // eslint-disable-line no-continue
      }
      if (typeof onState === 'function') {
        try { onState(state); } catch { /* paint must not break the flow */ }
      }
      if (state.step === SIGN_IN_STEPS.done) {
        await this.refresh({ accountsToo: true }).catch(() => {});
        return { status: 'done', accountId: state.account_id || '', email: state.email || '' };
      }
      if (state.step === SIGN_IN_STEPS.failed) {
        return { status: 'failed', error: state.error_code || '', message: state.error || 'Sign-in failed.' };
      }
      if (state.step === SIGN_IN_STEPS.cancelled) return { status: 'cancelled' };
      if (NEEDS_ANSWER_STEPS.has(state.step)) {
        const key = `${id}:${state.step}`;
        const count = this._promptedSteps.get(key) || 0;
        if (count < 2 && typeof prompt === 'function') {
          this._promptedSteps.set(key, count + 1);
          const value = await prompt(state.step, state);
          if (value === null || value === undefined || String(value).trim() === '') {
            await this._deleteSignInSession(id);
            return { status: 'cancelled' };
          }
          try {
            await api.answerSignIn(id, String(value).trim());
          } catch (err) {
            if (err && err.statusCode !== 409) throw err;
          }
        }
      }
      await sleep(SIGN_IN_POLL_MS);
    }
  }

  // -- accounts (arman: core_controller.dart _account) ----------------------
  async signOut() {
    const api = this._requireApi();
    const list = await api.accounts().catch(() => ({ accounts: [] }));
    const accounts = (list && list.accounts) || [];
    for (const account of accounts) {
      if (account && account.id) {
        await api.removeAccount(account.id).catch(() => {});
      }
    }
    // Sign-out clears the sign-in partition (2048 G5 L5, Ember-only).
    if (typeof this.deps.clearSignInStorage === 'function') {
      await this.deps.clearSignInStorage().catch(() => {});
    }
    await this.refresh({ accountsToo: true });
  }

  async activateAccount(id) {
    await this._requireApi().activateAccount(id);
    await this.refresh({ accountsToo: true });
  }

  async setAccountEnabled(id, enabled) {
    await this._requireApi().setAccountEnabled(id, enabled);
    await this.refresh({ accountsToo: true });
  }

  async refreshAccount(id) {
    await this._requireApi().refreshAccount(id);
    await this.refresh({ accountsToo: true });
  }

  async removeAccount(id) {
    await this._requireApi().removeAccount(id);
    await this.refresh({ accountsToo: true });
  }

  async setAccountOrder(ids) {
    await this._requireApi().setAccountOrder(ids);
    await this.refresh({ accountsToo: true });
  }

  async sessionLink() {
    return this._requireApi().loginLink();
  }

  // -- locations + ping (arman: servers_page.dart _test / _choose) -----------
  async locations() {
    const view = await this._requireApi().locations();
    return view;
  }

  // Ping gate (2056 WS-A A2): an account must exist and the pass must be
  // fresh, else the caller forces prepareIfNeeded first.
  async pingLocations({ fresh = false, codes = null, onPing = null } = {}) {
    const api = this._requireApi();
    await this.ensureCoreRunning();
    const list = await api.accounts();
    const total = list && list.accounts ? list.accounts.length : 0;
    if (total === 0) {
      throw new Error('Sign in first: latency is measured with an account.');
    }
    const status = await api.status();
    if (!this.passFreshEnough(status.pass_expires_at)) {
      const verdict = await this.prepareIfNeeded();
      if (verdict.status === 'failed') throw new Error(verdict.message || 'Bootstrap failed.');
      if (verdict.status === 'cancelled') return { status: 'cancelled' };
    }
    const locationsView = await api.locations();
    const all = (locationsView && locationsView.locations) || [];
    const wanted = Array.isArray(codes) && codes.length > 0
      ? codes
      : all.map((loc) => loc.code);
    // Single-flight: a new run cancels the previous one (servers_page _test).
    const runId = ++this._pingRunId;
    if (this._pingCancel) {
      try { this._pingCancel(); } catch { /* already finished */ }
      this._pingCancel = null;
    }
    const live = api.pingLocationsLive(wanted, {
      fresh,
      onEvent: (location) => {
        if (runId !== this._pingRunId) return;
        if (typeof onPing === 'function') {
          try { onPing(location); } catch { /* paint must not break ping */ }
        }
      },
    });
    this._pingCancel = live.cancel;
    try {
      const result = await live.promise;
      if (runId !== this._pingRunId) return { status: 'superseded' };
      const after = await api.locations();
      return { status: 'done', result, locations: (after && after.locations) || [] };
    } finally {
      if (runId === this._pingRunId) this._pingCancel = null;
    }
  }

  // Sort (BUILD 2065, arman servers_page.dart _countries verbatim):
  // answered by delay ascending, every unanswered location (failed
  // included) after them, ties by name. The REC place is excluded
  // by the caller, exactly as arman excludes it from countries.
  static sortLocations(locations) {
    const list = Array.isArray(locations) ? [...locations] : [];
    const delay = (loc) => (loc && typeof loc.ping_ms === 'number' && loc.ping_ms > 0 ? loc.ping_ms : (1 << 30));
    list.sort((a, b) => {
      const da = delay(a);
      const db = delay(b);
      if (da !== db) return da - db;
      return String((a && (a.name || a.code)) || '').localeCompare(String((b && (b.name || b.code)) || ''));
    });
    return list;
  }

  // Choose a location; while Connected the proxy restarts and the caller
  // re-proves (frozen Ember Connected re-proof, delta study L-5).
  async setLocation(country) {
    await this._requireApi().setLocation(country);
    await this.refresh({ accountsToo: true });
  }

  dispose() {
    this._disposed = true;
    this.stopStatusPolling();
    if (this._pingCancel) {
      try { this._pingCancel(); } catch { /* already finished */ }
      this._pingCancel = null;
    }
  }
}

function withTimeoutMs(promise, ms) {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); }),
  ]).finally(() => { if (timer !== null) clearTimeout(timer); });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    MOZILLA_CREDIT_TEXT,
    SIGN_IN_STEPS,
    SIGN_IN_ERRORS,
    STATUS_POLL_MS,
    SIGN_IN_POLL_MS,
    PASS_FRESH_MS,
    TRAFFIC_PROOF_MS,
    mozillaPassFreshEnough,
    mozillaProxyOn,
    mozillaConfirmedBy,
    MozillaArmanController,
  };
}

// BUILD 2060 (integration): renderer (browser) export — the
// shell loads this file with a <script> tag before
// controllers.js, so the class + the shared helpers hang on
// window for the controllers.js adapter. (Node contract tests
// take the module.exports branch above; the suite's
// evalRenderer loads this file sandboxed with a local module,
// so BOTH branches fire there and the class lands on window
// either way.)
if (typeof window !== 'undefined') {
  window.MozillaArmanController = MozillaArmanController;
  window.mozillaPassFreshEnough = mozillaPassFreshEnough;
  window.mozillaProxyOn = mozillaProxyOn;
  window.mozillaConfirmedBy = mozillaConfirmedBy;
}
