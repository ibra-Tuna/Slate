---
name: Slate Design
description: Slate's design language for UI work — token-only spacing, monochrome themes, motion, layout/resizing, and an anti-generic review pass. Use for any Slate UI change, layout or spacing decision, theme/colour work, animation, or when something "looks AI-generated".
---

# Slate Design

Slate is a token-driven desktop app. Before writing CSS or TSX, read the design layer you are touching.

## Rule zero

Read, in this order, before changing UI:

1. `src/design/tokens.css` — spacing, radii, type, motion, layout, layers
2. `src/design/themes.css` — colour tokens (the only file allowed raw colours)
3. `src/design/density.css` — font-size and density overrides
4. `src/design/motion.css` — the one place motion is turned down
5. `scripts/check-tokens.mjs` — the rules CI enforces

Components read tokens only. If a value is missing, add a token — never a literal.

## Workflow

1. **Place it first.** Pick the column layout from `references/spacing-placement.md` (rail → drawer → center → inspector). Spacing comes from `--space-*`, not from arbitrary numbers.
2. **Colour from the theme.** All colour decisions come from `references/monochrome.md`: surface ladder, border tiers, text tiers, status tokens. No raw hex outside `themes.css`, no inline style colours in `.tsx`.
3. **Animate from tokens.** Use `references/motion.md`: `--dur-*` and `--ease-*` only, mark animated nodes `data-anim`, respect reduced motion.
4. **De-slop it.** Run `references/anti-ai-slop.md` as a check, not a suggestion.
5. **Verify.** `references/checklist.md`: `npm run check:tokens` must pass, plus the manual theme/motion/breakpoint pass.

## Non-negotiables

- 4px grid: every margin/padding/gap is a `--space-*` step (2, 4, 8, 12, 16, 20, 24, 32, 40, 64).
- `z-index` only `var(--z-*)`; font-size only `var(--fs-*)`.
- `!important` only in `motion.css`; raw colours only in `themes.css`.
- Components fork on `[data-tone]`, never on theme names.
- Neutral themes (dark, OLED, light) keep every non-status token at OKLCH chroma < 0.01.
- Hit targets: `--hit-min` 28px for pointer, `--hit-touch` 40px for touch/coarse.

## References

- `references/spacing-placement.md` — grid, rhythm, chrome dimensions, panels, resizing, radii
- `references/monochrome.md` — neutral ramp, elevation, borders, text tiers, status, contrast
- `references/motion.md` — durations, easings, enter/exit, reduced motion
- `references/anti-ai-slop.md` — banned patterns and Slate-native replacements
- `references/checklist.md` — pre-commit verification
