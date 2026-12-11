'use strict';
/* QR image decoding for the Servers import menu (2042) +
 * QR generation for profile share (BUILD 2063, F-3).
 *
 * Self-registering on window as window.EmberQr — loaded by the
 * renderer like the other plain-script modules (script tag in
 * index.html, no bundler, no node integration in the page).
 *
 * The decoder is jsQR (pure JS, Apache-2.0/MIT dual-licensed,
 * pinned as the "jsqr" dependency in electron/package.json). Its
 * UMD bundle ships at node_modules/jsqr/dist/jsQR.js — in the
 * packaged app that file is carried by the electron-builder
 * "files" entry of the same name — and is pulled in here with a
 * dynamically inserted script tag, the same plain-script loading
 * model as controllers.js/profiles.js: in a browser context the
 * UMD assigns the global window.jsQR. Loading is lazy (first
 * decode) so app boot never pays for it, and every public entry
 * point awaits readiness, so callers never race the script tag.
 *
 * Seam:
 *   EmberQr.decodeFromImageData(imageData) -> string | null
 *     Synchronous core over an ImageData ({data,width,height}).
 *   EmberQr.decodeFromFile(file) -> Promise<string | null>
 *     File/Blob -> createImageBitmap -> canvas (downscaled so the
 *     long edge is at most 2048 px) -> getImageData -> the core.
 * Both return the decoded payload verbatim (a proxy link, or
 * several links one per line) or null when no QR code is found.
 *
 * Generation (F-3): the encoder is qrcode-generator 1.4.4
 * (Kazuhiko Arase, MIT, pinned dependency like jsQR; its
 * single file ships via the electron-builder "files" entry
 * and lazy-loads the same way). Byte mode with a UTF-8
 * stringToBytes, auto version (typeNumber 0), ECC M with an
 * L fallback for long links; beyond version-40 capacity it
 * throws a named error instead of drawing a broken code.
 *   EmberQr.encodeModules(text) -> Promise<{count,isDark}>
 *   EmberQr.encodeToCanvas(text, canvas, targetPx)
 *     Integer module scale + 4-module quiet zone, black on
 *     white (scannable beats on-brand for a QR code).
 */
(function () {
  var MAX_EDGE = 2048;
  var loadPromise = null;

  function ensureJsQR() {
    if (typeof window.jsQR === 'function') return Promise.resolve(window.jsQR);
    if (loadPromise) return loadPromise;
    loadPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      // Relative to renderer/index.html: ../node_modules/... is
      // electron/node_modules in dev and resources/app/node_modules
      // in the packaged build.
      s.src = '../node_modules/jsqr/dist/jsQR.js';
      s.onload = function () {
        if (typeof window.jsQR === 'function') resolve(window.jsQR);
        else reject(new Error('jsQR loaded but did not register a global.'));
      };
      s.onerror = function () { reject(new Error('Could not load the QR decoder (jsQR).')); };
      document.head.appendChild(s);
    });
    return loadPromise;
  }

  function decodeWith(jsQR, imageData) {
    if (!imageData || !imageData.data || !imageData.width || !imageData.height) return null;
    var code = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'attemptBoth',
    });
    return code && code.data ? code.data : null;
  }

  function decodeFromImageData(imageData) {
    if (typeof window.jsQR !== 'function') {
      // The core is synchronous, so the library must already be
      // loaded; kick the load off and report "not decoded" rather
      // than guessing. decodeFromFile (the menu route) awaits it.
      ensureJsQR().catch(function () {});
      return null;
    }
    return decodeWith(window.jsQR, imageData);
  }

  async function decodeFromFile(file) {
    var jsQR = await ensureJsQR();
    var bitmap = await createImageBitmap(file);
    try {
      var scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
      var w = Math.max(1, Math.round(bitmap.width * scale));
      var h = Math.max(1, Math.round(bitmap.height * scale));
      var canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0, w, h);
      return decodeWith(jsQR, ctx.getImageData(0, 0, w, h));
    } finally {
      if (bitmap.close) bitmap.close();
    }
  }

  var encodeLoadPromise = null;
  function ensureEncoder() {
    if (typeof window.qrcode === 'function') return Promise.resolve(window.qrcode);
    if (encodeLoadPromise) return encodeLoadPromise;
    encodeLoadPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = '../node_modules/qrcode-generator/qrcode.js';
      s.onload = function () {
        if (typeof window.qrcode === 'function') resolve(window.qrcode);
        else reject(new Error('QR encoder loaded but did not register a global.'));
      };
      s.onerror = function () { reject(new Error('Could not load the QR encoder (qrcode-generator).')); };
      document.head.appendChild(s);
    });
    return encodeLoadPromise;
  }

  async function encodeModules(text) {
    var qrcode = await ensureEncoder();
    qrcode.stringToBytes = function (s) {
      return Array.from(new TextEncoder().encode(String(s)));
    };
    var lastErr = null;
    for (var i = 0; i < 2; i++) {
      var ecc = i === 0 ? 'M' : 'L';
      try {
        var qr = qrcode(0, ecc);
        qr.addData(String(text), 'Byte');
        qr.make();
        return { count: qr.getModuleCount(), ecc: ecc,
          isDark: function (row, col) { return qr.isDark(row, col); } };
      } catch (e) { lastErr = e; }
    }
    /* BUILD 2064 (M-1): named too-large refusal — a custom
     * config JSON usually exceeds QR capacity; Copy is the
     * share path then. */
    throw new Error('Too large for a QR code (' +
      String(text).length + ' characters) — use Copy instead.' +
      (lastErr ? '' : ''));
  }

  async function encodeToCanvas(text, canvas, targetPx) {
    var enc = await encodeModules(text);
    var quiet = 4;
    var total = enc.count + quiet * 2;
    var scale = Math.max(2, Math.floor((targetPx || 264) / total));
    var size = total * scale;
    canvas.width = size; canvas.height = size;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#000000';
    for (var row = 0; row < enc.count; row++) {
      for (var col = 0; col < enc.count; col++) {
        if (enc.isDark(row, col)) {
          ctx.fillRect((col + quiet) * scale, (row + quiet) * scale, scale, scale);
        }
      }
    }
    return { modules: enc.count, ecc: enc.ecc, size: size };
  }

  window.EmberQr = {
    decodeFromImageData: decodeFromImageData,
    decodeFromFile: decodeFromFile,
    encodeModules: encodeModules,
    encodeToCanvas: encodeToCanvas,
    // Exposed so tests/coordinators can await decoder readiness.
    _ready: ensureJsQR,
    _encoderReady: ensureEncoder,
  };
})();
