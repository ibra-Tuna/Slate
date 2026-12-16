# Slate — agent notes

Desktop app: React 19 + Radix + Vite + Tauri. UI is token-driven; components use CSS modules (`*.module.css`) and read design tokens only.

## Commands

| Task | Command |
|---|---|
| dev server | `npm run dev` |
| dev with mocks | `npm run dev:mock` |
| typecheck | `npm run typecheck` |
| unit tests | `npm run test` |
| e2e | `npm run test:e2e` |
| token lint (run after any CSS/colour change) | `npm run check:tokens` |
| production build | `npm run build` |
| desktop dev | `npm run tauri:dev` |

## UI rules

- Read `src/design/tokens.css`, `themes.css`, `density.css`, `motion.css` before touching UI.
- Load the `slate-design` skill (`.opencode/skills/slate-design`) for spacing, monochrome colour, motion and the anti-slop pass.
- No raw colours outside `themes.css`; no `!important` outside `motion.css`; `z-index` only `var(--z-*)`; `font-size` only `var(--fs-*)`.
- Panel widths use `clamp()` with the drawer/inspector tokens — never fixed pixels.
- Neutral themes (`dark`, `oled`, `light`) keep OKLCH chroma < 0.01 on every non-status token.

## UI / design

Visual decisions are governed by `DESIGN.md`. Read `DESIGN.md` before any UI change. Do not duplicate visual tokens in AGENTS.md. Engineering/architecture rules stay in AGENTS.md; where a visual rule and an engineering gate disagree (for example the custom icon set vs `check:icons`), raise it before changing either.
