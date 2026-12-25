# Verification checklist

## Automated

```bash
npm run check:tokens     # the five token rules + contrast + OKLCH neutrality
npm run typecheck
npm run test
```

`check:tokens` enforces:

1. no raw colours outside `themes.css`; no `!important` outside `motion.css`; `z-index` only `var(--z-*)`; `font-size` only `var(--fs-*)`
2. every `var(--x)` without a fallback has a definition
3. WCAG contrast per theme (text tiers, status glyphs, inverse text, focus ring)
4. neutral themes (`dark`, `light`, `oled`): every colour token has OKLCH chroma < 0.01 except `--status-*`
5. no inline style colours in `.tsx`

## Manual (do all four)

1. **Themes** — dark, oled, light, plus one tinted (e.g. nord). No theme-specific CSS, no washed-out borders.
2. **Breakpoints** — 1180 (gutter 16) and 1060 (panels become overlays). Center column never below `--center-min` 420.
3. **Motion** — with reduced motion on: fades only, no translate/scale/blur, no theme-switch sweep. Check `data-anim` nodes.
4. **Keyboard** — tab through every interactive element: focus ring visible on each surface step, hit targets ≥ `--hit-min`, no focus traps.

## Diff hygiene

- [ ] no new colour literals
- [ ] no new `z-index` numbers
- [ ] no new spacing numbers outside the ladder
- [ ] no `!important` outside `motion.css`
- [ ] no new shadow stacks
- [ ] no emoji, no gradient accents, no glass panels
- [ ] prose capped at `--read-w`
- [ ] new token (if any) added to `tokens.css` or `themes.css` and documented here
