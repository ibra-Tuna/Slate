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
- 4 themes: light, dark, Nord, Sand via existing CSS variables.
- 52 Tauri IPC commands; backend in src-tauri is locked (tag backend-locked).
- If Tailwind/shadcn is already present, use it; if not, DO NOT migrate.
  Use Radix primitives + CSS Modules + existing theme tokens.
- Do not introduce Tailwind, shadcn, assistant-ui, CopilotKit, Vercel AI
  Elements, or Deep Chat without explicit approval.

## Color
- Base: existing neutral scale from theme variables. Do not invent new grays.
- Accent: ONE accent color across the product. Confirm existing token; never add a second.
- Destructive: one red, only for destructive actions/errors.
- Semantic success/warning/info: sparingly, not decoratively.
- All components must work in light, dark, Nord, Sand.
- Forbidden: purple/blue gradients, glassmorphism blur everywhere, neon,
  colored shadows, gradient hero clichés.

## Typography
- UI: Inter. Code/paths/technical: JetBrains Mono.
- Scale: 12 / 13 / 14 / 16 / 20 / 24 px. No other sizes.
- Weights: 400 body, 500 labels/UI, 600 headings, 700 only major section titles.
- Hierarchy: size + weight + text opacity. Never color alone.
- Secondary text: existing muted-foreground token.
- Line height: 1.5 body, 1.2 headings. Chat prose max-width 70ch.

## Spacing
- Scale: 4 / 8 / 12 / 16 / 24 / 32 / 48 / 64 px (4px base, 8px grid).
- Never 10, 20, 40 px. Tight 4–8 related items; loose 16–32 sections.
- Card padding 16 or 24; inputs/buttons 8–12 vertical, 12–16 horizontal.

## Radii
- Inner < outer always.
- Cards/panels: rounded-lg (8px). Inputs/buttons/chips: rounded-md (6px).
- Composer: rounded-xl (12px). Avatars/status dots: rounded-full.
- No rounded-2xl+ unless full-screen overlay.

## Elevation & borders
- Default: 1px solid border token.
- Floating UI (popover, dialog, sheet, command palette, composer): 1px border
  + one soft shadow token (pick one, use everywhere).
- No shadow on in-flow cards. No colored shadows. No heavy borders.
- Separate sections with spacing or border, never shadow.

## Motion
- Durations: 150ms hover/press, 200ms open, 250ms close.
- Easing: ease-out open, ease-in close.
- Anchor motion to trigger origin (popover scales from click; sheet from edge).
- Respect prefers-reduced-motion.
- ONE standout effect per screen maximum. If everything animates, nothing does.
- Never animate width/height/top/left. Only opacity/transform/color.

## Component library policy
- Foundation: existing Radix UI primitives + existing CSS Modules/tokens.
- Specialists (install if missing, named explicitly in prompts):
  - sonner — toasts
  - cmdk — command palette
  - vaul — drawers/sheets
  - lucide-react — icons (only icon library)
  - @number-flow/react — animated numbers (only if a screen shows counters)
- AI-native patterns (existing; do not regress):
  - Streaming text states: thinking / streaming / done / error
  - Tool-call rows and agent status states
  - Human-in-the-loop approval cards
  - Diff views / file previews
  - Terminal output panels
- Borrow Beautiful UI patterns for approval cards/diff/agent states, but
  implement with existing components. Do not adopt assistant-ui/CopilotKit/
  Vercel AI Elements/Deep Chat wholesale without explicit approval.
- Do not hand-roll what sonner/cmdk/vaul/Radix already cover.
- Existing editor/diff code (Lezer/CodeMirror — verify) is preserved unless
  the audit proves it is broken.

## Per-screen rules
1. ONE focal point — name it. Chat: composer. Approval: Approve action.
   Settings: primary toggle/save. Everything else visually demoted.
2. Realistic content — no Lorem/Example/Placeholder. Use real Slate prompts,
   tool outputs, file paths, timestamps. Empty state = one line + one action.
3. Alignment — icons aligned to text baseline; numbers right-aligned in
   tables; labels above inputs.
4. Density — chat airy; settings/diffs/logs dense. Match domain.
5. Icons — lucide only; 16px inline, 20px nav; one stroke width.

## AI slop — AVOID
- Purple-to-blue gradient hero; glassmorphism everywhere; emoji as UI icons.
- "Powered by AI ✨"; giant 60px hero headings; 5 shadows per card.
- Animations on every element; Lorem ipsum placeholders; 5 font sizes per card.
- Every button same size (no hierarchy); rounded-3xl everywhere; centered everything.
- Duplicate primary CTAs; off-grid spacing (10/20/40px).

## Verification checklist (report PASS/FAIL per screen)
- [ ] One focal point named.
- [ ] Spacing on 8px grid; no 10/20/40px.
- [ ] Hierarchy via weight/opacity, not color alone.
- [ ] Realistic content, no placeholders.
- [ ] Inner radius < outer radius.
- [ ] Shadows only on floating UI.
- [ ] Motion anchored to trigger; ≤1 standout effect.
- [ ] Works in light/dark/Nord/Sand.
- [ ] Uses named libraries; no hand-rolled covered components.
