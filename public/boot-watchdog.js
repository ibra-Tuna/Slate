// Pre-module boot watchdog: a classic blocking script from 'self' (CSP script-src 'self')
// so it runs even when the module graph fails to load. It owns the static overlay failure UI
// until main.tsx signals readiness through window.__slateBootWatchdog.ready().
(function () {
  var root = document.documentElement;
  var settled = false;
  var failed = false;
  var timer = 0;
  var recorded = false;

  function detailOf(reason) {
    if (!reason) return 'Unknown startup error';
    if (typeof reason === 'string') return reason;
    if (reason.message) return String(reason.message);
    if (reason.target && reason.target.src) return 'Failed to load ' + reason.target.src;
    try { return JSON.stringify(reason); } catch (e) { return String(reason); }
  }

  function reportBackend(detail) {
    try {
      var internals = window.__TAURI_INTERNALS__;
      if (internals && typeof internals.invoke === 'function') {
        internals.invoke('app_boot_event', { stage: 'error', detail: detail });
      }
    } catch (e) { /* no backend (plain browser mock) */ }
  }

  function renderFailure(detail) {
    var el = document.getElementById('slate-boot');
    if (!el) return;
    el.setAttribute('data-failed', '');
    var status = el.querySelector('.sb-status');
    if (status) status.textContent = 'Slate could not start.';
    var box = el.querySelector('.sb-error');
    if (!box) return;
    box.textContent = '';
    var line = document.createElement('span');
    line.textContent = 'Slate could not start: ' + String(detail).replace(/\s+/g, ' ').slice(0, 180);
    box.appendChild(line);
    box.appendChild(document.createElement('br'));
    var reload = document.createElement('a');
    reload.href = window.location.href;
    reload.textContent = 'Reload';
    box.appendChild(reload);
    box.appendChild(document.createTextNode(
      ' If this keeps happening, close Slate and relaunch it with --safe-mode. Recovery options are in Settings > About once Slate opens.',
    ));
  }

  function fail(reason) {
    if (settled || failed) return;
    failed = true;
    if (timer) window.clearTimeout(timer);
    var detail = detailOf(reason);
    try { console.error('Slate boot failure:', reason); } catch (e) { /* ignore */ }
    renderFailure(detail);
    if (!recorded) { recorded = true; reportBackend(detail); }
  }

  function ready() {
    settled = true;
    if (timer) window.clearTimeout(timer);
  }

  // Reset the watchdog deadline for bounded slow work with its own timeout (model warm-up).
  function extend(ms) {
    if (settled || failed) return;
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(function () {
      fail('Startup took too long. The renderer may be blocked or a code chunk failed to load.');
    }, Number(ms) > 0 ? Number(ms) : 15000);
  }

  window.addEventListener('error', function (e) {
    if (settled) return;
    var reason = e && e.error ? e.error : (e && e.target && e.target.src ? e : (e && e.message) || 'A startup script failed to load');
    fail(reason);
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    if (settled) return;
    fail(e && e.reason ? e.reason : 'A startup promise failed');
  });

  timer = window.setTimeout(function () {
    fail('Startup took too long. The renderer may be blocked or a code chunk failed to load.');
  }, window.__SLATE_BOOT_TIMEOUT_MS__ || 15000);

  // Expose the small handshake used by boot.ts/main.tsx and unit/e2e tests.
  window.__slateBootWatchdog = { fail: fail, ready: ready, extend: extend };
  // A classic script can run before #slate-boot exists only if placed in <head>; we are loaded
  // after the overlay in index.html, and window load catches module failures afterwards.
})();
