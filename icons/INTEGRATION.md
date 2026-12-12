# Slate icons v2: integration guide

Built from `icons/src/` by `node icons/tools/build.mjs` → `icons/dist/`. 134 static icons, 99 animated, 16 pixel glyphs.
Preview: `icons/preview.html` (opens from file://), or `icons/dist/preview.standalone.html`.
Tested: a patched copy of the demo with steps 1–3 below loads with no console errors and no missing symbols, in dark and light (`icons/shots/integration-*.png`).

## 1. Drop-in (no behaviour change, every icon redesigned)
1. `slate_workspace.html`: replace the whole `<svg class="sprite">…</svg>` block (lines ~15–61) with the contents of `icons/dist/slate-icons.svg`. It has the same `i-*` ids, plus `i-pencil` (app.js used it, the old sprite lacked it). scissors, clipboard and select-all now use the 24 grid and sit inside `<defs>`.
2. Add `<link rel="stylesheet" href="icons/dist/slate-icons.css">` AFTER styles.css. It overrides `.icon` so stroke follows `--icon-stroke`, and small sizes (`icon-10` to `icon-14`) get a slightly heavier stroke so they stay about 1px on screen.
3. Add `<script src="icons/dist/slate-icons.js"></script>` BEFORE app.js, then change app.js line 18 to:
   `const icon = (name, cls = 'icon') => window.SlateIcons ? SlateIcons.html(name, cls) : \`<svg class="${cls}"><use href="#i-${name}"/></svg>\`;`
   With this, the 40+ hover drop-ins come in automatically (copy, trash, pencil, settings, search, history, chat, refresh, undo, download, terminal, eye, lock and more). Their parts animate on hover or focus of the parent button. Static icons still go through the sprite.
4. app.js ~5836: remove the inline pencil `<path>`; use `icon('pencil', 'icon icon-12')`.

## 2. Swaps (app.js call sites; names are SlateIcons names)
| Where | Now | Use | How |
|---|---|---|---|
| Message action "Edit" (~1170) | `code` | `pencil` | rename only (research P1 #12) |
| Composer voice button `#voiceMicBtn` | `#i-mic` | `audio-lines` at rest, `voice-wave` while a voice session is live | voice ≠ dictation (research P1 #10) |
| Send button (~2231) | arrow-up / square swap | `send-stop` | `SlateIcons.setState(btn, running ? 'stop' : 'send')` instead of rewriting innerHTML |
| Copy buttons (~1187, 1197, 1858) | check swap | `copy-check` | `setState(btn,'copied')`, back to `'idle'` after 2s |
| Typing indicator (~1481) | `.typing` dots | `typing` or `thinking` | `icon('thinking','icon icon-14')` beside "thinking…" |
| Stop stream button | `square` | keep `square` | — |
| Voice mini-bar / stage mute (~3451, 3859) | mic / mic-off swap | `mic-toggle` | `setState(el, muted ? 'muted' : 'live')` |
| Voice mini-bar | live dot | `voice-orb` | `icon('voice-orb','icon icon-14')` |
| End voice | `phone-off` | `phone-off` (hover drop-in) | automatic |
| Theme switch (`.theme-switch`) | sun + moon | `theme-toggle` | `setState(el, isLight ? 'light' : 'dark')` |
| Thread row status glyph (~685) | `chat` + dot | `status-running` / `status-approval` (add `si-tone-warn`) / `status-failed` (add `si-tone-danger`, then `SlateIcons.play`) / `status-unread` | research P2 #23 |
| Composer context % | text | `context-ring` | set `--si-progress: .24` on the svg; state `high` past 85% |
| Empty states (~708, 716, 798) | 16px line icons | `empty-chat`, `history-empty`, `no-results`, `files-empty` | `SlateIcons.html(name)`, default size 48px |
| "All changes reviewed" (~1995) | check | `all-reviewed` | `play()` when it appears |
| Drop overlay `#chatDropOverlay` | paperclip | `drop-files` | `icon-32` |
| Approve / accept toast | check | `approved` or `success` | `SlateIcons.play(el)` |
| Delete thread / profile | trash | `deleted` | play on confirm |
| Model pull "Pulling…" / "Pulled" (~964) | download / check | `downloading`, then `download-done` | — |
| Boot / welcome | — | `welcome` | optional brand moment (`s.` assembling) |
| Generic loading | — | `spinner` | Slate's primary loader (3×3 pixel sweep) |
| Fullscreen vs voice stage | expand / minimize | same names, redesigned | minimize now clearly reads as "pull in" (QA note) |
| Tauri title bar (later) | — | `window-minimize`, `window-maximize` / `window-toggle`, `window-close` | — |

## 3. API (`window.SlateIcons`, types in `dist/slate-icons.d.ts`)
`html(name, cls?, {state?, static?})` · `el()` · `hydrate(root)` swaps `<i data-si="name" class="icon icon-13">` placeholders · `play(el)` (trigger once) · `setState(el, s)` / `toggle(el)` (trigger state) · `pause(el)` (loops) · `names(kind)` · `meta(name)`.
`el` can be the svg or any element that contains one. Each inline icon gets its own mask/clip ids, so hidden copies never break visible ones.

## 4. Motion and accessibility
- Animated icons are inline SVG (CSS can't reach into `<use>`). Only parts of the icon animate: strokes draw, lids lift, pixels light.
- Every animated icon honours `prefers-reduced-motion` AND Slate's `html[data-reduce-motion="on"]`. Loops freeze on a meaningful still pose, and state changes become instant.
- Icons are `aria-hidden`. Keep `aria-label` on the buttons, as today.
- Colour is always currentColor. Status tones come only from `.si-tone-ok|warn|danger|muted`.

## 5. Editing the set
See `icons/SPEC.md`. Add or adjust a file in `src/`, run `node icons/tools/build.mjs`, and check it with `node icons/tools/sheet.mjs --names a,b`. Pixel glyphs come from `tools/pixel-gen.mjs`; edit the generator, not `src/pixel/`.
