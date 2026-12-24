# Slate Architecture Guide — lessons from the OpenCode knowledge graph

This guide turns a Graphify knowledge graph of the official OpenCode repository into concrete
architectural guidance for Slate. Every OpenCode claim below is tied to a graph result
(`file:line`, god-node count, or spec section); Slate recommendations are mapped to the code that
already exists in this workspace.

## Provenance and limits

- Tool: `graphify 0.9.131`, code-only AST extraction (no LLM key; `graphify . --code-only`).
- Source: `anomalyco/opencode`, branch `dev`. A full shallow clone and the 128 MB zipball both
  failed repeatedly on this connection (`fatal: early EOF`, `curl 56`), so a focused subset of
  **2,720 source files** was fetched from `raw.githubusercontent.com` into `opencode/`:
  `packages/core/src/**`, `packages/core/config/plugin/**`, `packages/schema/src/**`,
  `packages/protocol/**`, `packages/sdk/**`, `packages/plugin/**`, `packages/plugins/**`,
  `packages/desktop/apps/desktop/src/**`, `packages/desktop/features/**`,
  `packages/desktop/docs/**`, and `specs/v2/**`.
- Graph: **68,580 nodes, 174,353 edges, 1,283 communities**.
- Outputs: `opencode/graphify-out/graph.html`, `GRAPH_REPORT.md`, `graph.json`.
- `GRAPH_REPORT.md` was regenerated through Graphify's Python API because `cluster-only` hit the
  shrink guard (reload yields 68,576 nodes vs 68,580 written). The graph itself is intact.
- Caveat: this is a *focused* corpus, not the entire monorepo. Counts are exact for what was
  indexed; absence of a symbol here is not proof it does not exist upstream.

Reproduce a lookup:

```powershell
cd opencode
graphify query "session workspace state management core" --graph graphify-out/graph.json --depth 3
graphify god-nodes --top 20 --graph graphify-out/graph.json
graphify def "reconcile" --graph graphify-out/graph.json
```

---

## 1. OpenCode core patterns and god nodes worth adopting

### 1.1 The hubs are narrow capability hosts, not mega-stores

`graphify god-nodes --top 20` (outbound+inbound degree):

| # | Node | Edges | What it is |
|---:|---|---:|---|
| 1 | `SettingsHost` | 534 | settings capability facade |
| 2 | `BrowserSurfaceHost` | 415 | browser surface capability |
| 3 | `BrowserRpcHost` | 397 | browser RPC bridge |
| 4 | `RestoreHost` | 352 | restore/recovery facade |
| 5 | `FilesHost` | 319 | filesystem capability |
| 6 | `PanelsHost` | 269 | panel layout capability |
| 7 | `SessionAttachment` | 231 | durable session↔attachment join |
| 8 | `ConnectHost` | 222 | connection/provider facade |
| 9 | `TerminalSurfaceHost` | 218 | terminal surface capability |
| 10 | `SessionPane` | 214 | session view cell |
| 11 | `ProjectsHost` | 192 | project capability |
| 12 | `SwitcherHost` | 192 | switcher capability |
| 13 | `Cell` | 189 | layout cell primitive |
| 14 | `App` | 172 | desktop app root |
| 15 | `ServerRuntimeHost` | 160 | server runtime facade |
| 16 | `QueueHost` | 157 | work queue facade |
| 17 | `sid()` | 157 | stable-id accessor |
| 18 | `SessionMenuHost` | 155 | session menu capability |
| 19 | `App` | 152 | second app root (per-surface) |
| 20 | `SubagentsHost` | 148 | subagent capability |

Eighteen of the top twenty are `*Host` facades or id/cell primitives. The architectural rule is
**one named capability per feature area, injected into the feature, with a small surface** — not
one global object that features reach into. `sid()` having 157 edges says identity, not mutable
state, is the real shared currency.

**Adopt in Slate:** expose per-feature host objects (`SettingsHost`, `FilesHost`, `PanelsHost`,
`ProjectsHost`, `QueueHost`) from Rust-backed seams and pass them to feature modules. Slate already
has the seed: `StoreProvider` + `createAppStore()` (`src/store/createAppStore.ts:30`) and the
`StoreBackend` persistence seam. Keep `AppState` (`src-tauri/src/state.rs:24`) as a *registry of
capabilities* (cancellation tokens, model cache, approvals, secrets), not a dumping ground.

### 1.2 State is a reactive service with revisions, not a mutable singleton

Graph outline of `packages/core/src/state.ts` shows a deliberately small state protocol:

- `group()` (`L58`), `batch()` (`L87`), `disable()` (`L63`), `shutdown()` (`L92`)
- `reconcile()` (`L117`), `changes()` (`L134`), `invalidate()` (`L186`)
- `get()` (`L191`), `revision()` (`L242`), `reload()` (`L269`)

`batch()`/`reconcile()`/`revision()` are the important trio: state changes are explicitly
batched, reconciled, and versioned so consumers can tell what changed.

**Adopt in Slate:** the Zustand store is a *projection* of Rust facts, never a second authority.
Add a monotonically increasing `revision` to snapshots that cross IPC (`WorkspaceSnapshot`,
conversation loads) and use selectors (`subscribeWithSelector`) for change detection instead of
re-deriving truth in the webview.

### 1.3 Durable facts first; projections are derived

OpenCode's own `AGENTS.md` and `specs/v2/session.md` state the rule explicitly:

> "Keep durable events minimal: record irreducible new facts and do not repeat state derivable by
> folding the ordered aggregate history." (`opencode/AGENTS.md`, Session Core)

`Session.prompt(...)` publishes one durable `session.inbox.enqueued` fact *before* advisory
execution (`specs/v2/session.md:7`), the projection inserts one `session_inbox` row, and
`session.inbox.delivered` consumes the row and inserts the visible message atomically (`L7`).
`resume: false` records input without scheduling execution (`L11-13`).

The facade/operation split is equally clear: `packages/core/src/session.ts:1` (`Session`) is the
ID-addressed facade; ID-bound values live in `session/session.ts` and own idempotency, admission
ordering, wake policy and per-session state rules (`specs/v2/session.md:25-27`).

**Adopt in Slate:** today `agent_run` is the admission seam. Insert a durable "input admitted"
record keyed by `(tab_id, input_id)` with first-write-wins idempotency, then start the run as an
advisory wake. Keep the Rust command as the facade; put admission rules in a dedicated session
module, not in the command handler.

### 1.4 Execution ownership is process-local and explicitly claimed

`SessionExecution` is process-global and keyed only by Session ID (`specs/v2/session.md:53-55`).
`SessionRunCoordinator` joins explicit resumes, coalesces repeated wakes, allows different
sessions to run concurrently, and interruption of an idle/unowned session is a no-op (`L57-64`).
A write-ahead claim marks a process-local busy period; terminal completion releases it, process
death preserves it, and startup recovery resumes claimed sessions with bounded attempt accounting
(`L66-68`). The spec is careful to say the claim is **not** clustered ownership or exactly-once
guarantee (`L118`).

**Adopt in Slate:** this is almost exactly `AppState::begin/finish/cancel`
(`src-tauri/src/state.rs:99-126`) plus `agent_runs` (`L43`, `L169-180`). Keep it. Add the explicit
"claim = recovery marker, not ownership" distinction to comments so nobody later turns it into a
distributed lock. Add a per-run attempt counter if you introduce restart recovery.

### 1.5 Tools: one structural value, scoped registration, durable invocation identity

From `specs/v2/tools.md`:

- One tool value with a single `execute` function; `Tool.make` declares input/output schemas (`L7-23`).
- A call carries three values: ephemeral `output` for Code Mode, durable model-facing `content`,
  optional `metadata` for UI (`L19`).
- Every call receives `Tool.Context { sessionID, agent, messageID, callID, progress }` (`L31-45`);
  the runner supplies the association, the registry does not infer it.
- Registration is named and scoped: latest active registration wins, closing removes only that
  registration, and a plugin gets only the narrow `Tools` capability (`L49-83`).
- The registry snapshots effective registrations per model request; later changes affect later
  requests only (`L127-144`).
- Output is bounded centrally, with oversized text moved to managed storage (`L148-154`).

Graph anchors: `packages/core/src/tool.ts:1` (`Tool`), `layer()` at `L192`, `register()` at `L942`;
`packages/core/src/codemode/catalog.ts:7` (`Tool`), `hasTools()` at `L106`.

**Adopt in Slate:** the tool layer in
`src-tauri/src/services/agent/{registry,policy,approvals,tools}.rs` should expose a `ToolContext`
with `tab_id`, `run_id`, `message_id`, `call_id`, and a progress callback. Key approvals by
`(run_id, call_id)`, not just by tab. Snapshot the enabled tool set at the start of each step so a
mid-step registry change cannot alter an in-flight call. Keep bounding in one place.

### 1.6 Permissions are policy + approval, evaluated by trusted tools

Graph query surfaced `packages/core/src/permission.ts:1` (`Permission`),
`packages/core/src/permission/policy.ts:1` (`PermissionPolicy`), and
`packages/schema/src/v1/permission.ts` with `Rule` (`L19`), `Ruleset` (`L24`), `Request` (`L27`),
`Reply` (`L38`), `AskInput` (`L51`), `Asked` (`L61`), `Replied` (`L62`), `Approval` (`L46`).
`packages/plugin/src/effect/permission.ts:21` (`PermissionHooks`) lets plugins observe/extend the
flow. The tools spec says trusted tools formulate and sequence permission requests and
`PermissionV2` owns policy and approval — the registry injects no `assertPermission` helper
(`specs/v2/tools.md:123`).

**Adopt in Slate:** keep `classify()` in `services/agent/policy.rs` separate from
`services/agent/approvals.rs`. Make the approval wire type an explicit request/reply pair with a
stable id (Slate already has `ApprovalDecision` and `agent_resolve_approval` in the allowlist).

### 1.7 Plugin/config loading is asynchronous and never blocks a server handler

OpenCode's `AGENTS.md` "Plugin Loading" section: plugins load asynchronously; handlers never wait,
never retry until something appears, and never turn slow plugins into timeouts/503s. The server
answers with what is loaded now; long-lived clients refresh on `*.updated` events, one-shot
clients wait on their side. Running already-registered hooks is fine; waiting for a plugin to load
is not.

Graph anchors: `packages/core/src/plugin.ts:1` (`Plugin`), `layer()` (`L18`), `Activation` (`L301`),
`slotInfo()` (`L316`); config plugins `config/plugin/agent.ts` (`discover()` L134,
`expandPermissions()` L111), `config/plugin/command.ts` (`loadDirectory()` L122),
`config/plugin/skill.ts` (`sourceWatches` L25, `sourceDirectories` L323); hook registration in
`packages/plugin/src/effect/registration.ts`: `Registration` (`L3`), `Hooks` (`L12`),
`ModelHooks` (`L19`), `Transform` (`L27`).

**Adopt in Slate:** when plugins/skills/MCP land, model them as asynchronously activated
capabilities with an `*_updated` event. The webview refreshes; `agent_run` never awaits activation.

---

## 2. How OpenCode separates the core engine from the workspace UI/frontend

### 2.1 Dependency direction is enforced, not conventional

OpenCode's root `AGENTS.md` states the rule directly:

> Runtime dependencies go Schema → Core and Protocol, then Core and Protocol → Server. Client
> runtime code may depend on Schema and Protocol but **never** Core or Server; `sdk` composes
> Client, Core, and Server.

Graph evidence: `packages/core/src/rpc.ts:1` defines the RPC boundary; `packages/protocol`
and `packages/schema` own public operations and shapes. `specs/v2/session.md:3` summarises the
split: "Protocol owns public operations, Schema owns public shapes and durable events, and Core
owns execution and persistence behavior."

**Slate equivalent:** Rust `models.rs` + generated `src/shared/bindings.ts` are Slate's
Protocol+Schema. Tauri commands are the Server. React code imports only `bindings.ts` and store
slices — never `src-tauri`. This is already enforced by `allowlist.rs`, `capabilities/main.json`,
and `scripts/check-bindings.mjs` (`docs/ARCHITECTURE.md:9-14`). Keep that gate.

### 2.2 Location services: the engine discovers its environment, the UI does not

Graph outline of `packages/core/src/environment/index.ts`: `workspace()` (`L135`), `make()` (`L104`),
`local()` (`L126`), `bare()` (`L121`), `unavailable()` (`L145`).
`packages/core/src/workspace/driver.ts` has `WorkspaceDriver`, `Interface` (`L12`),
`toProvider()` (`L64`), `Registry`/`registry()` (`L79`,`L89`); `workspace/provider.ts` defines
`Binding` (`L10`) and `WorkspaceProvider`.

The session spec adds: `SessionExecution` discovers placement through `SessionStore` +
`LocationServiceMap.get(session.location)` only when a drain starts; runner, model resolution,
tools, permissions, plugins and filesystem stay Location-scoped (`specs/v2/session.md:55`).
"Omitted `Location.workspaceID` means implicit-local placement" (`opencode/AGENTS.md`, Session Core).

**Slate equivalent:** `Sandbox` + `WorkspaceStore::tab_root()` (`docs/ARCHITECTURE.md:126-135`) is
the Location boundary. Resolve the sandbox root in Rust at run start; never pass a webview-chosen
path into a tool.

### 2.3 Desktop owns view state; core owns durable/session state

The desktop graph is dominated by UI hosts (SettingsHost, BrowserSurfaceHost, PanelsHost,
TerminalSurfaceHost, SessionPane, Cell) while durable state is in `packages/core/src/session.ts`,
`packages/core/src/state.ts`, and schema event types. Concrete evidence:

- `packages/desktop/apps/desktop/src/shell/nav/layout_state.rs`: `LayoutMotionState` (`L74`),
  `PeekInput` (`L22`), `SidebarPeekState` (`L132`), `Shell` (`L278`), `App` (`L290`).
  UI layout/peek/motion lives here with explicit timeouts (`PEEK_GRACE` L121,
  `PEEK_HANDOFF_TIMEOUT` L125).
- `packages/desktop/apps/desktop/src/workspace/servers/adapter/half_ext.rs`: `DesktopHalfFields`
  (`L24`), `desktop()` (`L65`) and a family of `with_parked_*` / `.parked_*` methods
  (`with_parked_session_data` L81, `with_parked_nav` L208, `parked_nav_stamp` L235,
  `collect_parked_session_cell_ids` L309, `parked_hibernate_stamp` L399). The host adapter parks
  per-tab/nav/session data while work is suspended.
- Boundary nodes `BrowserRpcHost` (397 edges) and `ServerRuntimeHost` (160 edges) are the thin
  RPC seams between UI hosts and core.
- `packages/desktop` is a self-contained Rust/Rune Cargo workspace with its own `AGENTS.md`,
  `ARCHITECTURE.md` and guardrails (`opencode/AGENTS.md`, Desktop section) — the UI has its own
  build and rules, and is not simply a folder inside the core package.

**Slate equivalent:** `src/components/layout/*` + `store/slices/layout.ts` are Slate's
`layout_state.rs` (ephemeral; token-driven, `clamp()` widths, `data-motion`). Rust `AppState` is
the durable authority. Do not persist peek/overlay/animation state into conversations.

### 2.4 Replay and live streams are deliberately different channels

`specs/v2/session.md:106-112`: `sessions.log(...)` replays durable, session-scoped events with a
synchronisation marker; live-only text/reasoning/tool-input/compaction deltas are intentionally
absent from replay and use different schemas with no replay guarantee.

**Slate equivalent:** Tauri `Channel<OllamaStreamChunk>` / `AgentEvent` are live-only. Persisted
conversation JSON is the replay/projection store. Never write raw stream chunks as durable facts.

---

## 3. Concrete Slate blueprint

### 3.1 Folder / module structure

Keep Slate's Tauri + React shape; introduce *boundary modules* rather than copying OpenCode's
Rune desktop workspace.

```text
Slate/
├─ src-tauri/src/
│  ├─ protocol/                 # NEW: operation + event DTOs; the ONLY surface in bindings.ts
│  │  ├─ mod.rs                 # command/event enum names, revisions
│  │  └─ events.rs              # APP_NOTICE, FLUSH_REQUESTED, *.updated (future)
│  ├─ schema/                   # NEW: durable shapes, versions, migrations
│  │  ├─ session.rs             # admitted input, tool call, terminal outcome
│  │  └─ migrations.rs          # extends existing services/migrations.rs
│  ├─ core/                     # NEW: engine, no Tauri types
│  │  ├─ session/{mod,inbox,execution,runner,history}.rs
│  │  ├─ tool/{mod,registry,context,bounding}.rs
│  │  ├─ permission/{mod,policy,approval}.rs
│  │  └─ plugin/{mod,activation,hooks,scope}.rs
│  ├─ host/                     # Tauri adaptation only
│  │  ├─ allowlist.rs           # (move from root; keep single registry)
│  │  └─ commands/{agent,session,workspace,files,...}.rs
│  ├─ services/                 # existing Ollama, fs, git, process, persistence, workspace
│  ├─ models.rs                 # thin aliases/re-exports of protocol + schema types
│  ├─ state.rs                  # thin capability registry (cancellations, approvals, caps)
│  └─ lib.rs                    # specta_builder(): every command in 3 places
├─ src/
│  ├─ shared/bindings.ts        # GENERATED — never hand-edit
│  ├─ store/slices/             # projections only (workspace, chat, layout, approvals...)
│  ├─ features/
│  │  ├─ settings/{host.ts,SettingsPanel.tsx}
│  │  ├─ files/{host.ts,FilesPanel.tsx}
│  │  ├─ panels/{host.ts,PanelLayout.tsx}
│  │  ├─ projects/{host.ts,ProjectTabs.tsx}
│  │  └─ session/{host.ts,SessionPane.tsx,Cell.tsx}
│  ├─ components/layout/        # shell + ephemeral layout state
│  └─ design/                   # tokens, themes, density, motion (unchanged)
└─ opencode/graphify-out/       # this graph; gitignore if you don't want it in status
```

Dependency rule: `schema → core → host`; `src/** → shared/bindings.ts` only. `core` must not
import `tauri`; `host` must not contain business rules.

### 3.2 Mapping OpenCode god nodes onto Slate

| OpenCode hub | Slate counterpart | Action |
|---|---|---|
| `SettingsHost` (534) | `backend.persistSettings` + settings slice | expose as a typed host, not direct store writes |
| `FilesHost` (319) | `commands/files/*` + workspace slice | one files facade; sandbox root from Rust |
| `PanelsHost` (269), `Cell` (189) | `layout` slice + `components/layout` | keep ephemeral, token-driven |
| `ProjectsHost` (192) | `WorkspaceStore`, `open_workspace_tab` | tabs are durable, roots Rust-owned |
| `BrowserRpcHost` (397), `ServerRuntimeHost` (160) | tauri-specta commands + `Channel` | generated bindings are the only contract |
| `QueueHost` (157), `RestoreHost` (352) | `Approvals`, persistence/migrations | add admission + claim records |
| `SessionAttachment` (231), `SessionPane` (214) | `Conversation`, chat slice, session feature | stable IDs, projection-only UI |
| `TerminalSurfaceHost` (218) | `commands/terminal/*` | keep tool-side, not webview-side |
| `ConnectHost` (222), `SubagentsHost` (148) | providers/secrets, future subagents | async capabilities + `*.updated` |
| `sid()` (157) | `tab_id`, `run_id`, `conversation_id`, `call_id` | thread IDs through every layer |

### 3.3 Phasing (smallest safe increments)

1. **Protocol hygiene** — move durable shapes under `schema/`, add a `revision` field to
   `WorkspaceSnapshot`/conversation loads; regenerate `bindings.ts`; keep the three-place command
   registration (`lib.rs`, `allowlist.rs`, `capabilities/main.json`) from `docs/ARCHITECTURE.md:22`.
2. **Session admission** — add an admitted-input record with `(tab_id, input_id)` idempotency;
   `agent_run` becomes an advisory wake. No UI change required.
3. **Tool context + scoped registry** — add `ToolContext` with `run_id`/`message_id`/`call_id`;
   snapshot tools per step; approvals keyed by call id.
4. **Host facades in the webview** — introduce `features/*/host.ts` wrappers over generated
   commands; migrate slices to consume them; keep Zustand as projection.
5. **Parked tab state** — borrow `half_ext.rs`'s `with_parked_*` idea: park run/nav/tool UI state
   per tab on switch instead of cancelling everything.
6. **Async capabilities** — plugin/skill/MCP activation with `*.updated` events; no server waits.

### 3.4 Design lessons to keep

- Tokens and motion stay exactly as-is (`src/design/*`, `DESIGN.md`); OpenCode's layout state
  module is a *structural* lesson, not a reason to add raw colours or fixed panel widths.
- Never animate streaming tokens; animate the outer message/tool-card container
  (`AGENTS.md` motion rules). This mirrors OpenCode's live-vs-replay split.
- Feature hosts should be **thin**. A god node in the graph is a hub because many callers use one
  narrow interface — not because it owns all logic. If a Slate host starts accumulating business
  rules, split it (`packages/core/src/state.ts` is a good model of a small explicit API).
- Use stable identity everywhere; `sid()`'s 157 edges are the clearest signal in the graph.
- Add feature flags for new user-visible behavior (OpenCode `AGENTS.md`, Feature Flags) before
  wiring new capabilities into the shell.

### 3.5 Pitfalls (with graph evidence)

| Pitfall | Evidence / guard |
|---|---|
| Treating the webview store as a second source of truth | Core state service has explicit `revision`/`reconcile`; Slate Rust owns roots, approvals, streams (`docs/ARCHITECTURE.md:94-100`) |
| Duplicating derivable state in durable events | `opencode/AGENTS.md` Session Core rule; `specs/v2/session.md:7-9` admission/delivery split |
| Waiting for plugins in a command handler | `opencode/AGENTS.md` Plugin Loading: never wait, never 503 |
| In-memory tool loop spanning multiple model calls | `specs/v2/session.md:70-81`: one step = one `llm.stream`, no in-memory orchestration |
| Calling a host capability from the webview by importing engine code | Client may depend only on Schema+Protocol (`opencode/AGENTS.md`, runtime dependency order) |
| Self-referential module splits creating import cycles | Graph report lists many 1-file cycles in Rune `split.rs` modules; keep Slate module edges acyclic |
| Claiming exactly-once recovery | `specs/v2/session.md:68,118`: claim is a recovery marker, not ownership/fencing |
| Letting host interfaces become god objects | Top-20 graph nodes are narrow `*Host` facades; watch degree with `graphify god-nodes` after refactors |
| Persisting live stream deltas | `specs/v2/session.md:106-112`: live-only deltas have no replay guarantee |

---

## 4. Useful graph commands

```powershell
cd opencode
graphify query "agent tool execution loop permission approval" --graph graphify-out/graph.json --budget 3000 --depth 3
graphify query "config plugin loading hooks lifecycle" --graph graphify-out/graph.json --budget 3000 --depth 3
graphify query "desktop app shell UI project session state" --graph graphify-out/graph.json --budget 3000 --depth 3
graphify outline packages/core/src/state.ts --graph graphify-out/graph.json
graphify def "register" --graph graphify-out/graph.json
graphify callers "reconcile" --graph graphify-out/graph.json
graphify section "specs/v2/session.md#Prompt Admission Precedes Execution" --graph graphify-out/graph.json
```

Open `opencode/graphify-out/graph.html` for the aggregated community view (1,283 communities,
10,653 cross-community edges).
