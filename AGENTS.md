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

## Mathematical spacing & animation architecture (permanent rules)

- **Open Props spacing:** import `open-props/sizes`, `open-props/borders`, and `open-props/easings` at the top of `src/design/index.css`; consume harmonic spacing via `var(--size-1)` (4px), `var(--size-2)` (8px), `var(--size-3)` (16px), `var(--size-4)` (20px), `var(--size-5)` (24px). Keep the local density bridge in `src/design/tokens.css` so the Density setting still works and `check:tokens` can resolve every token.
- **Gestalt 2:1 grouping:** container outer padding must be one harmonic step larger than the internal child gap (for example `gap: var(--size-2)` inside `padding: var(--size-3)`).
- **Concentric radii:** pair outer panels/cards (`var(--radius-2)` 8px, `var(--radius-card)` 10px or `var(--radius-3)` 16px) with inner cards/buttons (`var(--radius-1)` 4px), outer = inner + padding where feasible. Inner radius must stay smaller than outer. Full pills use the real radius (height/2) and optical edge strip `(1 − π/4) × R` via per-part `--edge` vars + first/last child margins.
- **Optical controls:** buttons, tabs, and badges use `padding: var(--size-1) var(--size-2)`; keep minimum hit areas intact. Do not put `9999px` into pill geometry math.
- **Easing:** use Open Props easing tokens such as `var(--ease-out-3)` or `var(--ease-spring-2)` for CSS hover/focus/press transitions. Never use `linear` for visible motion; `linear` is reserved for visibility-delay bookkeeping and reduced-motion overrides in `motion.css`.
- **Motion (motion/react):** import only from `"motion/react"` — never `"framer-motion"`. The root app wraps `<LazyMotion features={loadMotionFeatures}>` (lazy `domMax` chunk keeps the entry bundle inside budget) and a `MotionConfig` that defaults to `reducedMotion="user"` and follows `html[data-motion]` (`reduce` → `always`, `full` → `never`) with a shared 0.16s easeOut transition (0ms when reduced); use `m.*` components so only the loaded feature bundle drives animation.
- **Motion usage:** wrap conditional panels, drawers, modals, and collapsible thinking/tool-call accordions in `<AnimatePresence initial={false}>` with `m.div`/`m.article` using `layout`/`layoutId` where useful. Sliding tab/rail indicators and project-tab open/close use Motion `layoutId`/`layout` + `AnimatePresence` instead of custom measurement hooks or CSS keyframes. Use GPU-only entrance/exit transitions (`opacity`, `y`, `scale`; 0.16s easeOut). Toasts, drop overlays and queued chips use enter-only opacity motion (no exit presence) because their removal is synchronous with store state; toasts also use Motion `layout` so remaining rows slide/compress and the pile expands on hover/focus. The spacing harness measures them immediately after store changes. Add `whileTap={{ scale: 0.98 }}` to primary action buttons. Shell drawer/panel open-close uses CSS opacity fade and width collapse so splitter drag and panel tests stay deterministic.
- **Never animate streaming tokens:** never animate individual streaming text chunks from Ollama; animate only the outer message or tool-card container on mount. Never animate `width`, `height`, `top`, `left`, or `margin` directly in motion/react.
- **Auto-animate:** call `@formkit/auto-animate/react` `useAutoAnimate({ duration: 150, easing: "ease-out" })` directly on non-virtualized dynamic lists (models, history, threads, attachments, selectors, change queues). Do not attach it to windowed file-tree rows or frame-batched terminal/streaming rows; those have dedicated perf gates.
- **Verification:** after UI changes run `npm run typecheck`, `npm run check:tokens`, `npm run check:icons`, `npm run check:size`, `npm test -- --run`, and `npm run build`. Keep entry JS gzip ≤ 240 KB.

## Secrets and API keys (hard rule)

- Never publish, commit, print, log, screenshot, paste into chat/findings/issues/PRs/release notes, or send API keys, tokens, passwords or certificates to reviewers/agents. This includes `.env*`, `*.pem`, `*.pfx`, credential stores and keychain dumps.
- Keys live in the OS keychain and are read only inside Rust; the webview may see only stored/hint. Cloud requests use per-call egress allowlists.
- Do not run shell commands that dump the environment or credentials (`env`, `set`, `echo $KEY`, `Get-ChildItem Env:`).
- Pre-commit hook + CI block secrets: `git config core.hooksPath .githooks` (or `npm run hooks:install`), `npm run check:secrets`, and the `secrets` CI job. Test fixtures that resemble keys must be clearly fake and allowlisted in `scripts/scan-secrets.mjs`.
- If a real secret is ever exposed, rotate it immediately; deleting a commit is not sufficient.

## Windows logs and NUL bytes (hard rule)

- **NUL bytes poison the session.** Providers reject any prompt containing U+0000 with `Prompt text cannot contain a NUL (U+0000) character.` The offending part stays in history, so every later message in that session fails too. Never let U+0000 reach a tool result or the conversation; if you see NULs in tool output, stop using that session and continue in a fresh one.
- **Where NULs come from on Windows:** CI logs in `%TEMP%\ci-logs` may be **UTF-16LE with a BOM** (Windows PowerShell 5.1 `>` / `Out-File` defaults to UTF-16LE), and native tools such as `wsl.exe` write **UTF-16LE to stdout/stderr** even when redirected. Decoding those bytes as UTF-8/single-byte gives ASCII interleaved with `\0` (`T\0h\0e\0 ...`).
- **Banned patterns** (the 2026-12-26 incident was `wsl.exe -l -q 2>&1 | Out-String`, which stored 177 NULs in a Slate session):
  - Do not run `wsl.exe` just to probe whether WSL is available (it is not installed on this machine). Ask the user or use the Node probe below if WSL is genuinely required.
  - Never pipe a UTF-16LE native command through PowerShell text cmdlets: no `wsl.exe ... | Out-String`, `2>&1 | Select-String`, `$(wsl.exe ...)`, or variable capture before decoding.
  - Never read an unknown-encoding log with Node `fs.readFileSync(p, 'utf8')` and print or return the text; never emit raw decoded bytes into tool output.
- **Safe ways to read/decode:**
  - Logs: PowerShell `Get-Content -Raw` (auto-detects the BOM), Node `fs.readFileSync(p, 'utf16le').replace(/^\uFEFF/, '')`, or convert to UTF-8 first (`Get-Content file -Raw | Set-Content file.utf8.txt -Encoding utf8`).
  - `wsl.exe` only if truly needed: capture a Buffer and decode UTF-16LE, e.g. `node -e "const{spawnSync}=require('child_process');const r=spawnSync('wsl.exe',['-l','-q']);process.stdout.write((r.stdout+r.stderr).toString('utf16le').replace(/\0/g,''))"`, then strip any remaining `\0` before printing.
  - Before printing/returning any native output, strip `\0`: `.replace(/\u0000/g, '')`.
  - When saving new logs, write UTF-8: `Out-File -Encoding utf8`, `cmd /c "... > file"`, or `pwsh` 7 (where `>` is UTF-8 by default).
- **Safety net:** the global OpenCode plugin `~/.config/opencode/plugins/nul-guard.js` strips NULs from tool results (before persisting) and from every outbound model request. It is a backstop, not permission to run the banned patterns above.
