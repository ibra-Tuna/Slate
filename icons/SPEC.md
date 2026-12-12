# Slate icon system — spec (v2)

Everything in `icons/` follows this file. If you build icons, read it in full first.

Slate is a local-first, monochrome AI coding workspace (Tauri desktop app; today a single-page HTML demo:
`../slate_workspace.html`, `../app.js`, `../styles.css`). Its identity: near-black / white surfaces, Inter +
JetBrains Mono, a **pixel-grid wordmark** (`slate.` drawn from 1×1 squares on a 5-row grid), a squircle app
icon, a **dot-matrix voice orb**, calm motion (`cubic-bezier(.25,1,.5,1)` out-quart, `cubic-bezier(.16,1,.3,1)`
out-expo). The current icons are stock Lucide at 1.6 stroke (see `reference/old-sprite.svg`). We are
replacing them with a coherent Slate set and adding icons whose **own geometry animates** (strokes draw,
parts morph, dot-matrix pixels pulse). Moving or spinning a whole icon is NOT an animated icon.

**Never edit `../app.js`, `../styles.css`, `../slate_workspace.html`.** Another thread owns them.

---------------------------------------------------------------------------------------------------
## 1. Geometry (all icons)

- `viewBox="0 0 24 24"`. Live area 2…22 (2px padding). Nothing outside 1…23, ever.
- Stroke icons. Stroke width comes from CSS (`--icon-stroke`, default 1.6 in 24-units; smaller size classes
  get optical compensation automatically, see dist CSS). **Never write stroke-width in source** except a
  deliberate hairline accent, and then only as a relative `class="si-thin"` (CSS gives 0.75×).
- `stroke-linecap: round; stroke-linejoin: round` (from CSS). Don't override.
- Keyline shapes (use them so icons feel the same size):
  - circle: `r=9` centered (12,12)  → 3…21
  - square: 18×18 at (3,3), `rx=3`
  - portrait rect (file, phone): 14×18 at (5,3), `rx=2.5`
  - landscape rect (monitor, window, panel): 20×16 at (2,4), `rx=2.5`
- Corner radius language: outer containers `rx 2.5–3`, inner small rects `rx 1–1.5`. Round joins everywhere.
- Coordinates on the 0.5 grid. Prefer integers. Straight lines on whole / half pixels so they stay crisp
  at 24/16px.
- Optical balance: icons sit in the live area; triangles/arrows may push to 2.5 to look centred.
- Max ~4 primitives per static icon. Remove anything that doesn't read at 12px.
- Filled parts are allowed only as the **Slate pixel** accent: small squares (2×2 or 2.5×2.5, `rx=0.5`),
  `fill="currentColor" stroke="none"`. This echoes the `.` of the `slate.` wordmark. Use it with
  intent: dots in `more`, the cursor block in `terminal`, typing dots, status dots, the period of
  the chat bubble, etc. Not every icon.
- Colour: `currentColor` only. Status tones are applied by CSS classes on the host, not baked in.
  Allowed tone classes (from dist CSS): `.si-tone-ok` (--green), `.si-tone-warn` (--amber),
  `.si-tone-danger` (--red), `.si-tone-muted` (--text-muted). An animated icon may colour ONE part with
  `class="si-accent"` (uses `--si-accent`, defaults to currentColor).
- No `<text>`, no `<image>`, no gradients, no filters, no `<style>` inside SVG, no ids except
  `mask`/`clipPath` ids which must be prefixed `si-<name>-` (inline SVG ids are global in the page).
- Elements allowed: `path rect circle ellipse line polyline polygon g mask clipPath defs`.

## 2. Static icons — `src/static/<name>.svg`

One standalone file per icon. Exactly this root (attributes in this order):

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" data-tags="comma,separated,search,words" data-desc="One short sentence on meaning and where Slate uses it.">
  <path d="…"/>
</svg>
```

- `<name>`: lowercase kebab-case. **Existing ids must keep their names** (the app references `#i-<name>`):
  chat history files image grid mic mic-off sparkles settings search plus chevron-down chevron-right
  chevron-left arrow-left arrow-up x check alert terminal panel command paperclip share sliders cloud undo
  redo download external headphones sun moon play pause refresh lock code branch eye copy trash volume
  volume-off monitor phone-off square expand minimize more folder file rotate shield scissors clipboard
  select-all **pencil** (pencil is used by app.js but missing from today's sprite).
- The build turns each into `<symbol id="i-<name>">` in `dist/slate-icons.svg`; the root attributes are
  dropped (the `.icon` class supplies stroke). So all visual styling must come from geometry +
  `fill="currentColor" stroke="none"` on pixel parts.

## 3. Animated icons — `src/animated/<name>.svg` + `src/animated/<name>.css`

Animated icons are **inline SVG** (CSS cannot reach into `<use>` shadow trees reliably). The runtime
(`dist/slate-icons.js`) holds their markup and inserts it.

### 3.1 SVG file

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" data-trigger="loop" data-desc="…" data-tags="…" data-states="" data-replaces="" data-use="Where Slate should use it">
  <path class="si-p1" d="…" pathLength="1"/>
  …
</svg>
```

- `data-trigger` — exactly one of:
  - `loop`  — runs continuously while in the DOM (status, progress). Pausable with class `si-paused` on the svg.
  - `hover` — plays when the icon's interactive host is hovered or keyboard-focused. Rest pose must be
    pixel-identical to the static icon of the same name when one exists (copy its geometry).
  - `state` — two (or more) states set by `data-state="…"` on the svg; transitions between them
    (e.g. `mic` ⇄ `muted`). List them in `data-states="off on"` (first = default when no attribute).
  - `once`  — one-shot played when class `si-play` is added to the svg (runtime `SlateIcons.play(el)`
    restarts it). Used for feedback: copied, saved, deleted, sent.
- `data-replaces` — optional static icon name this can stand in for (e.g. `copy`), else empty.
- `data-use` — one line: the exact Slate UI spot (e.g. "composer Send button while streaming").
- Part classes: `si-<part>` short names (`si-lid`, `si-bar1`, `si-dot3`). The build automatically adds
  `class="icon si si-anim si-<name>"` and `aria-hidden="true"` to the root, so do not put a class on the root.
- For stroke drawing use `pathLength="1"` and dash 0…1.

### 3.2 CSS file

Every selector **must** start with the icon's scope `.si-<name>` (or the hover/host prefix below that ends
in `.si-<name>`). Keyframe names **must** start with `si-<name>-`. No `!important`. No global selectors.

Canonical selectors (copy these):

```css
/* hover */
:is(a, button, summary, label, [role="button"], [role="menuitem"], [role="tab"], [role="option"], .si-host):is(:hover, :focus-visible) .si-NAME .si-part,
.si-NAME.si-hover .si-part { animation: si-NAME-wiggle 420ms var(--si-ease-out) both; }

/* state */
.si-NAME .si-slash { transition: stroke-dashoffset var(--si-dur-2) var(--si-ease-out); }
.si-NAME[data-state="on"] .si-slash { stroke-dashoffset: 0; }

/* once */
.si-NAME.si-play .si-check { animation: si-NAME-draw 360ms var(--si-ease-out) both; }

/* loop */
.si-NAME .si-dot { animation: si-NAME-pulse 1.2s var(--si-ease-io) infinite; }
.si-NAME .si-dot:nth-of-type(2) { animation-delay: -0.8s; }   /* prefer negative delays: no idle start */
```

Motion tokens available (defined in `dist/slate-icons.css`, fall back to Slate's own vars):
`--si-ease-out` (out-quart) · `--si-ease-snap` (out-expo) · `--si-ease-io` (`cubic-bezier(.65,0,.35,1)`) ·
`--si-ease-spring` (`cubic-bezier(.34,1.56,.64,1)`, toggles/pops only) · `--si-dur-1` 120ms · `--si-dur-2`
200ms · `--si-dur-3` 320ms · `--si-dur-4` 480ms.

Transforms on parts: dist CSS sets `.si * { transform-box: fill-box; transform-origin: center; }`.
Override per part when you need a pivot, e.g. `transform-box: view-box; transform-origin: 12px 4px;`.

### 3.3 Motion rules (Slate's calm language)

1. **Rest pose = the correct static icon.** The un-animated styles must render the right icon. Every
   animation must END on the rest pose. Never rely on `animation-fill-mode: forwards` to reach the final
   look (Slate's own reduced-motion CSS forces `animation-duration: .001ms; iteration-count: 1`, so the
   icon will show its base styles). `both`/`backwards` are fine if 100% == rest.
2. Animate only `transform`, `opacity`, `stroke-dashoffset`/`stroke-dasharray`, and (state icons only)
   `stroke-dashoffset`-based draw/erase or masks. No `d:` CSS property (WebKit/Tauri-macOS lacks it),
   no SMIL, no JS-driven frames.
3. Readable at 13px: big, simple part motions, 1–3 moving parts. No jitter. No more than ~2 loops per icon.
4. Durations: hover 240–520ms (plays once per hover), state 160–320ms, once 300–700ms, loops 0.9–2.4s.
   Easing: out-quart for most, out-expo for snaps, io for loops, spring only for a pop/toggle.
5. Round caps leave a dot on a 0-length dash. To hide a drawn stroke fully, use `stroke-dasharray: 1 1.01`
   + `stroke-dashoffset: 1.01` (or pair with `opacity: 0`).
6. Loops that indicate waiting (spinner, thinking) must look like *Slate*: prefer the dot-matrix /
   pixel language (2×2 squares on a grid lighting in sequence) over generic rings.

### 3.4 Reduced motion (required in every animated CSS file)

Each CSS file ends with a block covering BOTH the OS setting and Slate's in-app setting:

```css
@media (prefers-reduced-motion: reduce) {
  .si-NAME .si-part { animation: none; transition: none; }
}
html[data-reduce-motion="on"] .si-NAME .si-part { animation: none; transition: none; }
```

Under reduced motion a loop must still communicate its state with a **static** pose (e.g. spinner shows
a fixed pattern of lit and dim dots; "live" shows a solid dot) — never an empty or half-drawn icon. State
icons switch instantly (or an opacity fade ≤120ms).

## 4. Pixel glyphs — `src/pixel/<name>.svg` + `.css` (empty-state / brand-moment icons)

Dot-matrix icons drawn like the `slate.` wordmark: a grid of square cells. Rules:
- `viewBox="0 0 N N"` where N is the grid size (12 or 16). One cell = 1 unit. Cells are
  `<rect x y width="1" height="1">` with a 0.035 bleed allowed (x-0.035, size 1.07) like the wordmark.
- Root as in 3.1 but `fill="currentColor" stroke="none"` and `data-grid="16"`; `data-trigger` loop/once/hover.
- Animate individual cells (opacity / scale 0.4→1). Dim cells use `opacity: .18` (class `si-off`).
- Rendered at 32–64px (empty states, onboarding, voice idle).

## 5. Runtime + dist (built by `tools/build.mjs`, do not hand-edit dist)

- `dist/slate-icons.svg` — sprite `<svg class="sprite">` with every static icon as `<symbol id="i-*">`.
  Drop-in for the inline sprite in `slate_workspace.html`.
- `dist/slate-icons.css` — base `.icon` rules + tokens + all animated/pixel CSS.
- `dist/slate-icons.js` — `window.SlateIcons` (UMD-ish IIFE, no deps):
  `html(name, cls?)` → inline animated markup if `name` is animated, else `<svg class><use href="#i-name"/></svg>`;
  `el(name, cls?)`; `hydrate(root?)` replaces `<svg data-si="name">` / `<i data-si="name">` placeholders;
  `play(el)`; `setState(el, state)`; `toggle(el)`; `pause(el, bool)`; `has(name)`; `names()`; `meta(name)`.
- `dist/slate-icons.d.ts` — TypeScript types (icon name unions).
- `dist/manifest.json` — every icon with kind/trigger/desc/tags/states/use.

- `dist/slate-icons.sprite.js` — injects the sprite at runtime (for file:// pages such as the preview).

Commands (run from `icons/`). Several builders work at once, so **build into your own folder** and use
`--lenient` (icons with lint errors are skipped and listed, so another builder's broken file never blocks
you; fix every error that names YOUR files):
- `node tools/build.mjs --lenient --out /tmp/si-<you>` — build + lint into a private dist.
- `node tools/build.mjs` (strict, writes `dist/`) — only the lead runs this.
- `node tools/sheet.mjs --dist /tmp/si-<you> --out shots/<you>/<file>.png [--names a,b,c] [--kind static|animated|pixel] [--frames 5] [--reduced]`
  — renders a contact sheet in headless Chrome (dark + light, 48/24/16/13px). For animated icons it renders
  `--frames` evenly spaced frames of each animation/state. **Look at your sheets** (Read the PNG) and fix
  what looks off.

## 6. Ownership

Each builder owns only the file names assigned to it (see `OWNERS.md`). Do not create or edit files
outside your list. If you need an icon outside your list, note it in your final report instead.
