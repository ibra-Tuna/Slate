# Motion

Motion is centralised. `src/design/motion.css` is the only file allowed `!important`, and it is the only place motion is turned down.

## Durations

| Token | ms | Use |
|---|---|---|
| `--dur-1` | 120 | hover, press, micro-feedback |
| `--dur-2` | 200 | default state change, expand/collapse |
| `--dur-3` | 320 | panel slide, layout shift |
| `--dur-4` | 480 | large surface / stage transitions |
| `--dur-menu-in` / `--dur-menu-out` | 160 / 100 | menus, popovers |
| `--dur-tip-in` / `--dur-tip-out` | 120 / 80 | tooltips |
| `--dur-dialog-in` / `--dur-dialog-out` | 200 / 140 | dialogs |
| `--tip-delay` | 600 | tooltip open delay |

Rules:
- Anything above `--dur-4` is wrong; anything below `--dur-1` reads as no animation.
- Exits are faster than entrances (see the paired tokens).
- Never transition `width`/`height` on rows; animate transform/opacity instead.

## Easings

| Token | Character | Use |
|---|---|---|
| `--ease-out` | out-quart | default |
| `--ease-snap` | out-expo | menus, modals, voice stage |
| `--ease-in` | exits | leave transitions |
| `--ease-io` | symmetric | loops, indeterminate progress |
| `--ease-spring` | overshoot | toggles and knobs only |

`--ease-spring` on anything that is not a switch/knob/thumb is the classic AI-slop tell. Do not use it for panels.

## Global rules already in motion.css

- `html.preload *` — no transition before the first frame after mount.
- `html.theme-switching *` — one frame with transitions off, so theme changes don't sweep.
- `html[data-motion="reduce"]` and `prefers-reduced-motion: reduce` — durations clamp to `min(--dur-1, 120ms)`, iteration count 1, `scroll-behavior: auto`, and **fades only**: `[data-anim]` loses transform and filter.

Consequences for new code:
- Mark any animated node with `data-anim` so reduce mode can strip its transform/filter.
- Never animate colour on theme switch.
- Do not add infinite decorative animation. Repeated motion is only for spinners, streaming indicators, and live status.

## Patterns

- Enter: `opacity 0→1` + `translateY(4px)→0`, `--ease-out`, `--dur-2`.
- Exit: `opacity 1→0`, `--ease-in`, `--dur-1` (menus: `--dur-menu-out`).
- Stagger: 20–30ms per item, max 6 items; beyond that animate the group.
- Skeleton → content: crossfade at `--dur-2`, no layout jump (reserve exact height).
- Collapse/expand: animate the container's transform or clip, not its padding.
- Hover feedback: `--dur-1` + `--ease-out`, one property change (surface or border), not three.

## Layering

`z-index` only from `--z-*`: base, raised, sticky, panel-scrim, panel-overlay, settings, voice-stage, titlebar, popover, dialog-scrim, dialog, menu, toast, tooltip, boot.

Stack order is the token order. A new layer means a new token plus a check in `check-tokens`.
