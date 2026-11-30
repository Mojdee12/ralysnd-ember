'use strict';
/* BUILD 2050 (spec §2.4, D2) — mvEvery: the visibility-paused
 * interval, MLM's shape. A telemetry timer built on mvEvery
 * runs on its cadence while the window is visible and PAUSES
 * while the document is hidden (minimised / occluded / tray);
 * on return it fires one catch-up tick immediately and resumes
 * the cadence. Only telemetry timers use it — the deadline-
 * bounded proof loops are proof machinery, not telemetry, and
 * keep their own polls (spec §2.4).
 *
 * Returns a handle { stop() } — stop is final: no catch-up, no
 * resume. Safe in stub/headless contexts: with no document or
 * no visibility API the timer simply runs unpaused. */
(function () {
  function mvEvery(fn, ms) {
    let timer = null;
    let stopped = false;
    const doc = (typeof document !== 'undefined') ? document : null;
    function tick() { try { fn(); } catch { /* a telemetry tick must never take the page down */ } }
    function start() {
      if (timer !== null || stopped) return;
      timer = setInterval(tick, ms);
    }
    function pause() {
      if (timer !== null) { clearInterval(timer); timer = null; }
    }
    function onVisibility() {
      if (!doc) return;
      if (doc.hidden) { pause(); return; }
      if (stopped) return;
      start();
      tick();   // catch-up tick on return
    }
    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', onVisibility);
    }
    if (!doc || !doc.hidden) start();
    return {
      stop() {
        stopped = true;
        pause();
        if (doc && typeof doc.removeEventListener === 'function') {
          doc.removeEventListener('visibilitychange', onVisibility);
        }
      },
      get running() { return timer !== null; },
    };
  }
  if (typeof window !== 'undefined') window.mvEvery = mvEvery;
  if (typeof module !== 'undefined' && module.exports) module.exports = { mvEvery };
})();
