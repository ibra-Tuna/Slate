# DECISIONS.md — Bold Penpot Overhaul

> **Motion-pass update (2026-12-20).** Phases 1–5 adopted `motion/react` (`LazyMotion` + a lazy
> feature chunk, `m.*`), Open Props spacing/easing tokens, the authored monogram hero
> (`SlateMotionMark`), pill optical math and the 12-theme pass. The rail width settled at 44px to
> square with the 44px title bar (superseding the 48px Penpot intent below). Current
> implementation rules live in `AGENTS.md` and `DESIGN.md`; Phase 4 skips/adaptations are in the
> table below and final metrics in `docs/PERF.md`.

## Session premise

- **User verdict:** the UI is "ass". Fourteen previous passes preserved, matched tokens, and avoided
  risk; the result is safe, flat, and generic. This session bans preserve-mode and treats the
  previous visual decisions as hypotheses to challenge.
- **Approach:** Penpot-driven design thinking first (Phases 1–4), implementation second (Phase 5).
  Every screen is evaluated against the Penpot source, `DESIGN-REF.md`, the current app, and
  world-class peers (Linear, Warp, Raycast, Cursor, Claude, ChatGPT, Notion AI).
- **Sources:**
  - Penpot project **"Karen Project"** (the Slate design file under its legacy codename; open file
    `7d5e2cb5-c062-80eb-8009-092e4832bfa5`, last modified 2026-12-18, 9 pages, 33 main boards).
  - `DESIGN-REF.md` — custom icon system + motion tokens (authoritative for motion).
  - Current app — `test-results/audit/*-before.png` (18 captured states) + computed-style audit.
  - Industry peers — Linear/Warp/Raycast density and chrome, Claude/ChatGPT transcript rhythm,
    Cursor diff/approval affordances.

## What Penpot gave us

### File / page / frame inventory

| Page | Main boards |
| --- | --- |
| 00 Foundations & Rules | 1A Color & Surface Elevation; 1B Typography · Spacing · Radius; 1C Icons + Engineering Rules |
| 01 Components & States | 2A Buttons & Icon Buttons; 2B Rail & Thread List Items; 2C Form Controls; 2D Stream Cards; 2E Approval, Error & Voice; 2F Prompt Composer |
| 02 App Shell & Resizing | 3A App Shell Blueprint; 3B Minimum-Width Stress Test |
| 03 Chat Workspace Scenes | 4A Default Clean Chat; 4B Power-User Active Workspace; 4C Streaming + Fixed Speaking Overlay; 4D New Thread / Empty State; 4E Runtime Offline / Error State |
| 04 Drawers & Terminal States | 5A Left Drawer Panels; 5B Right Inspector Tabs; 5C Bottom Terminal States |
| 05 Full-Page Settings | 6A General; 6B Models & Runtime; 6C Approvals & Safety; 6D Shortcuts; 6E Design Tokens; 6F General (Light) |
| 06 Modals, Popovers & Edge Cases | 7A Command Palette; 7B Composer Popovers; 7C Destructive Modals & Toasts |
| 07 Light Mode | 8A Light Foundations; 8B Light Components; 8C Light Chat Workspace |
| 08 Shortcut Hints | 9A Shortcut Hints — On; 9B Shortcut Hints — Off |

Penpot also exposes 40 `Karen/Core` tokens (font sizes, sizing, spacing, radii, strokes) and 24
`Karen/Dark` color tokens, 15 components (button/icon-button state components), and one theme
(`Karen Monochrome Dark`). No components/styles exist for light mode tokens — light values live in
the 8A/8B/8C boards and annotations.

### Design intent captured per frame (the "why")

- **1A Color & Surface Elevation** — hierarchy is entirely tonal, never hue. Five surfaces:
  L0 `#09090B` rail/terminal dock, L1 `#0E0E11` drawers/inspector/settings sidebar, L2 `#121215`
  chat/settings canvas, L3 `#18181B` elevated cards/composer/approval/modals, inset `#0C0C0E`
  code/diffs/inputs/terminal body. Borders 6% / 10% / 18% white; text `#FAFAFA` / `#A1A1AA` /
  `#71717A` / `#52525B`. One accent (`#FAFAFA`) used only for the primary button, active tab
  indicator, and approval accent bar. Error `#F87171` only on hard failures/destructive/offline.
- **1B Typography · Spacing · Radius** — a real editorial scale: display 32/600, h1 24/600,
  h2 18/600, body 14.5/400/1.55, body-sm 13/400/1.5, caption 12/500/1.4, micro 10/600/.14em,
  mono-code 13/1.6, mono-data 11/1.4, mono-micro 10/1.2. Inter for chrome, JetBrains Mono for
  every path/count/timestamp/spec. Spacing 4/8/12/16/20/24/32 (Penpot explicitly allows 20);
  radii 4/6/8/10/12/16/pill.
- **1C Icons + Engineering Rules** — rail 48px fixed, drawer 268 default (268–440), center 500px
  strict minimum, inspector 356 default (356–520) collapsed by default, terminal minimized 36px
  / expanded default 180 / max 460, voice pill 12px from chat viewport top at z40, settings is a
  full-page takeover with Esc return, splitters show a 1px 18% white hover line only, resizable
  panels snap to 4px, buttons/tabs never wrap. **Conflict:** Penpot specifies Lucide 1.5px icons
  at 14/16/18; the app's custom 254-icon pipeline is an engineering foundation and `check:icons`
  gate. Decision: keep custom icons, adopt the 14/16/18 size rhythm and 1.5–1.6 stroke feel.
- **2A Buttons** — height 32, radius 6, 12px horizontal padding, 12.5px label, nowrap; primary is
  the only solid fill (white on dark, ink on light); secondary is transparent + border; ghost is
  text-only; destructive is subtle text/danger, not a red slab.
- **2B Rail & Thread Rows** — 32×32 hit tiles inside a 48px rail; active state adds a 2px white
  bar on the rail edge; thread rows 40px tall, two-line (title + mono context/time), never wrap.
- **2C Form Controls** — all controls 32px tall; toggle 36×20; slider 4px track with 12px thumb;
  keycaps 20px tall in JetBrains Mono; segmented control sits in inset track.
- **2D Stream Cards** — user blocks right-aligned on L3 with 10px radius; assistant prose sits
  directly on canvas with no bubble; identity row is a white status dot + name + model + tok/s;
  reasoning and tool rows are 36px collapsed accordions (no dividers inside the stream); stream
  rhythm 12px within a turn, 24px between turns; code blocks are inset cards with path header and
  Copy affordance.
- **2E Approval, Error & Voice** — approval card is the ONLY element with a 2px accent bar (left
  white bar), elevated L3 + 10% border, header icon + `pendingApproval` mono + tool chip +
  step right, inset diff, footer Approve (white primary + kbd) / Deny (secondary + Esc) / Reset.
  Tool error card uses red border + red mono exit code; voice pill is fixed at 12px from chat
  viewport top, never scrolls.
- **2F Prompt Composer** — min-height 64 growing to 200, 14.5px input, 16px padding, 10px radius
  on L3, single runtime chip bottom-right, white Send button; attached files are equal-size dark
  tiles; streaming swaps Send for white Stop.
- **3A/3B Shell** — flush edge-to-edge panels separated by 1px hairlines (no gaps, no shadows, no
  rounded cards in docked mode); 48px rail, 268 drawer, 500 center minimum, 356 inspector; at the
  minimum width the composer labels collapse to icon-only; Approve/Deny never wrap.
- **4A–4E Workspace scenes** — default chat is calm and dense; power-user workspace adds expanded
  thinking steps, tool rows, attachment tiles, inspector diff; streaming has a fixed speaking
  pill and streaming caret; empty state is a centered squircle glyph + headline + 3 real
  suggestion cards + the composer; offline state uses a red hairline banner + inset error card +
  disabled composer.
- **5A Left Drawer** — one drawer, six modes (Threads, History, Files, Models, Skills, Git
  Status), 40px rows, search field inset, Today/Yesterday mono labels, active row 6% white +
  2px accent, empty states reuse row height, no destructive git action in drawer.
- **5B Right Inspector** — 356px, collapsed by default, 44px tab header with 2px white active
  indicator; Changes = file list with +/- counts + inset diff + Approve all / Revert; Live =
  element picker + computed tokens table; Checkpoints = snapshot list with mono timestamps and
  Restore.
- **5C Terminal** — 36px minimized bar with mono `TERMINAL — pwsh · running` + Restart/Expand;
  expanded header adds Clear/Minimize; body is 13px mono on inset with white prompt and muted
  output; tall state adds Filter.
- **6A–6E Settings** — full-page takeover: top bar with `← Back to Workspace [Esc]` and `Settings
  v0.4.1`; dark sidebar 220px with `PREFERENCES` micro label and 5 sections; content canvas with
  grouped cards (header label + description + rows separated by hairlines), white toggles,
  segmented controls, mono inputs; 6E adds a read-only token sheet with Copy tokens.css.
- **7A Command Palette** — 640px floating palette, 48px search row, mono section labels, 36px
  rows with 2px white left bar on the active row, right kbd chips, footer key hints.
- **7B Composer Popovers** — anchored above toolbar, open upward, 420px, L3 + strong border,
  header with count, rows with mono paths + sizes, footer key hints; runtime popover shows
  context meter + model list.
- **7C Modals & Toasts** — 520px elevated dialog with icon + title, muted body, mono metadata
  chips, footer hairline with `This cannot be undone.` and Cancel/Restore; toasts are compact
  bottom-right 44px rows (icon + message + mono relative time), no close chrome in the mock.
- **8A–8C Light Mode** — inverted tonal ramp: rail `#F4F4F5`, sidebar `#FAFAFA`, canvas `#FFFFFF`,
  elevated cards white with 8–12% borders (no shadow/grey fill), inset `#F4F4F5`, ink text
  `#09090B`, accent solid ink, error `#DC2626`.
- **9A/9B Shortcut hints** — keycaps appear only on irreversible actions or actions not visible
  on screen; toggled per user in Settings → Appearance.

### What Penpot does well (adopt)

1. Tonal monochrome hierarchy with a single white accent and error reserved for failures.
2. Editorial type scale with a real mono metadata tier — the single biggest upgrade over the app.
3. Flush edge-to-edge shell with 1px hairlines, no card shadows, no gaps; panels read as one
   instrument.
4. Dense 36–40px accordions/rows with clear internal rhythm (12 within turn, 24 between turns).
5. Composer as the unmistakable focal point on L3 with a white primary Send and a single runtime
   chip.
6. Empty state with real suggestion cards and an animated brand moment, not a placeholder.
7. Approval card as the only accented element (2px white bar) with explicit keyboard hints.
8. Grouped settings cards on a full-page takeover with a persistent sidebar.

### What Penpot is missing / stale (compose from app + peers)

- **Icons:** Penpot says Lucide; app ships 254 custom icons. Keep custom icons; ignore Lucide.
- **Motion:** Penpot is static; DESIGN-REF motion tokens win. Use the custom animated icons
  (`AnimatedIcon`) and the pixel logo animation from `ref/` (Wordmark cascade + blinking dot).
- **App-only surfaces Penpot lacks:** Cloud providers / provider form, full-screen Models view,
  Session telemetry, Git status drawer, Live element picker, Skills manager, Run/dev-server
  pane, History-in-inspector, terminal filter. Keep app functionality; style with Penpot
  language.
- **Layout constants pinned by tests:** e2e `shell.spec.ts` asserts drawer default 302px at 1440
  (272–320 clamp), inspector default 374px (344–396), terminal default 260px, center minimum
  420px. Penpot's 268/356/180/500 values cannot replace these without breaking the contract;
  keep tested values, adopt Penpot's flush visual structure and rail 48px (safe: tests still
  pass at 1120/1140 collapse thresholds). Recorded as a constraint, not a failure.
- **Penpot "Karen" naming:** frames say Karen/gemma4:27b/pwsh; app copy stays Slate / real models
  / real shell. Intent preserved, copy kept real.
- **Penpot 6A says "No light theme is planned"** while 8A–8C document light; app has 12 themes.
  All 12 must work via tokens; light adopts 8A–8C ramp.

## What's wrong with the current app

- **Empty state:** centered 32px pixel wordmark + generic headline on a huge void; no suggestion
  cards, no product sell, composer looks like a rounded form card competing with nothing.
- **Chat:** all text sits at 13–14px in a narrow 780px column with pill-shaped user bubble and
  soft shadows; assistant identity is tiny and weak; thinking/tool rows are thin left-rule rows
  with no accordion presence; approval card is inset surface with default buttons; stream rhythm
  is loose (24px everywhere) and action rows float at low opacity.
- **Shell chrome:** 52px rail, 8px gaps between rounded shadowed panels, pill-shaped title
  triggers/tabs, 12px radii and 12% borders — reads like a generic admin dashboard, not a
  precision desktop tool. Panel surfaces are too close in luminance (`#0D0D10` vs `#101013`).
- **Typography:** app has only 12/13/14/16/20/24 and uses 13px for nearly everything; no micro
  mono tier, no editorial display/h1/h2 hierarchy; borders and metadata are too bright
  (`--text-faint` is `#929398`), flattening hierarchy.
- **Settings:** flat white rows on the canvas with no grouped cards, no settings sidebar
  surface, no section hierarchy; controls are oversized pills; the page looks unfinished.
- **Palette/shortcuts:** palette is a generic rounded list with large padding; shortcuts sheet is
  a plain bordered list; no 2px active bar, no compact kbd rhythm.
- **Review/telemetry/models/history/files/terminal/toaster:** functional but visually uniform —
  every screen uses the same card/row treatment, no dense metadata, no code-forward aesthetic.
- **Root causes:** (1) design language is flat and low-contrast; (2) hierarchy relies on spacing
  boxes instead of type/weight/tonal steps; (3) radii/shadows are over-applied to in-flow chrome;
  (4) the composer and transcript do not dominate; (5) custom animated icons and brand motion
  are hidden; (6) chrome is noisy yet lacks structure.

## Global design decisions

### Color direction — adopt Penpot's tonal ramp, keep 12 themes

- Dark theme moves to Penpot's exact ramp: rail `#09090B`, inset `#0C0C0E`, sidebar `#0E0E11`,
  canvas `#121215`, elevated `#18181B`, hover/active as low-alpha white washes (4–9%), borders
  6/10/18% white, text `#FAFAFA` / `#A1A1AA` / `#71717A` / `#52525B` (tuned only as needed for
  `check:tokens` 4.5:1 contrast on elevated surfaces), one white accent (`--ink`) and error
  `#F87171`.
- Light theme moves to 8A–8C: rail `#F4F4F5`, sidebar `#FAFAFA`, canvas `#FFFFFF`, elevated white
  with border-only separation, inset `#F4F4F5`, ink `#09090B`, accent ink, error `#DC2626`.
- Other 10 themes keep their hues; every component consumes tokens so they inherit the new
  typography/spacing/chrome automatically.

### Type scale — adopt Penpot editorial scale + mono metadata

Add tokens: `--fs-micro: 10px`, `--fs-meta: 11px`, `--fs-label: 12.5px`, `--fs-body-lg: 14.5px`,
`--fs-title: 15px`, `--fs-h2: 18px`, `--fs-h1: 24px`, `--fs-display: 32px` (plus existing 12/13/
14/16/20/24). Keep the user font-size setting working on `--fs-body/md/sm/xs`. Line heights:
`--lh-heading: 1.2`, `--lh-body: 1.55`, `--lh-code: 1.6`. Mono is used for all metadata, paths,
counts, timestamps, kbd, and specs.

### Density — tighter, Penpot-like

Add off-scale spacing tokens derived from `--u × N × --density` with comments:
`--space-0-5` (2px), `--space-1-5` (6px), `--space-2-5` (10px), and change `--space-5` to true
20px (Penpot scale 4/8/12/16/20/24/32). Micro spacing is only for dense chrome (kbd, chips,
metadata); layout padding uses the existing scale. Update DESIGN.md spacing/typography/radii to
record the approved Penpot scale.

### Radius language — 4/6/8/10/12/pill

Add `--radius-xs: 4px` (chips/keycaps/badges) and `--radius-card: 10px` (cards/composer/approval/
dialogs); controls stay 6px; panels use 8px in overlay / flush 0 in docked; pills remain for
status dots and segmented tracks.

### Shadow language — almost none

Docked shell: no shadows, no gaps — 1px hairlines between flush surfaces. Shadows only for truly
floating UI (dialogs/popovers/palette/overlay drawer/composer focus ring). Penpot cards read via
border weight, not elevation.

### Motion — DESIGN-REF wins

Keep `--si-dur-*` / `--si-ease-*` mapping and existing motion tokens. Use animated custom icons
(`AnimatedIcon` hover/state) on rail, composer, approval, toaster, and the pixel Wordmark intro
on empty state (column cascade + blinking dot, from the brand HTML). Respect reduced motion;
no new looping animation beyond existing icon system.

### Chrome vs canvas ratio — less chrome, more instrument

Flush shell (rail 48 / drawer / center / inspector / terminal dock) with 1px hairlines; remove
rounded floating panels and gaps; titlebar becomes a quiet 44px strip (surface-rail, hairline
bottom, flat tabs with 2px white active indicator); center chat header 48px; inspector tabs 44px
with 2px white active bar; rail active state gets a 2px white left bar.

### Empty state identity — "local, private, ready to work"

Animated `slate.` wordmark hero (cascade + blinking dot) above a 24px semibold headline and
muted subline, followed by 3 real suggestion cards that populate the composer, and the composer
as the bottom anchor. No fake metrics or placeholder copy.

### Accent color role — functional only

White/ink is the sole accent: primary buttons (Send, Approve, Save), active tab indicator, active
rail bar, approval 2px bar. No decorative fills. Error red only on hard failures/destructive.

### Sidebar/rail structure — keep 3-mode rail, Penpot surface

Keep the existing rail navigation (Threads / History / Files + Profile + Settings) — adding
Models/Skills/Git modes would require new data/IPC and break tests. Adopt Penpot rail width 48px,
surface-rail background, 40px tiles with 18–20px custom icons, active 2px white edge bar. Left
drawer keeps tested widths (302 default at 1440) but adopts Penpot surface, 40px rows, search
inset, mono meta, and active row treatment.

### Titlebar — keep functional window chrome, quiet it

Keep File/View/Session menus, tabs, branch metadata, inspector toggle, window controls (tests
cover them), but restyle to a quiet dark strip: surface-rail, 44px, hairline bottom, flat menu
triggers (no pill borders), 32px hit areas, flat project tabs with 2px white sliding indicator,
mono branch metadata, 46×32 window buttons. No brand button (monogram stays static).

## Per-screen decisions

### 1. Empty state + composer

**Penpot frame:** 4D New Thread / Empty State + 2F Prompt Composer — centered brand glyph, one
headline, one subline, 3 suggestion cards, composer bottom-anchored on L3; composer is the focal
point.
**Current app:** 32px wordmark + generic headline in a large void; 12px-radius capsule with
boxed pill chips and a disabled send; no suggestions.
**Problems with current:** placeholder feel; composer competes with empty space; no onboarding
value; chips look like mini buttons.
**Options considered:**
- A. Literal Penpot match — 56px squircle glyph, 20px headline, 3 suggestion cards, 64px composer
  with white Send.
- B. Penpot + push — keep Penpot structure, use the brand's animated `slate.` wordmark (cascade +
  blinking dot from the brand HTML) as the hero, real suggestion prompts wired to the draft
  store, and a larger composer with focused strong-border state and animated send/stop icon.
- C. Bold alternative — replace the centered hero with a full-bleed "workspace start" dashboard
  of recent threads, folders, and tips.
**Decision:** B.
**Why:** B keeps the calm single-focal-point composition and sells the product through the real
animated brand mark + actionable suggestions; C adds chrome and data the empty state does not
have, and would compete with the composer.
**What changes:** Animated Wordmark hero (`animated blinkDot`, height ~44) + 24px headline +
13.5px subline; three suggestion cards (icon + title + description) that set the draft via the
store; composer moves to L3 `#18181B`, radius 10, border 10%, min-height 64, 16px padding,
14.5px input, flat toolbar text buttons, dark runtime chip with status dot, white 32px Send
button; remove dock gradient in favor of canvas + 16px margin; focus state uses strong border.
**What stays:** IPC/state, Enter-to-send, attachment/queued/edit behavior, keyboard shortcuts,
composer placeholder copy (`Ask Slate...`), all tests.
**Risk:** suggestion cards could add DOM/text that affects tests; keep them out of `role`-based
selectors and only fill draft. Animated wordmark respects reduced motion.
**Effort:** medium.

### 2. Chat (messages + streaming + tool calls inline)

**Penpot frame:** 4A Default Clean Chat, 4B Power-User Active Workspace, 4C Streaming + Fixed
Speaking Overlay, 2D Stream Cards — right-aligned L3 user bubble, assistant prose on canvas with
white status dot identity row, 36px reasoning/tool accordions, 12/24px stream rhythm, code blocks
as inset cards, streaming caret, fixed speaking pill.
**Current app:** 13–14px prose in a 780px column, rounded pill user bubble with shadow, thin
left-rule tool rows, low-opacity floating actions, wide spacing.
**Problems with current:** weak identity/hierarchy; bubble looks like a chat toy; tool/thinking
rows vanish; stream rhythm too loose; code blocks not dominant enough.
**Options considered:**
- A. Literal Penpot match — exact 1036px stream, 36px accordions, no bubble for assistant.
- B. Penpot + push — Penpot stream anatomy at app width (780px max) with white-dot identity,
  36px accordion rows that expand into inset cards, 12/24 rhythm, actions appearing on hover
  with 0.35 opacity, streaming caret/status and fixed speaking pill styled from tokens.
- C. Bold alternative — full-width transcript with per-turn cards and a persistent timeline rail.
**Decision:** B.
**Why:** B fixes hierarchy and rhythm without breaking the reading column or existing message
rendering; C adds visual noise and conflicts with the calm canvas.
**What changes:** Message.module.css rewritten around Penpot tokens (user bubble L3 10px radius
padding 12, assistant body 13.5/1.55 `--text-secondary` with primary strong text, identity row
11px mono + white 6px dot, action chips ghost micro, stream gap 24, msg gap 12, thinking/tool
rows 36px full-width subtle wash accordions with 2px radius 6, expanded inset card, streaming
caret/status, latest pill, message editor). Markdown/code blocks adopt inset card header/path/
Copy styling within scope (Markdown.module.css is out of scope per prompt? We can style
Markdown wrapper via Message or leave Markdown untouched; prompt says don't modify
src/components/chat/markdown/*? In this mega prompt out-of-scope list doesn't mention markdown;
it says don't break tests; but earlier passes had markdown out of scope. To be safe, style code
blocks via CSS variables/global? We can modify Markdown.module.css? It's a screen component
(chat), within overhaul scope; but user prompt says "all screens" and only lists engineering
constraints; I think we can touch Markdown.module.css for code block header/density. We'll keep
changes minimal and test.)
**What stays:** message model, streaming, approvals, variants, edit/resend, copy/rating,
accessibility roles/labels, 780px reading width.
**Risk:** message DOM is heavily tested by unit/e2e; keep class semantics/roles and text.
**Effort:** medium.

### 3. Approval card + inline diff

**Penpot frame:** 2E Approval, Error & Voice + 2D/4B — approval card is the only element with a
2px accent bar; elevated L3, header icon + mono tool label + chip, inset diff, footer Approve
(white primary + kbd) / Deny (secondary + Esc) / Reset; tool error card red hairline.
**Current app:** inset surface card, default buttons, no accent bar, diff card plain, error
block plain.
**Problems with current:** approval does not command attention; buttons lack hierarchy; diff
and error read like ordinary cards.
**Options considered:**
- A. Literal Penpot match — 2px left white bar, L3 surface, inset diff, white Approve.
- B. Penpot + push — same anatomy plus explicit tool metadata line, animated status icon, kbd
  hints gated by `showHints`, diff line numbers/colors from tokens, red error card with mono
  exit/retry.
- C. Bold alternative — full-screen approval takeover.
**Decision:** B.
**Why:** B makes approvals the unmistakable gate without interrupting the transcript; C is too
heavy for frequent approvals.
**What changes:** Tools.module.css approval → L3 surface, 10px radius, 10% border, 2px white
left accent bar via `::before`, header mono pendingApproval/tool chip, footer Approve white
primary with kbd, Deny secondary, Reset ghost; tool error red hairline; inline diff inset
`#0C0C0E` radius 8 with mono header and +/- counts; tool rows 36px accordion with mono name and
status; tray compact pill.
**What stays:** approval decision flow, IPC, keyboard shortcuts (Ctrl+Enter/Esc), context
menus, diff data.
**Risk:** tests click buttons by name; keep accessible names. `showHints` optional.
**Effort:** medium.

### 4. Settings (General, Appearance, Cloud, Provider)

**Penpot frame:** 6A–6F — full-page takeover; top bar back + Settings + version; 220px sidebar
on L1 with PREFERENCES micro label; content canvas with grouped L3 cards (header label + hint +
hairline rows); 32px controls, 36×20 toggles, segmented tracks.
**Current app:** flat rows directly on canvas, large pill segmented controls, no card grouping,
sidebar blends into canvas.
**Problems with current:** no grouping/section hierarchy; controls oversized; page feels like a
debug form; sidebar lacks surface separation.
**Options considered:**
- A. Literal Penpot match — 5 sections only (General/Models/Approvals/Shortcuts/Tokens).
- B. Penpot + push — adopt Penpot takeover shell, sidebar surface, grouped section cards, and
  dense controls across all existing app sections (General, Models, Cloud, Appearance, Agent,
  Interface, Profiles, Voice, About); keep real Slate copy/features and Cloud provider form
  inside a card.
- C. Bold alternative — modal settings overlay.
**Decision:** B.
**Why:** B delivers the Penpot settings feel across the real feature set without removing
Cloud/Profiles/Voice/About; A would drop app features, C conflicts with the full-page takeover
pattern and tests.
**What changes:** SettingsView.module.css rewritten: view header bar (back/workspace, title,
version/subtitle), sidebar L1 with micro PREFERENCES label and 32px nav rows, grouped cards
(L3 surface, 10px radius, 6% border, card header with title/hint, rows 12px 0 padding, hairlines),
inputs/selects 32px inset, segmented control Penpot-style inset track with white active thumb,
toggles 36×20, cloud provider cards nested; `SettingsView.tsx` wraps section content in card
groups (or CSS grouping if DOM allows); top bar back button.
**What stays:** settings store/persistence, all existing rows/settings, search, Cloud provider
flow, profile actions, tests' labels/roles.
**Risk:** TSX restructuring could break setting tests; keep `data-setting` attributes, labels,
ids, and handlers. Add classes/wrappers only.
**Effort:** large.

### 5. Command palette + shortcuts sheet

**Penpot frame:** 7A Command Palette + 6D Shortcuts — 640px palette, 48px search, mono section
labels, 36px rows with 2px white active bar, kbd chips, footer hints; shortcuts sheet dense
groups with kbd caps.
**Current app:** 600px dialog with soft list, large padding, no active bar/kbd rhythm.
**Problems with current:** looks like a generic dropdown; groups lack structure; footer hints
are faint.
**Options considered:**
- A. Literal Penpot match.
- B. Penpot + push — Penpot geometry/typography plus accent bar on selected row, mono section
  labels with count, kbd chips 20px, empty state styled, shortcuts sheet matching card/section
  rhythm and search field.
- C. Bold alternative — side panel palette.
**Decision:** B.
**Why:** palette is already modal-centered and tested; B transforms its look with low risk and
makes keyboard use feel premium.
**What changes:** CommandPalette.module.css + ShortcutsSheet.module.css (and minimal TSX for
section counts/footer if needed) to Penpot sizing/colors/typography, active row left accent bar,
kbd primitives already exist; Dialog primitive radius 10/border 10%/padding aligned.
**What stays:** dialog native primitive, roles, search/filter/selection/keyboard behavior,
commands registry.
**Risk:** a11y tests on dialog roles/labels; keep semantics.
**Effort:** small-medium.

### 6. Review changes (diff view)

**Penpot frame:** 5B Changes tab / 4B inspector — file list with mono paths and +/- counts,
inset diff with code, Approve all white primary + Revert secondary; dense inspector.
**Current app:** Review pane already functional, rows/cards with default surface and buttons.
**Problems with current:** file rows and diffs feel flat; approve/revert hierarchy weak; path
metadata not mono-dense; empty state generic.
**Options considered:**
- A. Literal Penpot match (single inspector column).
- B. Penpot + push — restyle SessionChanges/DiffView to Penpot file rows, inset diff blocks,
  mono stats, white Approve all + secondary Revert, 36px file rows, empty state with pixel glyph.
- C. Bold alternative — split diff-first layout with file rail.
**Decision:** B.
**Why:** B keeps the tested single-pane inspector and data flow while bringing the code-forward
density of Penpot; C risks layout regressions in a narrow inspector.
**What changes:** Changes.module.css / SessionChanges/DiffView markup styling (file header rows,
+/- badges, inset code, sticky action bar); button hierarchy uses primitives.
**What stays:** IPC list_changes/approve/revert, hunk rendering, context menus, tests.
**Risk:** DOM structure of diff rows may be asserted by tests; keep roles/buttons/labels.
**Effort:** medium.

### 7. Telemetry pane

**Penpot frame:** 5B Live tab — mono computed token table, compact metrics, hairline rows.
**Current app:** SessionPane cards/rows with generic spacing and ring.
**Problems with current:** looks like a settings form; telemetry lacks mono/data density.
**Options considered:**
- A. Literal Penpot match (computed tokens table).
- B. Penpot + push — Penpot data-table language: mono values, right-aligned numbers, hairline
  sections, compact context ring, runtime chip pill, spill rows.
- C. Bold alternative — live sparkline dashboard.
**Decision:** B.
**Why:** B matches the data domain without new polling/chart code; C adds motion and scope not
supported by current telemetry store.
**What changes:** Telemetry.module.css (and small TSX class additions) to mono values, 32px
rows, section headers micro uppercase, inset ring/table surfaces; keep ContextRing logic.
**What stays:** polling/IPC, telemetry store, values, tests.
**Risk:** ring rendering tests/snapshots? Keep component props/DOM.
**Effort:** small-medium.

### 8. Models

**Penpot frame:** 6B Models & Runtime / 5A Models drawer — dense model rows (name + tok/s +
RAM, 40px), mono metadata, status dots, single action cluster, grouped cards.
**Current app:** 56px rows with large cards, progress bar, pull form, local manifest panel.
**Problems with current:** too tall/soft for a model list; hierarchy of installed vs downloads
is flat; buttons compete; metadata not mono-dense.
**Options considered:**
- A. Literal Penpot match (40px rows).
- B. Penpot + push — Penpot dense row anatomy (48px, name mono 13, meta mono 11, white/status
  dot, ghost actions, primary Pull white, ghost Refresh), grouped inset lists, compact progress
  bar, local manifest as inset panel.
- C. Bold alternative — two-column model catalog with detail pane.
**Decision:** B.
**Why:** B preserves the single-column tested flow and existing IPC; C needs richer metadata
not exposed by IPC.
**What changes:** ModelsView.module.css (and minor TSX grouping if needed): 48px rows, 32px
controls, inset lists, mono names/meta, white primary Pull, ghost Refresh/Delete, compact
header.
**What stays:** IPC/model runtime, pull/delete/unload flows, progress transform animation,
local verify list, tests.
**Risk:** existing tests query buttons/rows; keep labels and data attributes.
**Effort:** medium.

### 9. History

**Penpot frame:** 5B Checkpoints / 5A History drawer — 40px rows with dot, mono timestamp/sha,
Restore ghost action, active/current badge, hairline list.
**Current app:** 48px rows, mono meta, ghost Restore, current/Safety copy badges.
**Problems with current:** rows slightly tall, header/flat toolbar lacks Penpot density, list
card generic.
**Options considered:**
- A. Literal Penpot match (checkpoint list with step labels).
- B. Penpot + push — 40px rows, white current dot, mono timestamp + short SHA, subtle Safety
  copy chip, inset list card, compact toolbar, restore confirm dialog restyled (7C).
- C. Bold alternative — timeline rail.
**Decision:** B.
**Why:** B tightens the list and matches inspector/drawer language while preserving IPC and
confirm/undo flows.
**What changes:** History.module.css rows 40px, mono meta, inset list, toolbar, empty state;
ConfirmDialog styling via Dialog primitive.
**What stays:** list_checkpoints/restore/undo, context menu, tests.
**Risk:** row min-height harness expects 48 (measure-spacing.mjs checks history row min-height
48). **Harness update required** if changed; prompt allows token/harness updates when redesign
changes expected value — update expected to 40 with rationale, or keep 48? Bold pick: 40px and
update harness expected value to match Penpot/History. Report.
**Effort:** small.

### 10. Files preview (tree + viewer)

**Penpot frame:** 5A Repo Files + 5B Preview — chevron tree with mono-ish names, active row
highlight, inset code viewer with path header, line numbers, muted chrome; Preview/Changes
tabs.
**Current app:** 22px rows (tested stride 26), compact tree, inset code viewer with line
numbers, markdown and image support.
**Problems with current:** tree and preview chrome are understated; code header and gutter lack
Penpot contrast; markdown/empty/error states plain.
**Options considered:**
- A. Literal Penpot match (30px rows, 268 drawer).
- B. Penpot + push — keep tested 22/26px dense tree (test + harness lock) but restyle icons,
  indent, hover/selected, active row; preview becomes a stronger inset code surface with mono
  path header, 13px/1.6 code, line-number gutter, white-on-inset diff-free code; markdown
  wrapped in inset card; image centered with hairline border; error inline danger + ghost retry.
- C. Bold alternative — split tree/preview with tabs.
**Decision:** B.
**Why:** B respects the dense tree tests and improves the actual reading experience; C would
break the existing pane architecture.
**What changes:** FileTree.module.css, FilePreviewer.module.css, PreviewPane.tsx/FilePreviewer.tsx
markup styling (header, code, markdown wrapper, image, notices), PreviewPane empty state.
**What stays:** IPC read_directory/read_file/attachment_url, windowing stride, keyboard
navigation, Lezer highlighting, Markdown component, tests.
**Risk:** low; keep `ROW_H=26` and skeleton sizes.
**Effort:** small-medium.

### 11. Terminal

**Penpot frame:** 5C Bottom Terminal States — 36px minimized bar, expanded header with mono
`TERMINAL — pwsh · running` + Clear/Restart/Minimize, 13px/1.6 mono body on inset, white prompt.
**Current app:** 36px bar with mono label/status + ghost Clear/Restart/chevron; inset body with
custom VtScreen; skeleton loading.
**Problems with current:** bar/action typography is generic; body could read more code-forward;
terminal surface blends with panel.
**Options considered:**
- A. Literal Penpot match (add Filter/tall states).
- B. Penpot + push — restyle bar to surface-rail with mono micro status, ghost mono text
  actions, inset body `#09090B`/`#0C0C0E`, 13px/1.6 line height, 16px padding; keep VtScreen and
  existing controls; preserve skeleton/error retry.
- C. Bold alternative — tabs/sessions UI.
**Decision:** B.
**Why:** B achieves the terminal aesthetic without touching the VT engine or adding unsupported
session features.
**What changes:** BottomTerminal.module.css, terminal.module.css (chrome/wrapper only; VtScreen
untouched), maybe BottomTerminal.tsx labels.
**What stays:** VtScreen, PTY IPC, native context menu exemption, collapse animation, tests.
**Risk:** low; do not touch VtScreen.ts.
**Effort:** small.

### 12. Toaster

**Penpot frame:** 7C toasts — compact 44px bottom-right rows with status icon, message, mono
relative time, hairline border, L3 surface; no close chrome in mock.
**Current app:** 280–400px cards with static tone dot, 14px message, ghost action/close, 12/16
padding, 8px stack gap.
**Problems with current:** cards feel tall/soft vs Penpot's crisp rows; dot-only lacks icon
expression.
**Options considered:**
- A. Literal Penpot match (icon + message + time, no close).
- B. Penpot + push — 44px compact rows, custom animated/status icon (check/alert-circle/info)
  per tone, 12.5px message, ghost Undo action, ghost X close (keep accessible dismiss), 8px
  stack gap; keep hover/focus pause and timer behavior; reduced motion respected.
- C. Bold alternative — top-center toast stack.
**Decision:** B.
**Why:** B adopts Penpot's density and icon language while preserving the tested close/action/
pause behaviors and keeping the existing bottom-right placement above the terminal.
**What changes:** Toaster.module.css + Toaster.tsx icon mapping; compact padding 10–12px, 44px
min-height, 8px radius, icon 14px; keep `role=alert/status`, action button, close button.
**What stays:** slice API, timers, hover/focus pause, call sites, tests.
**Risk:** tests assert roles/text/action; keep exact accessible names. Animated icons one-shot
only, reduced motion respected.
**Effort:** small.

### 13. Shell chrome (title bar + tabs + rail + window controls)

**Penpot frame:** 3A App Shell Blueprint + 3B Stress Test + 2A/2B — 48px rail with 2px active
edge bar, flush panels with hairlines, 44px title/tab strip, flat tabs, 46×32 window controls,
center header 48px with Inspector toggle + badge.
**Current app:** 52px rail, 8px gaps and rounded shadowed panels, pill menu triggers and tabs,
floating panel cards, 34px window controls.
**Problems with current:** reads as generic dashboard; rounded cards + shadows + gaps waste
pixels and weaken the instrument feel; active states unclear; header hierarchy weak.
**Options considered:**
- A. Literal Penpot match — rebuild titlebar with no menus/tabs (Penpot scenes omit them).
- B. Penpot + push — keep functional titlebar (menus/tabs/window controls) but quiet it into a
  flat 44px surface-rail strip; adopt flush 0-gap docked shell with hairline dividers, rail 48px
  + 2px active bar, flat tabs with 2px white sliding indicator, center header 48px with title +
  branch + Inspector toggle badge, 44px inspector tab header with 2px indicator, hairline
  splitter hover, panel surfaces L1/L2.
- C. Bold alternative — hide the titlebar, put menus in a command-palette-only model.
**Decision:** B.
**Why:** B delivers Penpot's instrument aesthetic while keeping the tested titlebar/menu/tab
behavior; C would remove discoverable menus and break titlebar tests.
**What changes:** Shell.module.css (rail 48, flush panels/hairlines, no gaps/shadows/radius,
center header 48, overlay/narrow polish), TitleBar.module.css (flat triggers/tabs, hairline
bottom, mono metadata), ProjectTabs.module.css (flat tabs, 2px sliding indicator, close X),
RightDrawer.module.css (44px tab header, 2px active indicator), layout slice RAIL_W 48 (tests
verified), maybe ChatHeader/ChatStage header markup for 48px title/branch/inspector badge.
**What stays:** menus, tabs last-tab guard/close/context menu, window controls Tauri API, rail
navigation wiring, splitters/drag limits/defaults (302/374/260/420 pinned by e2e), focus order,
custom icons, boot pipeline.
**Risk:** shell geometry changes touch every screen; run shell/a11y/no-overflow tests and
measure harness. Keep tested panel widths/limits.
**Effort:** medium-large.

### 14. Narrow / drawer overlay

**Penpot frame:** 3B Minimum-Width Stress Test + 5A/5B — compact chrome, icon-only composer
toolbar at 500px, no wrap, flush layout.
**Current app:** overlay drawers with 8px radius, 12px gutter at <480, scrim, 32px close, 56px
right reserve fixed for narrow inspector.
**Problems with current:** overlay panel feels like a generic sheet; narrow header spacing
inconsistent with Penpot density; titlebar tabs crowd at 760.
**Options considered:**
- A. Literal Penpot match (stress layout only, no overlay).
- B. Penpot + push — overlay drawer gets L1 surface, 10px radius, hairline border, floating
  shadow, 12px gutter, scrim; header 40px with 12.5px title and 32px close; inspector 44px tab
  header; ultra-narrow near-full-width with 12px gutter; composer labels collapse to icons at
  narrow width (existing container query).
- C. Bold alternative — full-screen drawer takeover at <480.
**Decision:** B.
**Why:** B keeps tested overlay behavior (Esc/scrim close, slide) and improves the narrow
visuals without new navigation.
**What changes:** Shell.module.css overlay rules (radius 10, border, padding/gutter), RightDrawer
narrow head padding, LeftDrawer/panel header density, TitleBar narrow behavior untouched except
colors; verify 760/480 no-overflow.
**What stays:** overlay breakpoint 1060, scrim token, edge slide, focus trap/Esc, splitter
hidden in overlay, tests.
**Risk:** low; run no-overflow at 380/600/760/1024/1440.
**Effort:** small.

## What I'm NOT doing (and why)

- **Not switching to Lucide** — custom 254-icon sprite + `check:icons` gate is an engineering
  foundation; Penpot's Lucide spec is stale relative to the app. I adopt Penpot's 14/16/18
  sizing rhythm and celebrate animated custom icons instead.
- **Not changing tested panel widths/defaults** (302/374/260/420) — `shell.spec.ts` pins these
  exact values; changing them would require modifying tests (forbidden). Penpot's 268/356/180/
  500 are documented as intent but not applied to tested constants. Rail 48 is safe (verified
  1120/1140 collapse thresholds still hold).
- **Not adding Penpot-only modes/features** (Git Status drawer, Live element picker, Skills
  manager, voice mode screen, terminal Filter, model catalog) — would require new IPC/data/
  state; outside engineering scope.
- **Not adopting Penpot's "no light theme" note** — app has 12 themes; light adopts 8A–8C ramp.
- **Not replacing hand-rolled Toaster/Palette/Drawers** — known exceptions; restyled only.
- **Not adding motion libraries** — superseded by the motion pass: `motion/react` (with
  `LazyMotion` and a lazy feature chunk) is now the motion runtime; the Penpot pass itself stayed
  CSS/WAAPI. Animated Wordmark/hero + existing animated icons provide the expression.
- **Not changing `DESIGN-REF.md`** — icons + motion remain authoritative.
- **Not hardcoding pixel spacing in component CSS** — all new spacing derives from `--u × N ×
  --density` tokens; off-scale Penpot values (2/6/10/20) become commented tokens.

## Reel adaptations & skips (Phase 4)

| Reel idea | Slate adaptation | Rationale |
| --- | --- | --- |
| Velocity tilt | **Skipped** on cards; elastic rubber-band on 1D splitters + image pan | No draggable cards; splitters are 1D boundaries. Velocity belongs on toast swipe if added later. |
| Avatar fan-out | **Skipped** | No avatar surfaces; the profile switcher is a single menu. |
| Carousel depth | **Skipped** | No carousel exists (linear transcript, lists, diff). |
| Swipe row actions | **Skipped** | Desktop pointer/keyboard app; destructive actions use `HoldToConfirm` / confirm dialog, not row swipe. |
| Search expand | **Skipped** | No expanding search field; palette is a modal command input and filters are compact inset pill fields. |
| Magnetic button | **Skipped** (future CTA-only option documented) | Precision desktop IDE: magnetic cursor pull fights Fitts/keyboard targeting in dense tool chrome. Could be revisited only for the empty-state Send CTA with fine-pointer gating. |
| Liquid heart → thumb settle | **Adapted** to existing `thumb-toggle` settle | No heart surface; local rating stays thumbs up/down with the authored state icon. |
| Drag-lift reorder | **Deferred** (not implemented) | Attachments are an unordered list with no order action in the composer slice; queued follow-up is a single slot (`queued: QueuedMessage \| null`). Reordering needs store/IPC changes; existing drag-over lift + auto-animate stay. Project-tab reorder explicitly skipped. |
| Toast pile → expand | **Implemented** via Motion `layout` (enter-only opacity, no exit presence) | Removal is synchronous with store state and the spacing harness measures rows immediately after store changes; `layout` slides remaining rows and pile expands on hover/focus. |
| Rubber-band past edge | **Implemented** pure helper (`rubberBand`) for splitter drag and image pan | Splitter resistance 0.25, cap 14px, visual transform only; onChange/onCommit/aria stay hard-clamped. Image pan clamps to scaled image bounds, resistance 0.35, cap 24px; both spring back on release. Reduced motion = hard clamp, no overshoot. |
| Success morph | **Adapted** in `HoldToConfirm` success state | Same button morphs to check-draw + success label then settles; no separate success toast. Hold-to-confirm remains user-controlled (650ms default, drains back on early release). |
| Pill padding math | **Implemented** `strip = (1 − π/4) × R` with real radius (height/2) | Per-part `--edge` custom properties + first/last child rules on Chip pills, composer suggestions, Segmented options, RuntimeChip, ModelPicker, Latest pill and Threads filter. No `9999px` in math; padding stays `var(--size-1) var(--size-2)`; spacing harness values unchanged. |
| Stage the focus | **Implemented** light variant | Pending approval dims non-owning transcript turns to 0.78 opacity (contrast-safe, non-blocking); owning turn stays full contrast. Dialogs/palette keep the native backdrop scrim. |
| Layered shadows | **Implemented** inside the two shadow tokens only | `--shadow-default` and `--shadow-floating` are 3–4 faint stacked layers in dark + light shared themes; legacy aliases still point at them. |
| Tabular numbers / text wrap | **Implemented** CSS-only | `tabular-nums` on `.mono` + data surfaces; `balance` on headings/empty/dialog titles; `pretty` on prose/descriptions. |
| Scroll edge fades | **Implemented** token masks | Transcript, Threads/History drawer lists, CommandPalette list, preview body, code/tool-result scroll areas. Windowed FileTree not masked (tree-perf gate); preview pane carries the fade. |
| Reveal with masks | **Extended** to preview image + inspector context ring (viewer image already used it) | No streaming text, no SlateMotionMark hero; reduced motion lands at final state. |
| Origin-aware surfaces | **Audited/fixed** | Radix origin vars for Menu/Popover/ContextMenu/Tooltip, placement origin for TriggerMenu, explicit centered `transform-origin` for Dialog/palette; transform/opacity only, token durations. |

## Post-motion stabilization decisions (Phase 5)

- **Pixel Cascade (`drop`) — optional preset, not a hero swap.** Ported the authored 2.6s
  cascade to `src/components/brand/slateMotion.ts` (`CASCADE_DURATION`, `renderCascade`) and
  exposed it through `SlateMotionMark`'s optional `preset` prop (`'monogram' | 'cascade'`,
  default `'monogram'`), with a small dev-only preview in `IconGallery`. The shipping chat
  empty hero keeps `monogram`; no Settings UI or default-hero change.
- **Ambient Wave (`ripple`) — rejected for app surfaces; reference-only for future
  brand/marketing use.** It is a continuous seamless luminance/1-unit wave loop with no
  progress mapping (3.2s preset; `wavePos = ((t * 11) % (WORDMARK.width + 14)) - 7`, gaussian
  lift and `0.65 + 0.35 * sin(t * 4.5)` dot pulse). Shipping it in boot/loading would:
  - violate the readiness-driven boot contract (`DESIGN.md` §Motion, ~line 147: boot is a hard
    startup gate whose progress comes from real readiness steps mapping to the six letters,
    with no fixed timer and no replay; `src/boot/boot.ts` `BOOT_STEPS`/`complete()` only
    advance when real milestones settle);
  - duplicate the existing token-timed skeleton shimmer (`--dur-shimmer` → `--dur-reveal`) and
    authored icon loops;
  - cost canvas/rAF on loading surfaces (it is a loop and cannot stop at a preset duration);
  - conflict with reduced-motion handling, the one-standout-effect-per-screen rule and the
    motion-frequency rule reserving expressive motion for rare moments with no looping
    decoration.
  No Ambient Wave code is shipped or bundled in the app. Reference formula (read-only, not
  bundled): `ref/3EB01401ACD673CD40C2FB-slate_brand_motion_system.html`, ANIMATION 08 AMBIENT
  WAVE (~lines 1549–1562, the `ripple`/fallback branch of `renderAnimatedSlate`); preset
  metadata ~lines 1246–1252; chatbox hero tick config ~lines 1898–1913. Revisit only for
  external brand/marketing renders, not boot/loading UI.

## Open questions for the user

- **Accent:** Penpot uses white/ink as the sole accent; the app's "one accent" is currently also
  white/ink. If you want a chromatic accent (e.g. warm amber or electric blue) for Send/active
  states, that would be a deliberate departure from Penpot's monochrome identity — I am keeping
  monochrome as the design file specifies.
- **Density default:** Penpot's comfortable density is the new default; compact remains 0.75.
  If you want Penpot's exact 40px thread rows regardless of density, that's a follow-up.
- **Settings sections:** I keep the app's Cloud/Profiles/Voice/About sections (Penpot only
  shows 5); if you want them folded into fewer sections, say so.
- **History row height:** I am adopting Penpot's 40px history rows and updating the spacing
  harness expected value from 48 → 40; if 48px is a hard accessibility requirement, keep 48.

## Implementation order

1. **Global tokens/themes/primitives** — themes.css dark/light Penpot ramp, tokens.css type/
   radius/off-scale spacing tokens, DESIGN.md update, Button/Toggle/Dialog/Segmented primitive
   restyle. This gives every screen the new foundation before screen work.
2. **Shell chrome** — rail 48 + 2px active bar, flush hairline shell, quiet titlebar/flat tabs,
   center header 48, inspector 44px tabs, splitter hairline. Verify shell/a11y/no-overflow.
3. **Empty state + composer** — animated Wordmark hero, suggestion cards, Penpot composer.
4. **Chat transcript** — Penpot stream anatomy, identity row, 12/24 rhythm, accordions, code
   cards, streaming/status.
5. **Approval + inline diff + error** — accent bar approval, diff inset, error hairline.
6. **Settings** — full-page takeover, sidebar surface, grouped cards, dense controls.
7. **Command palette + shortcuts sheet** — Penpot palette geometry/active bar/kbd/footer.
8. **Review changes** — file rows, inset diff, white Approve all / secondary Revert.
9. **Telemetry** — mono data table, compact metrics/ring.
10. **Models** — dense 48px rows, mono metadata, white Pull, grouped lists.
11. **History** — 40px rows, inset list, mono meta (harness expected update).
12. **Files preview** — dense tree polish, inset code viewer, markdown/image/empty/error.
13. **Terminal** — Penpot bar/body typography and surfaces (VtScreen untouched).
14. **Toaster** — compact 44px icon rows, keep behaviors.
15. **Narrow/drawer overlay** — Penpot overlay surface/radius/header/gutter.
16. **Final verification** — build, harness, a11y/shell/no-overflow, full e2e, screenshots at
    1440/760/480 for every screen, update docs/screenshots.
