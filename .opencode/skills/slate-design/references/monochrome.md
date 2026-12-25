# Monochrome colour

Colour tokens live in `src/design/themes.css` and nowhere else. Components consume tokens; `scripts/check-tokens.mjs` rejects raw colours outside that file and inline style colours in `.tsx`.

## Neutral themes are the default look

`dark`, `oled`, `light` are the neutral themes. Rule enforced in CI: every colour token in them has OKLCH chroma < 0.01, except `--status-*`.

That means:
- No tinted "almost grey" values. A grey with a hint of blue reads as a design bug in neutral mode.
- Hierarchy comes from **lightness and borders**, not hue.
- OLED is the only theme where surfaces are pure `#000`; elsewhere keep the surface ladder distinguishable.

## Elevation = surface ladder

| Token | Role |
|---|---|
| `--surface-rail` | lowest (icon rail) |
| `--surface-inset` | recessed wells, code blocks, inline panels |
| `--surface-sidebar` | sidebar/drawer |
| `--surface-canvas` | main content |
| `--surface-elevated` | cards, popovers, raised rows |
| `--surface-hover` | pointer hover |
| `--surface-active` | pressed / selected |
| `--bg-page` | window background behind chrome |

Rules:
- One step per interaction: rest → `--surface-*`, hover → `--surface-hover`, active/selected → `--surface-active`. Do not invent intermediate shades.
- Do not use `--surface-elevated` for hover. It is structure, not state.
- `--highlight-inset` and `--highlight-panel` are for soft emphasis inside a surface; `--glow-hover` is the only glow and only on hover.

## Borders do the work

`--border-subtle` (structure, default) · `--border-default` (interactive separation) · `--border-strong` (focus-adjacent emphasis).

- Prefer a 1px border over a shadow for separating panels.
- Shadows are limited to existing tokens: `--shadow-raise`, `--shadow-pop`, `--shadow-modal`, `--shadow-composer`, `--shadow-composer-focus`, `--shadow-ink-pill`. No new shadow stacks.
- Hairline separators use low-alpha ink (`--ink-rgb`, `--muted-rgb`), not grey hex.

## Text tiers

`--text-primary` (content) · `--text-secondary` (labels) · `--text-muted` (metadata) · `--text-faint` (disabled, timestamps) · `--text-inverse` (on `--ink`).

- Exactly one tier per element; don't stack opacity on top of a tier.
- Uppercase section labels use `--ls-label`; mono meta uses `--ls-mono` and `--font-mono`.
- Body copy never goes below `--fs-xs` (floor 10.5px at the smallest font size).

## Accent policy

- One accent per view: `--ink` (and `--ink-rgb` for alpha derivations). No second brand hue.
- `--selection` for text selection, `--scrim` for overlays, `--scrollbar-thumb`/`--scrollbar-thumb-hover` for scrollbars — use the tokens, not dark/light greys.
- No decorative gradients. `--ambient` and `--ambient-voice` exist for the voice stage; nothing else may gradient.

## Status colours

`--status-ok`, `--status-warn`, `--status-danger` (+ `-soft` fills, `--status-on-danger` for text on danger).

- Status colours carry meaning only: success, warning, error. Never decoration, never a section accent.
- Filled states use `-soft` + the matching solid for the glyph/label.
- Diff views use `--diff-add-bg` / `--diff-del-bg`.

## Tinted themes

`nocturne`, `moss`, `dusk`, `espresso`, `nord`, `oceanic`, `sand`, `mist`, `lavender` derive their character from the same token names.

- Components fork on `[data-tone="dark"|"light"]`, never on theme id.
- A component must look correct in all 12 themes with zero theme-specific CSS.

## Contrast

`check-tokens` rule 3 verifies WCAG per theme for text tiers, status glyphs, inverse text and the focus ring.

Minimum ratios (WCAG 2.2):

| Target | AA | AAA |
|---|---|---|
| normal text | 4.5:1 | 7:1 |
| large text (≥18pt, or ≥14pt bold ≈ 24px/18.5px CSS) | 3:1 | 4.5:1 |
| non-text / focus indicator vs adjacent colours (SC 1.4.11) | 3:1 | — |
| focus appearance (SC 2.4.13) | visible (SC 2.4.7) | 2 CSS px perimeter + 3:1 focused-vs-unfocused |

- Never change a colour token without running `npm run check:tokens`.
- Disabled text is exempt from AA but must still be legible: use `--text-faint`, not a hand-picked grey.
- Focus ring must stay visible on every surface step, including `--surface-active`.
