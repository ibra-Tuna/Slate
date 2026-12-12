/* =========================================================================
   SLATE — local-first monochrome workspace
   brand motion · dot-matrix voice stage · component micro-interactions
   ========================================================================= */
(() => {
  'use strict';

  /* Rust / Tauri v2 IPC bridge (falls back to local browser state when running standalone) */
  const tauriInvoke = window.__TAURI__?.core?.invoke || window.__TAURI__?.invoke || null;
  window.SLATE_BRIDGE = {
    isNative: Boolean(tauriInvoke),
    invoke: (cmd, args = {}) => (tauriInvoke ? tauriInvoke(cmd, args) : Promise.resolve(null))
  };

  /* ------------------------------ helpers ------------------------------ */
  const $ = (sel, root = document) => (root ? root.querySelector(sel) : null);
  const $$ = (sel, root = document) => (root ? Array.from(root.querySelectorAll(sel)) : []);
  const icon = (name, cls = 'icon') => `<svg class="${cls}"><use href="#i-${name}"/></svg>`;
  /* Model name ellipsizes first; context stays legible at any width. The full
     runtime description lives in the button tooltip + popover. */
  const runtimeLabelHTML = (model, mode, pct) =>
    `<span class="rt-model">${esc(model)}</span><span class="rt-meta"> · <span class="rt-ctx-pct">${esc(pct)}</span> ctx</span>`;
  function applyRuntimeLabel(model, mode, pct) {
    const rtLabel = $('.rt-label', $('#runtimeBtn'));
    if (rtLabel) rtLabel.innerHTML = runtimeLabelHTML(model, mode, pct);
    const rtBtn = $('#runtimeBtn');
    if (rtBtn) rtBtn.title = `${model} · ${mode} mode · ${pct} context (32k window · last ${Math.max(1, Math.floor((typeof msgCount === 'number' ? msgCount : 2) / 2))} turns)`;
  }
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const easeOutExpo = t => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
  const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
  const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const esc = str => String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nowTime = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const store = {
    get(key, fallback) {
      try { const raw = localStorage.getItem('slate.' + key); return raw == null ? fallback : JSON.parse(raw); }
      catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem('slate.' + key, JSON.stringify(value)); } catch { /* ignore */ }
    }
  };

  const root = document.documentElement;
  const savedTheme = store.get('theme', 'dark');
  root.dataset.theme = ['dark', 'oled', 'light', 'sand', 'mist', 'lavender', 'nocturne', 'moss', 'dusk', 'espresso', 'nord', 'oceanic'].includes(savedTheme) ? savedTheme : 'dark';
  root.dataset.hints = store.get('hints', 'on');

  const auditEntries = store.get('auditLog', [
    ['12:42:11', 'shell', 'pnpm test --filter voice', 'approved'],
    ['12:39:02', 'filesystem', 'write src/voice-orb.ts', 'approved'],
    ['12:31:48', 'git', 'checkout -b feat/voice-stage', 'approved']
  ]);
  function logAudit(kind, action, result = 'approved') {
    const t = new Date().toLocaleTimeString('en-GB', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    auditEntries.unshift([t, kind, action, result]);
    if (auditEntries.length > 30) auditEntries.length = 30;
    store.set('auditLog', auditEntries);
  }

  function syncComposerMeta() {
    const inp = $('#input');
    if (inp) {
      const lang = store.get('set.language', 'English');
      const sendMode = store.get('set.sendKey', 'Enter');
      const base = {
        English: 'Ask Slate…',
        Français: 'Demander à Slate…',
        Deutsch: 'Slate fragen…',
        Español: 'Pregunta a Slate…',
        日本語: 'Slate に質問…'
      }[lang] || 'Ask Slate…';
      inp.placeholder = sendMode === 'Ctrl + Enter' ? `${base} (Ctrl+Enter to send)` : base;
    }
    const micBtn = $('#voiceMicBtn');
    if (micBtn) micBtn.style.display = '';
    const autoConn = store.get('set.autoConnect', true);
    const rtDot = $('.runtime-dot');
    if (rtDot) {
      rtDot.style.background = autoConn ? 'var(--green)' : 'var(--text-faint)';
      rtDot.classList.toggle('is-connected', autoConn);
    }
  }

  function applyPreference(key, value) {
    if (key === 'hints') root.dataset.hints = value ? 'on' : 'off';
    if (key === 'density') root.dataset.density = String(value).toLowerCase();
    if (key === 'reduceMotion') root.dataset.reduceMotion = value ? 'on' : 'off';
    if (key === 'fontSize') root.dataset.fontSize = String(value).replace(/\s+/g, '');
    if (key === 'monoFont') {
      const map = {
        'JetBrains Mono': '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
        'Fira Code': '"Fira Code", "JetBrains Mono", ui-monospace, monospace',
        'SF Mono': 'ui-monospace, SFMono-Regular, Menlo, Monaco, monospace',
        'Cascadia Code': '"Cascadia Code", "JetBrains Mono", ui-monospace, monospace',
        'System Mono': 'ui-monospace, SFMono-Regular, Consolas, monospace'
      };
      root.style.setProperty('--font-mono', map[value] || map['JetBrains Mono']);
    }
    if (key === 'userAlign') root.dataset.userAlign = String(value).toLowerCase();
    if (key === 'language') {
      const map = { English: 'en', Français: 'fr', Deutsch: 'de', Español: 'es', 日本語: 'ja' };
      root.lang = map[value] || 'en';
      syncComposerMeta();
      if (typeof syncSkillPop === 'function') syncSkillPop();
      if (typeof syncRuntimePopModels === 'function') syncRuntimePopModels();
    }
    if (key === 'sendKey' || key === 'autoConnect' || key === 'ext.voice') syncComposerMeta();
  }

  root.dataset.userAlign = 'right';
  ['hints', 'density', 'reduceMotion', 'fontSize', 'monoFont', 'userAlign'].forEach(key => {
    const stored = store.get('set.' + key, null);
    if (stored != null) applyPreference(key, stored);
  });

  /* ------------------------------ action feedback ------------------------------
     Notifications are intentionally not rendered as floating toasts. Actions
     update their own inline state so the interface stays calm and predictable. */
  /* Intentional no-op. Do NOT add visual feedback here — inline state is the source of truth. */
  function _silentStatus() {}

  /* =====================================================================
     BRAND — pixel blueprint, squircle generator, wordmark SVG
     ===================================================================== */
  const GLYPHS = {
    s: [[0, 1, 1, 1], [1, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 1], [1, 1, 1, 1]],
    l: [[1], [1], [1], [1], [1]],
    a: [[1, 1, 1, 0], [0, 0, 0, 1], [1, 1, 1, 1], [1, 0, 0, 1], [1, 1, 1, 0]],
    t: [[1, 0, 0], [1, 0, 0], [1, 1, 1], [1, 0, 0], [0, 1, 1]],
    e: [[1, 1, 1, 0], [1, 0, 0, 1], [1, 1, 1, 1], [1, 0, 0, 0], [0, 1, 1, 1]],
    '.': [[0], [0], [0], [0], [1]]
  };

  function buildWordPixels(chars) {
    const pixels = [];
    const letterBounds = [];
    let cursorX = 0;
    chars.forEach((ch, letterIdx) => {
      const mat = GLYPHS[ch];
      const w = mat[0].length;
      letterBounds.push({ ch, letterIdx, x0: cursorX, width: w });
      for (let row = 0; row < mat.length; row++) {
        for (let col = 0; col < w; col++) {
          if (mat[row][col] === 1) {
            const gx = cursorX + col;
            const seed = Math.abs(Math.sin((gx + 1) * 12.9898 + (row + 1) * 78.233) * 43758.5453) % 1;
            const seed2 = Math.abs(Math.sin((gx + 3) * 39.346 + (row + 2) * 11.135) * 24634.6345) % 1;
            pixels.push({ x: gx, y: row, ch, letterIdx, localX: col, localY: row, seed, seed2, isDot: ch === '.' });
          }
        }
      }
      cursorX += w + 1;
    });
    return { pixels, width: cursorX - 1, height: 5, letterBounds };
  }

  const WORDMARK = buildWordPixels(['s', 'l', 'a', 't', 'e', '.']);
  const MONOGRAM = buildWordPixels(['s', '.']);

  function getSquirclePoints(cx, cy, halfSize, exponent = 5, steps = 128) {
    const pts = [];
    for (let i = 0; i < steps; i++) {
      const theta = (i / steps) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      pts.push([
        cx + Math.sign(cosT) * halfSize * Math.pow(Math.abs(cosT), 2 / exponent),
        cy + Math.sign(sinT) * halfSize * Math.pow(Math.abs(sinT), 2 / exponent)
      ]);
    }
    return pts;
  }

  function squirclePath(size = 100, inset = 1.2, exponent = 5) {
    const pts = getSquirclePoints(size / 2, size / 2, size / 2 - inset, exponent, 120);
    return 'M ' + pts.map(p => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' L ') + ' Z';
  }

  const SQ_PATH = squirclePath(100, 1.2, 5);
  const SQ_INNER = squirclePath(100, 2.6, 5);

  /* A hairline overlap on every block keeps the grid reading as one solid
     pixel mass instead of showing anti-aliased seams between neighbours. */
  const PIXEL_BLEED = 0.035;

  function wordmarkSVG(color = 'currentColor') {
    const size = 1 + PIXEL_BLEED * 2;
    const rects = WORDMARK.pixels
      .map(p => `<rect x="${(p.x - PIXEL_BLEED).toFixed(3)}" y="${(p.y - PIXEL_BLEED).toFixed(3)}" width="${size.toFixed(3)}" height="${size.toFixed(3)}" fill="${color}"${p.isDot ? ' class="wm-dot"' : ''}/>`)
      .join('');
    return `<svg viewBox="0 0 ${WORDMARK.width} ${WORDMARK.height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="slate." shape-rendering="geometricPrecision">${rects}</svg>`;
  }

  function squircleSVG(variant = 'dark') {
    const isDark = variant === 'dark';
    const bg = isDark ? '#09090B' : '#FFFFFF';
    const ink = isDark ? '#FAFAFA' : '#09090B';
    const outer = isDark ? 'rgba(255,255,255,0.16)' : 'rgba(9,9,11,0.16)';
    const inner = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(9,9,11,0.03)';
    const u = 9.2;
    const ox = (100 - MONOGRAM.width * u) / 2 + 0.6;
    const oy = (100 - MONOGRAM.height * u) / 2;
    const bleed = 0.14;
    const rects = MONOGRAM.pixels
      .map(p => `<rect x="${(ox + p.x * u - bleed).toFixed(2)}" y="${(oy + p.y * u - bleed).toFixed(2)}" width="${(u + bleed * 2).toFixed(2)}" height="${(u + bleed * 2).toFixed(2)}" fill="${ink}"/>`)
      .join('');
    return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="slate. icon" style="width:100%;height:100%;display:block">
      <path d="${SQ_PATH}" fill="${bg}" stroke="${outer}" stroke-width="1.4"/>
      <path d="${SQ_INNER}" fill="none" stroke="${inner}" stroke-width="1"/>
      <g shape-rendering="geometricPrecision">${rects}</g>
    </svg>`;
  }

  function monogramSymbolSVG(color = 'currentColor') {
    const bleed = 0.06;
    const size = 1 + bleed * 2;
    const rects = MONOGRAM.pixels
      .map(p => `<rect x="${(p.x - bleed).toFixed(3)}" y="${(p.y - bleed).toFixed(3)}" width="${size.toFixed(3)}" height="${size.toFixed(3)}" fill="${color}"/>`)
      .join('');
    return `<svg viewBox="0 0 ${MONOGRAM.width} ${MONOGRAM.height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Slate" shape-rendering="geometricPrecision" style="width:24px;height:20px;display:block">${rects}</svg>`;
  }

  const isLightTheme = () => ['light', 'sand', 'mist', 'lavender'].includes(root.dataset.theme);

  function renderBrandMarks() {
    const variant = isLightTheme() ? 'light' : 'dark';
    const inkMap = { light: '#09090B', sand: '#272522', mist: '#1E293B', lavender: '#221F2D', nocturne: '#E0F2FE', moss: '#D8E8E0', dusk: '#E6E0F8', espresso: '#DDD4C8', nord: '#D0D8E4', oceanic: '#CBE0E0' };
    const ink = inkMap[root.dataset.theme] || '#FAFAFA';
    const put = (sel, html) => { const el = $(sel); if (el) el.innerHTML = html; };
    put('#titleSquircle', monogramSymbolSVG(ink));
    put('#railSquircle', squircleSVG(variant));
    put('#labSquircle', squircleSVG(variant));
    put('#titleWord', wordmarkSVG(ink));
    put('#labWord', wordmarkSVG(ink));
  }

  /* =====================================================================
     CANVAS LOGO ANIMATION RENDERER (8 presets)
     ===================================================================== */
  const ANIMATION_PRESETS = [
    { id: 'cursor', num: '01', name: 'Cursor Type-In', tag: 'Terminal Boot', desc: 'A solid pixel block cursor types each glyph in cadence and settles into the blinking period.', duration: 2.8 },
    { id: 'monogram', num: '02', name: 'Monogram Expand', tag: 'Launch Trailer', desc: 'Starts as the centered s. squircle app icon, dissolves the frame, and unfolds l-a-t-e smoothly.', duration: 3.1 },
    { id: 'assemble', num: '03', name: 'Dot Matrix Assemble', tag: 'Voice Orb Tie-In', desc: 'Pixels begin as a floating circular dot cloud and snap crisply into the exact 22×5 block grid.', duration: 2.7 },
    { id: 'scanline', num: '04', name: 'Raster Scanline', tag: 'CRT Hardware', desc: 'A high-contrast vertical laser beam sweeps across the grid, lighting pixels through stepped grays.', duration: 2.6 },
    { id: 'strata', num: '05', name: 'Slate Strata', tag: 'Architectural', desc: 'The 5 equal-height horizontal pixel layers slide into alignment like stacked sheets of slate.', duration: 2.5 },
    { id: 'glitch', num: '06', name: 'Cipher Decode', tag: 'Dev / Systems', desc: 'Quantized monochrome noise resolves left-to-right into sharp letters with a 1-frame lock flash.', duration: 2.7 },
    { id: 'drop', num: '07', name: 'Pixel Cascade', tag: 'Mechanical', desc: 'Columns cascade cleanly into place on the 1:1 grid with zero mushy bounce, finishing on the dot.', duration: 2.6 },
    { id: 'ripple', num: '08', name: 'Ambient Wave', tag: 'Seamless Loop', desc: 'Continuous launch-bumper loop sending a clean monochrome luminance & 1-unit wave across slate.', duration: 3.2 }
  ];

  function renderAnimatedSlate(ctx, cw, ch, presetId, elapsedSec, opts = {}) {
    const isDark = opts.isDark !== false;
    const bg = isDark ? '#09090B' : '#FFFFFF';
    const inkRgb = opts.inkRgb || (isDark ? [250, 250, 250] : [9, 9, 11]);
    const mutedRgb = isDark ? [63, 63, 70] : [212, 212, 216];
    const gridColor = isDark ? 'rgba(255,255,255,0.055)' : 'rgba(9,9,11,0.06)';

    if (!opts.transparentBg) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cw, ch);
    } else if (!opts.keepBg) {
      ctx.clearRect(0, 0, cw, ch);
    }

    const maxLogoW = cw * (opts.scaleRatio || 0.62);
    const maxLogoH = ch * (opts.heightRatio || 0.34);
    const u = Math.max(4, Math.floor(Math.min(maxLogoW / WORDMARK.width, maxLogoH / WORDMARK.height)));
    const logoW = WORDMARK.width * u;
    const logoH = WORDMARK.height * u;
    const ox = Math.floor((cw - logoW) / 2);
    const oy = Math.floor((ch - logoH) / 2);

    if (opts.showGrid) {
      ctx.save();
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      for (let gx = -2; gx <= WORDMARK.width + 2; gx++) {
        const px = ox + gx * u + 0.5;
        ctx.beginPath(); ctx.moveTo(px, oy - 2 * u); ctx.lineTo(px, oy + (WORDMARK.height + 2) * u); ctx.stroke();
      }
      for (let gy = -2; gy <= WORDMARK.height + 2; gy++) {
        const py = oy + gy * u + 0.5;
        ctx.beginPath(); ctx.moveTo(ox - 2 * u, py); ctx.lineTo(ox + (WORDMARK.width + 2) * u, py); ctx.stroke();
      }
      ctx.restore();
    }

    const t = Math.max(0, elapsedSec);

    function fillPixel(x, y, sizeX, sizeY, alpha = 1, lum = 1, roundness = 0) {
      if (alpha <= 0.01) return;
      const r = Math.round(mutedRgb[0] + (inkRgb[0] - mutedRgb[0]) * lum);
      const g = Math.round(mutedRgb[1] + (inkRgb[1] - mutedRgb[1]) * lum);
      const b = Math.round(mutedRgb[2] + (inkRgb[2] - mutedRgb[2]) * lum);
      ctx.fillStyle = `rgba(${r},${g},${b},${clamp01(alpha).toFixed(3)})`;
      if (roundness > 0.05) {
        const rad = Math.min(sizeX, sizeY) * 0.5 * roundness;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, y, sizeX, sizeY, rad);
        else ctx.rect(x, y, sizeX, sizeY);
        ctx.fill();
      } else {
        ctx.fillRect(Math.round(x), Math.round(y), Math.ceil(sizeX), Math.ceil(sizeY));
      }
    }

    if (presetId === 'cursor') {
      const typeTimes = [0.22, 0.46, 0.72, 0.96, 1.22, 1.54];
      let activeCursorCol = 0;
      for (let i = 0; i < WORDMARK.letterBounds.length; i++) {
        if (t >= typeTimes[i]) {
          const lb = WORDMARK.letterBounds[i];
          activeCursorCol = lb.x0 + lb.width + 1;
        }
      }
      WORDMARK.pixels.forEach(p => {
        const appearAt = typeTimes[p.letterIdx];
        if (t >= appearAt) {
          const age = t - appearAt;
          const pop = easeOutCubic(clamp01(age / 0.14));
          let alpha = pop;
          if (p.isDot && t > 1.75) alpha = Math.sin((t - 1.75) * 6.5) > -0.25 ? 1 : 0.18;
          fillPixel(ox + p.x * u, oy + p.y * u, u, u, alpha, 0.65 + 0.35 * pop);
        }
      });
      if (t < 1.54) {
        const blink = Math.floor(t * 10) % 2 === 0 ? 0.92 : 0.55;
        fillPixel(ox + Math.min(activeCursorCol, 21) * u, oy, u, 5 * u, blink, 1);
      }
    } else if (presetId === 'monogram') {
      const introP = easeOutExpo(clamp01(t / 0.55));
      const expandP = easeInOutCubic(clamp01((t - 0.75) / 0.85));
      const squircleAlpha = introP * (1 - clamp01((t - 0.68) / 0.38));
      const monoOx = Math.floor((cw - MONOGRAM.width * u) / 2);
      if (squircleAlpha > 0.01) {
        const fitSize = Math.min(cw, ch) * 0.9;
        const sqSize = Math.min(u * 10.6 * (0.86 + 0.14 * introP + 0.12 * expandP), fitSize);
        const pts = getSquirclePoints(cw / 2, ch / 2, sqSize * 0.48, 5, 128);
        ctx.save();
        ctx.beginPath();
        pts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt[0], pt[1]) : ctx.lineTo(pt[0], pt[1])));
        ctx.closePath();
        ctx.strokeStyle = isDark ? `rgba(250,250,250,${(0.32 * squircleAlpha).toFixed(3)})` : `rgba(9,9,11,${(0.28 * squircleAlpha).toFixed(3)})`;
        ctx.lineWidth = Math.max(1.5, u * 0.14);
        ctx.stroke();
        ctx.restore();
      }
      WORDMARK.pixels.forEach(p => {
        if (p.ch === 's') {
          const startX = monoOx + p.localX * u;
          const endX = ox + p.x * u;
          fillPixel(startX + (endX - startX) * expandP, oy + p.y * u, u, u, introP, 1);
        } else if (p.ch === '.') {
          const startX = monoOx + 5 * u;
          const endX = ox + p.x * u;
          fillPixel(startX + (endX - startX) * expandP, oy + p.y * u, u, u, introP, 1);
        } else {
          const delay = 0.96 + (p.letterIdx - 1) * 0.09 + p.localY * 0.015;
          const lp = easeOutExpo(clamp01((t - delay) / 0.48));
          if (lp > 0.01) fillPixel(ox + p.x * u, oy + p.y * u + (1 - lp) * u * 1.4, u, u, lp, 0.4 + 0.6 * lp);
        }
      });
    } else if (presetId === 'assemble') {
      const cx = cw / 2, cy = ch / 2;
      const cloudR = Math.min(cw, ch) * 0.34;
      WORDMARK.pixels.forEach(p => {
        const angle = p.seed * Math.PI * 2 + (t < 1.2 ? (1.2 - t) * 0.6 : 0);
        const rad = cloudR * (0.28 + 0.72 * p.seed2);
        const sx = cx + Math.cos(angle) * rad;
        const sy = cy + Math.sin(angle) * rad;
        const ex = ox + p.x * u;
        const ey = oy + p.y * u;
        const delay = p.isDot ? 1.05 : p.x * 0.028 + p.seed * 0.14;
        const prog = easeOutExpo(clamp01((t - delay) / 0.85));
        const curX = sx + (ex - sx) * prog;
        const curY = sy + (ey - sy) * prog;
        const curSize = u * (0.45 + 0.55 * prog);
        const roundness = 1 - clamp01((prog - 0.55) / 0.45);
        const alpha = clamp01(t / 0.25) * (0.35 + 0.65 * prog);
        fillPixel(curX + (u - curSize) / 2, curY + (u - curSize) / 2, curSize, curSize, alpha, 0.35 + 0.65 * prog, roundness);
      });
    } else if (presetId === 'scanline') {
      const sweepP = easeInOutCubic(clamp01(t / 1.55));
      const beamCol = -2 + sweepP * (WORDMARK.width + 5);
      const beamX = ox + beamCol * u;
      if (sweepP > 0.01 && sweepP < 0.99) {
        const grad = ctx.createLinearGradient(beamX - u * 3, 0, beamX + u * 1.2, 0);
        const c = isDark ? '250,250,250' : '9,9,11';
        grad.addColorStop(0, `rgba(${c},0)`);
        grad.addColorStop(0.75, `rgba(${c},0.16)`);
        grad.addColorStop(1, `rgba(${c},0.85)`);
        ctx.fillStyle = grad;
        ctx.fillRect(beamX - u * 3, oy - u * 1.4, u * 4.2, logoH + u * 2.8);
      }
      WORDMARK.pixels.forEach(p => {
        const dist = beamCol - p.x;
        if (dist > 0) {
          const settle = clamp01(dist / 3.2);
          const shimmer = settle < 1 ? (0.4 + 0.6 * Math.abs(Math.sin(t * 28 + p.y * 2))) : 1;
          fillPixel(ox + p.x * u, oy + p.y * u, u, u, settle * shimmer, 0.3 + 0.7 * settle);
        }
      });
    } else if (presetId === 'strata') {
      WORDMARK.pixels.forEach(p => {
        const prog = easeOutExpo(clamp01((t - p.y * 0.11) / 0.82));
        const dir = p.y % 2 === 0 ? -1 : 1;
        const slideOffset = (1 - prog) * dir * u * 6.5;
        if (p.isDot) {
          const dotP = easeOutExpo(clamp01((t - 0.92) / 0.4));
          fillPixel(ox + p.x * u, oy + p.y * u - (1 - dotP) * u * 2, u, u, dotP, 1);
          return;
        }
        fillPixel(ox + p.x * u + slideOffset, oy + p.y * u, u, u, prog, 0.35 + 0.65 * prog);
      });
    } else if (presetId === 'glitch') {
      const frameTick = Math.floor(t * 24);
      WORDMARK.letterBounds.forEach(lb => {
        const lockTime = 0.45 + lb.letterIdx * 0.22;
        if (t < lockTime && t > 0.08) {
          for (let r = 0; r < 5; r++) {
            for (let c = 0; c < lb.width; c++) {
              const hash = Math.abs(Math.sin((lb.x0 + c + 1) * 19.1 + (r + 1) * 41.7 + frameTick * 3.7)) % 1;
              if (hash > 0.52) fillPixel(ox + (lb.x0 + c) * u, oy + r * u, u, u, 0.32 + hash * 0.45, 0.25 + hash * 0.5);
            }
          }
        }
      });
      WORDMARK.pixels.forEach(p => {
        const lockTime = 0.45 + p.letterIdx * 0.22;
        if (t >= lockTime) {
          const flash = t - lockTime < 0.07;
          fillPixel(ox + p.x * u + (flash ? (p.seed > 0.5 ? 2 : -2) : 0), oy + p.y * u, u, u, 1, 1);
        }
      });
    } else if (presetId === 'drop') {
      WORDMARK.pixels.forEach(p => {
        const delay = p.isDot ? 1.15 : p.x * 0.036 + (4 - p.y) * 0.04;
        const prog = easeOutExpo(clamp01((t - delay) / 0.55));
        if (prog <= 0.005) return;
        const rawDrop = (1 - prog) * u * 7;
        const dropY = Math.round(rawDrop / (u * 0.25)) * (u * 0.25);
        fillPixel(ox + p.x * u, oy + p.y * u - dropY, u, u, prog, 0.5 + 0.5 * prog);
      });
    } else {
      const wavePos = ((t * 11) % (WORDMARK.width + 14)) - 7;
      WORDMARK.pixels.forEach(p => {
        const dist = Math.abs(p.x - wavePos);
        const influence = Math.exp(-(dist * dist) / 9);
        const lift = -influence * u * 0.55;
        const lum = 0.55 + 0.45 * influence;
        const dotPulse = p.isDot ? 0.65 + 0.35 * Math.sin(t * 4.5) : 1;
        fillPixel(ox + p.x * u, oy + p.y * u + lift, u, u, 0.72 + 0.28 * influence * dotPulse, lum);
      });
    }
  }

  function fitCanvas(canvas) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  /* =====================================================================
     BOOT
     ===================================================================== */
  const boot = $('#boot');
  const bootCanvas = $('#bootCanvas');
  const app = $('#app');
  let bootElapsed = 0;
  let bootDone = false;
  let bootPhase = 'idle';
  let bootTimers = [];
  let bootHideTimer = null;

  function clearBootTimers() {
    bootTimers.forEach(clearTimeout);
    bootTimers = [];
  }

  function showBoot() {
    clearBootTimers();
    if (bootHideTimer) { clearTimeout(bootHideTimer); bootHideTimer = null; }
    bootDone = false;
    bootPhase = 'intro';
    bootElapsed = 0;
    boot.style.display = '';
    boot.classList.remove('is-gone');
    boot.removeAttribute('aria-hidden');
  }

  function hideBoot() {
    boot.classList.add('is-gone');
    boot.setAttribute('aria-hidden', 'true');
    bootHideTimer = setTimeout(() => { boot.style.display = 'none'; bootHideTimer = null; }, 800);
  }

  function enterWorkspace() {
    if (app.classList.contains('is-live')) return;
    app.classList.add('is-live');
    scrollStream();
  }

  function runBoot(mode = 'initial') {
    showBoot();
    const fast = mode === 'theme';
    bootTimers.push(setTimeout(() => { bootPhase = 'loading'; }, fast ? 1100 : 2700));
    bootTimers.push(setTimeout(() => {
      bootPhase = 'done';
      bootDone = true;
      if (mode === 'initial' || !app.classList.contains('is-live')) enterWorkspace();
      hideBoot();
    }, fast ? 2400 : 4200));
  }

  function skipBoot() {
    if (bootDone) return;
    clearBootTimers();
    bootPhase = 'done';
    bootDone = true;
    enterWorkspace();
    hideBoot();
  }
  boot.addEventListener('click', skipBoot);

  function startBoot() {
    runBoot('initial');
  }

  /* =====================================================================
     THEME
     ===================================================================== */
  let themeBusy = false;

  function syncThemeSwitch() {
    const dark = !isLightTheme();
    $$('.theme-switch').forEach(sw => {
      sw.setAttribute('aria-checked', String(dark));
      sw.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
      sw.dataset.tip = dark ? 'Switch to light mode' : 'Switch to dark mode';
    });
    $$('[data-theme-label]').forEach(el => { el.textContent = root.dataset.theme.toUpperCase(); });
  }

  function setTheme(next, originEl = null) {
    if (themeBusy || !next || root.dataset.theme === next) return;
    themeBusy = true;
    const rect = originEl && originEl.getBoundingClientRect ? originEl.getBoundingClientRect() : null;
    const x = rect ? Math.round(rect.left + rect.width / 2) : Math.round(window.innerWidth / 2);
    const y = rect ? Math.round(rect.top + rect.height / 2) : Math.round(window.innerHeight / 2);
    const maxR = Math.ceil(Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)));
    root.style.setProperty('--theme-x', x + 'px');
    root.style.setProperty('--theme-y', y + 'px');
    root.style.setProperty('--theme-r', maxR + 'px');

    const applyTheme = () => {
      root.dataset.theme = next;
      store.set('theme', next);
      store.set(['light', 'sand', 'mist', 'lavender'].includes(next) ? 'lastLightTheme' : 'lastDarkTheme', next);
      syncThemeSwitch();
      renderBrandMarks();
    };

    root.classList.add('is-theme-switching');
    const clearThemeVars = () => {
      root.classList.remove('is-theme-switching');
      root.style.removeProperty('--theme-x');
      root.style.removeProperty('--theme-y');
      root.style.removeProperty('--theme-r');
      themeBusy = false;
    };
    if (document.startViewTransition) {
      const vt = document.startViewTransition(applyTheme);
      vt.finished.finally(clearThemeVars);
    } else {
      applyTheme();
      const splash = document.createElement('div');
      splash.className = 'theme-splash-fallback';
      document.body.appendChild(splash);
      setTimeout(() => {
        splash.remove();
        clearThemeVars();
      }, 500);
    }
  }
  function toggleTheme(originEl = null) {
    const target = isLightTheme()
      ? store.get('lastDarkTheme', 'dark')
      : store.get('lastLightTheme', 'light');
    setTheme(target, originEl);
  }
  syncThemeSwitch();
  renderBrandMarks();

  /* =====================================================================
     DRAWER / RAIL VIEWS
     ===================================================================== */
  const drawer = $('#drawer');
  const railBtns = $$('.rail-btn[data-view]');
  let historyCleared = false;
  const THREADS = [
    { id: 't-1', title: 'Refactor design tokens', meta: 'now', tag: 'main', preview: 'Normalize the 5-step surface scale…', active: true, unread: false, group: 'Today' },
    { id: 't-2', title: 'Voice orb motion study', meta: '12m', tag: 'voice', preview: 'Dot matrix, three styles, breathing…', unread: true, group: 'Today' },
    { id: 't-3', title: 'Terminal approval flow', meta: '1h', tag: 'shell', preview: 'Awaiting confirmation on rm -rf…', unread: true, status: 'needs-input', group: 'Today' },
    { id: 't-4', title: 'Landing hero copy', meta: 'Yesterday', tag: 'copy', preview: 'Local-first monochrome workspace…', group: 'Earlier' },
    { id: 't-5', title: 'Screenshot cleanup', meta: 'Yesterday', tag: 'assets', preview: 'Crop and flatten the media set…', group: 'Earlier' },
    { id: 't-6', title: 'Sprint checkpoint 4', meta: 'Mon', tag: 'plan', preview: 'Ship the resizable shell + voice mode…', group: 'Earlier' }
  ];

  function getThreadStatus(t) {
    if (!t) return 'idle';
    if (t.status === 'running' || (t.active && stream?.classList.contains('is-streaming'))) return 'running';
    if (t.status === 'needs-input') return 'needs-input';
    if (t.unread && !t.active) return 'unread';
    return 'idle';
  }

  function syncSessionStatusAttr() {
    const active = THREADS.find(t => t.active);
    root.dataset.sessionStatus = getThreadStatus(active);
  }

  function threadRow(t, i) {
    const st = getThreadStatus(t);
    return `<div class="thread-item ${t.active ? 'active' : ''} ${t.unread ? 'unread' : ''}" role="button" tabindex="0" data-thread-id="${esc(t.id)}" data-thread="${esc(t.title)}" data-status="${st}" style="animation-delay:${i * 26}ms">
      <div class="ti-top"><span class="ti-status-glyph" aria-hidden="true">${icon('chat', 'icon icon-12')}<i class="ti-status-dot"></i></span><span class="ti-title">${esc(t.title)}</span><button type="button" class="ti-del" data-delete-thread="${esc(t.id)}" aria-label="Delete ${esc(t.title)}" title="Delete thread">${icon('trash', 'icon icon-11')}</button></div>
      <div class="ti-bottom"><span class="ti-tag">${esc(t.tag)}</span><span class="ti-preview">${esc(t.preview)}</span><span class="ti-meta">${esc(t.meta)}</span></div>
    </div>`;
  }

  function renderDrawer(view = 'threads') {
    if (view === 'models') view = 'threads';
    drawer.dataset.view = view;
    drawer.setAttribute('aria-label', view === 'threads' ? 'Threads panel' : view.charAt(0).toUpperCase() + view.slice(1) + ' panel');
    if (view === 'threads') {
      const today = THREADS.filter(t => t.group !== 'Earlier');
      const earlier = THREADS.filter(t => t.group === 'Earlier');
      drawer.innerHTML = `
        <div class="drawer-head"><span class="drawer-title">Threads</span></div>
        <div class="drawer-search">${icon('search', 'icon icon-13')}<input id="drawerSearch" placeholder="Search threads…" aria-label="Search threads"><button class="search-clear" id="drawerSearchClear" aria-label="Clear search" hidden><svg class="icon icon-12"><use href="#i-x"/></svg></button><kbd>⌘K</kbd></div>
        <button class="drawer-new-session" data-action="new-session" title="New session (Ctrl N)">${icon('plus', 'icon icon-13')}New session</button>
        <div class="drawer-scroll">
          <span class="nav-pill thread-pill" id="threadPill" aria-hidden="true"></span>
          ${today.length ? `<div class="drawer-label">Today</div>${today.map((t, i) => threadRow(t, i)).join('')}` : ''}
          ${earlier.length ? `<div class="drawer-label">Earlier</div>${earlier.map((t, i) => threadRow(t, i + today.length)).join('')}` : ''}
          ${!THREADS.length ? `<div class="drawer-empty">${icon('chat', 'icon icon-16')}<span>No active sessions.</span></div>` : ''}
        </div>`;
    } else if (view === 'history') {
      drawer.innerHTML = `
        <div class="drawer-head"><span class="drawer-title">History</span><span class="drawer-sub">LOCAL</span></div>
        <div class="drawer-search">${icon('search', 'icon icon-13')}<input id="drawerSearch" placeholder="Search checkpoints…" aria-label="Search history"><button class="search-clear" id="drawerSearchClear" aria-label="Clear search" hidden><svg class="icon icon-12"><use href="#i-x"/></svg></button><kbd>⌘H</kbd></div>
        <button class="drawer-new-session" data-action="clear-history" ${historyCleared ? 'disabled' : ''}>${icon('trash', 'icon icon-13')}${historyCleared ? 'History cleared' : 'Clear local history'}</button>
        <div class="drawer-scroll">
          ${historyCleared ? `<div class="drawer-empty">${icon('history', 'icon icon-16')}<span>No checkpoint history on this device.</span><span class="mono">History stays local.</span></div>` : `
          <div class="drawer-label">Checkpoints</div>
          ${[
            ['Checkpoint #4', '12 files · just now'], ['Checkpoint #3', '8 files · 12:42'], ['Checkpoint #2', '14 files · 11:58'], ['Checkpoint #1', '6 files · 11:20']
          ].map(([n, m], i) => `<button class="file-row" data-action="restore-checkpoint" data-cp="${n}" style="animation-delay:${i * 26}ms"><span class="model-dot" style="${i === 0 ? 'background:var(--text-primary);border-color:var(--text-primary)' : ''}"></span><span>${n}</span><span class="file-size">${m}</span></button>`).join('')}
          <div class="drawer-label">Sessions</div>
          ${['Voice mode session — 4m 28s', 'Token refactor — 18m 04s', 'App shell resizing — 32m 11s'].map((s, i) => `<div class="info-row" style="animation-delay:${(i + 4) * 26}ms">${icon('history', 'icon icon-13')}<span>${s}</span><span class="file-size">${['now', '1h', '3h'][i]}</span></div>`).join('')}
          `}
        </div>`;
    } else if (view === 'files') {
      drawer.innerHTML = `
        <div class="drawer-head"><span class="drawer-title">Files</span><span class="drawer-sub">slate-ide</span></div>
        <div class="drawer-search">${icon('search', 'icon icon-13')}<input id="drawerSearch" placeholder="Filter files…" aria-label="Filter files"><button class="search-clear" id="drawerSearchClear" aria-label="Clear search" hidden><svg class="icon icon-12"><use href="#i-x"/></svg></button><kbd>@</kbd></div>
        <button class="drawer-new-session" data-action="attach-file">${icon('paperclip', 'icon icon-13')}Attach to prompt</button>
        <div class="drawer-scroll">
          <div class="drawer-label">src / design</div>
          ${[
            ['tokens.css', '12.4 KB'], ['theme.ts', '3.1 KB'], ['motion.ts', '5.8 KB'], ['voice-orb.ts', '9.2 KB']
          ].map(([f, s], i) => `<div class="file-row" data-file="${f}" style="animation-delay:${i * 26}ms">${icon('file', 'icon icon-13')}<span>${f}</span><span class="file-dir">design</span><span class="file-size">${s}</span></div>`).join('')}
          <div class="drawer-label">src / components</div>
          ${[
            ['AppShell.tsx', '18.6 KB'], ['Composer.tsx', '7.4 KB'], ['VoiceStage.tsx', '11.9 KB'], ['Inspector.tsx', '6.2 KB'], ['Terminal.tsx', '4.8 KB']
          ].map(([f, s], i) => `<div class="file-row" data-file="${f}" style="animation-delay:${(i + 4) * 26}ms">${icon('code', 'icon icon-13')}<span>${f}</span><span class="file-size">${s}</span></div>`).join('')}
          <div class="drawer-label">brand</div>
          <div class="file-row" data-file="logo.svg">${icon('image', 'icon icon-13')}<span>logo.svg</span><span class="file-dir">22 × 5</span></div>
          <div class="file-row" data-file="icon.svg">${icon('image', 'icon icon-13')}<span>icon.svg</span><span class="file-dir">squircle</span></div>
        </div>`;
    }
    bindDrawer();
    const sc = $('.drawer-scroll', drawer);
    if (sc) { sc.scrollTop = 0; }
    drawer.classList.remove('is-switching');
    void drawer.offsetWidth;
    drawer.classList.add('is-switching');
  }

  function closeDrawer() {
    drawer.classList.add('is-collapsed');
    _silentStatus('Panel hidden · pick a section on the rail to reopen', 'panel');
  }

  function bindDrawer() {
    const head = $('.drawer-head', drawer);
    if (head && !$('.panel-close', head)) {
      const close = document.createElement('button');
      close.className = 'panel-close';
      close.setAttribute('aria-label', 'Close panel');
      close.innerHTML = icon('x', 'icon icon-12');
      close.addEventListener('click', closeDrawer);
      head.appendChild(close);
    }
    const search = $('#drawerSearch', drawer);
    if (search) {
      const filterDrawer = () => {
        const q = search.value.trim().toLowerCase();
        const scroll = $('.drawer-scroll', drawer);
        if (!scroll) return;
        const items = $$('.thread-item, .file-row, .info-row', scroll);
        let visibleCount = 0;
        items.forEach(item => {
          const match = !q || item.textContent.toLowerCase().includes(q);
          item.style.display = match ? '' : 'none';
          if (match) visibleCount++;
        });
        const labels = $$('.drawer-label', scroll);
        labels.forEach(lbl => {
          let el = lbl.nextElementSibling;
          let hasVisible = false;
          while (el && !el.classList.contains('drawer-label') && !el.classList.contains('drawer-cta')) {
            if ((el.classList.contains('thread-item') || el.classList.contains('file-row') || el.classList.contains('info-row')) && el.style.display !== 'none') {
              hasVisible = true;
              break;
            }
            el = el.nextElementSibling;
          }
          lbl.style.display = hasVisible ? '' : 'none';
        });
        let emptyEl = $('.drawer-search-empty', scroll);
        if (q && visibleCount === 0) {
          if (!emptyEl) {
            emptyEl = document.createElement('div');
            emptyEl.className = 'drawer-empty drawer-search-empty';
            emptyEl.innerHTML = `${icon('search', 'icon icon-16')}<span>No matches found.</span>`;
            scroll.insertBefore(emptyEl, $('.drawer-cta', scroll) || null);
          }
          emptyEl.style.display = '';
        } else if (emptyEl) {
          emptyEl.style.display = 'none';
        }
      };
      const clearBtn = $('#drawerSearchClear', drawer);
      const syncClear = () => { if (clearBtn) clearBtn.hidden = search.value.length === 0; };
      search.addEventListener('input', () => { syncClear(); filterDrawer(); syncThreadPill(false); });
      if (clearBtn) {
        clearBtn.addEventListener('click', e => {
          e.preventDefault();
          search.value = '';
          syncClear();
          filterDrawer();
          syncThreadPill(false);
          search.focus();
        });
      }
      search.addEventListener('keydown', e => {
        if (e.key === 'Escape' && search.value) {
          e.stopPropagation();
          search.value = '';
          syncClear();
          filterDrawer();
          syncThreadPill(false);
        }
      });
    }
    requestAnimationFrame(() => syncThreadPill(false));
    const activateThread = item => {
      if (item.classList.contains('active')) return;
      const curActive = THREADS.find(t => t.active);
      if (curActive && !centerEl.classList.contains('is-empty')) {
        threadSnapshots.set(curActive.id, stream.innerHTML);
      }
      const nextId = item.dataset.threadId;
      THREADS.forEach(t => {
        t.active = t.id === nextId;
        if (t.active) t.unread = false;
      });
      $$('.thread-item', drawer).forEach(i => i.classList.remove('active'));
      item.classList.add('active');
      item.classList.remove('unread');
      $('.ti-badge', item)?.remove();
      const target = THREADS.find(t => t.id === nextId);
      if (target) {
        item.dataset.status = getThreadStatus(target);
        $('#threadTitle').textContent = target.title;
        loadThreadSnapshot(target, { animate: true });
      }
      syncThreadPill(true);
    };
    $$('.thread-item', drawer).forEach(item => {
      item.addEventListener('click', e => {
        if (e.target.closest('[data-delete-thread]')) return;
        activateThread(item);
      });
      item.addEventListener('keydown', e => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest('[data-delete-thread]')) {
          e.preventDefault();
          activateThread(item);
        }
      });
    });
    $$('[data-delete-thread]', drawer).forEach(del => {
      del.addEventListener('click', e => {
        e.stopPropagation();
        const id = del.dataset.deleteThread;
        const idx = THREADS.findIndex(t => t.id === id);
        if (idx === -1) return;
        const target = THREADS[idx];
        const performDelete = () => {
          const curIdx = THREADS.findIndex(t => t.id === id);
          if (curIdx === -1) return;
          const wasActive = THREADS[curIdx].active;
          THREADS.splice(curIdx, 1);
          threadSnapshots.delete(id);
                if (wasActive) {
            if (THREADS.length) {
              const next = THREADS[Math.min(curIdx, THREADS.length - 1)];
              THREADS.forEach(t => { t.active = t.id === next.id; if (t.active) t.unread = false; });
              $('#threadTitle').textContent = next.title;
              loadThreadSnapshot(next);
            } else {
              renderDrawer('threads');
              newSession();
              return;
            }
          }
          renderDrawer('threads');
        };
        openModal({
          title: 'Delete session?',
          meta: target.title,
          body: 'This will permanently remove this session and its local messages from Threads.',
          confirmLabel: 'Delete',
          icon: 'trash',
          danger: true,
          onConfirm: performDelete
        });
      });
    });
    $$('[data-file]', drawer).forEach(row => {
      row.addEventListener('click', () => {
        const name = row.dataset.file;
        if (/\.(svg|png|jpg|jpeg|webp|gif)$/i.test(name)) {
          const isLogo = name === 'logo.svg';
          const art = isLogo
            ? `<div style="width:440px;height:100px;color:var(--ink)">${wordmarkSVG('currentColor')}</div>`
            : `<div style="width:220px;height:220px">${squircleSVG(isLightTheme() ? 'light' : 'dark')}</div>`;
          openImagePreview(art, name);
          return;
        }
        openModal({
          title: name,
          meta: 'Workspace file · local',
          icon: 'file',
          confirmLabel: 'Attach to prompt',
          note: 'Read-only preview.',
          body: `<div class="code-block"><div class="code-head"><span class="code-dots"><i></i><i></i><i></i></span><span>${esc(name)}</span></div><pre class="code-body"><span class="c-com">/* ${esc(name)} */</span>\n<span class="c-key">:root</span> {\n  <span class="c-str">--surface-canvas</span>: <span class="c-num">#121215</span>;\n  <span class="c-str">--text-primary</span>: <span class="c-num">#FAFAFA</span>;\n}</pre></div>`,
          onConfirm: () => { addAttachment(name); }
        });
      });
    });
    $$('[data-model]', drawer).forEach(row => {
      row.addEventListener('click', () => {
        $$('.model-row', drawer).forEach(r => r.classList.remove('active'));
        row.classList.add('active');
        _silentStatus('Runtime switched to ' + row.dataset.model, 'grid');
      });
    });
    $$('[data-action]', drawer).forEach(n => n.addEventListener('click', () => {
      const a = n.dataset.action;
      if (a === 'new-session') newSession();
      if (a === 'restore-checkpoint') {
        const cp = n.dataset.cp || 'Checkpoint #4';
        openModal({
          title: 'Restore ' + cp + '?',
          meta: 'This will replace the current pending changes.',
          body: cp + ' contains 12 changed files. Unsaved approval state will be discarded.',
          confirmLabel: 'Restore',
          icon: 'undo',
          onConfirm: () => { _silentHeaderFlash(cp + ' restored'); }
        });
      }
      if (a === 'clear-history') {
        if (historyCleared) return;
        const doClear = () => { historyCleared = true; logAudit('history', 'clear local history', 'approved'); renderDrawer('history'); };
        if (!store.get('set.confirmDestructive', true)) { doClear(); return; }
        openModal({
          title: 'Clear local history?',
          meta: 'Checkpoints stay on disk until vacuumed.',
          body: 'This removes 3 sessions and 4 checkpoint labels from the local index. Files are not touched.',
          confirmLabel: 'Clear history',
          icon: 'trash',
          danger: true,
          onConfirm: doClear
        });
      }
      if (a === 'attach-file') { addAttachment('design-system.fig'); _silentStatus('Attached to prompt'); }
      if (a === 'pull-model') {
        n.disabled = true;
        n.innerHTML = `${icon('download', 'icon icon-12')}Pulling…`;
        setTimeout(() => {
          n.innerHTML = `${icon('check', 'icon icon-12')}Pulled`;
          n.classList.add('active');
        }, 900);
      }
    }));
  }

  function syncRailPill() {
    placePill($('#railPill'), $('.rail-btn.active'), $('.rail'));
  }
  function syncSettingsPill() {
    placePill($('#settingsPill'), $('#settingsNav button[aria-selected="true"]'), $('#settingsNav'));
  }
  function syncThreadPill(animate = true) {
    placePill($('#threadPill'), $('.thread-item.active', drawer), $('.drawer-scroll', drawer), animate);
  }
  function placePill(pill, active, container, animate = true) {
    if (!pill || !container) return;
    if (!active || active.style.display === 'none') { pill.classList.remove('on'); return; }
    let ox, oy, w, h;
    if (active.offsetParent === container) {
      ox = active.offsetLeft;
      oy = active.offsetTop;
      w = active.offsetWidth;
      h = active.offsetHeight;
    } else {
      const cr = container.getBoundingClientRect();
      const ar = active.getBoundingClientRect();
      ox = Math.round(ar.left - cr.left + (container.scrollLeft || 0));
      oy = Math.round(ar.top - cr.top + (container.scrollTop || 0));
      w = Math.round(ar.width);
      h = Math.round(ar.height);
    }
    if (!w) return;
    if (!animate) pill.style.transition = 'none';
    pill.style.transform = `translate(${ox}px, ${oy}px)`;
    pill.style.width = w + 'px';
    pill.style.height = h + 'px';
    pill.classList.add('on');
    if (!animate) {
      void pill.offsetWidth;
      pill.style.transition = '';
    }
  }

  railBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const leftOverlay = settingsPage.classList.contains('open');
      if (leftOverlay) closeSettings();
      if (voice.open && !voice.overlay) vmToggleOverlay(true);
      if (palette.classList.contains('open')) closePalette();
      const vmPop = document.getElementById('vmAudioPop');
      if (vmPop && vmPop.classList.contains('open')) vmPop.classList.remove('open');
      const isCurrent = btn.classList.contains('active');
      if (isCurrent && !leftOverlay && !drawer.classList.contains('is-collapsed')) {
        closeDrawer();
        return;
      }
      railBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderDrawer(btn.dataset.view);
      drawer.classList.remove('is-collapsed');
      syncRailPill();
      clampPanels();
    });
  });

  /* =====================================================================
     STREAM / MESSAGES
     ===================================================================== */
  const stream = $('#stream');
  let streamInner = $('.stream-inner', stream);
  let msgCount = 0;

  function scrollStream() {
    stream.scrollTop = stream.scrollHeight;
  }

  const centerEl = $('.center');
  function setEmptyState(on) {
    const wrap = $('.composer-wrap', centerEl);
    const empty = $('.stream-empty', stream);
    centerEl.classList.toggle('is-empty', on);
    if (!wrap) return;
    if (on && empty) {
      if (wrap.parentElement !== empty) empty.appendChild(wrap);
    } else if (!on && wrap.parentElement !== centerEl) {
      centerEl.appendChild(wrap);
    }
  }

  function ghostEmptyWord(clone, rect) {
    if (!clone || !rect) return;
    clone.removeAttribute('id');
    const sr = stream.getBoundingClientRect();
    Object.assign(clone.style, {
      position: 'absolute',
      left: (rect.left - sr.left) + 'px',
      top: (rect.top - sr.top + stream.scrollTop) + 'px',
      width: rect.width + 'px',
      height: rect.height + 'px',
      margin: '0',
      pointerEvents: 'none',
      zIndex: '1',
      opacity: '1',
      transition: 'opacity .28s ease, transform .5s cubic-bezier(.16, 1, .3, 1)'
    });
    stream.style.position = 'relative';
    stream.appendChild(clone);
    requestAnimationFrame(() => {
      clone.style.opacity = '0';
      clone.style.transform = 'translateY(-16px) scale(.97)';
    });
    setTimeout(() => clone.remove(), 540);
  }

  function morphComposerDown(el, prev) {
    const next = el.getBoundingClientRect();
    const dx = Math.round(prev.left - next.left);
    const dy = Math.round(prev.top - next.top);
    const sx = prev.width && next.width ? prev.width / next.width : 1;
    const sy = prev.height && next.height ? prev.height / next.height : 1;
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) return;
    el.style.transition = 'none';
    el.style.transformOrigin = 'top left';
    el.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
    el.style.willChange = 'transform';
    void el.offsetWidth;
    el.style.transition = 'transform .56s cubic-bezier(.16, 1, .3, 1), border-radius .45s cubic-bezier(.16, 1, .3, 1)';
    requestAnimationFrame(() => {
      el.style.transform = 'translate3d(0px, 0px, 0) scale(1, 1)';
    });
    window.setTimeout(() => {
      el.style.transition = '';
      el.style.transform = '';
      el.style.transformOrigin = '';
      el.style.willChange = '';
    }, 620);
  }

  function ensureStream() {
    streamInner = $('.stream-inner', stream);
    if (!streamInner) {
      stream.innerHTML = '<div class="stream-inner"></div>';
      streamInner = $('.stream-inner', stream);
    }
    return streamInner;
  }

  function renderSentAttachments(items) {
    if (!items || !items.length) return '';
    return `<div class="attachments attachments--flush">${items.map(item => {
      if (typeof item === 'object' && item.isImage && item.url) {
        return `<span class="attach-card is-image"><img class="attach-thumb" src="${esc(item.url)}" alt="${esc(item.name)}" tabindex="0"></span>`;
      }
      const name = typeof item === 'string' ? item : item.name;
      const meta = typeof item === 'object' && item.meta ? item.meta : 'file';
      return `<span class="attach-card">${icon('file', 'attach-card-ico')}<span class="attach-meta"><span class="attach-name">${esc(name)}</span><span class="attach-sub">${esc(meta)}</span></span></span>`;
    }).join('')}</div>`;
  }

  function userMessage(text, chips = []) {
    msgCount++;
    return `<div class="msg user">
      <div class="msg-avatar">IB</div>
      <div class="msg-main">
        <div class="msg-who"><b>You</b><span>${nowTime()}</span></div>
        ${renderSentAttachments(chips)}
        <div class="msg-body"><p>${text}</p></div>
        <div class="msg-actions">
          <button class="msg-act" data-rewind="edit" title="Edit and resend">${icon('code', 'icon icon-11')}Edit</button>
          <button class="msg-act" data-rewind="regenerate" title="Regenerate reply">${icon('refresh', 'icon icon-11')}Regenerate</button>
          <button class="msg-act" data-rewind="rollback" title="Rollback to prompt">${icon('undo', 'icon icon-11')}Rollback</button>
        </div>
      </div>
    </div>`;
  }

  function assistantMessage(inner, meta = 'just now') {
    msgCount++;
    return `<div class="msg assistant">
      <div class="msg-avatar">S</div>
      <div class="msg-main">
        <div class="msg-who"><b>Slate</b><span>gemma4:27b · ${meta}</span><span class="msg-tag chip chip-xs">local</span></div>
        <div class="msg-body">${inner}</div>
        <div class="msg-actions">
          <button class="msg-act" data-copy-msg>${icon('copy', 'icon icon-11')}Copy</button>
          <button class="msg-act" data-msg-action="retry">${icon('refresh', 'icon icon-11')}Retry</button>
          <button class="msg-act" data-msg-action="good">${icon('check', 'icon icon-11')}Good</button>
          <button class="msg-act" data-rewind="rollback" title="Rewind to here">${icon('undo', 'icon icon-11')}Rewind</button>
        </div>
      </div>
    </div>`;
  }

  const CODE_TOKEN = `<div class="code-block">
    <div class="code-head"><span class="code-dots"><i></i><i></i><i></i></span><span>src/design/tokens.css</span><div class="code-tabs" role="tablist" aria-label="Tokens view"><button class="code-tab active" data-code-tab="code" role="tab" aria-selected="true">Code</button><button class="code-tab" data-code-tab="preview" role="tab" aria-selected="false">Preview</button></div><button class="code-copy" data-copy-code>${icon('copy', 'icon icon-10')}copy</button></div>
    <pre class="code-body"><span class="c-com">/* one semantic contract, both themes */</span>
<span class="c-key">:root</span> {
  <span class="c-str">--surface-rail</span>: <span class="c-num">#09090B</span>;
  <span class="c-str">--surface-inset</span>: <span class="c-num">#0C0C0E</span>;
  <span class="c-str">--surface-canvas</span>: <span class="c-num">#121215</span>;
  <span class="c-str">--surface-elevated</span>: <span class="c-num">#18181B</span>;
  <span class="c-str">--border-subtle</span>: <span class="c-num">6%</span> / <span class="c-num">10%</span> / <span class="c-num">18%</span>;
  <span class="c-str">--text-primary</span>: <span class="c-num">#FAFAFA</span>;
  <span class="c-str">--ink-rgb</span>: <span class="c-num">250 250 250</span>;
}</pre>
    <div class="code-preview" hidden>
      <div class="preview-swatches">
        <span class="preview-swatch"><i style="background:var(--surface-rail)"></i><b>rail</b><em>--surface-rail</em></span>
        <span class="preview-swatch"><i style="background:var(--surface-inset)"></i><b>inset</b><em>--surface-inset</em></span>
        <span class="preview-swatch"><i style="background:var(--surface-canvas)"></i><b>canvas</b><em>--surface-canvas</em></span>
        <span class="preview-swatch"><i style="background:var(--surface-elevated)"></i><b>elevated</b><em>--surface-elevated</em></span>
      </div>
      <p class="preview-caption">Rendered surface ramp — the same semantic roles in the active theme.</p>
    </div>
  </div>`;

  const threadSnapshots = new Map();

  let streamSwitchTimer = 0;
  let streamScrollRaf = 0;
  function applyThreadSnapshotContent(t, smoothScroll = false) {
    if (t.isNew) {
      renderEmptyState();
      setTimeout(() => $('#input')?.focus({ preventScroll: true }), 40);
      return;
    }
    if (threadSnapshots.has(t.id)) {
      setEmptyState(false);
      stream.innerHTML = threadSnapshots.get(t.id);
      bindStreamActions();
    } else if (t.id === 't-1') {
      initialStream();
    } else {
      setEmptyState(false);
      stream.innerHTML = `<div class="stream-inner">
        ${userMessage(esc(t.preview.replace(/…$/, '.')))}
        ${assistantMessage(`<p>Loaded local session <strong>${esc(t.title)}</strong> (<code>${esc(t.tag)}</code>). All context and diffs are synced locally.</p>`, t.meta)}
      </div>`;
      bindStreamActions();
    }
    if (smoothScroll) {
      if (streamScrollRaf) cancelAnimationFrame(streamScrollRaf);
      streamScrollRaf = requestAnimationFrame(() => {
        streamScrollRaf = 0;
        stream.classList.remove('is-switching');
        stream.scrollTo({ top: stream.scrollHeight, behavior: 'smooth' });
      });
    } else {
      stream.classList.remove('is-switching');
      scrollStream();
    }
  }
  function loadThreadSnapshot(t, opts = {}) {
    if (!t) return;
    if (streamSwitchTimer) { clearTimeout(streamSwitchTimer); streamSwitchTimer = 0; }
    if (streamScrollRaf) { cancelAnimationFrame(streamScrollRaf); streamScrollRaf = 0; }
    syncSessionStatusAttr();
    if (typeof syncVoiceSessionOnSwitch === 'function') syncVoiceSessionOnSwitch(t);
    const reduced = root.dataset.reduceMotion === 'on' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (opts.animate && !reduced) {
      stream.classList.add('is-switching');
      streamSwitchTimer = setTimeout(() => {
        streamSwitchTimer = 0;
        applyThreadSnapshotContent(t, true);
      }, 110);
      return;
    }
    applyThreadSnapshotContent(t, false);
  }

  function promoteNewSessionTitle(promptText) {
    const active = THREADS.find(t => t.active);
    if (!active) return;
    const clean = (promptText || '').trim().replace(/\s+/g, ' ');
    if (!clean) return;
    if (active.isNew) {
      const shortTitle = clean.length > 36 ? clean.slice(0, 35).trimEnd() + '…' : clean;
      active.title = shortTitle;
      active.isNew = false;
      active.tag = 'chat';
      active.meta = 'now';
      $('#threadTitle').textContent = shortTitle;
    }
    active.preview = clean.length > 48 ? clean.slice(0, 47).trimEnd() + '…' : clean;
    if (drawer.dataset.view === 'threads') renderDrawer('threads');
  }

  function initialStream() {
    stream.innerHTML = `<div class="stream-inner">
      ${userMessage('The token layer drifted from the brand spec. Normalize <code>tokens.css</code> against the 5-step surface scale and keep dark / light parity — no component changes.', ['src/design/tokens.css', 'src/design/theme.ts'])}
      ${assistantMessage(`
        <p>Reconciled the token layer against the <strong>slate.</strong> foundations. Every surface now resolves through one elevation ramp, and both themes share a single semantic contract.</p>
        <ul>
          <li><strong>Surfaces</strong> — rail → inset → sidebar → canvas → elevated mapped 1:1</li>
          <li><strong>Borders</strong> — 6% / 10% / 18% white, inverted at equal luminance for light mode</li>
          <li><strong>Text</strong> — 4-step contrast scale, AA verified on every surface</li>
        </ul>
        ${CODE_TOKEN}
        <p class="stream-note">3 files changed · <span class="stream-note-plus">+48</span> <span class="stream-note-minus">−12</span> · 0 component diffs</p>
      `, '2.4s')}
      ${userMessage('Good. Now make the voice orb feel like the logo — dot matrix, monochrome, breathing.')}
      ${assistantMessage(`
        <p>Voice mode is wired as a full-surface stage. The orb renders a dot sphere at 60fps with a luminance-only palette, so it inherits whichever theme you are in.</p>
        <ul>
          <li><strong>Orb</strong> — projected dot sphere with an audio envelope</li>
          <li><strong>Slats</strong> — horizontal pixel rows with a travelling wave</li>
          <li><strong>Wave</strong> — mirrored dot columns across a scanline</li>
          <li><strong>Circle</strong> — concentric rings breathing from the center</li>
        </ul>
        <p>Press <code>Ctrl M</code> or open the stage below. Space interrupts, <code>V</code> cycles styles, <code>M</code> mutes.</p>
        <div class="msg-voice-cta">
          <button class="btn btn-primary btn-sm" data-open-voice>${icon('mic', 'icon icon-12')}Open voice mode</button>
        </div>
      `, '1.1s')}
    </div>`;
    setEmptyState(false);
    bindStreamActions();
    scrollStream();
  }

  function renderEmptyState() {
    if (composer) {
      composer.style.transform = '';
      composer.style.transition = '';
      composer.style.transformOrigin = '';
      composer.style.willChange = '';
    }
    setEmptyState(false);
    stream.innerHTML = `<div class="stream-empty">
      <div id="emptyWord" style="width:min(56vw,352px);height:80px;color:var(--ink)">${wordmarkSVG('currentColor')}</div>
    </div>`;
    const composerWrap = $('.composer-wrap');
    if (composerWrap) $('.stream-empty', stream).appendChild(composerWrap);
    setEmptyState(true);
  }

  function newSession() {
    if (settingsPage.classList.contains('open')) closeSettings();
    if (voice.open && !voice.overlay) vmToggleOverlay(true);
    const curActive = THREADS.find(t => t.active);
    if (curActive && !centerEl.classList.contains('is-empty')) {
      threadSnapshots.set(curActive.id, stream.innerHTML);
    }
    const existingNew = THREADS.find(t => t.isNew);
    if (existingNew) {
      if (existingNew.active && centerEl.classList.contains('is-empty')) {
        setTimeout(() => $('#input')?.focus({ preventScroll: true }), 40);
        return;
      }
      THREADS.forEach(t => { t.active = t.id === existingNew.id; });
      $('#threadTitle').textContent = existingNew.title;
      $('#attachments').innerHTML = '';
      $('#input').value = '';
      $('#input').style.height = 'auto';
      syncSendState();
      renderEmptyState();
      if (drawer.dataset.view === 'threads') renderDrawer('threads');
      return;
    }
    THREADS.forEach(t => { t.active = false; });
    THREADS.unshift({
      id: 't-' + Date.now(),
      title: 'New session',
      meta: 'now',
      tag: 'new',
      preview: 'Start typing…',
      active: true,
      unread: false,
      group: 'Today',
      isNew: true
    });
    $('#threadTitle').textContent = 'New session';
    $('#attachments').innerHTML = '';
    $('#input').value = '';
    $('#input').style.height = 'auto';
    syncSendState();
    renderEmptyState();
    if (drawer.dataset.view === 'threads') renderDrawer('threads');
    setTimeout(() => $('#input')?.focus({ preventScroll: true }), 40);
  }

  function clearThread() {
    renderEmptyState();
    _silentStatus('Thread cleared', 'trash');
  }

  function sendMessage(text) {
    const value = (text ?? $('#input').value).trim();
    if (!value) return;
    const wasEmpty = Boolean(stream.querySelector('.stream-empty'));
    let prevRect = null;
    let ghostWord = null;
    let wordRect = null;
    if (wasEmpty && composer) {
      prevRect = composer.getBoundingClientRect();
      const word = $('#emptyWord');
      if (word) {
        ghostWord = word.cloneNode(true);
        wordRect = word.getBoundingClientRect();
      }
      setEmptyState(false);
      stream.innerHTML = '<div class="stream-inner"></div>';
      ghostEmptyWord(ghostWord, wordRect);
    }
    const box = ensureStream();
    if (wasEmpty && prevRect && composer) {
      morphComposerDown(composer, prevRect);
    } else {
      composer.classList.add('is-sending');
      setTimeout(() => composer.classList.remove('is-sending'), 460);
    }
    const chips = $$('.attach-card', $('#attachments')).map(c => ({
      name: c.dataset.name || 'attachment',
      meta: c.dataset.meta || 'file',
      isImage: c.classList.contains('is-image'),
      url: c.dataset.url || ''
    }));
    box.insertAdjacentHTML('beforeend', userMessage(esc(value).replace(/`([^`]+)`/g, '<code>$1</code>'), chips));
    promoteNewSessionTitle(value);
    $('#input').value = '';
    syncSendState();
    $('#input').style.height = 'auto';
    $('#attachments').innerHTML = '';
    scrollStream();

    stream.classList.add('is-streaming');
    const activeT = THREADS.find(t => t.active);
    if (activeT) activeT.status = 'running';
    syncSessionStatusAttr();
    let streamCancelled = false;
    const typing = document.createElement('div');
    typing.className = 'msg assistant';
    typing.innerHTML = `<div class="msg-avatar">S</div><div class="msg-main"><div class="msg-who"><b>Slate</b><span>thinking…</span><button type="button" class="msg-act" data-stop-stream>${icon('square', 'icon icon-10')}Stop</button></div><div class="typing"><i></i><i></i><i></i></div></div>`;
    $('[data-stop-stream]', typing)?.addEventListener('click', () => {
      streamCancelled = true;
      typingAlive = false;
      typing.remove();
      stream.classList.remove('is-streaming');
      if (activeT) activeT.status = 'idle';
      syncSessionStatusAttr();
    });
    let typingAlive = true;
    setTimeout(() => {
      if (streamCancelled) return;
      typingAlive = false;
      typing.classList.add('out');
      setTimeout(() => typing.remove(), 140);
      const reply = pickReply(value);
      const shouldStream = store.get('set.streamTokens', true);
      if (shouldStream) {
        box.insertAdjacentHTML('beforeend', assistantMessage('<p></p>', 'streaming…'));
        const lastMsg = box.lastElementChild;
        const bodyEl = $('.msg-body', lastMsg);
        const timeEl = $('.msg-who span:nth-child(2)', lastMsg);
        const tmp = document.createElement('div');
        tmp.innerHTML = reply;
        const plain = tmp.textContent.trim();
        const words = plain.split(/\s+/);
        let wi = 0;
        const stopBtn = document.createElement('button');
        stopBtn.type = 'button';
        stopBtn.className = 'msg-act';
        stopBtn.dataset.stopStream = '';
        stopBtn.innerHTML = `${icon('square', 'icon icon-10')}Stop`;
        $('.msg-who', lastMsg)?.appendChild(stopBtn);
        stopBtn.addEventListener('click', () => {
          streamCancelled = true;
          stopBtn.remove();
          stream.classList.remove('is-streaming');
          if (activeT) activeT.status = 'idle';
          syncSessionStatusAttr();
          bindStreamActions();
        });
        const step = () => {
          if (streamCancelled) return;
          wi = Math.min(words.length, wi + 3);
          if (wi < words.length) {
            bodyEl.innerHTML = `<p>${esc(words.slice(0, wi).join(' '))}</p>`;
            scrollStream();
            setTimeout(step, 32);
          } else {
            bodyEl.innerHTML = reply;
            stopBtn.remove();
            stream.classList.remove('is-streaming');
            if (activeT) activeT.status = 'idle';
            syncSessionStatusAttr();
            if (timeEl) timeEl.textContent = `${store.get('set.activeModel', 'gemma4:27b')} · 0.9s`;
            bindStreamActions();
            scrollStream();
          }
        };
        step();
      } else {
        box.insertAdjacentHTML('beforeend', assistantMessage(reply, '0.9s'));
        stream.classList.remove('is-streaming');
        if (activeT) activeT.status = 'idle';
        syncSessionStatusAttr();
        bindStreamActions();
        scrollStream();
      }
      sessionStats.inputTokens += Math.max(12, Math.round(value.length * 1.4));
      sessionStats.outputTokens += 148;
      sessionStats.cacheRead += 320;
      sessionStats.reasoningTokens += store.get('set.reasoningEffort', 'Auto') === 'High' ? 240 : 64;
      sessionStats.ttftMs = 110 + Math.floor(Math.random() * 65);
      sessionStats.lastActivity = nowTime();
      syncContextDisplay(Math.min(96, Math.max(ctxPct + 3, 24 + Math.floor(Math.random() * 12))));
    }, 760);
    setTimeout(() => { if (!typingAlive) return; box.appendChild(typing); scrollStream(); }, 100);
  }


  function rewindTurn(msgEl, mode = 'rollback') {
    if (!msgEl || stream.classList.contains('is-streaming')) return;
    let userMsg = msgEl.classList.contains('user') ? msgEl : msgEl.previousElementSibling;
    while (userMsg && !userMsg.classList.contains('user')) {
      userMsg = userMsg.previousElementSibling;
    }
    if (!userMsg) return;
    const promptText = ($('.msg-body', userMsg)?.innerText || '').trim();
    const nextAsst = userMsg.nextElementSibling?.classList.contains('assistant') ? userMsg.nextElementSibling : null;
    const prevHtml = nextAsst ? ($('.msg-body', nextAsst)?.innerHTML || '') : '';

    let cur = userMsg;
    while (cur) {
      const nxt = cur.nextElementSibling;
      cur.remove();
      cur = nxt;
    }

    if (mode === 'edit' && prevHtml) {
      const box = ensureStream();
      const marker = document.createElement('details');
      marker.className = 'prev-version';
      marker.innerHTML = `<summary>Previous version</summary><div class="prev-version-body">${prevHtml}</div>`;
      box.appendChild(marker);
    }

    if (mode === 'regenerate') {
      sendMessage(promptText);
      return;
    }

    input.value = promptText;
    autoGrow();
    syncSendState();
    input.focus();
  }

  const REPLIES = [
    `<p>Locked in. I mapped the request onto the current thread and kept the shell untouched.</p>
     <ul><li>Traced the change through <code>AppShell</code> → <code>VoiceStage</code></li><li>Preserved the 5-step surface ramp and both theme contracts</li><li>Added the motion hook behind <code>prefers-reduced-motion</code></li></ul>
     <p class="muted">Nothing leaves this machine — the runtime is local.</p>`,
    `<p>Here is the smallest change that keeps the surrounding behavior intact:</p>
     <div class="code-block"><div class="code-head"><span class="code-dots"><i></i><i></i><i></i></span><span>src/design/motion.ts</span><div class="code-tabs" role="tablist" aria-label="Motion view"><button class="code-tab active" data-code-tab="code" role="tab" aria-selected="true">Code</button><button class="code-tab" data-code-tab="preview" role="tab" aria-selected="false">Preview</button></div><button class="code-copy" data-copy-code>${icon('copy', 'icon icon-10')}copy</button></div>
     <pre class="code-body"><span class="c-key">export const</span> presets = [
  <span class="c-str">'cursor'</span>, <span class="c-str">'monogram'</span>, <span class="c-str">'assemble'</span>,
  <span class="c-str">'scanline'</span>, <span class="c-str">'strata'</span>, <span class="c-str">'glitch'</span>,
  <span class="c-str">'drop'</span>, <span class="c-str">'ripple'</span>
] <span class="c-key">as const</span>;</pre>
     <div class="code-preview" hidden>
       <div class="preview-motion">${['cursor','monogram','assemble','scanline','strata','glitch','drop','ripple'].map((n, i) => `<span class="preview-motion-bar" style="animation-delay:${i * 90}ms"><i></i><b>${n}</b></span>`).join('')}</div>
       <p class="preview-caption">Eight motion presets on the shared 1:1 pixel grid.</p>
     </div></div>
     <p>Want me to apply it and run the type check?</p>`,
    `<p>Done. Two constraints from the token layer shaped the implementation:</p>
     <ul><li>All luminance is derived from <code>--ink-rgb</code>, so the orb adapts to light mode automatically.</li><li>Motion is quantized to the 1:1 pixel grid — no sub-pixel blur.</li></ul>
     <p>The voice stage is open — press <code>Ctrl M</code> to inspect it.</p>
     <div class="msg-voice-cta"><button class="btn btn-primary btn-sm" data-open-voice>${icon('mic', 'icon icon-12')}Open voice mode</button></div>`
  ];

  function pickReply(text) {
    if (/voice|orb|dot|slate/i.test(text)) return REPLIES[2];
    if (/token|css|theme|design/i.test(text)) return REPLIES[1];
    return REPLIES[0];
  }

  function bindStreamActions() {
    $$('[data-open-voice]', stream).forEach(b => {
      if (b.dataset.bound) return;
      b.dataset.bound = '1';
      b.addEventListener('click', openVoice);
    });
    $$('[data-code-tab]', stream).forEach(b => {
      if (b.dataset.bound) return;
      b.dataset.bound = '1';
      b.addEventListener('click', () => {
        if (b.classList.contains('active')) return;
        const block = b.closest('.code-block');
        if (!block) return;
        const view = b.dataset.codeTab;
        $$('[data-code-tab]', block).forEach(t => {
          const on = t === b;
          t.classList.toggle('active', on);
          t.setAttribute('aria-selected', String(on));
        });
        block.classList.toggle('show-preview', view === 'preview');
        const preview = $('.code-preview', block);
        if (preview) preview.hidden = view !== 'preview';
      });
    });
    $$('[data-copy-code]', stream).forEach(b => {
      if (b.dataset.bound) return;
      b.dataset.bound = '1';
      b.addEventListener('click', () => {
        const code = b.closest('.code-block').querySelector('.code-body').textContent;
        copyText(code, b);
      });
    });
    $$('[data-copy-msg]', stream).forEach(b => {
      if (b.dataset.bound) return;
      b.dataset.bound = '1';
      b.addEventListener('click', () => {
        copyText(b.closest('.msg').querySelector('.msg-body').innerText, b);
      });
    });
  }

  function copyText(text, btn = null) {
    const flash = () => {
      if (!btn || btn.dataset.copyBusy) return;
      btn.dataset.copyBusy = '1';
      const orig = btn.innerHTML;
      btn.classList.add('is-copied');
      btn.innerHTML = `${icon('check', btn.classList.contains('code-copy') ? 'icon icon-10' : 'icon icon-11')}Copied`;
      setTimeout(() => {
        btn.classList.remove('is-copied');
        btn.innerHTML = orig;
        delete btn.dataset.copyBusy;
      }, 1400);
    };

    const fallback = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;top:-1000px;left:-1000px;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        flash();
      } catch { flash(); }
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(flash, fallback);
    } else {
      fallback();
    }
  }

  /* =====================================================================
     INSPECTOR
     ===================================================================== */
  const inspector = $('#inspector');
  let inspTab = 'changes';
  let changesApproved = false;
  let ctxPct = 24;
  const sessionStats = {
    inputTokens: 1240,
    outputTokens: 6624,
    cacheRead: 6120,
    cacheWrite: 1744,
    reasoningTokens: 480,
    ttftMs: 142,
    voiceSec: 0,
    startedAt: new Date(Date.now() - 18 * 60000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    lastActivity: 'just now'
  };
  setInterval(() => {
    if (voice.open && !voice.disconnected) {
      sessionStats.voiceSec += 1;
      if (inspTab === 'live' && !inspector.classList.contains('is-collapsed')) {
        const vtEl = $('#statVoiceTime');
        if (vtEl) vtEl.textContent = sessionStats.voiceSec < 60 ? `${sessionStats.voiceSec}s` : `${Math.floor(sessionStats.voiceSec / 60)}m ${sessionStats.voiceSec % 60}s`;
      }
    }
  }, 1000);

  function syncContextDisplay(pct) {
    ctxPct = Math.max(0, Math.min(96, pct));
    const maxCtx = parseInt(String(store.get('set.contextWindow', '32,768')).replace(/,/g, ''), 10) || 32768;
    const used = Math.round((ctxPct / 100) * maxCtx);
    $$('.rt-ctx-pct').forEach(el => { el.textContent = ctxPct + '%'; });
    if (typeof runtimePop !== 'undefined' && runtimePop) {
      const meter = $('.meter i', runtimePop);
      const head = $('.runtime-meter-head span:last-child', runtimePop);
      if (meter) meter.style.width = ctxPct + '%';
      if (head) head.textContent = `${ctxPct}% · ${used.toLocaleString()} / ${maxCtx.toLocaleString()}`;
    }
    if (inspTab === 'live') renderInspector('live');
  }
  const DIFF_FILES = [
    {
      name: 'src/design/tokens.css', plus: 32, minus: 8, lines: [
        ['del', 12, '--surface-2: #151518;'], ['add', 12, '--surface-elevated: #18181B;'], ['add', 13, '--border-subtle: rgba(255,255,255,.06);'], ['del', 14, '--border: #26262A;'], ['add', 14, '--border-default: rgba(255,255,255,.10);']
      ]
    },
    {
      name: 'src/design/theme.ts', plus: 11, minus: 4, lines: [
        ['del', 8, "export const dark = { surface: '#0B0B0D' };"], ['add', 8, "export const dark = { surface: '#09090B' };"], ['add', 9, "export const light = { surface: '#F4F4F5' };"]
      ]
    },
    {
      name: 'src/styles/legacy.css', plus: 5, minus: 0, lines: [
        ['add', 3, '.voice-stage { background: var(--surface-rail); }'], ['add', 4, '.voice-grid { opacity: .55; }']
      ]
    }
  ];

  function renderInspector(tab = inspTab) {
    inspTab = tab;
    $$('.insp-tab', inspector).forEach(t => t.setAttribute('aria-selected', String(t.textContent.trim().toLowerCase() === tab)));
    const body = $('#inspBody');
    body.classList.remove('section-in');
    void body.offsetWidth;
    body.classList.add('section-in');
    if (tab === 'changes') {
      body.innerHTML = changesApproved ? `
        <div class="insp-section">
          <div class="insp-label"><span>Pending changes</span><b>0 files</b></div>
          <div class="drawer-empty drawer-empty--compact">${icon('check', 'icon icon-16')}<span>All changes applied to workspace.</span><span class="mono">Clean working tree</span></div>
        </div>` : `
        <div class="insp-section">
          <div class="insp-label"><span>Pending changes</span><b>3 files</b></div>
          ${DIFF_FILES.map(f => `<div class="diff-file">
            <div class="diff-file-head">${icon('file', 'icon icon-11')}<span>${f.name}</span><span class="plus">+${f.plus}</span><span class="minus">−${f.minus}</span></div>
            ${f.lines.map(([kind, ln, text]) => `<div class="diff-line ${kind}"><span class="ln">${ln}</span><span>${kind === 'add' ? '+' : '−'} ${esc(text)}</span></div>`).join('')}
            <div class="diff-more">+ ${f.lines.length} lines visible of ${f.plus + f.minus}</div>
          </div>`).join('')}
        </div>
        <div class="insp-section">
          <div class="insp-label"><span>Review</span><b>ready</b></div>
          <div class="insp-actions">
            <button class="btn btn-secondary btn-sm" data-insp-action="diff">${icon('eye', 'icon icon-12')}Full diff</button>
            <button class="btn btn-primary btn-sm" data-insp-action="approve">${icon('check', 'icon icon-12')}Approve</button>
          </div>
        </div>
        <div class="insp-section">
          <div class="insp-label"><span>Safety</span><b>local only</b></div>
          <div class="insp-safety-list">
            <div class="info-row insp-info-compact">${icon('shield', 'icon icon-12')}<span>No network egress</span></div>
            <div class="info-row insp-info-compact">${icon('lock', 'icon icon-12')}<span>Writes sandboxed to ~/slate-ide</span></div>
            <div class="info-row insp-info-compact">${icon('terminal', 'icon icon-12')}<span>Shell requires approval</span></div>
          </div>
        </div>`;

    } else if (tab === 'live') {
      const curModel = store.get('set.activeModel', 'gemma4:27b');
      const maxCtx = parseInt(String(store.get('set.contextWindow', '32,768')).replace(/,/g, ''), 10) || 32768;
      const usedCtx = Math.round((ctxPct / 100) * maxCtx);
      const isCloud = /claude|gpt|gemini/i.test(curModel);
      const provider = isCloud ? 'API · cloud' : `${store.get('set.runtimeProvider', 'Ollama')} · local`;
      const speedMap = { 'gemma4:27b': '58.4 t/s', 'qwen3-coder': '41.0 t/s', 'llama3.2:3b': '96.1 t/s', 'claude-sonnet-4': '72.0 t/s' };
      const speed = speedMap[curModel] || '54.0 t/s';
      const userMsgs = $$('.msg.user', stream).length;
      const aiMsgs = $$('.msg.assistant', stream).length;
      const totalMsgs = userMsgs + aiMsgs;
      const totalTok = sessionStats.inputTokens + sessionStats.outputTokens;
      const cost = isCloud ? ('$' + ((sessionStats.inputTokens * 0.000003 + sessionStats.outputTokens * 0.000015)).toFixed(4)) : '$0.00';
      const voiceFmt = sessionStats.voiceSec < 60 ? `${sessionStats.voiceSec}s` : `${Math.floor(sessionStats.voiceSec / 60)}m ${sessionStats.voiceSec % 60}s`;
      const curSession = $('#threadTitle')?.textContent?.trim() || 'Session';
      const autoConn = store.get('set.autoConnect', true);

      body.innerHTML = `
        <div class="insp-section">
          <div class="insp-label"><span>Runtime</span><b>${autoConn ? 'connected' : 'standby'}</b></div>
          <div class="info-row insp-info-tight"><span class="live-dot" style="${autoConn ? '' : 'background:var(--text-faint);animation:none;box-shadow:none'}"></span><span>${esc(curModel)} · ${esc(provider)}</span><span class="file-size">${speed}</span></div>
          <div class="info-row insp-info-tight">${icon('cloud', 'icon icon-12')}<span>Context (${ctxPct}%)</span><span class="file-size">${usedCtx.toLocaleString()} / ${maxCtx.toLocaleString()}</span></div>
          <div class="meter insp-meter"><i style="width:${ctxPct}%"></i></div>
        </div>
        <div class="insp-section">
          <div class="insp-label"><span>Session telemetry</span><b>16 metrics</b></div>
          <div class="stats-grid">
            <div class="stat-cell"><span class="stat-k">Session</span><span class="stat-v">${esc(curSession)}</span></div>
            <div class="stat-cell"><span class="stat-k">Provider</span><span class="stat-v is-muted">${esc(provider)}</span></div>
            <div class="stat-cell"><span class="stat-k">Messages</span><span class="stat-v">${totalMsgs} <span class="muted">(${userMsgs}u / ${aiMsgs}a)</span></span></div>
            <div class="stat-cell"><span class="stat-k">Total Tokens</span><span class="stat-v">${totalTok.toLocaleString()}</span></div>
            <div class="stat-cell"><span class="stat-k">Input Tokens</span><span class="stat-v">${sessionStats.inputTokens.toLocaleString()}</span></div>
            <div class="stat-cell"><span class="stat-k">Output Tokens</span><span class="stat-v">${sessionStats.outputTokens.toLocaleString()}</span></div>
            <div class="stat-cell"><span class="stat-k">Cache (R / W)</span><span class="stat-v">${sessionStats.cacheRead.toLocaleString()} / ${sessionStats.cacheWrite.toLocaleString()}</span></div>
            <div class="stat-cell"><span class="stat-k">Reasoning</span><span class="stat-v">${sessionStats.reasoningTokens.toLocaleString()} tok</span></div>
            <div class="stat-cell"><span class="stat-k">Throughput</span><span class="stat-v">${speed}</span></div>
            <div class="stat-cell"><span class="stat-k">First Token</span><span class="stat-v">${sessionStats.ttftMs} ms</span></div>
            <div class="stat-cell"><span class="stat-k">Voice Time</span><span class="stat-v" id="statVoiceTime">${voiceFmt}</span></div>
            <div class="stat-cell"><span class="stat-k">Est. Cost</span><span class="stat-v">${cost}</span></div>
            <div class="stat-cell"><span class="stat-k">Working Tree</span><span class="stat-v">${changesApproved ? 'clean' : '3 pending'}</span></div>
            <div class="stat-cell"><span class="stat-k">Started</span><span class="stat-v is-muted">${esc(sessionStats.startedAt)}</span></div>
            <div class="stat-cell"><span class="stat-k">Last Activity</span><span class="stat-v is-muted">${esc(sessionStats.lastActivity)}</span></div>
            <div class="stat-cell"><span class="stat-k">Branch</span><span class="stat-v is-muted">main · local</span></div>
          </div>
        </div>
        <div class="insp-section">
          <div class="insp-label"><span>Raw messages</span><b>${totalMsgs} entries</b></div>
          <div class="raw-msg-list">
            ${$$('.msg', stream).slice(-6).reverse().map((m, idx) => {
              const role = m.classList.contains('user') ? 'user' : 'assistant';
              const tok = Math.max(12, Math.round((m.querySelector('.msg-body')?.textContent?.length || 40) / 3.6));
              const id = (1000 + totalMsgs - idx).toString(36);
              return `<div class="raw-msg-row"><span>${role} · msg_${id}</span><b>${tok} tok</b></div>`;
            }).join('')}
          </div>
        </div>
        <div class="insp-section">
          <div class="insp-label"><span>Latency</span><b>p50 / p95</b></div>
          <div class="insp-latency-bars">
            ${[38, 52, 44, 61, 49, 72, 58, 41, 66, 53, 47, 70, 55, 43, 62, 48].map(h => `<i class="insp-latency-bar" style="height:${h}%"></i>`).join('')}
          </div>
          <div class="insp-label insp-label--pt"><span>36 ms</span><b>48 ms</b></div>
        </div>`;
    }
    bindInspector();
    requestAnimationFrame(syncDiffFades);
  }

  function syncDiffFades() {
    $$('.diff-file').forEach(card => {
      const hasOverflow = card.scrollWidth - card.clientWidth > 1;
      const atEnd = card.scrollLeft + card.clientWidth >= card.scrollWidth - 2;
      card.classList.toggle('has-overflow', hasOverflow);
      card.classList.toggle('is-scrolled-end', !hasOverflow || atEnd);
    });
  }

  function bindInspector() {
    $$('[data-insp-action]', inspector).forEach(b => b.addEventListener('click', () => {
      const a = b.dataset.inspAction;
      if (a === 'approve') openModal({ title: 'Approve 3 file changes?', meta: '12:42 · pending review', body: 'Applies the token normalization to <code>tokens.css</code>, <code>theme.ts</code> and <code>legacy.css</code>. The action is reversible from Checkpoint #4.', confirmLabel: 'Approve & apply', icon: 'check', onConfirm: () => { changesApproved = true; logAudit('filesystem', 'apply 3 token diffs', 'approved'); $('#inspBadge').textContent = '0'; $('#inspBadge').classList.add('is-empty'); renderInspector('changes'); } });
      if (a === 'diff') openModal({
        title: 'Unified diff',
        meta: '3 files · pending review',
        icon: 'code',
        confirmLabel: 'Done',
        note: 'Diff preview.',
        body: `<div class="diff" style="font-size:11px"><div class="diff-line add">+ --surface-canvas: #121215;</div><div class="diff-line add">+ --text-primary: #FAFAFA;</div><div class="diff-line">  --border-subtle: rgba(255,255,255,.06);</div><div class="diff-line remove">- --gray-100: #1A1A1D;</div><div class="diff-line add">+ --surface-elevated: #18181B;</div></div>`,
        onConfirm: null
      });
      if (a === 'checkpoint') {
        renderInspector('checkpoints');
        $('#threadTitle').textContent = 'Checkpoint #5 saved';
        openModal({ title: 'Checkpoint #5 created', meta: '12 files · local', icon: 'check', confirmLabel: 'Done', note: 'Restore any checkpoint from the inspector.', body: `<div class="checkpoint latest"><div><div class="cp-title">Checkpoint #5</div><div class="cp-time">12 files · just now</div></div><span class="mono muted" style="font-size:9px">NEW</span></div>`, onConfirm: null });
      }
    }));
    $$('[data-restore-cp]', inspector).forEach(b => b.addEventListener('click', () => openModal({ title: 'Restore ' + b.dataset.restoreCp + '?', meta: 'This will replace pending changes.', body: 'The checkpoint contains 12 changed files. Unsaved approval state will be discarded.', confirmLabel: 'Restore', icon: 'undo', onConfirm: () => { _silentHeaderFlash(b.dataset.restoreCp + ' restored'); } })));
  }

  $$('.insp-tab', inspector).forEach(tab => tab.addEventListener('click', () => {
    const target = tab.textContent.trim().toLowerCase();
    if (target === inspTab) return;
    renderInspector(target);
  }));

  function syncInspToggle() {
    const open = !inspector.classList.contains('is-collapsed');
    const btn = $('#inspToggle');
    if (!btn) return;
    btn.classList.toggle('active', open);
    btn.setAttribute('aria-pressed', String(open));
    btn.dataset.tip = open ? 'Close inspector · Ctrl I' : 'Open inspector · Ctrl I';

  }
  function toggleInspector(force) {
    const collapsed = typeof force === 'boolean' ? !force : !inspector.classList.contains('is-collapsed');
    inspector.classList.toggle('is-collapsed', collapsed);
    if (!collapsed && overlayPanels()) drawer.classList.add('is-collapsed');
    store.set('set.inspectorOpen', !collapsed);
    if (!collapsed) clampPanels();
    syncInspToggle();
    syncPanelScrim();
  }
  $('#inspToggle').addEventListener('click', () => toggleInspector());
  syncInspToggle();

  /* =====================================================================
     COMPOSER / POPOVERS
     ===================================================================== */
  const input = $('#input');
  const composer = $('#composer');
  const filePop = $('#filePop');
  const skillPop = $('#skillPop');
  const runtimePop = $('#runtimePop');
  const pops = [filePop, skillPop, runtimePop].filter(Boolean);

  const popTriggers = new Map([
    [filePop, $('#filePopBtn')],
    [skillPop, $('#skillPopBtn')],
    [runtimePop, $('#runtimeBtn')]
  ]);
  function syncPopAria() {
    pops.forEach(p => {
      const trig = popTriggers.get(p);
      if (trig) trig.setAttribute('aria-expanded', String(p.classList.contains('open')));
    });
  }
  function closePops(except) {
    pops.forEach(p => { if (p !== except) p.classList.remove('open'); });
    syncPopAria();
  }
  function togglePop(pop) {
    if (!pop) return;
    const open = !pop.classList.contains('open');
    closePops(pop);
    pop.classList.toggle('open', open);
    syncPopAria();
  }

  function autoGrow() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 168) + 'px';
  }
  function syncSendState() {
    const hasVal = input.value.trim().length > 0;
    composer.classList.toggle('has-value', hasVal);
    const sb = $('#sendBtn');
    if (sb) sb.disabled = !hasVal;
  }
  syncSendState();
  input.addEventListener('input', () => {
    autoGrow();
    syncSendState();
    const v = input.value;
    if (v.endsWith('@') && filePop && !filePop.classList.contains('open')) { closePops(filePop); filePop.classList.add('open'); syncPopAria(); }
    if (v.endsWith('/') && skillPop && !skillPop.classList.contains('open')) { if (typeof syncSkillPop === 'function') syncSkillPop(); closePops(skillPop); skillPop.classList.add('open'); syncPopAria(); }
  });
  input.addEventListener('focus', () => composer.classList.add('is-focused'));
  input.addEventListener('blur', () => composer.classList.remove('is-focused'));
  input.addEventListener('keydown', e => {
    const activePop = [filePop, skillPop].filter(Boolean).find(p => p.classList.contains('open'));
    if (activePop && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const items = $$('.pop-item', activePop);
      if (!items.length) return;
      const cur = items.findIndex(i => i.classList.contains('selected'));
      const next = e.key === 'ArrowDown'
        ? (cur + 1) % items.length
        : (cur <= 0 ? items.length - 1 : cur - 1);
      items.forEach((it, idx) => it.classList.toggle('selected', idx === next));
      return;
    }
    const sendMode = store.get('set.sendKey', 'Enter');
    const isSendCombo = sendMode === 'Ctrl + Enter'
      ? (e.key === 'Enter' && (e.ctrlKey || e.metaKey))
      : (e.key === 'Enter' && !e.shiftKey);
    if (isSendCombo) {
      e.preventDefault();
      if (activePop) {
        const sel = $('.pop-item.selected', activePop) || $('.pop-item', activePop);
        if (sel && sel.dataset.insert) { insertToken(sel.dataset.insert); return; }
      }
      sendMessage();
    }
    if (e.key === 'Escape') { closePops(); }
  });

  function insertToken(text) {
    input.value = input.value.replace(/[@/]$/, '') + text + ' ';
    closePops();
    input.focus();
    autoGrow();
    syncSendState();
  }

  $('#filePopBtn').addEventListener('click', e => { e.stopPropagation(); togglePop(filePop); });
  $('#skillPopBtn').addEventListener('click', e => { e.stopPropagation(); if (typeof syncSkillPop === 'function') syncSkillPop(); togglePop(skillPop); });
  $('#runtimeBtn').addEventListener('click', e => { e.stopPropagation(); togglePop(runtimePop); });
  [filePop, skillPop].filter(Boolean).forEach(popEl => {
    $$('.pop-item', popEl).forEach(item => {
      item.addEventListener('click', () => {
        $$('.pop-item', popEl).forEach(i => i.classList.toggle('selected', i === item));
        if (item.dataset.insert) { insertToken(item.dataset.insert); popEl.classList.remove('open'); }
      });
    });
  });

  function formatFileSize(bytes) {
    if (!bytes && bytes !== 0) return 'file';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function addAttachment(fileOrName, opts = {}) {
    const wrap = $('#attachments');
    if (!wrap) return;
    const isFile = typeof File !== 'undefined' && fileOrName instanceof File;
    const name = isFile ? fileOrName.name : String(fileOrName || 'attachment');
    const ext = (name.split('.').pop() || 'file').toLowerCase();
    const isImage = isFile
      ? fileOrName.type.startsWith('image/')
      : /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(name);
    const metaText = isFile ? `${ext} · ${formatFileSize(fileOrName.size)}` : `${ext} · local`;
    const url = isImage && isFile ? URL.createObjectURL(fileOrName) : (opts.url || '');

    const card = document.createElement('div');
    card.className = `attach-card${isImage && url ? ' is-image' : ''}`;
    card.dataset.name = name;
    card.dataset.meta = metaText;
    if (url) card.dataset.url = url;

    const removeCard = () => {
      card.classList.add('is-removing');
      setTimeout(() => {
        card.remove();
        requestAnimationFrame(() => { autoGrow(); syncSendState(); });
      }, 150);
    };

    const renderNonImage = (failed = false) => {
      card.classList.remove('is-image');
      card.innerHTML = `${icon('file', 'attach-card-ico')}
        <div class="attach-meta">
          <span class="attach-name">${esc(name)}</span>
          <span class="attach-sub">${failed ? 'upload failed · <button type="button" class="attach-retry">Retry</button>' : esc(metaText)}</span>
        </div>
        <button type="button" class="attach-remove" aria-label="Remove ${esc(name)}">${icon('x', 'icon icon-10')}</button>`;
      $('.attach-remove', card)?.addEventListener('click', removeCard);
      $('.attach-retry', card)?.addEventListener('click', () => renderNonImage(false));
    };

    if (isImage && url && !opts.failed) {
      card.innerHTML = `<img class="attach-thumb" src="${esc(url)}" alt="${esc(name)}" tabindex="0"><button type="button" class="attach-remove" aria-label="Remove ${esc(name)}">${icon('x', 'icon icon-10')}</button>`;
      const img = $('.attach-thumb', card);
      img.addEventListener('error', () => renderNonImage(false));
      $('.attach-remove', card)?.addEventListener('click', removeCard);
    } else {
      renderNonImage(Boolean(opts.failed));
    }

    wrap.appendChild(card);
    requestAnimationFrame(() => { autoGrow(); syncSendState(); });
  }

  let imgPreviewTrigger = null;
  document.addEventListener('click', e => {
    const thumb = e.target.closest('.attach-thumb');
    if (thumb && thumb.src) {
      imgPreviewTrigger = thumb;
      openImagePreview(thumb.src, thumb.alt || 'Image');
    }
  });

  input.addEventListener('paste', e => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          addAttachment(file);
          return;
        }
      }
    }
  });

  const centerArea = $('#centerArea') || $('.center');
  if (centerArea) {
    let dragDepth = 0;
    centerArea.addEventListener('dragenter', e => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      dragDepth++;
      centerArea.classList.add('is-drop-active');
    });
    centerArea.addEventListener('dragover', e => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
    });
    centerArea.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) centerArea.classList.remove('is-drop-active');
    });
    centerArea.addEventListener('drop', e => {
      e.preventDefault();
      dragDepth = 0;
      centerArea.classList.remove('is-drop-active');
      const files = e.dataTransfer?.files;
      if (files && files.length) {
        Array.from(files).forEach(f => addAttachment(f));
      }
    });
  }

  $('#attachBtn').addEventListener('click', () => {
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.multiple = true;
    picker.style.display = 'none';
    picker.addEventListener('change', () => {
      if (picker.files && picker.files.length) {
        Array.from(picker.files).forEach(f => addAttachment(f));
      }
    });
    document.body.appendChild(picker);
    picker.click();
    setTimeout(() => picker.remove(), 1000);
  });

  $$('[data-runtime-model]', runtimePop).forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('selected')) { closePops(); return; }
      const model = btn.dataset.runtimeModel;
      const mode = btn.dataset.runtimeMode || 'Think';
      $$('[data-runtime-model]', runtimePop).forEach(b => b.classList.toggle('selected', b === btn));
      const titleSpan = $('.runtime-title span:first-child', runtimePop);
      const chipSpan = $('.runtime-title .chip', runtimePop);
      if (titleSpan) titleSpan.textContent = model;
      if (chipSpan) chipSpan.textContent = mode;
      const pct = $('.rt-ctx-pct')?.textContent || '24%';
      applyRuntimeLabel(model, mode, pct);
      store.set('set.activeModel', model);
      closePops();
    });
  });
  $('#voiceMicBtn').addEventListener('click', openVoice);
  $('#palBtn2').addEventListener('click', openPalette);
  $('#sendBtn').addEventListener('click', () => sendMessage());

  /* Titlebar actions */
  $('#railSettings').addEventListener('click', () => {
    if (settingsPage.classList.contains('open')) closeSettings();
    else openSettings();
  });

  /* Real titlebar actions */
  function exportWorkspace() {
    const bundle = {
      name: 'slate-workspace',
      exportedAt: new Date().toISOString(),
      theme: root.dataset.theme,
      files: [
        { path: 'src/design/tokens.css', bytes: 12400 },
        { path: 'src/design/theme.ts', bytes: 3100 },
        { path: 'src/motion/motion.ts', bytes: 5800 }
      ]
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'slate-workspace.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  $('#exportBtn').addEventListener('click', () => {
    closeTbMenus();
    exportWorkspace();
  });

  const expandBtn = $('#expandBtn');
  function syncExpandBtn() {
    const full = Boolean(document.fullscreenElement);
    expandBtn.classList.toggle('active', full);
    expandBtn.dataset.tip = full ? 'Exit fullscreen' : 'Toggle fullscreen';
    expandBtn.setAttribute('aria-label', full ? 'Exit fullscreen' : 'Toggle fullscreen');
  }
  expandBtn.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    } catch { /* fullscreen may be blocked */ }
    syncExpandBtn();
  });
  document.addEventListener('fullscreenchange', syncExpandBtn);

  const runtimeCompact = $('#runtimeCompact');
  if (runtimeCompact) runtimeCompact.addEventListener('click', () => {
    syncContextDisplay(6);
    logAudit('context', 'compact thread → 6%', 'approved');
    runtimeCompact.textContent = 'Compacted';
    runtimeCompact.disabled = true;
    setTimeout(() => { runtimeCompact.textContent = 'Compact thread'; runtimeCompact.disabled = false; }, 1600);
  });
  const runtimeClear = $('#runtimeClear');
  if (runtimeClear) runtimeClear.addEventListener('click', () => {
    syncContextDisplay(0);
    closePops();
    clearThread();
  });

  const DEFAULT_PROFILES = [{ id: 'local', name: 'Local', initial: 'L' }];
  const getProfiles = () => store.get('set.profiles', DEFAULT_PROFILES);
  const getActiveProfileId = () => store.get('set.activeProfile', 'local');
  const activeProfile = () => {
    const list = getProfiles();
    return list.find(p => p.id === getActiveProfileId()) || list[0];
  };
  function syncProfile() {
    const p = activeProfile();
    const av = $('.rail-avatar');
    if (!av) return;
    av.textContent = (p.name || 'L').trim().charAt(0).toUpperCase();
    av.dataset.tip = p.name + ' · local';
    av.setAttribute('aria-label', 'Profiles · ' + p.name);
  }
  function openProfiles(preserveName = '') {
    const safePreserve = typeof preserveName === 'string' ? preserveName : '';
    const profiles = getProfiles();
    const active = getActiveProfileId();
    openModal({
      title: 'Profiles',
      meta: `${profiles.length} local ${profiles.length === 1 ? 'profile' : 'profiles'}`,
      icon: 'lock',
      confirmLabel: 'Done',
      note: 'Profiles stay local on this device.',
      wide: true,
      flush: true,
      hideCancel: true,
      body: `<div class="set-group set-group--flush">
        ${profiles.map(p => {
          const isAct = p.id === active;
          const initial = (p.name || 'L').trim().charAt(0).toUpperCase();
          return `<div class="set-row">
            <div class="profile-row-left">
              <span class="profile-av ${isAct ? 'is-active' : ''}">${esc(initial)}</span>
              <div class="set-info">
                <div class="set-name">${esc(p.name)}</div>
                <div class="set-desc">${isAct ? 'Active workspace profile' : 'Isolated threads and preferences'}</div>
              </div>
            </div>
            <div class="set-control">
              ${isAct ? '<span class="key-status on"><i></i>Active</span>' : `<button class="btn btn-secondary btn-sm" data-switch-profile="${esc(p.id)}">Switch</button>`}
              ${profiles.length > 1 && !isAct ? `<button class="icon-btn" data-delete-profile="${esc(p.id)}" aria-label="Remove ${esc(p.name)}" title="Remove profile">${icon('trash', 'icon icon-12')}</button>` : ''}
            </div>
          </div>`;
        }).join('')}
        <div class="set-row set-row--col-lg">
          <div class="set-info">
            <div class="set-name">New profile</div>
            <div class="set-desc">Create a separate local workspace on this machine.</div>
          </div>
          <div class="profile-add-row">
            <input class="field" id="newProfileName" placeholder="Profile name…" aria-label="Profile name">
            <button class="btn btn-primary btn-sm" id="addProfile">${icon('plus', 'icon icon-12')}Create</button>
          </div>
        </div>
      </div>`,
      onConfirm: null
    });
    $$('[data-switch-profile]', $('#modalBody')).forEach(b => b.addEventListener('click', () => {
      const typed = $('#newProfileName')?.value || '';
      store.set('set.activeProfile', b.dataset.switchProfile);
      syncProfile();
      openProfiles(typed);
      _silentHeaderFlash('Profile: ' + activeProfile().name);
    }));
    $$('[data-delete-profile]', $('#modalBody')).forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.deleteProfile;
      const list = getProfiles().filter(p => p.id !== id);
      store.set('set.profiles', list);
      if (getActiveProfileId() === id && list[0]) store.set('set.activeProfile', list[0].id);
      syncProfile();
      openProfiles();
    }));
    const createProfile = () => {
      const name = ($('#newProfileName')?.value || '').trim();
      if (!name) return;
      const list = getProfiles().map(p => ({ ...p }));
      if (list.some(p => p.name.toLowerCase() === name.toLowerCase())) {
        _silentHeaderFlash('Profile already exists');
        return;
      }
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now().toString(36);
      list.push({ id, name, initial: name.charAt(0).toUpperCase() });
      store.set('set.profiles', list);
      store.set('set.activeProfile', id);
      syncProfile();
      openProfiles(name);
      _silentHeaderFlash('Profile created: ' + name);
    };
    const add = $('#addProfile');
    const nameInput = $('#newProfileName');
    if (nameInput && safePreserve) {
      nameInput.value = safePreserve;
      requestAnimationFrame(() => nameInput.focus({ preventScroll: true }));
    }
    if (add) add.addEventListener('click', createProfile);
    if (nameInput) nameInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); createProfile(); }
    });
  }
  const railAvatar = $('#railProfile');
  if (railAvatar) railAvatar.addEventListener('click', openProfiles);
  syncProfile();

  /* Titlebar dropdown menus */
  const tbMenus = $$('.tb-menu');
  function closeTbMenus() {
    tbMenus.forEach(m => {
      m.classList.remove('open');
      const t = $('.tb-trigger', m);
      if (t) t.setAttribute('aria-expanded', 'false');
    });
  }
  tbMenus.forEach(menu => {
    const trigger = $('.tb-trigger', menu);
    if (!trigger) return;
    trigger.addEventListener('click', e => {
      e.stopPropagation();
      const willOpen = !menu.classList.contains('open');
      closeTbMenus();
      menu.classList.toggle('open', willOpen);
      trigger.setAttribute('aria-expanded', String(willOpen));
    });
  });
  document.addEventListener('click', e => {
    const iconBtn = e.target.closest('button');
    if (iconBtn) {
      const isAlreadySelected = (
        iconBtn.getAttribute('aria-selected') === 'true' ||
        iconBtn.classList.contains('selected') ||
        (iconBtn.classList.contains('active') && iconBtn.getAttribute('role') === 'radio')
      );
      if (!isAlreadySelected) {
        const ico = $('svg.icon', iconBtn);
      if (ico) {
        ico.classList.remove('is-popped');
        void ico.offsetWidth;
        ico.classList.add('is-popped');
        setTimeout(() => ico.classList.remove('is-popped'), 360);
        }
      }
    }
    if (!e.target.closest('.tb-menu')) closeTbMenus();
  });
  let headMetaTimer = null;
  /* Intentional no-op. Do NOT add visual feedback here — inline state is the source of truth. */
  function _silentHeaderFlash() {}

  const menuActions = {
    new: () => { if (settingsPage.classList.contains('open')) closeSettings(); newSession(); },
    voice: () => openVoice(),
    palette: openPalette,
    attach: () => $('#attachBtn')?.click(),
    clear: () => { if (settingsPage.classList.contains('open')) closeSettings(); clearThread(); },
    threads: () => selectRail('threads'),
    history: () => selectRail('history'),
    files: () => selectRail('files'),
    inspector: () => { if (settingsPage.classList.contains('open')) closeSettings(); toggleInspector(); },
    terminal: () => { if (settingsPage.classList.contains('open')) closeSettings(); toggleTerminal(); },
    theme: () => toggleTheme($('.titlebar')),
    fullscreen: () => $('#expandBtn')?.click(),
    rename: () => {
      if (settingsPage.classList.contains('open')) closeSettings();
      $('#threadTitle')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    },
    compact: () => $('#runtimeCompact')?.click(),
    checkpoint: () => {
      selectRail('history');
      openModal({
        title: 'Checkpoint saved',
        meta: $('#threadTitle')?.textContent || 'Current session',
        icon: 'check',
        confirmLabel: 'Done',
        hideCancel: true,
        body: 'Saved current workspace state to local checkpoint history.',
        onConfirm: null
      });
    },
    profiles: openProfiles,
    audit: openAuditLog,
    shortcuts: () => openShortcuts(),
    settings: () => openSettings()
  };
  $$('[data-menu-action]').forEach(btn => btn.addEventListener('click', () => {
    closeTbMenus();
    const fn = menuActions[btn.dataset.menuAction];
    if (fn) fn();
  }));

  /* =====================================================================
     TERMINAL
     ===================================================================== */
  const terminal = $('#terminal');
  function renderTermRow(cmd, status, duration, lines) {
    return `<details class="term-row">
      <summary class="term-row-sum"><span class="t-p">${esc(cmd)}</span><span class="term-row-meta">${esc(status)} · ${esc(duration)}</span></summary>
      <div class="term-row-detail">${lines.map(l => `<div>${l}</div>`).join('')}</div>
    </details>`;
  }
  function toggleTerminal(force) {
    const expanded = typeof force === 'boolean' ? force : !terminal.classList.contains('expanded');
    terminal.style.height = '';
    terminal.classList.toggle('expanded', expanded);
    requestAnimationFrame(clampPanels);
  }
  $('#termHead').addEventListener('click', e => { if (!e.target.closest('.term-btn')) toggleTerminal(); });
  $('#termClear').addEventListener('click', e => {
    e.stopPropagation();
    $('#termBody').innerHTML = '<div class="t-dim">Terminal cleared.</div><div class="t-p">PS&gt; <span class="t-cursor"></span></div>';
  });
  $('#termRestart').addEventListener('click', e => {
    e.stopPropagation();
    const body = $('#termBody');
    body.innerHTML = '<div class="t-dim">Restarting local session…</div>';
    setTimeout(() => {
      body.innerHTML = renderTermRow('PS> npm run dev', 'exit 0', '214ms', [
        '<span class="t-dim">vite v5.4.2 ready in 214 ms</span>',
        '<span class="t-ok">→ Local: 127.0.0.1:5173</span>',
        '<span class="t-ok">→ HMR connected</span>',
        '<span class="t-dim">ok 42 modules transformed</span>'
      ]);
      _silentStatus('Terminal restarted', 'terminal');
    }, 650);
  });

  /* =====================================================================
     SPLITTERS
     ===================================================================== */
  function dragSplitter(handle, onMove, resizeEl) {
    handle.addEventListener('pointerdown', e => {
      e.preventDefault();
      handle.classList.add('dragging');
      if (resizeEl) resizeEl.classList.add('is-resizing');
      document.body.style.cursor = getComputedStyle(handle).cursor;
      document.body.style.userSelect = 'none';
      const move = ev => onMove(ev);
      const up = () => {
        handle.classList.remove('dragging');
        if (resizeEl) resizeEl.classList.remove('is-resizing');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }
  const DRAWER_MAX = 420;
  const INSP_MAX = 480;
  const CENTER_MIN = 340;
  function getDrawerMin() {
    const fs = root.dataset.fontSize || '14px';
    return fs === '15px' ? 304 : (fs === '13px' ? 272 : 284);
  }
  function getInspMin() {
    const fs = root.dataset.fontSize || '14px';
    return fs === '15px' ? 360 : (fs === '13px' ? 328 : 344);
  }

  dragSplitter($('#splitDrawer'), e => {
    const dMin = getDrawerMin();
    const main = $('.main');
    const left = main.getBoundingClientRect().left;
    const mainW = main.clientWidth;
    const inspW = inspector.classList.contains('is-collapsed') ? 0 : inspector.offsetWidth;
    const max = Math.max(dMin, Math.min(DRAWER_MAX, mainW - inspW - CENTER_MIN));
    const w = Math.max(dMin, Math.min(max, e.clientX - left));
    drawer.dataset.prefW = String(w);
    drawer.style.setProperty('--drawer-w', w + 'px');
    drawer.classList.remove('is-collapsed');
  }, drawer);
  $('#splitDrawer').addEventListener('dblclick', () => {
    delete drawer.dataset.prefW;
    drawer.style.removeProperty('--drawer-w');
  });

  dragSplitter($('#splitInsp'), e => {
    const iMin = getInspMin();
    const main = $('.main');
    const right = main.getBoundingClientRect().right;
    const mainW = main.clientWidth;
    const drawerW = drawer.classList.contains('is-collapsed') ? 0 : drawer.offsetWidth;
    const max = Math.max(iMin, Math.min(INSP_MAX, mainW - drawerW - CENTER_MIN));
    const w = Math.max(iMin, Math.min(max, right - e.clientX));
    inspector.dataset.prefW = String(w);
    inspector.style.setProperty('--insp-w', w + 'px');
    inspector.classList.remove('is-collapsed');
    syncInspToggle();
  }, inspector);
  $('#splitInsp').addEventListener('dblclick', () => {
    delete inspector.dataset.prefW;
    inspector.style.removeProperty('--insp-w');
  });

  let termResizeRaf = 0;
  let termResizeY = 0;
  dragSplitter($('#splitTerm'), e => {
    if (!terminal.classList.contains('expanded')) return;
    termResizeY = e.clientY;
    if (termResizeRaf) cancelAnimationFrame(termResizeRaf);
    termResizeRaf = requestAnimationFrame(() => {
      termResizeRaf = 0;
      const bottom = $('.workspace').getBoundingClientRect().bottom;
      const rawH = bottom - termResizeY;
      if (rawH < 56) {
        terminal.style.height = '';
        terminal.classList.remove('expanded');
        return;
      }
      const h = Math.max(70, Math.min(340, Math.round(window.innerHeight * 0.6), rawH));
      terminal.style.height = h + 'px';
    });
  }, terminal);
  $('#splitTerm').addEventListener('dblclick', () => {
    terminal.style.height = '';
    terminal.classList.remove('expanded');
  });

  function clampPanels() {
    const dMin = getDrawerMin();
    const iMin = getInspMin();
    const main = $('.main');
    if (!main) return;
    const mainW = main.clientWidth;
    const dCollapsed = drawer.classList.contains('is-collapsed');
    let iCollapsed = inspector.classList.contains('is-collapsed');
    const mainH = main.clientHeight;
    if (!iCollapsed && terminal.classList.contains('expanded') && mainH > 0 && mainH < 140) {
      inspector.classList.add('is-collapsed');
      iCollapsed = true;
      syncInspToggle();
    }
    if (!dCollapsed && !iCollapsed && mainW < dMin + iMin + CENTER_MIN) {
      inspector.classList.add('is-collapsed');
      iCollapsed = true;
      syncInspToggle();
    }
    const dBase = dCollapsed ? 0 : Math.max(dMin, parseFloat(drawer.dataset.prefW) || drawer.offsetWidth);
    const iBase = iCollapsed ? 0 : Math.max(iMin, parseFloat(inspector.dataset.prefW) || inspector.offsetWidth);
    const avail = Math.max(0, mainW - CENTER_MIN);
    if (dBase + iBase <= avail || dBase + iBase === 0) {
      if (!dCollapsed && drawer.dataset.prefW) drawer.style.setProperty('--drawer-w', Math.min(DRAWER_MAX, dBase) + 'px');
      if (!iCollapsed && inspector.dataset.prefW) inspector.style.setProperty('--insp-w', Math.min(INSP_MAX, iBase) + 'px');
      return;
    }
    if (!dCollapsed) {
      const dMax = Math.max(dMin, avail - (iCollapsed ? 0 : iMin));
      drawer.style.setProperty('--drawer-w', Math.max(dMin, Math.min(dBase, dMax)) + 'px');
    }
    if (!iCollapsed) {
      const iMax = Math.max(iMin, avail - (dCollapsed ? 0 : dMin));
      inspector.style.setProperty('--insp-w', Math.max(iMin, Math.min(iBase, iMax)) + 'px');
    }
  }


  /* =====================================================================
     KEYBOARD SHORTCUTS REGISTRY & OVERLAY (?)
     ===================================================================== */
  const SHORTCUTS = [
    { group: 'Navigation', label: 'New session',       keys: ['N'],             run: () => newSession() },
    { group: 'Navigation', label: 'Clear thread',      keys: [],                run: () => clearThread() },
    { group: 'Navigation', label: 'Threads',           keys: [],                run: () => selectRail('threads') },
    { group: 'Navigation', label: 'Files',             keys: [],                run: () => selectRail('files') },
    { group: 'Navigation', label: 'Toggle inspector',  keys: ['Ctrl', 'I'],     run: () => toggleInspector() },
    { group: 'Navigation', label: 'Toggle terminal',   keys: ['Ctrl', 'J'],     run: () => toggleTerminal() },
    { group: 'Actions',    label: 'Command palette',   keys: ['Ctrl', 'K'],     run: () => openPalette() },
    { group: 'Actions',    label: 'Open voice mode',   keys: ['Ctrl', 'M'],     run: () => openVoice() },
    { group: 'Actions',    label: 'Open settings',     keys: ['Ctrl', ','],     run: () => openSettings() },
    { group: 'Actions',    label: 'Toggle theme',      keys: [],                run: () => toggleTheme() },
    { group: 'Actions',    label: 'Fullscreen',        keys: ['F11'],           run: () => $('#expandBtn')?.click() },
    { group: 'Actions',    label: 'Keyboard shortcuts',keys: ['?'],             run: () => openShortcuts() },
    { group: 'Editing',    label: 'Send message',      keys: ['Enter'],         run: () => sendMessage() },
    { group: 'Editing',    label: 'New line',          keys: ['Shift', 'Enter'],run: null },
    { group: 'Editing',    label: 'Close popover',     keys: ['Escape'],        run: () => closePops() }
  ];

  const shortcutsWrap = $('#shortcutsWrap');
  const shortcutsBody = $('#shortcutsBody');
  const shortcutsSearch = $('#shortcutsSearch');
  const shortcutsSearchClear = $('#shortcutsSearchClear');
  let shortcutsOpen = false;
  let shortcutsRestoreEl = null;

  function renderShortcuts(query = '') {
    if (!shortcutsBody) return;
    const q = query.trim().toLowerCase();
    const filtered = SHORTCUTS.filter(s => !q || (s.label + ' ' + s.group + ' ' + s.keys.join(' ')).toLowerCase().includes(q));
    if (!filtered.length) {
      shortcutsBody.innerHTML = `<div class="shortcuts-empty">No shortcuts match “${esc(query.trim())}”.</div>`;
      return;
    }
    const groups = [];
    filtered.forEach(s => {
      let g = groups.find(x => x.name === s.group);
      if (!g) { g = { name: s.group, items: [] }; groups.push(g); }
      g.items.push(s);
    });
    shortcutsBody.innerHTML = groups.map(g => {
      const gid = 'sc-group-' + g.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      return `<section class="shortcuts-group" aria-labelledby="${gid}">
        <h3 class="shortcuts-group-title" id="${gid}">${esc(g.name)}</h3>
        <div class="shortcuts-list" role="list">
          ${g.items.map(it => `<div class="shortcuts-row" role="listitem">
            <span>${esc(it.label)}</span>
            <span class="shortcuts-keys">${it.keys.map(k => `<span class="keycap">${esc(k)}</span>`).join('')}</span>
          </div>`).join('')}
        </div>
      </section>`;
    }).join('');
  }

  function openShortcuts() {
    if (!shortcutsWrap) return;
    closePops();
    closeTbMenus();
    if (palette.classList.contains('open')) closePalette();
    if (modalWrap.classList.contains('open')) closeModal();
    shortcutsRestoreEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    shortcutsOpen = true;
    if (shortcutsSearch) shortcutsSearch.value = '';
    if (shortcutsSearchClear) shortcutsSearchClear.hidden = true;
    renderShortcuts('');
    shortcutsWrap.classList.add('open');
    shortcutsWrap.setAttribute('aria-hidden', 'false');
    setTimeout(() => shortcutsSearch?.focus({ preventScroll: true }), 30);
  }

  function closeShortcuts() {
    if (!shortcutsOpen || !shortcutsWrap) return;
    shortcutsOpen = false;
    shortcutsWrap.classList.remove('open');
    shortcutsWrap.setAttribute('aria-hidden', 'true');
    if (shortcutsRestoreEl && typeof shortcutsRestoreEl.focus === 'function') {
      shortcutsRestoreEl.focus({ preventScroll: true });
    }
    shortcutsRestoreEl = null;
  }

  if (shortcutsSearch) {
    const syncScClear = () => { if (shortcutsSearchClear) shortcutsSearchClear.hidden = shortcutsSearch.value.length === 0; };
    shortcutsSearch.addEventListener('input', () => { syncScClear(); renderShortcuts(shortcutsSearch.value); });
    if (shortcutsSearchClear) {
      shortcutsSearchClear.addEventListener('click', () => {
        shortcutsSearch.value = '';
        syncScClear();
        renderShortcuts('');
        shortcutsSearch.focus();
      });
    }
  }
  $('#shortcutsClose')?.addEventListener('click', closeShortcuts);
  shortcutsWrap?.addEventListener('click', e => {
    if (e.target === shortcutsWrap) closeShortcuts();
  });
  shortcutsWrap?.addEventListener('keydown', e => {
    if (e.key === 'Tab') {
      const focusable = $$('button:not([disabled]), input:not([disabled])', shortcutsWrap).filter(el => el.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  /* =====================================================================
     COMMAND PALETTE
     ===================================================================== */
  const palette = $('#palette');
  const palInput = $('#palInput');
  const palBody = $('#palBody');
  const scrim = $('#scrim');
  let palActive = 0;
  let palItems = [];

  function paletteCommands() {
    return [
      { group: 'Actions', icon: 'mic', name: 'Open voice mode', desc: 'Full-surface dot-matrix voice stage', keys: ['Ctrl', 'M'], run: openVoice },
      { group: 'Actions', icon: 'settings', name: 'Open settings', desc: 'Appearance, runtime, API keys, extensions', keys: ['Ctrl', ','], run: openSettings },
      { group: 'Actions', icon: 'command', name: 'Keyboard shortcuts', desc: 'View all keyboard shortcuts', keys: ['?'], run: openShortcuts },
      { group: 'Actions', icon: 'expand', name: 'Toggle fullscreen', desc: 'Enter or exit fullscreen', keys: ['F11'], run: () => $('#expandBtn')?.click() },
      { group: 'Actions', icon: 'panel', name: 'Toggle inspector', desc: 'Changes, preview, live, checkpoints', keys: [], run: () => toggleInspector() },
      { group: 'Actions', icon: 'terminal', name: 'Toggle terminal', desc: 'Local pwsh session', keys: ['Ctrl', 'J'], run: () => toggleTerminal() },
      { group: 'Actions', icon: 'sun', name: 'Toggle theme', desc: 'Dark / light monochrome surfaces', keys: [], run: toggleTheme },
      { group: 'Navigate', icon: 'chat', name: 'Threads', desc: 'All local sessions', keys: [], run: () => { drawer.classList.remove('is-collapsed'); selectRail('threads'); } },
      { group: 'Navigate', icon: 'files', name: 'Files', desc: 'Workspace tree', keys: [], run: () => { drawer.classList.remove('is-collapsed'); selectRail('files'); } },
      { group: 'Thread', icon: 'plus', name: 'New session', desc: 'Start an empty local thread', keys: ['N'], run: newSession },
      { group: 'Thread', icon: 'trash', name: 'Clear thread', desc: 'Remove all messages in this thread', keys: [], run: clearThread },
      { group: 'Thread', icon: 'download', name: 'Export workspace', desc: 'Download tokens + theme + motion', keys: [], run: () => exportWorkspace() }
    ];
  }

  function selectRail(view) {
    if (settingsPage.classList.contains('open')) closeSettings();
    if (voice.open && !voice.overlay) vmToggleOverlay(true);
    drawer.classList.remove('is-collapsed');
    if (overlayPanels()) {
      inspector.classList.add('is-collapsed');
      syncInspToggle();
    }
    railBtns.forEach(b => b.classList.toggle('active', b.dataset.view === view));
    renderDrawer(view);
    clampPanels();
    syncPanelScrim();
  }

  function renderPalette(query = '') {
    const q = query.trim().toLowerCase();
    const all = paletteCommands().filter(c => !q || (c.name + ' ' + c.desc + ' ' + c.group).toLowerCase().includes(q));
    palItems = all;
    palActive = Math.min(palActive, Math.max(0, all.length - 1));
    if (!all.length) {
      palBody.innerHTML = '<div class="palette-empty">No commands match “' + esc(query) + '”.</div>';
      return;
    }
    let html = '';
    let lastGroup = '';
    all.forEach((c, i) => {
      if (c.group !== lastGroup) { html += `<div class="palette-group">${c.group}</div>`; lastGroup = c.group; }
      html += `<button class="palette-item ${i === palActive ? 'active' : ''}" data-pal="${i}">
        <span class="pi-ico">${icon(c.icon, 'icon icon-14')}</span>
        <span class="pi-main"><span class="pi-name">${esc(c.name)}</span><span class="pi-desc">${esc(c.desc)}</span></span>
        <span class="pi-keys">${(c.keys || []).map(k => `<span class="keycap">${k}</span>`).join('')}</span>
      </button>`;
    });
    palBody.innerHTML = html;
    $$('[data-pal]', palBody).forEach(b => {
      b.addEventListener('mouseenter', () => {
        palActive = Number(b.dataset.pal);
        $$('[data-pal]', palBody).forEach(x => x.classList.toggle('active', Number(x.dataset.pal) === palActive));
      });
      b.addEventListener('click', () => runPalette(Number(b.dataset.pal)));
    });
  }

  function openPalette() {
    closePops();
    if (voice.open && !voice.overlay) vmToggleOverlay(true);
    palette.classList.add('open');
    scrim.classList.add('on');
    palInput.value = '';
    palActive = 0;
    renderPalette('');
    setTimeout(() => palInput.focus(), 40);
  }
  function closePalette() {
    palette.classList.remove('open');
    if (!modalWrap.classList.contains('open')) scrim.classList.remove('on');
  }
  function runPalette(index) {
    const cmd = palItems[index];
    if (!cmd) return;
    closePalette();
    setTimeout(() => cmd.run(), 30);
  }
  palInput.addEventListener('input', () => { palActive = 0; renderPalette(palInput.value); });
  palInput.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); palActive = Math.min(palActive + 1, palItems.length - 1); renderPalette(palInput.value); }
    if (e.key === 'ArrowUp') { e.preventDefault(); palActive = Math.max(0, palActive - 1); renderPalette(palInput.value); }
    if (e.key === 'Enter') { e.preventDefault(); runPalette(palActive); }
    if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
  });

  /* =====================================================================
     MODAL
     ===================================================================== */
  const modalWrap = $('#modalWrap');
  let modalConfirm = null;
  function openModal({ title, meta = '', body = '', confirmLabel = 'Confirm', note = 'Esc to cancel', icon: ico = 'alert', wide = false, flush = false, hideCancel = false, danger = false, onConfirm = null }) {
    $('#modalTitle').textContent = title;
    $('#modalMeta').textContent = meta;
    const modalEl = $('#modal');
    const bodyEl = $('#modalBody');
    if (modalEl) modalEl.classList.toggle('is-wide', Boolean(wide));
    if (bodyEl) {
      bodyEl.classList.toggle('is-flush', Boolean(flush));
      bodyEl.innerHTML = body;
    }
    $('#modalCancel').hidden = Boolean(hideCancel);
    const mc = $('#modalConfirm');
    mc.textContent = confirmLabel;
    mc.classList.toggle('btn-danger', Boolean(danger));
    mc.classList.toggle('btn-primary', !danger);
    $('#modalNote').textContent = note;
    $('.modal-ico').innerHTML = icon(ico, 'icon icon-16');
    modalConfirm = onConfirm;
    modalWrap.classList.add('open');
    scrim.classList.add('on');
    setTimeout(() => $('#modalConfirm').focus({ preventScroll: true }), 40);
  }
  function closeModal() {
    modalWrap.classList.remove('open');
    modalConfirm = null;
    if (!palette.classList.contains('open')) scrim.classList.remove('on');
  }
  $('#modalCancel').addEventListener('click', closeModal);
  $('#modalClose').addEventListener('click', closeModal);
  $('#modalConfirm').addEventListener('click', () => { const fn = modalConfirm; closeModal(); if (fn) fn(); });
  modalWrap.addEventListener('click', e => { if (e.target === modalWrap) closeModal(); });
  /* Image / SVG Previewer (dimmed backdrop, wheel/key zoom, drag pan) */
  const imgPreviewWrap = $('#imgPreviewWrap');
  const imgPreviewStage = $('#imgPreviewStage');
  const imgPreviewContent = $('#imgPreviewContent');
  const imgPreviewState = { open: false, scale: 1, x: 0, y: 0 };

  function syncImgPreviewTransform() {
    if (imgPreviewContent) {
      imgPreviewContent.style.transform = `translate3d(${imgPreviewState.x}px, ${imgPreviewState.y}px, 0) scale(${imgPreviewState.scale.toFixed(2)})`;
    }
    const zEl = $('#imgPreviewZoom');
    if (zEl) zEl.textContent = Math.round(imgPreviewState.scale * 100) + '%';
  }

  function openImagePreview(htmlOrUrl, title = 'Preview') {
    imgPreviewState.open = true;
    imgPreviewState.scale = 1;
    imgPreviewState.x = 0;
    imgPreviewState.y = 0;
    $('#imgPreviewTitle').textContent = title;
    imgPreviewContent.innerHTML = htmlOrUrl.startsWith('<')
      ? htmlOrUrl
      : `<img src="${esc(htmlOrUrl)}" alt="${esc(title)}" style="max-width:75vw;max-height:70vh;display:block;pointer-events:none">`;
    syncImgPreviewTransform();
    imgPreviewWrap.classList.add('open');
    scrim.classList.add('on');
  }

  function closeImagePreview() {
    if (!imgPreviewState.open) return;
    imgPreviewState.open = false;
    imgPreviewWrap.classList.remove('open');
    if (!palette.classList.contains('open') && !modalWrap.classList.contains('open')) scrim.classList.remove('on');
    if (imgPreviewTrigger && typeof imgPreviewTrigger.focus === 'function') {
      imgPreviewTrigger.focus({ preventScroll: true });
      imgPreviewTrigger = null;
    }
  }

  function zoomImgPreview(delta) {
    imgPreviewState.scale = Math.max(0.4, Math.min(4, imgPreviewState.scale + delta));
    syncImgPreviewTransform();
  }

  $('#imgZoomIn')?.addEventListener('click', () => zoomImgPreview(0.25));
  $('#imgZoomOut')?.addEventListener('click', () => zoomImgPreview(-0.25));
  $('#imgZoomReset')?.addEventListener('click', () => {
    imgPreviewState.scale = 1; imgPreviewState.x = 0; imgPreviewState.y = 0; syncImgPreviewTransform();
  });
  $('#imgPreviewClose')?.addEventListener('click', closeImagePreview);
  imgPreviewStage?.addEventListener('wheel', e => {
    if (!imgPreviewState.open) return;
    e.preventDefault();
    zoomImgPreview(e.deltaY < 0 ? 0.18 : -0.18);
  }, { passive: false });
  imgPreviewStage?.addEventListener('pointerdown', e => {
    if (e.target === imgPreviewStage) {
      // Allow clicking outside content to close if not dragged, or pan inside content
    }
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = imgPreviewState.x;
    const origY = imgPreviewState.y;
    let moved = false;
    imgPreviewStage.classList.add('is-panning');
    const onMove = ev => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.hypot(dx, dy) > 4) moved = true;
      if (moved) {
        imgPreviewState.x = origX + dx;
        imgPreviewState.y = origY + dy;
        syncImgPreviewTransform();
      }
    };
    const onUp = () => {
      imgPreviewStage.classList.remove('is-panning');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (!moved && e.target === imgPreviewStage) closeImagePreview();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });
  document.addEventListener('keydown', e => {
    if (!imgPreviewState.open) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomImgPreview(0.25); }
    else if (e.key === '-') { e.preventDefault(); zoomImgPreview(-0.25); }
    else if (e.key === '0') { e.preventDefault(); imgPreviewState.scale = 1; imgPreviewState.x = 0; imgPreviewState.y = 0; syncImgPreviewTransform(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeImagePreview(); }
  });

  scrim.addEventListener('click', () => { closePalette(); closeModal(); closeImagePreview(); });
  document.addEventListener('keydown', e => {
    if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const t = e.target;
      const editable = t && (t.matches?.('input, textarea, select') || t.isContentEditable);
      if (!editable) {
        e.preventDefault();
        if (shortcutsOpen) closeShortcuts();
        else openShortcuts();
        return;
      }
    }
    if (e.key === 'Escape') {
      if (typeof ctxMenuOpen !== 'undefined' && ctxMenuOpen) { hideCtxMenu(); return; }
      if (shortcutsOpen) {
        if (shortcutsSearch && shortcutsSearch.value.trim()) {
          shortcutsSearch.value = '';
          if (shortcutsSearchClear) shortcutsSearchClear.hidden = true;
          renderShortcuts('');
          shortcutsSearch.focus();
        } else {
          closeShortcuts();
        }
        return;
      }
      if (modalWrap.classList.contains('open')) { closeModal(); return; }
      if (palette.classList.contains('open')) { closePalette(); return; }
    }
  });

  /* =====================================================================
     VOICE MODE — dot-matrix stage, local speech, three visualizer styles
     ---------------------------------------------------------------------
     Single-button Space conversation flow, live mic/analyser, speech
     synthesis, audio file playback, audio popover, terminal dock and the
     ~920-dot morphing canvas visualizer (orb / wave / pillars).
     ===================================================================== */
  const voiceStage = $('#voiceStage');
  const vmCanvas = $('#vmCanvas');
  const vmCtx = vmCanvas ? vmCanvas.getContext('2d') : null;
  const vmAudioPop = $('#vmAudioPop');
  const VM_STYLES = ['orb', 'wave', 'pillars'];

  const voice = {
    open: false,
    overlay: false,
    threadId: null,
    state: 'idle',              // idle | listening | thinking | talking
    style: store.get('voiceStyle', 'orb'),
    micMuted: false,
    sharing: false,
    disconnected: false,
    themeBlend: isLightTheme() ? 1 : 0,
    fallbackIndex: 0,
    autoTurns: 0
  };
  if (!VM_STYLES.includes(voice.style)) voice.style = 'orb';

  const VM_PROMPTS = [
    'Audit the monochrome surface tokens and simplify the gray scale.',
    'Why is context usage sitting at twenty-four percent right now?',
    'Check if the voice visualizer pillars and waveform lattice are aligned.'
  ];
  const VM_REPLIES = [
    'I audited your monochrome surface tokens and collapsed the redundant grays into levels zero through three. Ready to apply the diff?',
    'Context usage is sitting at twenty-four percent because the stream store was re-serializing panel metadata on each chunk. I can patch that now.',
    'All five pill-shaped pillars and the circular dot waveform lattice are locked to your four-pixel grid. Tell me which file you want to refactor next.'
  ];

  let vmRec = null;
  let vmTranscript = '';
  let vmSpeechRecBlocked = false;
  let vmMicDenied = false;

  function appendVoiceTurn(role, text) {
    const clean = (text || '').trim();
    if (!clean) return;
    const msgHtml = role === 'user'
      ? userMessage(esc(clean), ['voice'])
      : assistantMessage(`<p>${esc(clean)}</p>`, 'voice');
    const curActive = THREADS.find(t => t.active);
    const targetId = voice.threadId || curActive?.id;
    if (!targetId || (curActive && curActive.id === targetId)) {
      if (stream.querySelector('.stream-empty')) {
        setEmptyState(false);
        stream.innerHTML = '<div class="stream-inner"></div>';
      }
      const box = ensureStream();
      box.insertAdjacentHTML('beforeend', msgHtml);
      if (role === 'user') promoteNewSessionTitle(clean);
      bindStreamActions();
      scrollStream();
      return;
    }
    // User switched to a different chat: append only to the originating thread's snapshot
    const targetThread = THREADS.find(t => t.id === targetId);
    let snapHtml = threadSnapshots.get(targetId);
    if (!snapHtml) {
      if (targetThread && !targetThread.isNew && targetThread.id !== 't-1') {
        snapHtml = `<div class="stream-inner">${userMessage(esc(targetThread.preview.replace(/…$/, '.')))}${assistantMessage(`<p>Loaded local session <strong>${esc(targetThread.title)}</strong> (<code>${esc(targetThread.tag)}</code>). All context and diffs are synced locally.</p>`, targetThread.meta)}</div>`;
      } else {
        snapHtml = '<div class="stream-inner"></div>';
      }
    }
    const tmp = document.createElement('div');
    tmp.innerHTML = snapHtml;
    let inner = $('.stream-inner', tmp);
    if (!inner) {
      tmp.innerHTML = '<div class="stream-inner"></div>';
      inner = $('.stream-inner', tmp);
    }
    inner.insertAdjacentHTML('beforeend', msgHtml);
    threadSnapshots.set(targetId, tmp.innerHTML);
    if (targetThread) {
      if (role === 'user' && targetThread.isNew) {
        targetThread.title = clean.length > 36 ? clean.slice(0, 35).trimEnd() + '…' : clean;
        targetThread.isNew = false;
        targetThread.tag = 'voice';
      }
      targetThread.preview = clean.length > 48 ? clean.slice(0, 47).trimEnd() + '…' : clean;
      if (drawer.dataset.view === 'threads') renderDrawer('threads');
    }
  }

  function vmStartSpeechRec() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR || vmRec || vmSpeechRecBlocked || !voice.open || voice.disconnected) return;
    try {
      vmRec = new SR();
      vmRec.continuous = true;
      vmRec.interimResults = true;
      vmRec.lang = 'en-US';
      vmRec.onresult = e => {
        if (!voice.open || voice.disconnected || voice.micMuted || voice.state === 'thinking') return;
        let finalStr = '';
        let interimStr = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const chunk = e.results[i][0]?.transcript || '';
          if (e.results[i].isFinal) finalStr += chunk + ' ';
          else interimStr += chunk;
        }
        const incoming = (finalStr + ' ' + interimStr).trim();
        if (voice.state === 'talking' && !voice.micMuted && incoming.length >= 2) {
          vmInterruptAndListen(finalStr.trim() || interimStr.trim());
          return;
        }
        if (finalStr.trim()) vmTranscript = (vmTranscript + ' ' + finalStr).trim();
        const preview = (vmTranscript + ' ' + interimStr).trim();
        if (preview && voice.state === 'listening') vmCaption(`"${preview}"`);
      };
      vmRec.onerror = e => {
        if (e && (e.error === 'not-allowed' || e.error === 'service-not-allowed')) {
          vmSpeechRecBlocked = true;
          vmStopSpeechRec();
        }
      };
      vmRec.onend = () => { vmRec = null; };
      vmRec.start();
    } catch {
      vmRec = null;
    }
  }

  function vmStopSpeechRec() {
    if (!vmRec) return;
    try { vmRec.stop(); } catch { /* ignore */ }
    vmRec = null;
  }

  let vmPendingTimer = null;
  let vmSynthTimer = null;
  let vmSimTurnTimer = null;
  let vmSpeechSeen = false;
  let vmLastVoiceAt = 0;
  let vmAudioCtx = null;
  let vmOutAnalyser = null;
  let vmOutGain = null;
  let vmActiveAudio = null;
  let vmActiveUrl = null;
  let vmMicStream = null;
  let vmMicSource = null;
  let vmMicGainNode = null;
  let vmMicAnalyser = null;
  let vmMicLive = false;
  let vmMicGainValue = 1.5;

  const VM_FFT = 256;
  const vmFreq = new Uint8Array(VM_FFT / 2);
  const vmTime = new Uint8Array(VM_FFT);
  const vmMicTime = new Uint8Array(VM_FFT);
  let vmBargeInFrames = 0;

  const vmSetIcon = (slot, id) => {
    if (slot) slot.innerHTML = `<svg class="icon icon-13"><use href="#${id}"/></svg>`;
  };

  function vmCaption(text, isError = false) {
    const el = $('#vmStatusCaption');
    if (el) {
      el.textContent = text;
      el.classList.toggle('is-error', Boolean(isError));
    }
    const miniCap = $('#vmMiniCap');
    if (miniCap) miniCap.textContent = text;
  }

  function vmSyncUI() {
    const heading = $('#vmStatusHeading');
    const hints = $('#vmStatusHints');
    const micBtn = $('#vmMicBtn');
    const micIcon = $('#vmMicIcon');
    const micLabel = $('#vmMicLabel');
    const shareBtn = $('#vmShareBtn');
    if (!heading) return;

    if (voice.disconnected) {
      heading.textContent = 'Session ended';
      hints.textContent = 'Esc to exit voice mode';
    } else if (voice.state === 'thinking') {
      heading.textContent = 'Thinking…';
      hints.textContent = 'M mute · V style · O minimize · Esc exit';
    } else if (voice.state === 'talking') {
      heading.textContent = 'Speaking…';
      hints.textContent = 'Speak to interrupt · M mute · V style · O minimize · Esc exit';
    } else {
      heading.textContent = voice.micMuted ? 'Microphone muted' : 'Listening';
      hints.textContent = 'M mute · V style · O minimize · Esc exit';
    }

    const disconnected = Boolean(voice.disconnected);
    [$('#vmMicBtn'), $('#vmAudioBtn'), $('#vmShareBtn'), $('#vmDisconnectBtn')].forEach(btn => {
      if (btn) btn.disabled = disconnected;
    });

    if (micBtn) {
      micBtn.classList.toggle('vm-btn-primary', !voice.micMuted);
      micBtn.classList.toggle('vm-btn-active', voice.micMuted);
      micBtn.setAttribute('aria-pressed', String(voice.micMuted));
      micBtn.title = voice.micMuted ? 'Unmute microphone (M)' : 'Mute microphone (M)';
    }
    const caret = $('#vmAudioBtn');
    if (caret) {
      caret.classList.toggle('vm-btn-primary', !voice.micMuted);
      caret.classList.toggle('vm-btn-active', voice.micMuted);
    }
    if (micLabel) micLabel.textContent = voice.micMuted ? 'Unmute' : 'Mute';
    vmSetIcon(micIcon, voice.micMuted ? 'i-mic-off' : 'i-mic');
    if (shareBtn) shareBtn.classList.toggle('vm-btn-active', voice.sharing);
    syncMiniDock(heading.textContent);
    const overlayBtn = $('#vmOverlayBtn');
    if (overlayBtn) {
      overlayBtn.classList.toggle('vm-btn-active', voice.overlay);
      overlayBtn.setAttribute('aria-pressed', String(voice.overlay));
      overlayBtn.title = voice.overlay ? 'Expand voice stage (O)' : 'Minimize to equalizer (O)';
      vmSetIcon($('.icon-slot', overlayBtn), voice.overlay ? 'i-expand' : 'i-minimize');
    }
  }

  /* ---------------------------------------------------------------- audio */
  function vmEnsureAudio() {
    if (!vmAudioCtx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      vmAudioCtx = new Ctor();
      vmOutAnalyser = vmAudioCtx.createAnalyser();
      vmOutAnalyser.fftSize = VM_FFT;
      vmOutAnalyser.smoothingTimeConstant = 0.72;
      vmOutGain = vmAudioCtx.createGain();
      vmOutGain.gain.value = 1;
      vmOutAnalyser.connect(vmOutGain);
      vmOutGain.connect(vmAudioCtx.destination);
    }
    if (vmAudioCtx.state === 'suspended') vmAudioCtx.resume().catch(() => {});
    return vmAudioCtx;
  }

  function vmStopOutput() {
    if (vmPendingTimer) { clearTimeout(vmPendingTimer); vmPendingTimer = null; }
    if (vmSynthTimer) { clearTimeout(vmSynthTimer); vmSynthTimer = null; }
    if (vmActiveAudio) {
      try { vmActiveAudio.pause(); } catch { /* ignore */ }
      vmActiveAudio = null;
    }
    if (vmActiveUrl) {
      try { URL.revokeObjectURL(vmActiveUrl); } catch { /* ignore */ }
      vmActiveUrl = null;
    }
    if (window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
  }

  async function vmOpenMic() {
    const ctx = vmEnsureAudio();
    if (!ctx) return false;
    if (vmMicStream && vmMicLive) return true;
    if (vmMicDenied) return false;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return false;
    try {
      vmMicStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: Boolean(store.get('set.echoCancel', true)),
          noiseSuppression: Boolean(store.get('set.noiseSuppress', true)),
          autoGainControl: true
        }
      });
      vmMicSource = ctx.createMediaStreamSource(vmMicStream);
      vmMicGainNode = ctx.createGain();
      vmMicGainNode.gain.value = vmMicGainValue;
      vmMicAnalyser = ctx.createAnalyser();
      vmMicAnalyser.fftSize = VM_FFT;
      vmMicAnalyser.smoothingTimeConstant = 0.72;
      vmMicSource.connect(vmMicGainNode);
      vmMicGainNode.connect(vmMicAnalyser);
      vmMicLive = true;
      return true;
    } catch (err) {
      vmMicLive = false;
      if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
        vmMicDenied = true;
      }
      return false;
    }
  }

  function vmCloseMic() {
    vmMicLive = false;
    if (vmMicSource) { try { vmMicSource.disconnect(); } catch { /* ignore */ } vmMicSource = null; }
    if (vmMicGainNode) { try { vmMicGainNode.disconnect(); } catch { /* ignore */ } vmMicGainNode = null; }
    if (vmMicStream) { vmMicStream.getTracks().forEach(t => t.stop()); vmMicStream = null; }
    vmMicMeter(0);
  }

  function vmMicMeter(level) {
    const pct = Math.min(100, Math.round(level * 100));
    const fill = $('#vmMicMeter');
    const label = $('#vmMicPct');
    if (fill) fill.style.width = pct + '%';
    if (label) label.textContent = pct + '%';
  }

  function vmSetMicGain(value) {
    vmMicGainValue = parseFloat(value);
    const label = $('#vmMicGainVal');
    if (label) label.textContent = vmMicGainValue.toFixed(1) + 'x';
    if (vmMicGainNode) vmMicGainNode.gain.value = vmMicGainValue;
  }

  function vmSetMicEnabled(on) {
    if (vmMicGainNode) vmMicGainNode.gain.value = on ? vmMicGainValue : 0;
    if (vmMicStream) {
      vmMicStream.getAudioTracks().forEach(t => { t.enabled = on; });
    }
  }

  /* ------------------------------------------------------- conversation flow */
  async function vmBeginListening() {
    vmStopOutput();
    voice.state = 'listening';
    voice.micMuted = false;
    voice.autoTurns = 0;
    vmSpeechSeen = false;
    vmSyncUI();
    vmSetMicEnabled(true);
    vmTranscript = '';
    vmCaption('Speak naturally — replies when you pause.');
    const gotMic = await vmOpenMic();
    if (voice.state !== 'listening' || !voice.open) return;
    vmSetMicEnabled(!voice.micMuted);
    if (gotMic && !voice.micMuted) vmStartSpeechRec();
    if (!gotMic) vmCaption('No microphone — running a simulated demo.');
    vmArmSimTurn();
  }

  function vmArmSimTurn() {
    if (vmSimTurnTimer) { clearTimeout(vmSimTurnTimer); vmSimTurnTimer = null; }
    if (!voice.open || voice.disconnected || voice.micMuted) return;
    if (voice.state !== 'listening') return;
    if (vmMicLive) return;                 // real speech detection drives the turn
    if (voice.autoTurns >= 3) return;      // keep the demo from talking forever
    voice.autoTurns += 1;
    vmSimTurnTimer = setTimeout(() => {
      vmSimTurnTimer = null;
      if (voice.open && !voice.disconnected && voice.state === 'listening' && !voice.micMuted) {
        vmFinishListening();
      }
    }, 5200);
  }

  function vmFinishListening() {
    if (voice.state !== 'listening') return;
    if (vmSimTurnTimer) { clearTimeout(vmSimTurnTimer); vmSimTurnTimer = null; }
    vmSpeechSeen = false;
    vmSetMicEnabled(!voice.micMuted);
    const spoken = vmTranscript.trim() || VM_PROMPTS[voice.fallbackIndex % VM_PROMPTS.length];
    vmTranscript = '';
    appendVoiceTurn('user', spoken);
    voice.state = 'thinking';
    vmSyncUI();
    vmCaption('Thinking…');
    if (vmPendingTimer) clearTimeout(vmPendingTimer);
    vmPendingTimer = setTimeout(() => {
      vmPendingTimer = null;
      const line = VM_REPLIES[voice.fallbackIndex % VM_REPLIES.length];
      voice.fallbackIndex += 1;
      vmSpeak(line);
    }, 1100);
  }

  function vmReturnToListening() {
    if (!voice.open || voice.disconnected) return;
    if (vmSynthTimer) { clearTimeout(vmSynthTimer); vmSynthTimer = null; }
    vmTranscript = '';
    voice.state = 'listening';
    vmSetMicEnabled(!voice.micMuted);
    vmSyncUI();
    vmCaption(vmMicLive
      ? 'Speak naturally — replies when you pause.'
      : 'Simulated demo — Slate replies on its own.');
    vmArmSimTurn();
  }

  function vmInterruptAndListen(initialText = '') {
    if (!voice.open || voice.disconnected || voice.micMuted) return;
    vmBargeInFrames = 0;
    vmStopOutput();
    vmTranscript = initialText;
    voice.state = 'listening';
    vmSpeechSeen = true;
    vmLastVoiceAt = performance.now();
    vmSetMicEnabled(true);
    vmSyncUI();
    vmCaption(initialText ? `"${initialText}"` : 'Interrupted — listening…');
  }

  function vmSpeak(text) {
    vmEnsureAudio();
    vmStopOutput();
    vmBargeInFrames = 0;
    appendVoiceTurn('assistant', text);
    voice.state = 'talking';
    vmSetMicEnabled(!voice.micMuted);
    vmSyncUI();
    vmCaption(`"${text}"`);

    const words = Math.max(4, text.split(/\s+/).length);
    const durationMs = Math.min(9000, Math.max(3200, words * 330));

    const finish = () => {
      if (voice.state === 'talking' && voice.open && !voice.disconnected) vmReturnToListening();
    };

    if (window.speechSynthesis) {
      try {
        const utter = new SpeechSynthesisUtterance(text);
        utter.rate = parseFloat(String(store.get('set.ttsRate', '1.0x')).replace('x', '')) || 1.0;
        utter.pitch = 0.96;
        utter.onend = finish;
        window.speechSynthesis.speak(utter);
      } catch { /* speech unavailable */ }
    }

    vmSynthTimer = setTimeout(finish, durationMs + 600);
  }

  /* ------------------------------------------------------------- controls */
  function vmToggleMicMute() {
    voice.micMuted = !voice.micMuted;
    vmSetMicEnabled(!voice.micMuted && (voice.state === 'listening' || voice.state === 'talking'));
    if (voice.micMuted) {
      if (vmSimTurnTimer) { clearTimeout(vmSimTurnTimer); vmSimTurnTimer = null; }
      vmSpeechSeen = false;
      vmMicMeter(0);
    } else if (voice.state === 'listening') {
      vmArmSimTurn();
    }
    vmSyncUI();
    vmCaption(voice.micMuted
      ? 'Microphone muted — Slate can still speak.'
      : (voice.state === 'listening' ? 'Microphone live — speak naturally.' : 'Microphone will reopen when Slate finishes.'));
  }

  let vmShareStream = null;
  function vmStopShare() {
    if (vmShareStream) {
      vmShareStream.getTracks().forEach(t => t.stop());
      vmShareStream = null;
    }
    voice.sharing = false;
    vmSyncUI();
    vmCaption('Screen share stopped.');
  }

  function vmToggleShare() {
    if (voice.sharing) {
      vmStopShare();
      return;
    }
    openModal({
      title: 'Share your screen with Slate',
      meta: 'Live visual context for voice mode',
      icon: 'monitor',
      confirmLabel: 'Start screen share',
      note: 'You can stop sharing anytime.',
      body: `<div class="share-modal-body">
        <p style="margin:0"><strong>What you can share:</strong> Choose a single browser tab, an application window (like your editor), or your entire screen.</p>
        <p style="margin:0"><strong>How to share:</strong> Click <em>Start screen share</em> below, pick the source in your browser prompt, and speak normally—Slate will see what is on screen. Click <em>Screen share</em> again anytime to stop.</p>
      </div>`,
      onConfirm: async () => {
        if (navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) {
          try {
            vmShareStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
            const track = vmShareStream.getVideoTracks()[0];
            if (track) track.addEventListener('ended', vmStopShare);
            voice.sharing = true;
            vmSyncUI();
            vmCaption('Screen share active — Slate can see your shared screen.');
            return;
          } catch {
            // user cancelled or unavailable
          }
        }
        voice.sharing = true;
        vmSyncUI();
        vmCaption('Sharing workspace screen context with the voice session.');
      }
    });
  }

  function vmToggleOverlay(force) {
    const nextOverlay = typeof force === 'boolean' ? force : !voice.overlay;
    if (nextOverlay === voice.overlay) return;
    voice.overlay = nextOverlay;
    if (voice.overlay) {
      voiceStage.classList.remove('open');
      voiceStage.setAttribute('aria-hidden', 'true');
    } else {
      voiceStage.classList.remove('is-overlay');
      voiceStage.classList.add('open');
      voiceStage.setAttribute('aria-hidden', 'false');
      vmLastFrame = 0;
      requestAnimationFrame(() => {
        vmResizeCanvas();
        vmInitPositions();
        voiceStage.focus({ preventScroll: true });
      });
    }
    syncMiniDock();
    vmSyncUI();
  }

  function syncMiniDock(statusText) {
    const bar = $('#vmMiniPlayer');
    const show = Boolean(voice.open && voice.overlay);
    if (bar) bar.classList.toggle('show', show);
    if (centerEl) centerEl.classList.toggle('vm-mini-open', show);
    if (!bar) return;
    const owner = THREADS.find(t => t.id === voice.threadId);
    const active = THREADS.find(t => t.active);
    const otherSession = Boolean(owner && active && owner.id !== active.id);
    const isPaused = Boolean(voice.paused || otherSession);
    bar.classList.toggle('is-paused', isPaused);
    bar.classList.toggle('is-muted', Boolean(voice.micMuted));
    bar.classList.toggle('is-speaking', !isPaused && voice.state === 'talking');
    const miniState = $('#vmMiniState');
    if (miniState) {
      if (otherSession && owner) {
        miniState.textContent = `Voice active in: ${owner.title}`;
      } else if (statusText) {
        miniState.textContent = statusText;
      } else if (voice.disconnected) {
        miniState.textContent = 'Session ended';
      } else if (voice.state === 'thinking') {
        miniState.textContent = 'Thinking…';
      } else if (voice.state === 'talking') {
        miniState.textContent = 'Speaking…';
      } else {
        miniState.textContent = voice.micMuted ? 'Microphone muted' : 'Listening…';
      }
    }
    const miniMute = $('#vmMiniMute');
    if (miniMute) {
      miniMute.disabled = Boolean(voice.disconnected || isPaused);
      miniMute.classList.toggle('is-muted', voice.micMuted);
      miniMute.innerHTML = `<svg class="icon icon-13"><use href="#${voice.micMuted ? 'i-mic-off' : 'i-mic'}"/></svg>`;
    }
  }
  function syncVoiceSessionOnSwitch(nextThread) {
    if (!voice.open || !nextThread) return;
    if (voice.threadId && nextThread.id !== voice.threadId) {
      if (!voice.paused) {
        voice.paused = true;
        vmStopSpeechRec();
        vmStopOutput();
        vmSetMicEnabled(false);
      }
    } else if (voice.threadId && nextThread.id === voice.threadId && voice.paused) {
      voice.paused = false;
      vmSetMicEnabled(!voice.micMuted);
      if (!voice.micMuted) vmStartSpeechRec();
    }
    syncRailVoiceOrb();
  }

  (function initVoiceOverlayDrag() {
    const topbar = $('.vm-topbar', voiceStage);
    const shell = $('.vm-shell', voiceStage);
    if (!topbar || !shell) return;
    topbar.addEventListener('pointerdown', e => {
      if (!voice.overlay || e.target.closest('button')) return;
      e.preventDefault();
      const rect = shell.getBoundingClientRect();
      const offsetX = e.clientX - rect.left;
      const offsetY = e.clientY - rect.top;
      shell.style.left = rect.left + 'px';
      shell.style.top = rect.top + 'px';
      shell.style.right = 'auto';
      shell.style.bottom = 'auto';
      voiceStage.classList.add('is-dragging');
      const onMove = ev => {
        const maxX = Math.max(8, window.innerWidth - rect.width - 8);
        const maxY = Math.max(8, window.innerHeight - rect.height - 8);
        const nextX = Math.max(8, Math.min(maxX, ev.clientX - offsetX));
        const nextY = Math.max(8, Math.min(maxY, ev.clientY - offsetY));
        shell.style.left = Math.round(nextX) + 'px';
        shell.style.top = Math.round(nextY) + 'px';
      };
      const onUp = () => {
        voiceStage.classList.remove('is-dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  })();

  async function vmPopulateDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter(d => d.kind === 'audioinput' && d.label);
      const outputs = devices.filter(d => d.kind === 'audiooutput' && d.label);
      const inSel = $('#vmInputSelect');
      const outSel = $('#vmOutputSelect');
      if (inSel && inputs.length) {
        inSel.innerHTML = inputs.map(d => `<option value="${esc(d.deviceId)}">${esc(d.label)}</option>`).join('');
      }
      if (outSel && outputs.length) {
        outSel.innerHTML = outputs.map(d => `<option value="${esc(d.deviceId)}">${esc(d.label)}</option>`).join('');
      }
    } catch { /* ignore permission errors */ }
  }

  function vmOpenPopover() {
    if (!vmAudioPop) return;
    vmAudioPop.classList.add('open');
    const btn = $('#vmAudioBtn');
    if (btn) {
      btn.classList.add('open');
      btn.setAttribute('aria-expanded', 'true');
    }
  }
  function vmClosePopover() {
    if (!vmAudioPop) return;
    vmAudioPop.classList.remove('open');
    const btn = $('#vmAudioBtn');
    if (btn) {
      btn.classList.remove('open');
      btn.setAttribute('aria-expanded', 'false');
    }
  }
  function vmTogglePopover() {
    if (vmAudioPop.classList.contains('open')) vmClosePopover();
    else vmOpenPopover();
  }

  function vmDisconnect() {
    closeVoice();
  }

  function vmReconnect() {
    if (!voice.disconnected) return;
    voice.disconnected = false;
    $('#vmDisconnected').classList.remove('show');
    $('#vmCanvasWrap').style.display = 'flex';
    $('#vmStatusCopy').style.display = 'flex';
    vmSyncUI();
    vmBeginListening();
  }

  /* ----------------------------------------------------------- canvas model */
  let vmW = 540;
  let vmH = 380;
  function vmResizeCanvas() {
    const wrap = $('#vmCanvasWrap');
    if (!wrap || !vmCanvas || !vmCtx) return;
    const rect = wrap.getBoundingClientRect();
    vmW = Math.max(280, Math.floor(wrap.clientWidth || rect.width || 540));
    vmH = Math.max(200, Math.floor(wrap.clientHeight || rect.height || 380));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    vmCanvas.width = Math.floor(vmW * dpr);
    vmCanvas.height = Math.floor(vmH * dpr);
    vmCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  const vmDots = [];
  const VM_GRID_HALF = 17;

  (function vmBuildDots() {
    let id = 0;
    for (let gy = -VM_GRID_HALF; gy <= VM_GRID_HALF; gy++) {
      for (let gx = -VM_GRID_HALF; gx <= VM_GRID_HALF; gx++) {
        const dist = Math.sqrt(gx * gx + gy * gy) / VM_GRID_HALF;
        if (dist <= 1.03) {
          const seed = Math.abs(Math.sin(gx * 12.9898 + gy * 78.233) * 43758.5453) % 1;
          const seed2 = Math.abs(Math.sin(gx * 39.346 + gy * 11.135) * 24634.6345) % 1;
          vmDots.push({
            id: id++,
            gx, gy, dist,
            angle: Math.atan2(gy, gx),
            seed, seed2,
            springMult: 0.9 + seed * 0.22,
            isOuterHalo: dist > 0.84,
            x: 0, y: 0, vx: 0, vy: 0,
            r: 2, lum: 140, alpha: 0.7
          });
        }
      }
    }
  })();

  const VM_WAVE_COLS = 64;
  const VM_WAVE_ROWS = 14;
  const VM_PILLARS = 5;
  const VM_PILLAR_COLS = 6;
  const VM_PILLAR_PROFILES = [0.46, 0.74, 1.0, 0.74, 0.46];
  const VM_PILLAR_ROWS = [14, 22, 30, 22, 14];

  (function vmAssignTargets() {
    const N = vmDots.length;
    const byX = vmDots.slice().sort((a, b) => (a.gx - b.gx) || (a.gy - b.gy));

    let cursor = 0;
    for (let c = 0; c < VM_WAVE_COLS; c++) {
      const remainingDots = N - cursor;
      const remainingCols = VM_WAVE_COLS - c;
      const colCount = Math.round(remainingDots / remainingCols);
      const slice = byX.slice(cursor, cursor + colCount);
      cursor += colCount;
      slice.sort((a, b) => a.gy - b.gy);
      const M = slice.length;
      const activeCount = Math.min(M, VM_WAVE_ROWS);
      const active = new Set();
      for (let r = 0; r < activeCount; r++) {
        active.add(activeCount > 1 ? Math.round((r / (activeCount - 1)) * (M - 1)) : 0);
      }
      let activeRow = 0;
      for (let k = 0; k < M; k++) {
        const d = slice[k];
        d.waveCol = c;
        if (active.has(k)) {
          d.waveActive = true;
          d.waveRowNorm = activeCount > 1 ? (activeRow / (activeCount - 1)) * 2 - 1 : 0;
          activeRow += 1;
        } else {
          d.waveActive = false;
          d.waveRowNorm = (M > 1 ? (k / (M - 1)) * 2 - 1 : 0) * 0.35;
        }
      }
    }

    const totalWeight = VM_PILLAR_ROWS.reduce((a, v) => a + v, 0);
    let pcursor = 0;
    for (let p = 0; p < VM_PILLARS; p++) {
      const sliceCount = p === VM_PILLARS - 1
        ? (N - pcursor)
        : Math.round(N * (VM_PILLAR_ROWS[p] / totalWeight));
      const pillarSlice = byX.slice(pcursor, pcursor + sliceCount);
      pcursor += sliceCount;
      const targetRows = VM_PILLAR_ROWS[p];
      let ccursor = 0;
      for (let c = 0; c < VM_PILLAR_COLS; c++) {
        const remDots = pillarSlice.length - ccursor;
        const remCols = VM_PILLAR_COLS - c;
        const cCount = Math.round(remDots / remCols);
        const colDots = pillarSlice.slice(ccursor, ccursor + cCount);
        ccursor += cCount;
        colDots.sort((a, b) => a.gy - b.gy);
        const M = colDots.length;
        const activeCount = Math.min(M, targetRows);
        const active = new Set();
        for (let r = 0; r < activeCount; r++) {
          active.add(activeCount > 1 ? Math.round((r / (activeCount - 1)) * (M - 1)) : 0);
        }
        const colNorm = VM_PILLAR_COLS > 1 ? (c / (VM_PILLAR_COLS - 1)) * 2 - 1 : 0;
        let activeRow = 0;
        for (let k = 0; k < M; k++) {
          const d = colDots[k];
          d.pillarIdx = p;
          d.pillarColNorm = colNorm;
          if (active.has(k)) {
            d.pillarActive = true;
            d.pillarRowNorm = activeCount > 1 ? (activeRow / (activeCount - 1)) * 2 - 1 : 0;
            activeRow += 1;
          } else {
            d.pillarActive = false;
            d.pillarRowNorm = (M > 1 ? (k / (M - 1)) * 2 - 1 : 0) * 0.72;
          }
        }
      }
    }
  })();

  const vmMetrics = {
    rms: 0, bass: 0, mid: 0, treble: 0,
    bands5: [0, 0, 0, 0, 0],
    waveSamples: new Float32Array(VM_WAVE_COLS)
  };

  function vmSampleAudio(t) {
    let hasRealSignal = false;
    let rawRms = 0, rawBass = 0, rawMid = 0, rawTreble = 0;
    const raw5 = [0, 0, 0, 0, 0];

    let analyser = null;
    if (voice.state === 'listening' && vmMicLive && !voice.micMuted && vmMicAnalyser) analyser = vmMicAnalyser;
    else if (voice.state === 'talking' && vmActiveAudio && vmOutAnalyser) analyser = vmOutAnalyser;

    if (analyser) {
      analyser.getByteFrequencyData(vmFreq);
      analyser.getByteTimeDomainData(vmTime);

      let sumSq = 0;
      for (let i = 0; i < vmTime.length; i++) {
        const v = (vmTime[i] - 128) / 128;
        sumSq += v * v;
      }
      rawRms = Math.min(1, Math.sqrt(sumSq / vmTime.length) * 3.1);

      for (let i = 1; i <= 8; i++) rawBass += vmFreq[i];
      rawBass = Math.min(1, (rawBass / (8 * 255)) * 1.45);
      for (let i = 9; i <= 38; i++) rawMid += vmFreq[i];
      rawMid = Math.min(1, (rawMid / (30 * 255)) * 1.65);
      for (let i = 39; i <= 85; i++) rawTreble += vmFreq[i];
      rawTreble = Math.min(1, (rawTreble / (47 * 255)) * 1.85);

      const ranges = [[2, 7], [8, 16], [14, 30], [22, 42], [36, 68]];
      for (let b = 0; b < 5; b++) {
        const [start, end] = ranges[b];
        let acc = 0;
        for (let k = start; k <= end; k++) acc += vmFreq[k];
        raw5[b] = Math.min(1, (acc / ((end - start + 1) * 255)) * 1.65);
      }

      for (let c = 0; c < VM_WAVE_COLS; c++) {
        const idx = Math.floor((c / VM_WAVE_COLS) * vmTime.length);
        const v = (vmTime[idx] - 128) / 128;
        vmMetrics.waveSamples[c] += (v * 2.1 - vmMetrics.waveSamples[c]) * 0.32;
      }

      if (voice.state === 'listening' && vmMicLive && !voice.micMuted) vmMicMeter(rawRms);
      hasRealSignal = rawRms > 0.008 || rawMid > 0.015;

      if (voice.state === 'listening' && vmMicLive && !voice.micMuted) {
        const nowMs = performance.now();
        if (rawRms > 0.06) {
          vmSpeechSeen = true;
          vmLastVoiceAt = nowMs;
        } else if (vmSpeechSeen && nowMs - vmLastVoiceAt > (parseFloat(String(store.get('set.vadPause', '1.1 s'))) * 1000 || 1100)) {
          vmSpeechSeen = false;
          vmFinishListening();
        }
      } else if (voice.micMuted) {
        vmMicMeter(0);
      }
    }

    if (!hasRealSignal) {
      if (voice.state === 'talking') {
        const wordGate = 0.32 + 0.68 * Math.max(0, Math.sin(t * 2.9 + Math.sin(t * 1.15)));
        const syllable = Math.pow(Math.max(0, Math.sin(t * 11.8) * 0.58 + Math.sin(t * 17.6 + 0.9) * 0.42 + 0.28), 1.25);
        const env = Math.min(1, wordGate * syllable * 1.28);
        rawRms = 0.18 + env * 0.82;
        rawBass = 0.2 + env * 0.78 * (0.6 + 0.4 * Math.sin(t * 4.1));
        rawMid = 0.24 + env * 0.76;
        rawTreble = 0.16 + env * 0.74 * (0.45 + 0.55 * Math.sin(t * 13.5));
        for (let b = 0; b < 5; b++) {
          raw5[b] = Math.min(1, 0.18 + env * (0.48 + 0.52 * Math.sin(t * (7.4 + b * 1.35) + b * 1.2)));
        }
        for (let c = 0; c < VM_WAVE_COLS; c++) {
          const nx = (c / (VM_WAVE_COLS - 1)) * 2 - 1;
          const win = Math.pow(Math.cos(nx * Math.PI * 0.5), 0.85);
          const w = (Math.sin(nx * 4.6 - t * 6.8) * 0.62 + Math.sin(nx * 9.2 + t * 9.4) * 0.38) * (0.35 + env * 0.85) * win;
          vmMetrics.waveSamples[c] += (w - vmMetrics.waveSamples[c]) * 0.42;
        }
      } else if (voice.state === 'listening' && !vmMicLive) {
        const breath = 0.2 + 0.32 * Math.max(0, Math.sin(t * 4.2) * Math.cos(t * 1.9));
        rawRms = breath;
        rawBass = breath * 0.9;
        rawMid = breath * 1.1;
        rawTreble = breath * 0.7;
        vmMicMeter(rawRms);
      } else {
        for (let c = 0; c < VM_WAVE_COLS; c++) vmMetrics.waveSamples[c] *= 0.85;
      }
    }

    if (voice.state === 'talking' && vmMicLive && !voice.micMuted && vmMicAnalyser) {
      vmMicAnalyser.getByteTimeDomainData(vmMicTime);
      let mSq = 0;
      for (let i = 0; i < vmMicTime.length; i++) {
        const v = (vmMicTime[i] - 128) / 128;
        mSq += v * v;
      }
      const micRms = Math.min(1, Math.sqrt(mSq / vmMicTime.length) * 3.1);
      vmMicMeter(micRms);
      if (micRms > 0.11) {
        vmBargeInFrames += 1;
        if (vmBargeInFrames >= 10) {
          vmInterruptAndListen();
        }
      } else {
        vmBargeInFrames = Math.max(0, vmBargeInFrames - 1);
      }
    }

    const ease = voice.state === 'talking' ? 0.38 : 0.24;
    vmMetrics.rms += (rawRms - vmMetrics.rms) * ease;
    vmMetrics.bass += (rawBass - vmMetrics.bass) * ease;
    vmMetrics.mid += (rawMid - vmMetrics.mid) * ease;
    vmMetrics.treble += (rawTreble - vmMetrics.treble) * ease;
    for (let b = 0; b < 5; b++) vmMetrics.bands5[b] += (raw5[b] - vmMetrics.bands5[b]) * 0.26;
  }

  let vmLastFrame = 0;
  let vmLastGeom = 'orb';
  let vmLastState = 'idle';
  let vmMorphStart = 0;

  function vmInitPositions() {
    const cx = vmW * 0.5;
    const cy = vmH * 0.5;
    const step = (Math.min(vmW, vmH) * 0.39) / VM_GRID_HALF;
    vmDots.forEach(d => {
      d.x = cx + d.gx * step;
      d.y = cy + d.gy * step;
      d.vx = 0;
      d.vy = 0;
      d.r = 2;
      d.lum = 140;
      d.alpha = 0.7;
    });
    vmLastFrame = 0;
    vmLastGeom = 'orb';
    vmLastState = voice.state;
    vmMorphStart = performance.now();
  }

  function drawVoice(now) {
    if (!voice.open || voice.disconnected || !vmCtx) return;
    if (!vmLastFrame) vmLastFrame = now;
    const dt = Math.min(0.033, Math.max(0.001, (now - vmLastFrame) * 0.001));
    vmLastFrame = now;

    const t = now * 0.001;
    vmSampleAudio(t);
    vmCtx.clearRect(0, 0, vmW, vmH);

    const cx = vmW * 0.5;
    const cy = vmH * 0.5;
    const minDim = Math.min(vmW, vmH);
    const activeGeom = voice.style;

    if (activeGeom !== vmLastGeom || voice.state !== vmLastState) {
      vmLastGeom = activeGeom;
      vmLastState = voice.state;
      vmMorphStart = now;
    }
    const morphAge = (now - vmMorphStart) * 0.001;
    const isReshaping = morphAge < 0.65;

    const targetTheme = isLightTheme() ? 1 : 0;
    voice.themeBlend += (targetTheme - voice.themeBlend) * (1 - Math.exp(-10 * dt));

    const { rms, bass, mid, treble } = vmMetrics;
    const orbRadius = minDim * 0.39;
    const orbStep = orbRadius / VM_GRID_HALF;
    const waveWidth = Math.min(vmW * 0.86, 490);
    const waveHeight = Math.min(vmH * 0.44, 156);
    const pillarWidth = Math.min(vmW * 0.095, 50);
    const pillarGap = Math.min(vmW * 0.052, 28);
    const totalPillarsW = VM_PILLARS * pillarWidth + (VM_PILLARS - 1) * pillarGap;
    const pillarBaseMaxH = Math.min(vmH * 0.72, 260);
    const visualEase = 1 - Math.exp(-12.5 * dt);
    const fadeOutEase = isReshaping ? (1 - Math.exp(-7.2 * dt)) : visualEase;

    for (let i = 0; i < vmDots.length; i++) {
      const d = vmDots[i];
      let tx = cx, ty = cy, tr = 0, tLum = 120, tAlpha = 0;

      if (activeGeom === 'orb') {
        let scale = 1;
        let radialJitter = 0;
        if (voice.state === 'idle') {
          scale = 0.96 + 0.018 * Math.sin(t * 1.4 - d.dist * 1.8);
        } else if (voice.state === 'listening') {
          scale = 0.98 + bass * 0.14 + rms * 0.08 + Math.sin(d.dist * 6.5 - t * 4.8) * (0.02 + mid * 0.055);
          if (d.isOuterHalo) radialJitter = (rms * 7.5 + treble * 5) * (0.4 + 0.6 * Math.sin(t * 5 + d.seed * 12));
        } else if (voice.state === 'thinking') {
          scale = 0.64 + 0.014 * Math.sin(t * 2.2);
        } else {
          scale = 1 + bass * 0.24 + rms * 0.14 + Math.sin(d.dist * 7.2 - t * 7.5) * (0.03 + mid * 0.09);
          if (d.isOuterHalo) radialJitter = (treble * 13 + rms * 9) * (0.35 + 0.65 * Math.sin(t * 7.5 + d.seed * 14));
        }

        tx = cx + d.gx * orbStep * scale + Math.cos(d.angle) * radialJitter;
        ty = cy + d.gy * orbStep * scale + Math.sin(d.angle) * radialJitter;

        const f1 = Math.sin(d.gx * 0.34 + t * 2.1 + d.seed * 4.2);
        const f2 = Math.cos(d.gy * 0.38 - t * 1.7 + d.seed2 * 5);
        const f3 = Math.sin((d.gx - d.gy) * 0.25 + t * 2.8);
        const organic = (f1 * 0.4 + f2 * 0.35 + f3 * 0.25) * 0.5 + 0.5;
        const rimFactor = Math.exp(-Math.pow((d.dist - 0.72) / 0.22, 2));
        const edgeFade = d.dist > 0.8 ? Math.max(0.08, 1 - (d.dist - 0.8) / 0.24) : 1;

        if (voice.state === 'idle') {
          const energy = 0.28 + organic * 0.42 + rimFactor * 0.25;
          tr = (1.1 + energy * 2.2) * (d.isOuterHalo ? edgeFade * 0.85 : 1);
          tLum = 55 + energy * 155;
          tAlpha = (0.3 + energy * 0.55) * edgeFade;
        } else if (voice.state === 'thinking') {
          const sweep = Math.sin((d.gx / VM_GRID_HALF) * 2.6 - t * 2.4) * 0.5 + 0.5;
          const shimmer = 0.24 + sweep * 0.5 + organic * 0.2 + rimFactor * 0.14;
          tr = (0.95 + shimmer * 1.65) * (d.isOuterHalo ? edgeFade * 0.82 : 1);
          tLum = 65 + shimmer * 172;
          tAlpha = (0.32 + shimmer * 0.6) * edgeFade;
        } else {
          const audioBoost = voice.state === 'talking' ? (rms * 0.75 + mid * 0.45) : (rms * 0.82 + mid * 0.4);
          const radialPulse = Math.sin(d.dist * 7.5 - t * 5.8) * 0.5 + 0.5;
          const innerCore = (1 - d.dist) * (0.28 + audioBoost * 0.75) * radialPulse;
          const sparkle = d.seed > 0.82 ? treble * 0.65 : 0;
          const intensity = Math.min(1, 0.18 + organic * (0.38 + audioBoost * 0.48) + rimFactor * (0.28 + bass * 0.3) + innerCore + sparkle);
          const dotScale = d.isOuterHalo ? (0.38 + edgeFade * 0.62) : 1;
          tr = (1.1 + intensity * 3.15) * dotScale;
          tLum = 44 + intensity * 206;
          tAlpha = Math.min(1, (0.24 + intensity * 0.76) * edgeFade);
        }
      } else if (activeGeom === 'wave') {
        const colNorm = d.waveCol / (VM_WAVE_COLS - 1);
        const nx = colNorm * 2 - 1;
        const edgeWindow = Math.pow(Math.sin(colNorm * Math.PI), 0.9);
        const sample = vmMetrics.waveSamples[d.waveCol] || 0;
        const xPos = cx - waveWidth * 0.5 + colNorm * waveWidth;
        const rowSpan = waveHeight * 0.62;
        const ampDrive = 0.28 + rms * 0.56 + mid * 0.34;

        // 3 intertwined harmonic curves matching the reference 3D dot-ribbon
        const c1 = (Math.sin(nx * 4.2 - t * 5.2) * 0.65 + sample * 0.45) * ampDrive * edgeWindow;
        const c2 = (Math.sin(nx * 3.5 + t * 3.9 + 1.9) * 0.55 - sample * 0.25) * ampDrive * edgeWindow;
        const c3 = (Math.sin(nx * 5.8 - t * 3.1 + 3.6) * 0.42) * ampDrive * edgeWindow;

        const yNorm = d.waveRowNorm * (0.2 + 0.8 * edgeWindow);
        tx = xPos;
        ty = cy + yNorm * rowSpan;

        const dist1 = Math.abs(yNorm - c1);
        const dist2 = Math.abs(yNorm - c2);
        const dist3 = Math.abs(yNorm - c3);
        const envHi = Math.max(c1, c2, c3, Math.abs(c1) * 0.45) + 0.08 * edgeWindow;
        const envLo = Math.min(c1, c2, c3, -Math.abs(c2) * 0.45) - 0.08 * edgeWindow;

        const crest1 = Math.exp(-(dist1 * dist1) / 0.012);
        const crest2 = Math.exp(-(dist2 * dist2) / 0.018);
        const crest3 = Math.exp(-(dist3 * dist3) / 0.024);
        const inInterior = (yNorm <= envHi && yNorm >= envLo) ? 1 : 0;

        if (crest1 > 0.08 || crest2 > 0.08 || inInterior) {
          const spine = Math.max(crest1, crest2 * 0.72, crest3 * 0.48);
          const depth = inInterior ? (1 - Math.min(1, Math.abs(yNorm) / Math.max(0.15, Math.max(Math.abs(envHi), Math.abs(envLo))))) * 0.45 : 0;
          const intensity = Math.min(1, spine * 0.92 + depth * 0.45 + mid * 0.18 * spine);
          const endPinch = 0.28 + 0.72 * edgeWindow;
          tr = (0.95 + intensity * (2.6 + rms * 1.1)) * (0.65 + 0.35 * edgeWindow);
          tLum = 56 + intensity * 194;
          tAlpha = Math.min(1, (0.14 + intensity * 0.86) * endPinch);
          // Snap bright spine dots cleanly onto the primary ribbon curve
          if (crest1 > 0.55) ty = cy + (yNorm * 0.35 + c1 * 0.65) * rowSpan;
        }
      } else {
        const pIdx = d.pillarIdx;
        const bandEnergy = vmMetrics.bands5[pIdx] || 0;
        const pillarMaxH = pillarBaseMaxH * VM_PILLAR_PROFILES[pIdx];
        const halfW = pillarWidth * 0.5;
        const minHalfH = Math.max(halfW * 1.08, (pillarMaxH * 0.5) * 0.42);
        const energyDrive = Math.min(1, bandEnergy * 1.15 + rms * 0.36);
        const activeHalfH = minHalfH + (pillarMaxH * 0.5 - minHalfH) * energyDrive;
        const pillarCenterX = (cx - totalPillarsW * 0.5) + pIdx * (pillarWidth + pillarGap) + halfW;
        const localX = d.pillarColNorm * (halfW - 3.2);

        if (d.pillarActive) {
          const breathSpan = (pillarMaxH * 0.5 - 3.2) * (0.88 + 0.12 * energyDrive);
          const localY = d.pillarRowNorm * breathSpan;
          tx = pillarCenterX + localX;
          ty = cy + localY;
          const capRadius = halfW;
          const straightHalfH = Math.max(0, activeHalfH - capRadius);
          const clampedY = Math.max(-straightHalfH, Math.min(straightHalfH, localY));
          const dx = localX;
          const dy = localY - clampedY;
          const capsuleDist = Math.sqrt(dx * dx + dy * dy);
          if (capsuleDist <= capRadius + 1.5) {
            const f1 = Math.sin(localX * 0.22 + t * 2.4 + d.seed * 4.5 + pIdx * 1.3);
            const f2 = Math.cos(localY * 0.085 - t * 3.1 + d.seed2 * 5.2);
            const f3 = Math.sin((localX * 0.14 - localY * 0.065) + t * 3.6 + pIdx);
            const organic = (f1 * 0.4 + f2 * 0.35 + f3 * 0.25) * 0.5 + 0.5;
            const rimDist = capsuleDist / Math.max(1, capRadius);
            const rimFactor = Math.exp(-Math.pow((rimDist - 0.74) / 0.24, 2));
            const vertPulse = Math.sin(Math.abs(localY) * 0.075 - t * 6.2 + pIdx * 0.9) * 0.5 + 0.5;
            const coreNorm = 1 - Math.min(1, Math.abs(localY) / Math.max(14, activeHalfH));
            const audioBoost = bandEnergy * 0.78 + rms * 0.34 + mid * 0.24;
            const innerCore = coreNorm * (0.24 + audioBoost * 0.68) * vertPulse;
            const sparkle = d.seed > 0.8 ? treble * 0.55 + bandEnergy * 0.35 : 0;
            const intensity = Math.min(1, 0.16 + organic * (0.38 + audioBoost * 0.46) + rimFactor * (0.26 + bass * 0.26) + innerCore + sparkle);
            const edgeSoft = capsuleDist > capRadius - 4.2
              ? Math.max(0.28, 1 - (capsuleDist - (capRadius - 4.2)) / 5.8)
              : 1;
            tr = (1.1 + intensity * 3.05) * edgeSoft;
            tLum = 44 + intensity * 206;
            tAlpha = Math.min(1, (0.24 + intensity * 0.76) * edgeSoft);
          } else {
            ty = cy + Math.max(-activeHalfH * 0.72, Math.min(activeHalfH * 0.72, localY));
          }
        } else {
          tx = pillarCenterX + localX * 0.82;
          ty = cy + d.pillarRowNorm * (activeHalfH * 0.72);
        }
      }

      const omega = (isReshaping ? 8.8 : 14.5) * d.springMult;
      const xStep = omega * dt;
      const expFactor = 1 / (1 + xStep + 0.48 * xStep * xStep + 0.235 * xStep * xStep * xStep);
      const dxPos = d.x - tx;
      const tempVx = (d.vx + omega * dxPos) * dt;
      d.vx = (d.vx - omega * tempVx) * expFactor;
      d.x = tx + (dxPos + tempVx) * expFactor;
      const dyPos = d.y - ty;
      const tempVy = (d.vy + omega * dyPos) * dt;
      d.vy = (d.vy - omega * tempVy) * expFactor;
      d.y = ty + (dyPos + tempVy) * expFactor;

      d.r += (tr - d.r) * (tr < d.r ? fadeOutEase : visualEase);
      d.lum += (tLum - d.lum) * visualEase;
      d.alpha += (tAlpha - d.alpha) * (tAlpha < d.alpha ? fadeOutEase : visualEase);

      if (d.alpha > 0.015 && d.r > 0.22) {
        const norm = Math.max(0, Math.min(1, (d.lum - 40) / 210));
        const darkV = 40 + norm * 210;
        const lightV = 200 - norm * 191;
        const v = Math.max(9, Math.min(250, Math.round(darkV + (lightV - darkV) * voice.themeBlend)));
        const alpha = Math.min(1, d.alpha * (1 + 0.16 * voice.themeBlend));
        vmCtx.fillStyle = `rgba(${v},${v},${v},${alpha.toFixed(3)})`;
        vmCtx.beginPath();
        vmCtx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        vmCtx.fill();
      }
    }
  }

  /* ------------------------------------------------------------- lifecycle */
  function openVoice() {
    if (voice.open) {
      if (voice.overlay) vmToggleOverlay(false);
      return;
    }
    closePops();
    closePalette();
    closeModal();
    if (settingsPage.classList.contains('open')) closeSettings();
    voice.open = true;
    voice.paused = false;
    voice.threadId = THREADS.find(t => t.active)?.id || null;
    voice.overlay = Boolean(store.get('set.voiceOverlayDefault', false));
    voiceStage.classList.remove('is-overlay');
    const vShell = $('.vm-shell', voiceStage);
    if (vShell && !voice.overlay) {
      vShell.style.left = '';
      vShell.style.top = '';
      vShell.style.right = '';
      vShell.style.bottom = '';
    }
    voice.state = 'listening';
    voice.disconnected = false;
    voice.micMuted = false;
    voice.autoTurns = 0;
    vmLastFrame = 0;
    if (voice.overlay) {
      voiceStage.classList.remove('open');
      voiceStage.setAttribute('aria-hidden', 'true');
    } else {
      voiceStage.classList.add('open');
      voiceStage.setAttribute('aria-hidden', 'false');
    }
    $('#vmCanvasWrap').style.display = 'flex';
    $('#vmStatusCopy').style.display = 'flex';
    $('#vmDisconnected').classList.remove('show');
    vmClosePopover();
    vmSyncUI();
    vmCaption('Speak naturally — replies when you pause.');
    syncMiniDock();
    setTimeout(() => {
      if (!voice.overlay) {
        vmResizeCanvas();
        vmInitPositions();
        voiceStage.focus({ preventScroll: true });
      }
      vmBeginListening();
      vmPopulateDevices();
    }, 40);
  }

  function closeVoice() {
    if (!voice.open) return;
    if (vmSimTurnTimer) { clearTimeout(vmSimTurnTimer); vmSimTurnTimer = null; }
    if (vmPendingTimer) { clearTimeout(vmPendingTimer); vmPendingTimer = null; }
    if (vmSynthTimer) { clearTimeout(vmSynthTimer); vmSynthTimer = null; }
    vmStopSpeechRec();
    vmStopOutput();
    vmCloseMic();
    vmClosePopover();
    if (window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
    voice.open = false;
    voice.state = 'idle';
    voiceStage.classList.remove('open');
    voiceStage.setAttribute('aria-hidden', 'true');
    syncMiniDock();
    if (voice.sharing) vmStopShare();
    vmLastFrame = 0;
  }

  function restoreVoiceFromMini() {
    if (!voice.open) return;
    if (voice.threadId) {
      const owner = THREADS.find(t => t.id === voice.threadId);
      if (owner && !owner.active) {
        const curActive = THREADS.find(t => t.active);
        if (curActive && !centerEl.classList.contains('is-empty')) {
          threadSnapshots.set(curActive.id, stream.innerHTML);
        }
        THREADS.forEach(t => { t.active = t.id === owner.id; if (t.active) t.unread = false; });
        $('#threadTitle').textContent = owner.title;
        loadThreadSnapshot(owner, { animate: true });
        if (drawer.dataset.view === 'threads') renderDrawer('threads');
      }
    }
    vmToggleOverlay(false);
  }
  $('#vmMiniPlayer')?.addEventListener('click', e => {
    if (e.target.closest('#vmMiniMute, #vmMiniDc')) return;
    restoreVoiceFromMini();
  });
  $('#vmMiniPlayer')?.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest('button')) {
      e.preventDefault();
      restoreVoiceFromMini();
    }
  });
  $('#vmOverlayBtn').addEventListener('click', () => vmToggleOverlay());
  $('#vmDisconnectBtn')?.addEventListener('click', vmDisconnect);
  $('#voiceExit')?.addEventListener('click', closeVoice);
  $('#vmMiniMute')?.addEventListener('click', e => { e.stopPropagation(); vmToggleMicMute(); });
  $('#vmMiniExpand')?.addEventListener('click', e => { e.stopPropagation(); restoreVoiceFromMini(); });
  $('#vmMiniDc')?.addEventListener('click', e => { e.stopPropagation(); closeVoice(); });
  $('#vmReconnect').addEventListener('click', vmReconnect);
  $('#vmMicBtn').addEventListener('click', vmToggleMicMute);
  $('#vmShareBtn').addEventListener('click', vmToggleShare);
  $('#vmAudioBtn').addEventListener('click', e => { e.stopPropagation(); vmTogglePopover(); });
  $('#vmInputSelect').addEventListener('change', e => {
    vmCaption('Microphone set to ' + e.target.value + '.');
  });
  $('#vmOutputSelect').addEventListener('change', e => {
    vmCaption('Output set to ' + e.target.value + '.');
  });
  $('#vmMicGain').addEventListener('input', e => vmSetMicGain(e.target.value));

  document.addEventListener('click', e => {
    if (!voice.open || !vmAudioPop || !vmAudioPop.classList.contains('open')) return;
    const anchor = vmAudioPop.parentElement;
    if (anchor && !anchor.contains(e.target)) vmClosePopover();
  });

  document.addEventListener('keydown', e => {
    if (!voice.open) return;
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (typing) return;
    if (e.code === 'Space' && document.activeElement.closest('button')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) vmToggleMicMute();
    } else if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      vmToggleMicMute();
    } else if (e.key.toLowerCase() === 'o') {
      e.preventDefault();
      vmToggleOverlay();
    } else if (e.key.toLowerCase() === 'v') {
      e.preventDefault();
      const idx = VM_STYLES.indexOf(voice.style);
      voice.style = VM_STYLES[(idx + 1) % VM_STYLES.length];
      store.set('voiceStyle', voice.style);
      vmSyncUI();
      vmCaption('Voice style: ' + voice.style.charAt(0).toUpperCase() + voice.style.slice(1));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (vmAudioPop.classList.contains('open')) { e.stopImmediatePropagation(); vmClosePopover(); }
      else closeVoice();
    }
  });

  window.addEventListener('resize', () => {
    if (!voice.open) return;
    vmResizeCanvas();
  });

  /* =====================================================================
     SETTINGS
     ===================================================================== */
  const settingsPage = $('#settingsPage');
  const settingsContent = $('#settingsContent');
  let settingsSection = 'general';

  function toggleRow(name, desc, on = false, setting = '') {
    return `<div class="set-row"><div class="set-info"><div class="set-name">${name}</div><div class="set-desc">${desc}</div></div><div class="set-control"><button class="toggle ${on ? 'on' : ''}" role="switch" aria-checked="${on}"${setting ? ` data-setting="${setting}"` : ''} aria-label="${esc(name)}"><i></i></button></div></div>`;
  }

  function prefToggle(name, desc, key, def = true) {
    const on = store.get('set.' + key, def);
    return `<div class="set-row"><div class="set-info"><div class="set-name">${name}</div><div class="set-desc">${desc}</div></div><div class="set-control"><button class="toggle ${on ? 'on' : ''}" role="switch" aria-checked="${on}" data-setting="${key}" aria-label="${esc(name)}"><i></i></button></div></div>`;
  }

  function prefSelect(name, desc, key, options, def) {
    const value = store.get('set.' + key, def);
    return `<div class="set-row"><div class="set-info"><div class="set-name">${name}</div><div class="set-desc">${desc}</div></div><div class="set-control"><select class="select" data-setting="${key}" aria-label="${esc(name)}">${options.map(o => `<option${o === value ? ' selected' : ''}>${o}</option>`).join('')}</select></div></div>`;
  }

  const DEFAULT_PROVIDERS = [
    { name: 'OpenAI', mask: 'sk-live-••••••••••••4f2a', on: true, models: ['gpt-4o', 'o3-mini'] },
    { name: 'Anthropic', mask: 'sk-ant-••••••••••••9c1', on: true, models: ['claude-sonnet-4', 'claude-opus-4'] },
    { name: 'Google AI', mask: 'AIza••••••••••••••7d', on: false, models: ['gemini-2.5-pro', 'gemini-2.5-flash'] },
    { name: 'OpenRouter', mask: 'sk-or-••••••••••••12be', on: true, models: ['deepseek-r1', 'qwen-2.5-coder-32b'] }
  ];
  const getProviders = () => {
    const saved = store.get('set.apiProviders', DEFAULT_PROVIDERS);
    return saved.map(p => {
      const def = DEFAULT_PROVIDERS.find(d => d.name === p.name);
      return { ...p, models: p.models && p.models.length ? p.models : (def ? def.models : ['custom-model']) };
    });
  };
  const saveProviders = list => {
    store.set('set.apiProviders', list);
    syncRuntimePopModels();
  };

  function setActiveMainModel(modelName, modeLabel = '') {
    if (!modelName) return;
    store.set('set.activeModel', modelName);
    const isCloud = getProviders().some(p => p.on && (p.models || []).includes(modelName));
    const mode = modeLabel || (isCloud ? 'API' : 'Think');
    const pct = $('.rt-ctx-pct')?.textContent || (ctxPct + '%');
    applyRuntimeLabel(modelName, mode, pct);
    const titleSpan = $('.runtime-title span:first-child', runtimePop);
    const chipSpan = $('.runtime-title .chip', runtimePop);
    if (titleSpan) titleSpan.textContent = modelName;
    if (chipSpan) chipSpan.textContent = mode;
    syncRuntimePopModels();
    if (inspTab === 'live') renderInspector('live');
    logAudit('runtime', `main model → ${modelName}`, 'approved');
  }

  function syncRuntimePopModels() {
    const listEl = $('.pop-list', runtimePop);
    if (!listEl) return;
    const cur = store.get('set.activeModel', 'gemma4:27b');
    const localModels = [
      ['gemma4:27b', 'Think', '58.4 tok/s'],
      ['qwen3-coder', 'Code', '41.0 tok/s'],
      ['llama3.2:3b', 'Fast', '96.1 tok/s']
    ];
    const apiModels = [];
    getProviders().filter(p => p.on).forEach(p => {
      (p.models || []).forEach(m => apiModels.push([m, 'API', p.name]));
    });
    const all = localModels.concat(apiModels);
    listEl.innerHTML = all.map(([m, mode, meta]) =>
      `<button class="pop-item ${cur === m ? 'selected' : ''}" data-runtime-model="${esc(m)}" data-runtime-mode="${esc(mode)}"><span class="mono">${esc(m)}</span><span class="pop-n">${esc(meta)}</span></button>`
    ).join('');
    $$('[data-runtime-model]', listEl).forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.classList.contains('selected')) { closePops(); return; }
        setActiveMainModel(btn.dataset.runtimeModel, btn.dataset.runtimeMode);
        closePops();
      });
    });
  }
  const maskSecret = value => '••••••••••••' + String(value).trim().slice(-4);

  const DEFAULT_SKILLS = [
    { id: 'review', name: '/review', desc: 'Review the current diff', scope: 'project', prompt: 'Inspect staged changes and report regressions or contrast issues.', on: true },
    { id: 'refactor', name: '/refactor', desc: 'Restructure without behavior change', scope: 'project', prompt: 'Simplify structure while keeping external behavior identical.', on: true },
    { id: 'tokens', name: '/tokens', desc: 'Normalize the design tokens', scope: 'global', prompt: 'Align CSS custom properties with the 5-step monochrome ramp.', on: true },
    { id: 'test', name: '/test', desc: 'Run and repair the test suite', scope: 'global', prompt: 'Execute tests and fix failing assertions.', on: true }
  ];
  function getSkills() {
    return store.get('set.skillsList', DEFAULT_SKILLS);
  }
  function saveSkills(list) {
    store.set('set.skillsList', list);
    syncSkillPop();
    syncRuntimePopModels();
  }
  function syncSkillPop() {
    const active = getSkills().filter(s => s.on !== false && s.enabled !== false);
    const countEl = $('.pop-count', skillPop);
    const listEl = $('.pop-list', skillPop);
    if (countEl) countEl.textContent = `${active.length} ${active.length === 1 ? 'skill' : 'skills'}`;
    if (!listEl) return;
    listEl.innerHTML = active.length
      ? active.map((s, i) => `<button class="pop-item ${i === 0 ? 'selected' : ''}" data-insert="${esc(s.name)}"><span class="pop-slash">${esc(s.name)}</span><span class="pop-d">${esc(s.desc)}</span></button>`).join('')
      : `<div class="palette-empty palette-empty--compact">No enabled skills. Enable or add skills in Settings.</div>`;
    $$('.pop-item', skillPop).forEach(item => {
      item.addEventListener('click', () => {
        $$('.pop-item', skillPop).forEach(i => i.classList.toggle('selected', i === item));
        if (item.dataset.insert) { insertToken(item.dataset.insert); skillPop.classList.remove('open'); }
      });
    });
  }

  const DEFAULT_EXTS = [
    { id: 'filesystem', icon: 'terminal', name: '@slate/fs-mcp', source: 'mcp', target: 'stdio://fs-server', desc: 'Read and write scoped workspace files.', on: true },
    { id: 'browser', icon: 'eye', name: '@slate/browser', source: 'mcp', target: 'stdio://playwright-mcp', desc: 'Drive the local Chromium preview.', on: true },
    { id: 'git', icon: 'branch', name: 'slate-git-hooks', source: 'npm', target: '^1.4.0', desc: 'Diff, branch and checkpoint hooks from chat.', on: true },
    { id: 'ollama', icon: 'cloud', name: 'slate-ollama', source: 'npm', target: '^0.9.2', desc: 'Expose local Ollama models and embeddings.', on: true },
    { id: 'voice', icon: 'mic', name: 'slate-voice-stage', source: 'local', target: '.slate/plugins/voice.ts', desc: 'Live microphone & equalizer in composer.', on: true },
    { id: 'commands', icon: 'code', name: 'slate-slash-hooks', source: 'local', target: '.slate/plugins/commands.ts', desc: 'User-defined /slash command hooks.', on: false }
  ];
  function getExtensions() {
    const list = store.get('set.pluginsList', null);
    if (Array.isArray(list)) {
      return list.map(x => ({ ...x, on: store.get('set.ext.' + x.id, x.on) }));
    }
    const custom = store.get('set.customExtensions', []);
    return DEFAULT_EXTS.concat(custom).map(x => ({ ...x, on: store.get('set.ext.' + x.id, x.on) }));
  }
  function saveExtensions(list) {
    store.set('set.pluginsList', list);
  }
  function addExtension(ext) {
    const list = getExtensions();
    if (list.some(x => x.id === ext.id)) return false;
    list.push(ext);
    saveExtensions(list);
    return true;
  }
  function removeExtension(id) {
    const list = getExtensions().filter(x => x.id !== id);
    saveExtensions(list);
  }

  function wireKeySettings() {
    const providers = getProviders();
    const mainSel = $('#keyMainModelSelect', settingsContent);
    if (mainSel) {
      mainSel.addEventListener('change', () => {
        setActiveMainModel(mainSel.value);
        renderSettings('keys');
      });
    }
    $$('[data-use-api-model]', settingsContent).forEach(btn => {
      btn.addEventListener('click', () => {
        setActiveMainModel(btn.dataset.useApiModel, 'API');
        renderSettings('keys');
      });
    });
    const note = $('#keyAddNote');
    const setNote = (msg, isError = false) => {
      if (!note) return;
      note.textContent = msg;
      note.style.color = isError ? 'var(--red)' : '';
    };

    $$('[data-key-manage]', settingsContent).forEach(btn => {
      btn.addEventListener('click', () => {
        const name = btn.dataset.keyManage;
        const current = getProviders().find(p => p.name === name) || { on: false, mask: 'Not set' };
        openModal({
          title: name + ' API key',
          meta: current.on ? 'Active · stored in the OS keychain' : 'Not configured',
          icon: 'lock',
          confirmLabel: 'Save key',
          note: 'Leave blank to keep the current secret.',
          body: `<div class="set-group set-group--flush">
            <div class="set-row"><div class="set-info"><div class="set-name">Secret</div><div class="set-desc mono" style="font-size:9.5px">${esc(current.mask)}</div></div><div class="set-control"><input class="field" id="keyManageSecret" type="password" placeholder="Paste a replacement key" autocomplete="off"></div></div>
            <div class="set-row"><div class="set-info"><div class="set-name">Enabled</div><div class="set-desc">Allow this provider to serve model requests.</div></div><div class="set-control"><button class="toggle ${current.on ? 'on' : ''}" id="keyManageOn" role="switch" aria-checked="${current.on}" aria-label="Enabled"><i></i></button></div></div>
          </div>`,
          onConfirm: () => {
            const list = getProviders().map(p => p.name === name ? { ...p } : p);
            const target = list.find(p => p.name === name);
            const input = $('#keyManageSecret');
            const secret = input ? input.value.trim() : '';
            if (secret) target.mask = maskSecret(secret);
            target.on = $('#keyManageOn')?.classList.contains('on') ?? target.on;
            saveProviders(list);
            if (settingsSection === 'keys') renderSettings('keys');
          }
        });
      });
    });

    const saveBtn = $('#keyAddSave');
    if (saveBtn) saveBtn.addEventListener('click', () => {
      const name = $('#keyAddProvider')?.value || 'Custom endpoint';
      const customModel = ($('#keyAddModel')?.value || '').trim();
      const secret = ($('#keyAddSecret')?.value || '').trim();
      if (!secret) {
        setNote('Enter a secret key before saving.', true);
        return;
      }
      const list = getProviders().map(p => ({ ...p, models: [...(p.models || [])] }));
      let entry = list.find(p => p.name === name);
      if (entry) {
        entry.mask = maskSecret(secret);
        entry.on = true;
        if (customModel && !entry.models.includes(customModel)) entry.models.unshift(customModel);
      } else {
        list.push({ name, mask: maskSecret(secret), on: true, models: [customModel || 'custom-api-model'] });
      }
      saveProviders(list);
      if (customModel) setActiveMainModel(customModel, 'API');
      renderSettings('keys');
    });
  }

  function wireExtensionSettings() {
    $$('[data-skill-toggle]', settingsContent).forEach(t => {
      t.addEventListener('click', () => {
        const id = t.dataset.skillToggle;
        const list = getSkills().map(s => s.id === id ? { ...s, on: !s.on } : s);
        saveSkills(list);
        const cur = list.find(s => s.id === id);
        t.classList.toggle('on', Boolean(cur?.on));
        t.setAttribute('aria-checked', String(Boolean(cur?.on)));
      });
    });

    const loadPluginBtn = $('#loadPluginFileBtn', settingsContent);
    if (loadPluginBtn) {
      loadPluginBtn.addEventListener('click', () => {
        const picker = document.createElement('input');
        picker.type = 'file';
        picker.accept = '.ts,.js,.mjs,.json';
        picker.style.display = 'none';
        picker.addEventListener('change', () => {
          const f = picker.files && picker.files[0];
          if (!f) return;
          const base = f.name.replace(/\.(ts|js|mjs|json)$/i, '');
          const id = base.toLowerCase().replace(/[^a-z0-9]+/g, '-');
          addExtension({ id, icon: 'code', name: base, source: 'local', target: `.slate/plugins/${f.name}`, desc: 'Loaded from local plugin file.', on: true });
          renderSettings('extensions');
        });
        document.body.appendChild(picker);
        picker.click();
        setTimeout(() => picker.remove(), 1000);
      });
    }


    const loadSkillBtn = $('#loadSkillFileBtn', settingsContent);
    if (loadSkillBtn) {
      loadSkillBtn.addEventListener('click', () => {
        const picker = document.createElement('input');
        picker.type = 'file';
        picker.accept = '.md,.txt';
        picker.style.display = 'none';
        picker.addEventListener('change', () => {
          const f = picker.files && picker.files[0];
          if (!f) return;
          const base = f.name.replace(/\.(md|txt)$/i, '').replace(/^skill$/i, 'custom-skill');
          const id = base.toLowerCase().replace(/[^a-z0-9]+/g, '-');
          const name = '/' + id;
          const reader = new FileReader();
          reader.onload = () => {
            const text = String(reader.result || '').trim();
            const firstLine = text.split(/\r?\n/).find(l => l.trim() && !l.startsWith('---')) || 'Loaded from local file';
            const list = getSkills().slice();
            if (!list.some(s => s.id === id)) {
              list.push({ id, name, desc: firstLine.replace(/^#+\s*/, '').slice(0, 64), scope: 'project', prompt: text || firstLine, on: true });
              saveSkills(list);
              renderSettings('extensions');
            }
          };
          reader.readAsText(f);
        });
        document.body.appendChild(picker);
        picker.click();
        setTimeout(() => picker.remove(), 1000);
      });
    }

  }

  function openAuditLog() {
    const rows = auditEntries;
    openModal({
      title: 'Audit log',
      meta: 'Local only · last 24 hours',
      icon: 'shield',
      confirmLabel: 'Done',
      note: 'Every approved or denied action is appended to this log.',
      body: `<div class="shortcut-list">${rows.map(([time, kind, action, result]) => `<div class="shortcut-row"><span class="mono muted" style="font-size:9.5px;width:64px">${time}</span><span style="flex:1">${esc(action)}</span><span class="keycap">${kind}</span><span class="key-status ${result === 'approved' ? 'on' : ''}"><i></i>${result}</span></div>`).join('')}</div>`,
      onConfirm: null
    });
  }

  function bindSettingsControls(section = '') {
    $$('[data-theme-switch]', settingsContent).forEach(b => b.addEventListener('click', () => toggleTheme()));
    syncThemeSwitch();
    $$('select[data-setting]', settingsContent).forEach(s => s.addEventListener('change', () => {
      store.set('set.' + s.dataset.setting, s.value);
      applyPreference(s.dataset.setting, s.value);
      if (s.dataset.setting === 'activeModel') {
        const pct = $('.rt-ctx-pct')?.textContent || '24%';
        applyRuntimeLabel(s.value, 'Think', pct);
        logAudit('runtime', `model → ${s.value}`, 'approved');
      }
      if (s.dataset.setting === 'contextWindow') {
        const maxCtx = parseInt(String(s.value).replace(/,/g, ''), 10) || 32768;
        const pct = parseInt($('.rt-ctx-pct')?.textContent || '24', 10) || 24;
        const used = Math.round((pct / 100) * maxCtx);
        const meterHead = $('.runtime-meter-head span:last-child');
        if (meterHead) meterHead.textContent = `${pct}% · ${used.toLocaleString()} / ${maxCtx.toLocaleString()}`;
      }
      if (s.dataset.setting === 'voiceStyleLabel') {
        voice.style = s.value.toLowerCase();
        store.set('voiceStyle', voice.style);
        vmSyncUI();
      }
    }));
    const sysInput = $('#setSystemPrompt', settingsContent);
    if (sysInput) sysInput.addEventListener('input', () => store.set('set.systemPrompt', sysInput.value));
    const epInput = $('#setEndpoint', settingsContent);
    if (epInput) epInput.addEventListener('change', () => store.set('set.endpoint', epInput.value.trim()));
    $$('[data-theme-pick]', settingsContent).forEach(card => {
      card.addEventListener('click', () => {
        if (card.classList.contains('active')) return;
        const next = card.dataset.themePick;
        if (root.dataset.theme !== next) setTheme(next, card);
        $$('[data-theme-pick]', settingsContent).forEach(c => {
          const on = c === card;
          c.classList.toggle('active', on);
          c.setAttribute('aria-checked', String(on));
        });
      });
    });
    $$('[data-fontsize-pick]', settingsContent).forEach(card => {
      card.addEventListener('click', () => {
        const val = card.dataset.fontsizePick;
        store.set('set.fontSize', val);
        applyPreference('fontSize', val);
        $$('[data-fontsize-pick]', settingsContent).forEach(c => {
          const on = c === card;
          c.classList.toggle('active', on);
          c.setAttribute('aria-checked', String(on));
        });
      });
    });
    $$('[data-align-pick]', settingsContent).forEach(card => {
      card.addEventListener('click', () => {
        const val = card.dataset.alignPick;
        store.set('set.userAlign', val);
        applyPreference('userAlign', val);
        $$('[data-align-pick]', settingsContent).forEach(c => {
          const on = c === card;
          c.classList.toggle('active', on);
          c.setAttribute('aria-checked', String(on));
        });
      });
    });
    $$('[data-voice-style-pick]', settingsContent).forEach(card => {
      card.addEventListener('click', () => {
        if (card.classList.contains('active')) return;
        const val = card.dataset.voiceStylePick;
        voice.style = val;
        store.set('voiceStyle', val);
        vmSyncUI();
        $$('[data-voice-style-pick]', settingsContent).forEach(c => {
          const on = c === card;
          c.classList.toggle('active', on);
          c.setAttribute('aria-checked', String(on));
        });
      });
    });
    $$('[data-density-pick]', settingsContent).forEach(card => {
      card.addEventListener('click', () => {
        if (card.classList.contains('active')) return;
        const val = card.dataset.densityPick;
        root.classList.add('is-density-morphing');
        store.set('set.density', val);
        applyPreference('density', val);
        setTimeout(() => root.classList.remove('is-density-morphing'), 460);
        $$('[data-density-pick]', settingsContent).forEach(c => {
          const on = c === card;
          c.classList.toggle('active', on);
          c.setAttribute('aria-checked', String(on));
        });
        logAudit('appearance', `density → ${val.toLowerCase()}`, 'approved');
      });
    });
    const rootInput = $('#setAllowedRoot', settingsContent);
    if (rootInput) rootInput.addEventListener('change', () => {
      store.set('set.allowedRoot', rootInput.value.trim() || '~/slate-ide');
      logAudit('safety', `allowed root → ${store.get('set.allowedRoot', '~/slate-ide')}`, 'approved');
    });
    $$('[data-pick-local-model]', settingsContent).forEach(btn => {
      btn.addEventListener('click', () => {
        const m = btn.dataset.pickLocalModel;
        store.set('set.activeModel', m);
        const pct = $('.rt-ctx-pct')?.textContent || '24%';
        applyRuntimeLabel(m, 'Think', pct);
        renderSettings('models');
      });
    });
    const pullBtn = $('#setPullModel', settingsContent);
    if (pullBtn) pullBtn.addEventListener('click', () => {
      pullBtn.disabled = true;
      pullBtn.innerHTML = `${icon('download', 'icon icon-12')}Pulling…`;
      setTimeout(() => {
        pullBtn.innerHTML = `${icon('check', 'icon icon-12')}Up to date`;
      }, 900);
    });
    const epTest = $('#setTestEndpoint', settingsContent);
    if (epTest) epTest.addEventListener('click', async () => {
      const url = (epInput?.value || store.get('set.endpoint', 'http://127.0.0.1:11434')).trim().replace(/\/$/, '');
      epTest.disabled = true;
      epTest.textContent = 'Checking…';
      try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 1400);
        const res = await fetch(url + '/api/tags', { signal: ctrl.signal });
        clearTimeout(tid);
        epTest.textContent = res.ok ? 'Connected' : `HTTP ${res.status}`;
        logAudit('runtime', `endpoint check ${url}`, res.ok ? 'approved' : 'denied');
      } catch {
        epTest.textContent = 'Offline (local)';
        logAudit('runtime', `endpoint check ${url}`, 'offline');
      }
      setTimeout(() => { epTest.textContent = 'Test'; epTest.disabled = false; }, 1600);
    });
    const expBtn = $('#setExportBtn', settingsContent);
    if (expBtn) expBtn.addEventListener('click', exportWorkspace);
    const clrBtn = $('#setClearThreads', settingsContent);
    if (clrBtn) clrBtn.addEventListener('click', () => openModal({
      title: 'Clear all local threads?',
      meta: 'This removes saved conversations on this device.',
      body: 'Current workspace files on disk are not modified.',
      confirmLabel: 'Clear all',
      icon: 'trash',
      onConfirm: () => { historyCleared = true; threadSnapshots.clear(); clearThread(); }
    }));
    $$('input[type="range"][data-setting]', settingsContent).forEach(r => r.addEventListener('change', () => {
      store.set('set.' + r.dataset.setting, Number(r.value));
    }));
    $$('.toggle[data-setting]', settingsContent).forEach(t => {
      const on = store.get('set.' + t.dataset.setting, t.classList.contains('on'));
      t.classList.toggle('on', on);
      t.setAttribute('aria-checked', String(on));
    });
    if (!section || section === 'keys') wireKeySettings();
    if (!section || section === 'extensions') wireExtensionSettings();
    $$('[data-settings-action="audit"]', settingsContent).forEach(b => b.addEventListener('click', openAuditLog));
    $$('[data-settings-select]', settingsContent).forEach(s => s.addEventListener('change', () => store.set('set.pick.' + s.dataset.settingsSelect, s.value)));
  }

  function renderSettings(section = settingsSection) {
    settingsSection = section;
    $$('#settingsNav button[data-section]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.section === section)));
    if (section === 'general') {
      settingsContent.innerHTML = `
        <h2>General</h2>
        <p>Workspace behavior, memory, and local-first defaults.</p>
        <div class="set-group">
          <div class="set-group-head">Startup &amp; Input</div>
          ${prefSelect('On launch', 'What the workspace restores first.', 'startup', ['Last thread', 'New session', 'Blank workspace'], 'Last thread')}
          ${prefSelect('Send message with', 'Keybinding to submit a prompt in the composer.', 'sendKey', ['Enter', 'Ctrl + Enter'], 'Enter')}
          ${prefToggle('Restore inspector', 'Reopen the right panel with the last active tab.', 'restoreInspector', true)}
          ${prefToggle('Auto-connect runtime', 'Attach to the local model endpoint on launch.', 'autoConnect', true)}
        </div>
        <div class="set-group">
          <div class="set-group-head">Memory &amp; Workspace</div>
          ${prefToggle('Local memory', 'Remember project context and preferences across sessions.', 'localMemory', true)}
          ${prefToggle('Keyboard hints', 'Show shortcut keycaps across the interface.', 'hints', true)}
          ${prefSelect('Language', 'Interface and response language.', 'language', ['English', 'Français', 'Deutsch', 'Español', '日本語'], 'English')}
          ${prefToggle('Confirm destructive actions', 'Ask before deleting threads, history, or files.', 'confirmDestructive', true)}
        </div>
        <div class="set-group">
          <div class="set-group-head">Data &amp; Privacy</div>
          <div class="set-row"><div class="set-info"><div class="set-name">Export workspace</div><div class="set-desc">Download local threads, tokens, and settings as JSON.</div></div><div class="set-control"><button class="btn btn-secondary btn-sm" id="setExportBtn">${icon('download', 'icon icon-12')}Export</button></div></div>
          <div class="set-row"><div class="set-info"><div class="set-name">Clear local threads</div><div class="set-desc">Remove saved conversation history from this device.</div></div><div class="set-control"><button class="btn btn-secondary btn-sm set-danger" id="setClearThreads">${icon('trash', 'icon icon-12')}Clear all</button></div></div>
        </div>`;
    } else if (section === 'appearance') {
      const curTheme = root.dataset.theme || 'dark';
      const curFont = store.get('set.fontSize', '14 px');
      const curAlign = String(store.get('set.userAlign', 'Right')).toLowerCase();
      settingsContent.innerHTML = `
        <h2>Appearance</h2>
        <p>Shape the workspace without breaking the monochrome contract.</p>
        <div class="set-group">
          <div class="set-group-head">Theme</div>
          <div class="set-row density-row">
            <div class="set-info">
              <div class="set-name">Color mode</div>
              <div class="set-desc">Choose a surface palette for the entire workspace.</div>
            </div>
            <div class="preview-grid-3" role="radiogroup" aria-label="Color mode">
              ${[
                ['dark', 'Dark', 'Matte graphite'],
                ['oled', 'OLED', 'Pure black'],
                ['light', 'Light', 'Paper canvas'],
                ['sand', 'Sand', 'Warm stone paper'],
                ['mist', 'Mist', 'Soft cool fog'],
                ['nocturne', 'Nocturne', 'Cobalt night'],
                ['moss', 'Moss', 'Calm sage slate'],
                ['dusk', 'Dusk', 'Soft plum night'],
                ['espresso', 'Espresso', 'Warm cocoa slate'],
                ['nord', 'Nord', 'Muted arctic slate'],
                ['oceanic', 'Oceanic', 'Calm deep teal'],
                ['lavender', 'Lavender', 'Soft muted lilac']
              ].map(([id, label, sub]) => {
                const act = curTheme === id;
                return `<button type="button" class="density-card ${act ? 'active' : ''}" data-theme-pick="${id}" role="radio" aria-checked="${act}">
                  <div class="theme-mini is-${id}" aria-hidden="true">
                    <div class="tm-rail"></div>
                    <div class="tm-side"><i></i><i style="width:70%"></i><i style="width:85%"></i></div>
                    <div class="tm-main"><div class="tm-bubble-l"></div><div class="tm-bubble-r"></div></div>
                  </div>
                  <div class="dp-meta">
                    <div><div class="dp-title">${label}</div><div class="dp-sub">${sub}</div></div>
                    <span class="dp-check">${icon('check', 'icon icon-10')}</span>
                  </div>
                </button>`;
              }).join('')}
            </div>
          </div>
          ${(() => {
            const cur = String(store.get('set.density', 'Comfortable')).toLowerCase();
            const opts = [
              ['Compact', 'Tight', 'is-compact'],
              ['Comfortable', 'Balanced', 'is-comfortable'],
              ['Spacious', 'Airy', 'is-spacious']
            ];
            return `<div class="set-row density-row">
              <div class="set-info">
                <div class="set-name">Density</div>
                <div class="set-desc">Choose row and message spacing across panels and chat.</div>
              </div>
              <div class="density-grid" role="radiogroup" aria-label="Interface density">
                ${opts.map(([label, sub, cls]) => {
                  const act = cur === label.toLowerCase();
                  return `<button type="button" class="density-card ${act ? 'active' : ''}" data-density-pick="${label}" role="radio" aria-checked="${act}">
                    <div class="density-preview ${cls}" aria-hidden="true">
                      <div class="dp-row"><span class="dp-dot"></span><span class="dp-bar" style="width:62%"></span></div>
                      <div class="dp-row is-right"><span class="dp-bar is-accent" style="width:48%"></span></div>
                      <div class="dp-row"><span class="dp-dot"></span><span class="dp-bar" style="width:74%"></span></div>
                    </div>
                    <div class="dp-meta">
                      <div><div class="dp-title">${label}</div><div class="dp-sub">${sub}</div></div>
                      <span class="dp-check">${icon('check', 'icon icon-10')}</span>
                    </div>
                  </button>`;
                }).join('')}
              </div>
            </div>`;
          })()}
          ${prefSelect('Base font size', 'Scales chat messages, composer, and panels together.', 'fontSize', ['13 px', '14 px', '15 px'], '14 px')}
          ${prefSelect('Monospace font', 'Font family for terminal, code blocks, and diffs.', 'monoFont', ['JetBrains Mono', 'Fira Code', 'SF Mono', 'Cascadia Code', 'System Mono'], 'JetBrains Mono')}
          ${prefSelect('Sent message alignment', 'Align your sent messages to the right or left.', 'userAlign', ['Right', 'Left'], 'Right')}
          ${prefToggle('Reduce motion', 'Calmer transitions and reduced canvas animation.', 'reduceMotion', false)}
        </div>`;
    } else if (section === 'models') {
      const endpoint = store.get('set.endpoint', 'http://127.0.0.1:11434');
      const sysPrompt = store.get('set.systemPrompt', 'You are Slate, a concise, local-first engineering assistant.');
      const tempVal = store.get('set.temperature', 24);
      const topPVal = store.get('set.topP', 90);
      settingsContent.innerHTML = `
        <h2>Models &amp; Runtime</h2>
        <p>Configure local inference and cloud fallback parameters.</p>
        <div class="set-group">
          <div class="set-group-head">Default model</div>
          ${prefSelect('Active model', 'Used for new threads and voice mode.', 'activeModel', ['gemma4:27b', 'qwen3-coder', 'llama3.2:3b', 'claude-sonnet-4'], 'gemma4:27b')}
          ${prefSelect('Context window', 'Tokens retained per thread before compaction.', 'contextWindow', ['32,768', '65,536', '131,072'], '32,768')}
          ${prefSelect('Max output tokens', 'Maximum length of a single generated reply.', 'maxTokens', ['2,048', '4,096', '8,192', '16,384'], '4,096')}
          ${prefSelect('Reasoning effort', 'Thinking budget for supported models.', 'reasoningEffort', ['Auto', 'Low', 'Medium', 'High'], 'Auto')}
          <div class="set-row"><div class="set-info"><div class="set-name">Temperature</div><div class="set-desc">Lower values keep outputs deterministic.</div></div><div class="set-control"><input type="range" min="0" max="100" value="${tempVal}" data-setting="temperature" data-range aria-label="Temperature"><b class="mono range-readout">.${String(tempVal).padStart(2, '0')}</b></div></div>
          <div class="set-row"><div class="set-info"><div class="set-name">Top-P</div><div class="set-desc">Nucleus sampling cutoff for token selection.</div></div><div class="set-control"><input type="range" min="10" max="100" value="${topPVal}" data-setting="topP" data-range aria-label="Top-P"><b class="mono range-readout">${topPVal === 100 ? '1.0' : '.' + String(topPVal).padStart(2, '0')}</b></div></div>
        </div>
        <div class="set-group">
          <div class="set-group-head">System prompt</div>
          <div class="set-row set-row--col">
            <div class="set-info"><div class="set-name">Default instructions</div><div class="set-desc">Prepended to new sessions across local and cloud models.</div></div>
            <textarea class="set-textarea" id="setSystemPrompt" aria-label="Default system prompt">${esc(sysPrompt)}</textarea>
          </div>
        </div>
        <div class="set-group">
          <div class="set-group-head">Local runtime</div>
          ${prefSelect('Inference engine', 'Local server backend.', 'runtimeProvider', ['Ollama', 'LM Studio', 'llama.cpp', 'OpenAI-compatible'], 'Ollama')}
          <div class="set-row"><div class="set-info"><div class="set-name">Endpoint</div><div class="set-desc">Loopback or LAN URL for local models.</div></div><div class="set-control"><input class="field" id="setEndpoint" value="${esc(endpoint)}" aria-label="Endpoint"><button class="btn btn-secondary btn-sm" id="setTestEndpoint">Test</button></div></div>
          ${prefSelect('Hardware acceleration', 'GPU layer offloading mode.', 'gpuAccel', ['Auto', 'Metal / Vulkan', 'CUDA', 'CPU only'], 'Auto')}
          ${prefToggle('Keep model warm', 'Resident VRAM between turns for lower latency.', 'keepWarm', true)}
          ${prefToggle('Stream tokens', 'Render the response as it decodes.', 'streamTokens', true)}
        </div>
        <div class="set-group">
          <div class="set-group-head"><span>Available local models</span><span>4 installed</span></div>
          ${[
            ['gemma4:27b', 'Think · 32k context', '58.4 t/s'],
            ['qwen3-coder', 'Code · 64k context', '41.0 t/s'],
            ['llama3.2:3b', 'Fast · 8k context', '96.1 t/s'],
            ['nomic-embed', 'Embeddings', '—']
          ].map(([m, desc, spd]) => {
            const cur = store.get('set.activeModel', 'gemma4:27b') === m;
            return `<div class="set-row">
              <div class="set-info"><div class="set-name mono">${m}</div><div class="set-desc">${desc} · ${spd}</div></div>
              <div class="set-control">${cur ? '<span class="key-status on"><i></i>Active</span>' : `<button class="btn btn-secondary btn-sm" data-pick-local-model="${m}">Use</button>`}</div>
            </div>`;
          }).join('')}
          <div class="set-row"><div class="set-info"><div class="set-name">Pull another model</div><div class="set-desc">Download an Ollama model from the local registry.</div></div><div class="set-control"><button class="btn btn-secondary btn-sm" id="setPullModel">${icon('download', 'icon icon-12')}Pull model</button></div></div>
        </div>`;
    } else if (section === 'voice') {
      const orbCells = [0,1,1,1,0, 1,1,2,1,1, 1,2,2,2,1, 1,1,2,1,1, 0,1,1,1,0]
        .map(v => `<i class="${v === 0 ? 'off' : (v === 2 ? 'hi' : '')}"></i>`).join('');
      const waveCols = [2,3,5,4,3,5,3,2].map(h =>
        `<span>${Array.from({ length: h }, (_, i) => `<i class="${i === 0 || i === h - 1 ? 'dim' : ''}"></i>`).join('')}</span>`
      ).join('');
      const pillarHeights = [16, 26, 34, 26, 16].map(h => `<span style="height:${h}px"></span>`).join('');
      settingsContent.innerHTML = `
        <h2>Voice &amp; Audio</h2>
        <p>Configure the always-open microphone, visualizer, and spoken replies.</p>
        <div class="set-group">
          <div class="set-group-head">Visualizer</div>
          <div class="set-row density-row">
            <div class="set-info">
              <div class="set-name">Speaking style</div>
              <div class="set-desc">Dot-matrix geometry used when Slate speaks in voice mode.</div>
            </div>
            <div class="preview-grid-3" role="radiogroup" aria-label="Voice visualizer style">
              ${[
                ['orb', 'Orb', 'Dot sphere', `<div class="vp-orb">${orbCells}</div>`],
                ['wave', 'Wave', 'Dot waveform', `<div class="vp-wave">${waveCols}</div>`],
                ['pillars', 'Pillars', '5 dot pillars', `<div class="vp-pillars">${pillarHeights}</div>`]
              ].map(([id, label, sub, art]) => {
                const act = voice.style === id;
                return `<button type="button" class="density-card ${act ? 'active' : ''}" data-voice-style-pick="${id}" role="radio" aria-checked="${act}">
                  <div class="voice-preview" aria-hidden="true">${art}</div>
                  <div class="dp-meta">
                    <div><div class="dp-title">${label}</div><div class="dp-sub">${sub}</div></div>
                    <span class="dp-check">${icon('check', 'icon icon-10')}</span>
                  </div>
                </button>`;
              }).join('')}
            </div>
          </div>
          ${prefToggle('Minimize by default', 'Open voice mode as a compact equalizer above the chat box.', 'voiceOverlayDefault', false)}
        </div>
        <div class="set-group">
          <div class="set-group-head">Audio pipeline</div>
          ${prefSelect('Auto-send pause', 'Silence duration before Slate starts thinking.', 'vadPause', ['0.8 s', '1.1 s', '1.6 s'], '1.1 s')}
          ${prefSelect('Spoken reply rate', 'Playback speed for synthesized responses.', 'ttsRate', ['0.9x', '1.0x', '1.15x'], '1.0x')}
          ${prefToggle('Echo cancellation', 'Suppress speaker bleed into the open mic.', 'echoCancel', true)}
          ${prefToggle('Noise suppression', 'Filter steady background fan and room noise.', 'noiseSuppress', true)}
        </div>`;
    } else if (section === 'approvals') {
      settingsContent.innerHTML = `
        <h2>Approvals &amp; Safety</h2>
        <p>Shell and file operations are gated by explicit consent.</p>
        <div class="set-group">
          <div class="set-group-head">Permissions</div>
          ${prefToggle('Auto-approve read-only tools', 'Search, read and diff without prompting.', 'autoReadOnly', true)}
          ${prefToggle('Shell commands', 'Every command requires a confirmation.', 'shellApproval', true)}
          ${prefToggle('Network egress', 'Allow outbound requests from tools.', 'networkEgress', false)}
          ${prefToggle('Destructive actions', 'Deletes and force-pushes require typing confirm.', 'destructiveGuard', true)}
        </div>
        <div class="set-group">
          <div class="set-group-head">Workspace boundary</div>
          <div class="set-row"><div class="set-info"><div class="set-name">Allowed root</div><div class="set-desc">File writes are sandboxed to this directory.</div></div><div class="set-control"><input class="field" id="setAllowedRoot" value="${esc(store.get('set.allowedRoot', '~/slate-ide'))}" aria-label="Allowed root"></div></div>
          <div class="set-row"><div class="set-info"><div class="set-name">Audit log</div><div class="set-desc">Every approved action is appended locally.</div></div><div class="set-control"><button class="btn btn-secondary btn-sm" data-settings-action="audit">${icon('shield', 'icon icon-12')}Open log</button></div></div>
        </div>`;
    } else if (section === 'shortcuts') {
      settingsContent.innerHTML = `
        <h2>Shortcuts</h2>
        <p>Optimized for the keyboard. Everything is reachable without a mouse.</p>
        <div class="set-group">
          <div class="set-group-head">Global</div>
          ${[['Command palette', ['Ctrl', 'K']], ['Voice mode', ['Ctrl', 'M']], ['Settings', ['Ctrl', ',']], ['Toggle terminal', ['Ctrl', 'J']], ['Toggle inspector', ['Ctrl', 'I']], ['New session', ['Ctrl', 'N']]].map(([n, k]) => `<div class="shortcut-row"><span>${n}</span><span class="keys">${k.map(x => `<span class="keycap">${x}</span>`).join('')}</span></div>`).join('')}
        </div>
        <div class="set-group">
          <div class="set-group-head">Voice stage</div>
          ${[['Interrupt / resume', ['Space']], ['Mute microphone', ['M']], ['Exit voice mode', ['Esc']]].map(([n, k]) => `<div class="shortcut-row"><span>${n}</span><span class="keys">${k.map(x => `<span class="keycap">${x}</span>`).join('')}</span></div>`).join('')}
        </div>`;
    } else if (section === 'keys') {
      const providers = getProviders();
      const curMain = store.get('set.activeModel', 'gemma4:27b');
      const activeApiModels = providers.filter(p => p.on).flatMap(p => (p.models || []).map(m => ({ provider: p.name, model: m })));
      const isApiMain = activeApiModels.some(x => x.model === curMain);
      settingsContent.innerHTML = `
        <h2>API Keys</h2>
        <p>Connect cloud provider keys and set any active API model as your main model.</p>
        <div class="set-group">
          <div class="set-group-head"><span>Main model routing</span><span>${isApiMain ? 'Cloud API' : 'Local runtime'}</span></div>
          <div class="set-row">
            <div class="set-info">
              <div class="set-name">Active main model</div>
              <div class="set-desc">Switch between local models and your enabled API key models.</div>
            </div>
            <div class="set-control">
              <select class="select" id="keyMainModelSelect" aria-label="Active main model">
                <optgroup label="Local models">
                  ${['gemma4:27b', 'qwen3-coder', 'llama3.2:3b'].map(m => `<option value="${m}"${curMain === m ? ' selected' : ''}>${m} (local)</option>`).join('')}
                </optgroup>
                ${activeApiModels.length ? `<optgroup label="API key models">
                  ${activeApiModels.map(x => `<option value="${esc(x.model)}"${curMain === x.model ? ' selected' : ''}>${esc(x.model)} · ${esc(x.provider)}</option>`).join('')}
                </optgroup>` : ''}
              </select>
            </div>
          </div>
        </div>
        <div class="set-group">
          <div class="set-group-head">Connected providers</div>
          ${providers.map(p => {
            const pModels = p.models || [];
            const usesThis = p.on && pModels.includes(curMain);
            return `<div class="set-row set-row--wrap-lg">
              <div class="set-info">
                <div class="set-name">${esc(p.name)} ${usesThis ? `<span class="ext-badge ext-badge--inline">Main: ${esc(curMain)}</span>` : ''}</div>
                <div class="set-desc mono">${esc(p.mask)} · ${esc(pModels.join(', '))}</div>
              </div>
              <div class="set-control set-control--wrap">
                <span class="key-status ${p.on ? 'on' : ''}"><i></i>${p.on ? 'Active' : 'Disabled'}</span>
                ${p.on && pModels.length ? `<button type="button" class="btn ${usesThis ? 'btn-primary' : 'btn-secondary'} btn-sm" data-use-api-model="${esc(usesThis ? curMain : pModels[0])}">${usesThis ? 'Active main' : `Use ${esc(pModels[0])}`}</button>` : ''}
                <button type="button" class="btn btn-secondary btn-sm" data-key-manage="${esc(p.name)}">Manage</button>
              </div>
            </div>`;
          }).join('')}
        </div>
        <div class="set-group">
          <div class="set-group-head">Add or update provider key</div>
          <div class="set-row"><div class="set-info"><div class="set-name">Provider</div><div class="set-desc">Pick a hosted provider or custom endpoint.</div></div><div class="set-control"><select class="select" id="keyAddProvider" aria-label="Provider"><option>OpenAI</option><option>Anthropic</option><option>Google AI</option><option>OpenRouter</option><option>Custom endpoint</option></select></div></div>
          <div class="set-row"><div class="set-info"><div class="set-name">Model ID (optional)</div><div class="set-desc">Custom model name to register for this key.</div></div><div class="set-control"><input class="field" id="keyAddModel" placeholder="e.g. gpt-4o or claude-sonnet-4" aria-label="Model ID"></div></div>
          <div class="set-row"><div class="set-info"><div class="set-name">Secret key</div><div class="set-desc">Stored locally and masked after save.</div></div><div class="set-control"><input class="field" id="keyAddSecret" type="password" placeholder="sk-…" aria-label="Secret key" autocomplete="off"><button type="button" class="btn btn-primary btn-sm" id="keyAddSave">Save</button></div></div>
          <div class="set-group-note" id="keyAddNote">Keys stay on this device. Enable a provider to route chat and voice turns through its model.</div>
        </div>`;
    } else if (section === 'extensions') {
      const skills = getSkills();
      const exts = getExtensions();
      settingsContent.innerHTML = `
        <h2>Skills &amp; Plugins</h2>
        <p>Manage slash skills and local MCP plugins. Changes apply immediately across the workspace.</p>
        <div class="set-group">
          <div class="set-group-head"><span>Skills · .slate/skills/</span><span>${skills.length} loaded</span></div>
          ${skills.length ? `<div class="ext-grid">
            ${skills.map(s => `<div class="ext-card">
              <div class="ext-top">
                <span class="ext-ico">${icon('sparkles', 'icon icon-14')}</span>
                <span class="ext-name mono">${esc(s.name)}</span>
                <span class="ext-badge">${esc(s.scope || 'project')}</span>
                <div class="ext-actions">
                  <button type="button" class="toggle ${s.on !== false ? 'on' : ''}" role="switch" aria-checked="${s.on !== false}" data-skill-toggle="${esc(s.id)}" aria-label="${esc(s.name)}"><i></i></button>
                </div>
              </div>
              <div class="ext-desc">${esc(s.desc)}</div>
            </div>`).join('')}
          </div>` : ''}
          <div class="set-row set-row--wrap">
            <div class="set-info"><div class="set-name">Load skill</div><div class="set-desc">Load a <code>SKILL.md</code> file from disk into <code>.slate/skills/</code>.</div></div>
            <div class="set-control">
              <button type="button" class="btn btn-primary btn-sm" id="loadSkillFileBtn">${icon('folder', 'icon icon-12')}Load SKILL.md</button>
            </div>
          </div>
        </div>
        <div class="set-group">
          <div class="set-group-head"><span>Plugins · slate.json</span><span>${exts.length} registered</span></div>
          ${exts.length ? `<div class="ext-grid">
            ${exts.map(x => `<div class="ext-card">
              <div class="ext-top">
                <span class="ext-ico">${icon(x.icon, 'icon icon-14')}</span>
                <span class="ext-name mono">${esc(x.name)}</span>
                <span class="ext-badge">${esc(x.source || 'local')}</span>
                <div class="ext-actions">
                  <button type="button" class="toggle ${x.on ? 'on' : ''}" role="switch" aria-checked="${x.on}" data-setting="ext.${esc(x.id)}" aria-label="${esc(x.name)}"><i></i></button>
                </div>
              </div>
              <div class="ext-desc">${esc(x.desc)} <span class="mono muted">${esc(x.target || '')}</span></div>
            </div>`).join('')}
          </div>` : ''}
          <div class="set-row set-row--wrap">
            <div class="set-info"><div class="set-name">Load plugin</div><div class="set-desc">Load a plugin module (<code>.ts</code>, <code>.js</code>, <code>.json</code>) from disk.</div></div>
            <div class="set-control">
              <button type="button" class="btn btn-secondary btn-sm" id="loadPluginFileBtn">${icon('folder', 'icon icon-12')}Load plugin</button>
            </div>
          </div>
        </div>`;
    }
    bindSettingsControls(section);
    settingsContent.classList.remove('section-in');
    void settingsContent.offsetWidth;
    settingsContent.classList.add('section-in');
    settingsContent.scrollTop = 0;
    requestAnimationFrame(syncSettingsPill);
  }

  function openSettings(section = settingsSection) {
    if (voice.open && !voice.overlay) vmToggleOverlay(true);
    if (palette.classList.contains('open')) closePalette();
    const sSearch = $('#settingsSearch');
    if (sSearch) sSearch.value = '';
    railBtns.forEach(b => b.classList.remove('active'));
    const railSettings = $('#railSettings');
    if (railSettings) railSettings.classList.add('active');
    settingsPage.classList.add('open');
    settingsPage.setAttribute('aria-hidden', 'false');
    renderSettings(section);
    requestAnimationFrame(syncRailPill);
  }
  function closeSettings() {
    settingsPage.classList.remove('open');
    settingsPage.setAttribute('aria-hidden', 'true');
    const railSettings = $('#railSettings');
    if (railSettings) railSettings.classList.remove('active');
    const view = drawer.dataset.view || 'threads';
    railBtns.forEach(b => b.classList.toggle('active', b.dataset.view === view));
    requestAnimationFrame(syncRailPill);
  }
  $('#settingsBack').addEventListener('click', closeSettings);
  $$('#settingsNav button[data-section]').forEach(b => b.addEventListener('click', () => {
    const sSearch = $('#settingsSearch');
    const hadSearch = Boolean(sSearch && sSearch.value.trim());
    if (b.dataset.section === settingsSection && !hadSearch) return;
    if (sSearch) {
      sSearch.value = '';
      const clearBtn = $('#settingsSearchClear');
      if (clearBtn) clearBtn.hidden = true;
    }
    renderSettings(b.dataset.section);
  }));

  const settingsSearch = $('#settingsSearch');
  if (settingsSearch) {
    const ALL_SECTIONS = [
      ['general', 'General'],
      ['appearance', 'Appearance'],
      ['models', 'Models & Runtime'],
      ['voice', 'Voice & Audio'],
      ['keys', 'API Keys'],
      ['extensions', 'Skills & Plugins'],
      ['approvals', 'Approvals & Safety'],
      ['shortcuts', 'Shortcuts']
    ];
    const renderSettingsSearch = q => {
      const term = q.trim().toLowerCase();
      if (!term) { renderSettings(settingsSection); return; }
      const savedSection = settingsSection;
      const tmp = document.createElement('div');
      const groups = [];
      ALL_SECTIONS.forEach(([secId, secLabel]) => {
        renderSettings(secId);
        tmp.innerHTML = settingsContent.innerHTML;
        const rows = $$('.set-row, .shortcut-row, .ext-card', tmp).filter(el => el.textContent.toLowerCase().includes(term));
        if (rows.length) {
          const isExt = rows.every(r => r.classList.contains('ext-card'));
          groups.push(`<div class="set-group"><div class="set-group-head"><span>${secLabel}</span><span>${rows.length}</span></div>${isExt ? `<div class="ext-grid">${rows.map(r => r.outerHTML).join('')}</div>` : rows.map(r => r.outerHTML).join('')}</div>`);
        }
      });
      settingsSection = savedSection;
      $$('#settingsNav button[data-section]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.section === settingsSection)));
      settingsContent.innerHTML = `<h2>Search results</h2><p>${groups.length ? `Matching settings for “${esc(q.trim())}”.` : `No settings match “${esc(q.trim())}”.`}</p>${groups.join('')}`;
      bindSettingsControls();
    };
    const setClearBtn = $('#settingsSearchClear');
    const syncSetClear = () => { if (setClearBtn) setClearBtn.hidden = settingsSearch.value.length === 0; };
    settingsSearch.addEventListener('input', () => { syncSetClear(); renderSettingsSearch(settingsSearch.value); });
    if (setClearBtn) {
      setClearBtn.addEventListener('click', e => {
        e.preventDefault();
        settingsSearch.value = '';
        syncSetClear();
        renderSettings(settingsSection);
        settingsSearch.focus();
      });
    }
    settingsSearch.addEventListener('keydown', e => {
      if (e.key === 'Escape' && settingsSearch.value) {
        e.stopPropagation();
        settingsSearch.value = '';
        syncSetClear();
        renderSettings(settingsSection);
      }
    });
  }

  /* =====================================================================
     GLOBAL EVENTS
     ===================================================================== */
  document.addEventListener('click', e => {
    const checkRow = e.target.closest('.check-row');
    if (checkRow) {
      const cb = $('.checkbox', checkRow);
      if (cb) cb.classList.toggle('checked');
    }
    const toggle = e.target.closest('.toggle');
    if (toggle) {
      toggle.classList.toggle('on');
      const on = toggle.classList.contains('on');
      toggle.setAttribute('aria-checked', String(on));
      if (toggle.dataset.setting) {
        store.set('set.' + toggle.dataset.setting, on);
        applyPreference(toggle.dataset.setting, on);
      }
    }
    const rwBtn = e.target.closest('[data-rewind]');
    if (rwBtn) {
      rewindTurn(rwBtn.closest('.msg'), rwBtn.dataset.rewind);
      return;
    }
    const msgAct = e.target.closest('[data-msg-action]');
    if (msgAct) {
      const action = msgAct.dataset.msgAction;
      if (action === 'retry') {
        if (msgAct.dataset.busy) return;
        msgAct.dataset.busy = '1';
        const original = msgAct.innerHTML;
        msgAct.innerHTML = `${icon('refresh', 'icon icon-11 is-spinning')}Retrying…`;
        setTimeout(() => {
          msgAct.innerHTML = `${icon('check', 'icon icon-11')}Retried`;
          msgAct.classList.add('active');
          setTimeout(() => { msgAct.innerHTML = original; msgAct.classList.remove('active'); delete msgAct.dataset.busy; }, 1800);
        }, 900);
      } else {
        const on = msgAct.classList.toggle('active');
        msgAct.innerHTML = `${icon('check', 'icon icon-11')}${on ? 'Saved' : 'Good'}`;
      }
      return;
    }

    const t = e.target.closest('[data-toast]');
    if (t && !toggle && !checkRow) _silentStatus(t.dataset.toast, 'check');

    if (!e.target.closest('.pop') && !e.target.closest('.tool') && !e.target.closest('.runtime')) closePops();
    if (!e.target.closest('.vm-mic-control')) vmClosePopover();
  });

  document.addEventListener('input', e => {
    if (e.target.matches('[data-range]')) {
      const b = e.target.parentElement.querySelector('b');
      if (b) b.textContent = '.' + String(Math.round(e.target.value / 100 * 100)).padStart(2, '0');
    }
  });

  document.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); palette.classList.contains('open') ? closePalette() : openPalette(); return; }
    if (mod && e.key.toLowerCase() === 'n') { e.preventDefault(); newSession(); return; }
    if (mod && e.key.toLowerCase() === 'm') { e.preventDefault(); voice.open ? closeVoice() : openVoice(); return; }
    if (mod && e.key === ',') { e.preventDefault(); settingsPage.classList.contains('open') ? closeSettings() : openSettings(); return; }
    if (mod && e.key.toLowerCase() === 'j') { e.preventDefault(); toggleTerminal(); return; }
    if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); toggleInspector(); return; }

    if (e.key === 'Escape') {
      if (document.querySelector('.tb-menu.open')) { closeTbMenus(); return; }
      if ($('#vmAudioPop')?.classList.contains('open')) { vmClosePopover(); return; }
      if (pops.some(p => p.classList.contains('open'))) { closePops(); return; }
      if (voice.open) { closeVoice(); return; }
      if (settingsPage.classList.contains('open')) { closeSettings(); return; }
    }

    if (!bootDone && e.key === 'Enter') { enterWorkspace(); }
  });

  /* =====================================================================
     ANIMATION LOOP
     ===================================================================== */
  let lastFrame = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;

    if (!bootDone) {
      bootElapsed += dt;
      const { ctx, w, h } = fitCanvas(bootCanvas);
      const cross = clamp01((bootElapsed - 2.55) / 0.55);
      const dark = !isLightTheme();
      const bootInkMap = { light: [9, 9, 11], sand: [39, 37, 34], mist: [30, 41, 59], lavender: [34, 31, 45], nocturne: [224, 242, 254], moss: [216, 232, 224], dusk: [230, 224, 248], espresso: [221, 212, 200], nord: [208, 216, 228], oceanic: [203, 224, 224] };
      const bootInk = bootInkMap[root.dataset.theme] || [250, 250, 250];
      ctx.clearRect(0, 0, w, h);
      if (cross < 1) {
        ctx.save();
        ctx.globalAlpha = 1 - cross;
        renderAnimatedSlate(ctx, w, h, 'glitch', Math.min(bootElapsed, 2.69), {
          isDark: dark, inkRgb: bootInk, scaleRatio: 0.78, heightRatio: 0.52, showGrid: false, transparentBg: true, keepBg: true
        });
        ctx.restore();
      }
      if (cross > 0) {
        ctx.save();
        ctx.globalAlpha = cross;
        renderAnimatedSlate(ctx, w, h, 'ripple', bootElapsed % 3.2, {
          isDark: dark, inkRgb: bootInk, scaleRatio: 0.78, heightRatio: 0.52, showGrid: false, transparentBg: true, keepBg: true
        });
        ctx.restore();
      }
    }

    if (voice.open) {
      if (voice.overlay) {
        const t = now * 0.001;
        vmSampleAudio(t);
        const bars = $$('#vmMiniEq i');
        const idle = Boolean(voice.paused || (voice.micMuted && voice.state === 'listening'));
        bars.forEach((bar, idx) => {
          const bIdx = Math.min(4, Math.floor((idx / bars.length) * 5));
          const energy = idle
            ? 0.06
            : Math.max(0.18, (vmMetrics.bands5[bIdx] || 0) * 0.85 + vmMetrics.rms * 0.55 + Math.abs(Math.sin(t * 5.2 + idx * 0.9)) * 0.25);
          bar.style.height = Math.round(4 + Math.min(1, energy) * 14) + 'px';
          bar.style.opacity = idle ? '0.35' : '1';
        });
      } else {
        drawVoice(now);
      }
    }

    requestAnimationFrame(frame);
  }

  /* =====================================================================
     INIT
     ===================================================================== */
  function overlayPanels() {
    return window.matchMedia('(max-width: 1060px)').matches;
  }
  function syncPanelScrim() {
    const scrim = $('#panelScrim');
    if (!scrim) return;
    const open = overlayPanels() &&
      (!drawer.classList.contains('is-collapsed') || !inspector.classList.contains('is-collapsed'));
    scrim.classList.toggle('on', open);
    scrim.setAttribute('aria-hidden', String(!open));
  }
  function closeOverlayPanels() {
    drawer.classList.add('is-collapsed');
    inspector.classList.add('is-collapsed');
    syncInspToggle();
    syncPanelScrim();
  }

  let wasOverlayLayout = false;
  let overlaySnapshot = null;
  function syncResponsive() {
    const overlay = overlayPanels();
    if (overlay && !wasOverlayLayout) {
      overlaySnapshot = {
        drawer: !drawer.classList.contains('is-collapsed'),
        insp: !inspector.classList.contains('is-collapsed')
      };
      inspector.classList.add('is-collapsed');
      drawer.classList.add('is-collapsed');
    } else if (!overlay && wasOverlayLayout && overlaySnapshot) {
      if (overlaySnapshot.drawer) drawer.classList.remove('is-collapsed');
      if (overlaySnapshot.insp) inspector.classList.remove('is-collapsed');
      overlaySnapshot = null;
    }
    wasOverlayLayout = overlay;
    if (!drawer.dataset.prefW) drawer.style.removeProperty('--drawer-w');
    if (!inspector.dataset.prefW) inspector.style.removeProperty('--insp-w');
    syncInspToggle();
    clampPanels();
    syncRailPill();
    syncSettingsPill();
    syncPanelScrim();
  }
  window.addEventListener('resize', syncResponsive);
  window.addEventListener('resize', syncDiffFades);
  document.addEventListener('scroll', e => {
    if (e.target instanceof Element && e.target.matches('.diff-file')) syncDiffFades();
  }, true);
  syncResponsive();
  $('#panelScrim')?.addEventListener('click', closeOverlayPanels);
  [drawer, inspector].forEach(el => {
    new MutationObserver(syncPanelScrim).observe(el, { attributes: true, attributeFilter: ['class'] });
  });


  /* QoL: inline thread rename */
  const threadTitleEl = $('#threadTitle');
  if (threadTitleEl) {
    threadTitleEl.title = 'Double-click to rename session';
    threadTitleEl.addEventListener('dblclick', () => {
      if (threadTitleEl.dataset.editing) return;
      threadTitleEl.dataset.editing = '1';
      const oldTitle = threadTitleEl.textContent.trim();
      const inp = document.createElement('input');
      inp.className = 'thread-title-input';
      inp.value = oldTitle;
      inp.setAttribute('aria-label', 'Rename session');
      threadTitleEl.replaceWith(inp);
      inp.focus();
      inp.select();
      let committed = false;
      const commit = save => {
        if (committed) return;
        committed = true;
        const next = save ? (inp.value.trim() || oldTitle) : oldTitle;
        threadTitleEl.textContent = next;
        delete threadTitleEl.dataset.editing;
        inp.replaceWith(threadTitleEl);
        const activeThread = $('.thread-item.active .ti-title', drawer);
        if (activeThread) activeThread.textContent = next;
      };
      inp.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); commit(true); }
        if (e.key === 'Escape') { e.preventDefault(); commit(false); }
      });
      inp.addEventListener('blur', () => commit(true));
    });
  }

  /* QoL: Jump-to-bottom button when scrolled up in stream */
  const scrollBtn = document.createElement('button');
  scrollBtn.className = 'scroll-bottom-btn';
  scrollBtn.innerHTML = `${icon('chevron-down', 'icon icon-12')}<span>Latest</span>`;
  scrollBtn.setAttribute('aria-label', 'Scroll to latest message');
  if (centerEl) centerEl.appendChild(scrollBtn);
  const updateScrollBtn = () => {
    const wrap = $('.composer-wrap', centerEl);
    const comp = wrap ? $('.composer', wrap) : null;
    if (wrap) scrollBtn.style.bottom = (comp ? comp.offsetHeight + 26 : Math.max(24, wrap.offsetHeight)) + 'px';
    const dist = stream.scrollHeight - stream.scrollTop - stream.clientHeight;
    scrollBtn.classList.toggle('show', dist > 140 && !centerEl.classList.contains('is-empty'));
  };
  stream.addEventListener('scroll', updateScrollBtn);
  scrollBtn.addEventListener('click', () => {
    stream.scrollTo({ top: stream.scrollHeight, behavior: 'smooth' });
  });
  window.addEventListener('resize', updateScrollBtn);
  setTimeout(updateScrollBtn, 80);

  renderDrawer('threads');
  const startupMode = store.get('set.startup', 'Last thread');
  if (startupMode === 'New session' || startupMode === 'Blank workspace') {
    newSession();
  } else {
    initialStream();
  }
  const restoreInsp = store.get('set.restoreInspector', true);
  if (restoreInsp) {
    const savedOpen = store.get('set.inspectorOpen', true);
    inspector.classList.toggle('is-collapsed', !savedOpen);
  } else {
    inspector.classList.add('is-collapsed');
  }
  /* On a single-column window the side panels are overlays: start with them
     closed so the conversation is never covered on first paint. */
  if (overlayPanels()) {
    inspector.classList.add('is-collapsed');
    drawer.classList.add('is-collapsed');
  }
  syncResponsive();
  syncComposerMeta();
  syncSkillPop();
  syncRuntimePopModels();
  renderInspector('changes');
  renderSettings('general');
  syncProfile();
  syncRailPill();
  startBoot();
  requestAnimationFrame(frame);

  /* =====================================================================
     CUSTOM CONTEXT MENU
     ===================================================================== */
  const ctxMenu = document.createElement('div');
  ctxMenu.id = 'slateCtxMenu';
  ctxMenu.setAttribute('role', 'menu');
  Object.assign(ctxMenu.style, {
    position: 'fixed',
    zIndex: '9999',
    minWidth: '196px',
    padding: '4px',
    background: 'var(--surface-elevated, #18181B)',
    border: '1px solid var(--border-default, rgba(255,255,255,.10))',
    borderRadius: '10px',
    boxShadow: '0 12px 32px rgba(0,0,0,.42), 0 2px 6px rgba(0,0,0,.24)',
    fontFamily: 'var(--font-sans, system-ui, -apple-system, sans-serif)',
    fontSize: '12px',
    color: 'var(--text-primary, #FAFAFA)',
    transformOrigin: 'top left'
  });
  document.body.appendChild(ctxMenu);

  let ctxMenuOpen = false;

  function hideCtxMenu() {
    if (!ctxMenuOpen) return;
    ctxMenuOpen = false;
    ctxMenu.classList.remove('is-open');
    if (document.activeElement && ctxMenu.contains(document.activeElement)) {
      document.body.focus({ preventScroll: true });
    }
  }

  function ctxMenuItem(iconName, label, shortcut, run, opts = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'menuitem');
    btn.style.cssText = `
      display:flex;align-items:center;gap:10px;width:100%;
      padding:6px 8px;background:transparent;border:none;border-radius:6px;
      color:${opts.danger ? 'var(--red, #F87171)' : 'inherit'};
      font:inherit;text-align:left;cursor:pointer;
      opacity:${opts.disabled ? '.45' : '1'};`;
    btn.disabled = Boolean(opts.disabled);

    const ico = document.createElement('span');
    ico.style.cssText = 'display:inline-flex;width:14px;height:14px;flex-shrink:0;color:var(--text-muted, rgba(255,255,255,.55));justify-content:center;align-items:center';
    if (iconName === 'pencil') {
      ico.innerHTML = '<svg class="icon icon-12" viewBox="0 0 24 24"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>';
    } else if (iconName) {
      ico.innerHTML = icon(iconName, 'icon icon-12');
    }

    const labelEl = document.createElement('span');
    labelEl.style.cssText = 'flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
    labelEl.textContent = label;

    const sc = document.createElement('span');
    sc.style.cssText = 'color:var(--text-faint, rgba(255,255,255,.35));font-family:var(--font-mono, ui-monospace, monospace);font-size:10px;letter-spacing:.02em';
    if (shortcut) sc.textContent = shortcut;

    btn.append(ico, labelEl, sc);

    if (!opts.disabled) {
      btn.addEventListener('mouseenter', () => { btn.style.background = 'var(--surface-hover, rgba(255,255,255,.06))'; });
      btn.addEventListener('mouseleave', () => { btn.style.background = 'transparent'; });
      btn.addEventListener('click', () => {
        hideCtxMenu();
        if (typeof run === 'function') setTimeout(run, 0);
      });
    }
    return btn;
  }

  function ctxMenuSep() {
    const el = document.createElement('div');
    el.style.cssText = 'height:1px;margin:4px 6px;background:var(--border-subtle, rgba(255,255,255,.06))';
    el.setAttribute('role', 'separator');
    return el;
  }

  function showCtxMenu(x, y, items) {
    ctxMenu.innerHTML = '';
    items.forEach(it => ctxMenu.appendChild(it.sep ? ctxMenuSep() : ctxMenuItem(it.icon, it.label, it.shortcut, it.run, it)));

    ctxMenu.classList.remove('is-open');
    ctxMenu.style.left = '-9999px';
    ctxMenu.style.top = '-9999px';
    ctxMenu.style.display = 'block';

    const r = ctxMenu.getBoundingClientRect();
    const pad = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const fx = Math.min(x, vw - r.width - pad);
    const fy = Math.min(y, vh - r.height - pad);

    ctxMenu.style.left = Math.max(pad, fx) + 'px';
    ctxMenu.style.top = Math.max(pad, fy) + 'px';
    void ctxMenu.offsetWidth;
    ctxMenu.classList.add('is-open');
    ctxMenuOpen = true;
  }

  function getContextItems(target) {
    const editable = target.matches?.('input, textarea') || target.isContentEditable;
    if (editable) {
      const el = target;
      const isInput = target.matches?.('input, textarea');
      const start = isInput ? (el.selectionStart ?? 0) : 0;
      const end   = isInput ? (el.selectionEnd   ?? 0) : 0;
      const hasSelection = isInput ? start !== end
                                   : !window.getSelection().isCollapsed;
      const hasValue = isInput ? el.value.length > 0
                               : (el.textContent || '').length > 0;

      const runCmd = (cmd) => {
        el.focus();
        try { document.execCommand(cmd); } catch {}
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };

      return [
        { icon: 'undo',    label: 'Undo',       shortcut: 'Ctrl Z',     run: () => runCmd('undo'),  disabled: false },
        { icon: 'redo',    label: 'Redo',       shortcut: 'Ctrl ⇧ Z',   run: () => runCmd('redo'),  disabled: false },
        { sep: true },
        { icon: 'scissors',label: 'Cut',        shortcut: 'Ctrl X',     run: () => runCmd('cut'),   disabled: !hasSelection },
        { icon: 'copy',    label: 'Copy',       shortcut: 'Ctrl C',     run: () => runCmd('copy'),  disabled: !hasSelection },
        { icon: 'clipboard', label: 'Paste',    shortcut: 'Ctrl V',     run: async () => {
            el.focus();
            try {
              if (navigator.clipboard?.readText) {
                const text = await navigator.clipboard.readText();
                if (text) document.execCommand('insertText', false, text);
              } else {
                document.execCommand('paste');
              }
            } catch {
              try { document.execCommand('paste'); } catch {}
            }
            el.dispatchEvent(new Event('input', { bubbles: true }));
          }},
        { sep: true },
        { icon: 'select-all', label: 'Select all', shortcut: 'Ctrl A', run: () => { el.focus(); if (isInput) el.select(); else document.execCommand('selectAll'); } },
        { icon: 'trash',      label: 'Clear',                        run: () => {
            el.focus();
            if (isInput) {
              el.value = '';
              el.dispatchEvent(new Event('input', { bubbles: true }));
            } else {
              document.execCommand('delete');
            }
          }, disabled: !hasValue, danger: true }
      ];
    }

    const msg = target.closest?.('.msg');
    if (msg) {
      const isUser = msg.classList.contains('user');
      const body = msg.querySelector('.msg-body');
      const items = [
        { icon: 'copy', label: 'Copy message', shortcut: 'Ctrl C', run: () => body && copyText(body.innerText, null) }
      ];
      if (!isUser) {
        items.push(
          { icon: 'refresh', label: 'Retry', run: () => msg.querySelector('[data-msg-action="retry"]')?.click() },
          { icon: 'check', label: 'Mark as good', run: () => msg.querySelector('[data-msg-action="good"]')?.click() }
        );
      }
      items.push({ sep: true });
      if (isUser) {
        items.push({ icon: 'pencil', label: 'Edit message', run: () => {
          if (!body) return;
          input.value = body.innerText;
          input.focus();
          autoGrow();
          syncSendState();
        }});
      }
      items.push({ icon: 'trash', label: 'Delete message', danger: true, run: () => {
        msg.style.transition = 'opacity .15s ease, transform .15s ease';
        msg.style.opacity = '0';
        msg.style.transform = 'translateX(-8px)';
        setTimeout(() => msg.remove(), 160);
      }});
      return items;
    }

    const thread = target.closest?.('.thread-item');
    if (thread) {
      return [
        { icon: 'chat', label: 'Open', run: () => thread.click() },
        { icon: 'pencil', label: 'Rename', run: () => {
          const cur = thread.querySelector('.ti-title')?.textContent || '';
          const next = window.prompt('Rename thread', cur);
          if (!next || !next.trim()) return;
          const t = THREADS.find(x => x.id === thread.dataset.threadId);
          if (!t) return;
          t.title = next.trim();
          const ti = thread.querySelector('.ti-title');
          if (ti) ti.textContent = t.title;
          if (thread.classList.contains('active')) {
            const h = $('#threadTitle'); if (h) h.textContent = t.title;
          }
        }},
        { icon: 'copy', label: 'Copy title', run: () => copyText(thread.querySelector('.ti-title')?.textContent || '', null) },
        { sep: true },
        { icon: 'trash', label: 'Delete thread', danger: true, run: () =>
          thread.querySelector('[data-delete-thread]')?.click() }
      ];
    }

    const file = target.closest?.('.file-row');
    if (file) {
      const name = file.dataset.file || file.textContent.trim();
      return [
        { icon: 'eye', label: 'Preview', run: () => file.click() },
        { icon: 'paperclip', label: 'Attach to prompt', run: () => addAttachment(name) },
        { icon: 'copy', label: 'Copy path', run: () => copyText(name, null) }
      ];
    }

    if (target.closest?.('#terminal')) {
      return [
        { icon: 'copy', label: 'Copy output', run: () => copyText($('#termBody')?.innerText || '', null) },
        { icon: 'trash', label: 'Clear terminal', run: () => $('#termClear')?.click() },
        { icon: 'refresh', label: 'Restart session', run: () => $('#termRestart')?.click() }
      ];
    }

    const codeBlock = target.closest?.('.code-block');
    if (codeBlock) {
      const isPreview = codeBlock.classList.contains('show-preview');
      return [
        { icon: 'copy', label: 'Copy code', shortcut: 'Ctrl C', run: () =>
          copyText(codeBlock.querySelector('.code-body')?.textContent || '', null) },
        { icon: 'code', label: isPreview ? 'Show code' : 'Show preview', run: () =>
          codeBlock.querySelector(`[data-code-tab="${isPreview ? 'code' : 'preview'}"]`)?.click() }
      ];
    }

    const drawerEl = target.closest?.('#drawer');
    if (drawerEl) {
      const items = [
        { icon: 'plus', label: 'New session', shortcut: 'Ctrl N', run: newSession },
        { icon: 'search', label: 'Search', run: () => drawerEl.querySelector('#drawerSearch')?.focus() }
      ];
      const clearHistBtn = drawerEl.querySelector('[data-action="clear-history"]:not([disabled])');
      if (clearHistBtn) {
        items.push({ sep: true }, { icon: 'trash', label: 'Clear history', run: () => clearHistBtn.click() });
      }
      return items;
    }

    return [
      { icon: 'plus', label: 'New session', shortcut: 'Ctrl N', run: newSession },
      { icon: 'search', label: 'Command palette', shortcut: 'Ctrl K', run: openPalette },
      { sep: true },
      { icon: 'panel', label: 'Toggle inspector', shortcut: 'Ctrl I', run: () => toggleInspector() },
      { icon: 'terminal', label: 'Toggle terminal', shortcut: 'Ctrl J', run: () => toggleTerminal() },
      { sep: true },
      { icon: 'sun', label: 'Toggle theme', run: () => toggleTheme() },
      { icon: 'settings', label: 'Settings', shortcut: 'Ctrl ,', run: () => openSettings() }
    ];
  }

  document.addEventListener('contextmenu', e => {
    e.preventDefault();
    hideCtxMenu();
    const items = getContextItems(e.target);
    if (items.length) showCtxMenu(e.clientX, e.clientY, items);
  });

  document.addEventListener('pointerdown', e => {
    if (ctxMenuOpen && !ctxMenu.contains(e.target)) hideCtxMenu();
  }, true);
  window.addEventListener('blur', hideCtxMenu);
  window.addEventListener('resize', hideCtxMenu);
  window.addEventListener('scroll', hideCtxMenu, true);

})();