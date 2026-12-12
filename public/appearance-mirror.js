// Applies the localStorage appearance mirror to <html> before first paint (§5.2.1).
// A classic blocking script from 'self' (CSP script-src 'self'; no inline script needed).
// Keep in sync with src/design/applyAppearance.ts (resolveAppearance) and src/design/themes.ts.
(function () {
  var LIGHT = ['light', 'sand', 'mist', 'lavender'];
  var ALL = ['dark', 'oled', 'nocturne', 'moss', 'dusk', 'espresso', 'nord', 'oceanic'].concat(LIGHT);
  var root = document.documentElement;
  var a = {};
  try { a = JSON.parse(localStorage.getItem('slate.appearance') || '{}') || {}; } catch (e) { a = {}; }
  var mq = function (q) { return !!(window.matchMedia && window.matchMedia(q).matches); };
  var theme = ALL.indexOf(a.theme) >= 0 ? a.theme : 'dark';
  if (a.followSystem) {
    var isLight = function (t) { return LIGHT.indexOf(t) >= 0; };
    var dark = ALL.indexOf(a.lastDark) >= 0 && !isLight(a.lastDark) ? a.lastDark : (isLight(theme) ? 'dark' : theme);
    var light = ALL.indexOf(a.lastLight) >= 0 && isLight(a.lastLight) ? a.lastLight : (isLight(theme) ? theme : 'light');
    theme = mq('(prefers-color-scheme: light)') ? light : dark;
  }
  var pref = ['system', 'reduce', 'full'].indexOf(a.reduceMotion) >= 0 ? a.reduceMotion : 'system';
  root.dataset.theme = theme;
  root.dataset.tone = LIGHT.indexOf(theme) >= 0 ? 'light' : 'dark';
  root.dataset.density = ['compact', 'comfortable', 'spacious'].indexOf(a.density) >= 0 ? a.density : 'comfortable';
  root.dataset.fontSize = String([13, 14, 15, 16].indexOf(a.fontSize) >= 0 ? a.fontSize : 14);
  root.dataset.motionPref = pref;
  root.dataset.motion = pref === 'reduce' || (pref === 'system' && mq('(prefers-reduced-motion: reduce)')) ? 'reduce' : 'full';
  root.dataset.userAlign = a.userAlign === 'left' ? 'left' : 'right';
  root.dataset.mono = a.monoFont === 'System' ? 'system' : 'jetbrains';
  if (a.showHints === false) root.dataset.hints = 'off';
  root.classList.add('preload');
})();
