# DESIGN.md — Slate Visual System

Source of truth for all visual and interaction decisions in Slate.
If any prompt, component, or comment conflicts with this file, this file wins.
Engineering/architecture rules live in AGENTS.md — do not duplicate them here.

## Identity
Slate is a local-first AI agent workspace for developers. Desktop app
(Tauri v2). Tone: quiet, precise, keyboard-first. Not flashy, not "AI slop."
Respect the developer's attention. Never shout.

## Stack reality (verify in audit; do not assume)
- React 19 + Vite 8 + TypeScript + Zustand + Radix UI + CSS Modules.
- 12 themes via CSS variables (dark, oled, nocturne, moss, dusk, espresso,
  nord, oceanic, light, sand, mist, lavender). Never hardcode colors — use
  `var(--*)` tokens. New UI renders correctly in all 12 automatically by
  using tokens. Do not hardcode a 4-theme list.
- 52 Tauri IPC commands; backend in src-tauri is locked (tag backend-locked).
- If Tailwind/shadcn is already present, use it; if not, DO NOT migrate.
  Use Radix primitives + CSS Modules + existing theme tokens.
- Do not introduce Tailwind, shadcn, assistant-ui, CopilotKit, Vercel AI
  Elements, or Deep Chat without explicit approval.
- Icons: **custom icon system (254 icons, 137 static + 117 animated)**. One
  stroke width, 16px inline (up to 18px in chrome controls) / 18px rail nav. Do not
  migrate to lucide. The icon pipeline (`scripts/build-icons.mjs`,
  `src/design/icons/`) + `check:icons` gate is authoritative.
- Chrome controls: icon buttons have a hit area of at least 32px; rail
  buttons are 40px with 20px icons.

## Bundle budget
Entry JS <= 240 KB gzip (`npm run check:size`). No new runtime imports into the
entry chunk. Overlays (CommandPalette with cmdk, ConfirmDialog, ShortcutsSheet,
ImageViewer, Toaster) load lazily via dynamic import and are prefetched during boot;
`@number-flow/react` loads lazily through `Odometer` when a screen renders counters.
`sonner`, `vaul`, `lucide-react`, and `@lezer/markdown` are not installed; do not add
them back to the entry chunk.

## Color
- Base: existing neutral scale from theme variables. Do not invent new grays.
- Accent: ONE accent color across the product. Confirm existing token; never add a second.
- Destructive: one red, only for destructive actions/errors.
- Semantic success/warning/info: sparingly, not decoratively.
- All components must work in all 12 themes; use the existing theme tokens.
- Forbidden: purple/blue gradients, glassmorphism blur everywhere, neon,
  colored shadows, gradient hero clichés.

## Typography
- One universal font: Inter Variable / Inter / system sans for UI, code, paths and metrics.
  No monospace split; differentiate with size, weight and spacing.
- Scale at the default 14px setting: 12 / 12.5 / 13 / 14 / 14.5 / 15 / 16 / 18 / 20 / 24 / 32 px
  (`--fs-micro/meta/sm/label/md/body/body-lg/title/lg/h2/xl/2xl/h1/display`). Every tier
  derives from `--fs-body`, which the Font size setting rewrites (13 / 14 / 15 / 16), and
  clamps at a 12px floor at the smallest size. No other sizes.
- Weights: 400 body, 500 labels/UI, 600 headings, 700 only major section titles.
- Hierarchy: size + weight + text opacity. Never color alone.
- Secondary text: existing muted-foreground token.
- Line height: 1.55 body, 1.2 headings, 1.6 code. Chat prose max-width 70ch.
- Numerals: numeric data surfaces (odometer/NumberFlow, telemetry stats and
  percentages, runtime/model sizes and progress, diff stats, timers, history/thread timestamps)
  use `font-variant-numeric: tabular-nums` so ticking values never shift layout.
- Wrapping: `text-wrap: balance` on empty-state, dialog, section and page headings;
  `text-wrap: pretty` on markdown prose and descriptive copy. Dense single-line labels
  (tabs, chips, metadata, truncated paths) stay single-line.

## Spacing
- Strict 4px base / 8px grid. Scale: 4 / 8 / 12 / 16 / 20 / 24 / 32 / 48 / 64 px
  (`--space-1/2/3/4/5/6/8/12/16`). No 2 / 6 / 10px micro steps; the legacy
  `--space-0-5/1-5/2-5` names resolve to 4 / 8 / 12px so older CSS stays on grid.
- Semantic tokens: `--card-pad` 16px inside cards, `--panel-gap` 24px between
  major panels, `--panel-gap-lg` 32px for loose page sections, `--control-gap`
  8px between tightly coupled controls, `--formula-pad-y` 24px for rendered
  blocks/code. Tight 4–8 related items; loose 16–32 sections.
- Card padding 16 or 24; inputs/buttons 8–12 vertical, 12–16 horizontal.
- Spacing is derived: `--space-N = calc(var(--u) * N * var(--density))`.
  Change `--u` to scale globally. Change `data-density` attribute on `<html>`
  to switch modes (compact 0.75, normal 1, spacious 1.25). Never hardcode a
  spacing value outside this system. (The app's default density attribute is
  `comfortable`, equivalent to normal 1.)

## Radii
- Inner < outer always; for concentric pairs, outer radius = inner radius + padding
  (for example outer `--radius-2` 8px, padding `--size-1` 4px, inner `--radius-1` 4px).
- Cards/settings cards/composer/dialogs: 10px (`--radius-card`); nested cards/inset panels: 8px
  (`--radius-2`); docked shell panels flush (0) with hairlines; inputs/buttons/chips: rounded-md
  (4px on the local `--radius-1` scale); keycaps/badges: 4px (`--radius-xs`).
- Pills: avatars/status dots/segmented tracks. Full pills use their real radius `R = height / 2`
  (never 9999px in math) and an optical edge strip `strip = (1 − π/4) × R ≈ 0.2146R`: text/label
  gains the curved-end strip, while icons sit concentric with the round end (edge room equals
  their vertical room). Each part names its own `--edge`; first/last child rules apply it, so
  icon-start, icon-end, icon-only and no-icon pills all stay balanced. Segmented tracks pair
  outer radius = option radius + padding + border.
- No rounded-2xl+ unless full-screen overlay.

## Elevation & borders
- Default: 1px solid border token (Penpot hairline scale: subtle 6%, default 10%, strong 18%).
- Docked shell is flush edge-to-edge: no gaps, no shadows, 1px hairline separators between rail,
  drawer, center, inspector and terminal. Surfaces carry hierarchy through Penpot's five-step
  tonal ramp (rail #09090B, sidebar #0E0E11, canvas #121215, elevated #18181B, inset #0C0C0E in
  dark; light inverts to #F4F4F5 / #FAFAFA / #FFFFFF / #FFFFFF / #F4F4F5 with borders only).
- Floating UI (popover, dialog, sheet, command palette, composer, overlay drawer): 1px border
  + one of the two shadow tokens: `--shadow-default` (popovers, menus, toasts,
  small raised surfaces) or `--shadow-floating` (dialogs, sheets, overlay drawer, composer).
  Both tokens are 3–4 faint stacked layers (contact + ambient + cast) for a real-lighting read;
  legacy names (`--shadow-pop`, `--shadow-modal`, `--shadow-composer`, …) are aliases onto
  these two.
- Borders: keep structural hairlines (6% subtle / 10% default / 18% strong). Where a border
  sits on a filled hover/active state and reads pasted-on, drop it to `border-color: transparent`
  (or blend with `color-mix`) while keeping the reserved border box so layout never shifts.
- Press feedback: primary/danger buttons, composer Send and active toggles add the existing
  `--highlight-inset` top highlight on press (visual state only; reduced motion unaffected).
- No shadow on in-flow cards. No colored shadows. No heavy borders.
- Separate sections with spacing or border, never shadow.
- One accent per view: white/ink is the only accent (primary buttons, active tab indicator,
  active rail bar, approval 2px bar); error red is reserved for hard failures/destructive/offline.

## Motion
- Durations: `--dur-1` 120ms hover/press, `--dur-2` 200ms state/settle, `--dur-3` 320ms
  deliberate reveals, `--dur-4` 480ms only for the theme wipe and authored icon draws;
  menus 160ms in / 100ms out, tooltips 120ms in / 80ms out, dialogs 200ms in / 140ms out.
  Shared Motion transitions are 160ms easeOut (0ms reduced).
- Easing: use Open Props easing tokens (`--ease-out-3`, `--ease-snap`, `--ease-spring-2` etc.);
  ease-out open, ease-in close. Never use `linear` for visible motion (reserved for
  visibility-delay/reduced-motion bookkeeping).
- Anchor motion to trigger origin: Radix `--radix-*-content-transform-origin` for Menu,
  Popover, ContextMenu and Tooltip; placement-derived origin for TriggerMenu; centered origin
  for dialogs/palette (`Dialog.module.css`). Only transform/opacity animate.
- Scroll edge fades: token-based `mask-image` gradients (alpha from `--ink`, stops from
  `--size-*`) on chat transcript, Threads/History drawer lists, CommandPalette list,
  preview body and code/tool-result scroll areas. Windowed FileTree is intentionally not
  masked (perf gate); the outer preview pane carries the fade instead.
- Stage the focus: modal dialogs/palette rely on the native `<dialog>` backdrop scrim; while an
  approval is pending, other transcript turns dim to 0.78 opacity (contrast-safe, no
  pointer/keyboard blocking) and the turn owning the approval card stays full contrast.
- Reveal with masks: `.mask-reveal` (token-timed bottom-to-top mask) is used on viewer/preview
  images and the inspector context ring; never on streaming text and not on the SlateMotionMark
  hero. Reduced motion jumps to the final state.
- Rubber-band overscroll: splitter drags and image pan show capped elastic overshoot past
  bounds while dragging (splitter resistance 0.25, cap 14px; image pan 0.35, cap 24px), then
  spring back on release. Committed values, aria values and onChange/onCommit stay hard-clamped;
  reduced motion disables overshoot entirely.
- Respect prefers-reduced-motion and `html[data-motion="reduce"]`; `html[data-motion="full"]`
  overrides the OS media query.
- ONE standout effect per screen maximum. If everything animates, nothing does.
- Never animate width/height/top/left. Only opacity/transform/color.
- Panel layout transitions (sidebar/inspector/terminal collapse) may animate width/height —
  documented functional exception. Respect prefers-reduced-motion.
- Skeleton loading is not used: launch loads local models, capabilities and panel data before the boot gate clears, and mounted views render real content or empty states without placeholder shimmer.
- Boot is a hard startup gate: one static title bar + one overlay + one canvas; progress comes from real readiness steps and maps to the six letters of Slate (0 to 6), with no fixed timer and no replay. Reduced motion keeps the same readiness gate and skips the fade.

### Motion frequency & interaction laws
- **Frequency of use:** expressive motion is reserved for rare or significant moments — boot,
  empty-state hero, approvals, destructive hold-to-confirm, success morphs and theme wipe.
  High-frequency controls (hover, press, tab switch, row highlight, chips, menus) get ≤120ms or
  instant feedback (`--dur-1`, menus 160ms); no looping decoration on controls.
- **Fitts's law:** keep hit targets generous and stable — icon buttons ≥32px hit area, rail
  buttons 40px, 5px splitter tracks with a wider invisible hit area, full-row click targets and
  a single anchored primary action. Never shrink a target to make room for motion.
- **Hick's law:** do not add choices. Command palette and menus stay lean; one primary action per
  screen; destructive confirmations keep the explicit Cancel/verb or hold-to-confirm pair.
- **Doherty threshold:** interactive feedback stays well under 400ms. Every interactive token is
  ≤320ms; 480ms is limited to the deliberate theme wipe and authored icon draws; the 650ms
  hold-to-confirm is user-controlled (drain-back on release); the 3.1s monogram hero is
  non-blocking and skips under reduced motion. State updates are optimistic/instant for local
  actions, with motion only acknowledging the change.

## Component library policy
- Foundation: existing Radix UI primitives + existing CSS Modules/tokens.
- Specialists:
  - cmdk — command palette (lazy-loaded with the overlay)
  - @number-flow/react — animated numbers (installed; lazy-loaded through `Odometer` when a screen shows counters)
- Icons: custom icon system (254 icons, 137 static + 117 animated). One stroke
  width, 16px inline (up to 18px in chrome controls) / 18px rail nav. Do not migrate
  to lucide. The icon pipeline (`scripts/build-icons.mjs`, `src/design/icons/`)
  + `check:icons` gate is authoritative. Icon buttons have a hit area of at
  least 32px; rail buttons are 40px with 18px icons.
- AI-native patterns (existing; do not regress):
  - Streaming text states: thinking / streaming / done / error
  - Tool-call rows and agent status states
  - Human-in-the-loop approval cards
  - Diff views / file previews
  - Terminal output panels
- Borrow Beautiful UI patterns for approval cards/diff/agent states, but
  implement with existing components. Do not adopt assistant-ui/CopilotKit/
  Vercel AI Elements/Deep Chat wholesale without explicit approval.
- Do not hand-roll what cmdk/Radix already cover — except the
  known exceptions below, which stay until a screen's visual rating demands a
  lazy-loaded replacement.
- Existing editor/diff code (Lezer highlighting, no CodeMirror) is preserved unless
  the audit proves it is broken.

## Known exceptions (out of scope for visual replacement unless a screen's rating demands it)
- Custom icon system (keep; `check:icons` is authoritative).
- 12 themes (keep; use tokens, never hardcode colors).
- Hand-rolled Toaster, LeftDrawer, RightDrawer (CommandPalette uses cmdk; sliding indicators use Motion `layoutId`; CommandPalette, ConfirmDialog, ShortcutsSheet, ImageViewer and Toaster are lazy-loaded and prefetched during boot).
- Native `<dialog>` primitive (not Radix dialog) — see `src/primitives/Dialog.tsx`.
- Custom diff / CodeView / terminal engine (Lezer highlighting, `VtScreen`).

## Per-screen rules
1. ONE focal point — name it. Chat: composer. Approval: Approve action.
   Settings: primary toggle/save. Everything else visually demoted.
2. Realistic content — no Lorem/Example/Placeholder. Use real Slate prompts,
   tool outputs, file paths, timestamps. Empty state = one line + one action.
3. Alignment — icons aligned to text baseline; numbers right-aligned in
   tables; labels above inputs.
4. Density — chat airy; settings/diffs/logs dense. Match domain.
5. Icons — custom icon system only (`Icon` / `AnimatedIcon`, one stroke width);
   16px inline (18px in chrome controls), 18px rail nav; icon buttons ≥32px hit area,
   rail buttons 40px. Do not add a second icon library.

## AI slop — AVOID
- Purple-to-blue gradient hero; glassmorphism everywhere; emoji as UI icons.
- "Powered by AI ✨"; giant 60px hero headings; 5 shadows per card.
- Animations on every element; Lorem ipsum placeholders; 5 font sizes per card.
- Every button same size (no hierarchy); rounded-3xl everywhere; centered everything.
- Duplicate primary CTAs; off-grid spacing (10/20/40px).

## Verification checklist (report PASS/FAIL per screen)
- [ ] One focal point named.
- [ ] Spacing on 4px base / 8px grid; no 2/6/10px micro steps or arbitrary pixel values.
- [ ] Hierarchy via weight/opacity, not color alone.
- [ ] Realistic content, no placeholders.
- [ ] Inner radius < outer radius.
- [ ] Shadows only on floating UI.
- [ ] Motion anchored to trigger; ≤1 standout effect.
- [ ] Works in all 12 themes (tokens only, no hardcoded colors).
- [ ] Uses named libraries; no hand-rolled covered components.
