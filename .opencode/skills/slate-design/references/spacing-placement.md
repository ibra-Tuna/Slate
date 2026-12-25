# Spacing, placement, resizing

All values are tokens from `src/design/tokens.css`. Nothing below is a suggestion to invent new numbers.

## 4px grid

| Token | px | Use |
|---|---|---|
| `--space-0` | 2 | hairlines, icon nudges, badge offset |
| `--space-1` | 4 | icon↔label, chip padding |
| `--space-2` | 8 | control inner padding, row gap within a group |
| `--space-3` | 12 | default control padding-x, list row vertical |
| `--space-4` | 16 | card padding, group gap |
| `--space-5` | 20 | section inner gap |
| `--space-6` | 24 | section padding, panel gutter |
| `--space-8` | 32 | between sections |
| `--space-10` | 40 | page-level blocks |
| `--space-16` | 64 | empty-state / hero vertical |

Rules:
- Pick from this ladder only. Mixed 10/14/18px spacing is the fastest way to look unpolished.
- Inline rhythm (icon + text) is `--space-1`/`--space-2`; stacked rhythm is `--space-2`/`--space-3`; sections are `--space-6`/`--space-8`.
- Density-dependent spacing must use `--row-py`, `--row-px`, `--turn-gap` (set per `data-density` in `density.css`), never hardcoded.

## Density and control heights

| Token | comfortable | compact | spacious |
|---|---|---|---|
| `--row-py` | 6 | 4 | 10 |
| `--row-px` | 10 | 8 | 12 |
| `--turn-gap` | 28 | 20 | 36 |
| `--control-h` | 32 | 28 | 36 |

Fixed sizes: `--control-h-sm` 28, `--icon-btn` 30, `--rail-btn` 36, `--hit-min` 28, `--hit-touch` 40.
Within one control group, one height only. Do not mix `--control-h` and `--hit-touch` in the same row.

## App chrome

| Token | Value | Meaning |
|---|---|---|
| `--title-h` | 44 | titlebar |
| `--head-h` | 56 | chat header + inspector tab strip |
| `--rail-w` | 52 | icon rail |
| `--winctl-w` | 46 | per window-control button |
| `--mac-inset` | 72 | traffic-light inset (macOS) |
| `--splitter-w` | 5 | drag handle between panels |
| `--term-bar-h` | 36 | terminal tab bar |
| `--term-h` / `--term-min` / `--term-max` | 240 / 120 / 480 | resizable terminal |

## Columns and panels

Layout order is fixed: **rail → drawer → center → inspector**. Never two scroll containers side by side in the same column.

| Token | Value | Meaning |
|---|---|---|
| `--drawer-w` | `clamp(272px, 21vw, 320px)` | left drawer |
| `--drawer-min` / `--drawer-max` | 240 / 420 | resize bounds |
| `--insp-w` | `clamp(344px, 26vw, 396px)` | inspector |
| `--insp-min` / `--insp-max` | 300 / 480 | resize bounds |
| `--center-min` | 420 | center column floor |
| `--read-w` | 780 | max prose width (messages, docs) |
| `--settings-w` | 720 | settings content width |
| `--composer-max-input` | 200 | composer textarea growth cap |
| `--composer-h` | 112 | measured at runtime by ResizeObserver |

Resizing rules:
- Resizable panels use `clamp()` + min/max tokens. No fixed widths, no viewport units without a clamp.
- When center would drop below `--center-min`, collapse the drawer/inspector to overlay instead of shrinking content.
- The composer is measured, not guessed: it is runtime-updated, so never hardcode its height.
- Keep prose at `--read-w` even in a wide window; widen the gutters, not the line length.

## Breakpoints

| Width | Behaviour |
|---|---|
| ≤ 1180 | `--gutter` drops 24 → 16 |
| ≤ 1060 | side panels become overlays (`--z-panel-scrim`, `--z-panel-overlay`) |

Add no new breakpoints without updating `tokens.css` and this file.

## Radii by component size

`--r-xs` 6 (chips, badges, inline code) · `--r-sm` 8 (buttons, inputs, rows) · `--r-md` 12 (cards, popovers, menus) · `--r-lg` 16 (dialogs, panels) · `--r-xl` 22 (voice stage) · `--r-pill` (pills, avatars, scrollbar thumb).

Max three radii in one view. Same-size components share a radius.

## Focus and targets

`--focus-w` 2, `--focus-offset` 2, colour `--focus-ring`, keyboard-only (`:focus-visible`), never removed.
