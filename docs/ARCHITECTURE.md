# Karen architecture notes

Living record of decisions made while implementing the roadmap (`roadmap-revised.md`).
The roadmap is the contract; this file records where the implementation had to pick a detail.

## Process boundary

Rust owns all Ollama traffic, the agent loop, tool policy, filesystem, process and Git work.
The webview talks to Rust only through the commands in `src-tauri/src/allowlist.rs`
(enforced at build time by `tauri_build::AppManifest::commands`, granted to the `main`
window only by `capabilities/main.json`). `write_file`, `edit_file`, shell and MCP calls are
agent tools inside Rust, never IPC commands. `scripts/check-bindings.mjs` fails if a forbidden
command appears, or if the allowlist and the capability file disagree.

## IPC contract and bindings (Task 0.2)

- Contract types: `src-tauri/src/models.rs` (§3.2), errors: `src-tauri/src/error.rs`.
- `karen_lib::specta_builder()` is the single tauri-specta builder used by `run()` (invoke
  handler, plus a debug-only export) and by `src-tauri/tests/bindings.rs`, which writes
  `src/shared/bindings.ts`. CI regenerates it and fails on any diff (`check-bindings.mjs`).
- Commands are plain `#[tauri::command]` functions; tauri-specta rc.30 reads Tauri 2.13's
  command metadata. To add a command: write it under `src-tauri/src/commands/`, add it to
  `collect_commands!` in `lib.rs`, to `allowlist.rs`, and `allow-<kebab-name>` to
  `capabilities/main.json`.
- **Channels work.** `stream_chat(request, channel: Channel<OllamaStreamChunk>)` exports as
  `streamChat(request: ChatRequest, channel: Channel<OllamaStreamChunk>)`; a Rust unit test
  and a Vitest test (`src/shared/bindings.test.ts`) prove the round trip. No fallback to typed
  events was needed.
- **BigInt.** specta-typescript 0.0.16 removed `Typescript::bigint(BigIntExportBehavior::…)`
  (the roadmap's wording). The equivalent is `Builder::dangerously_cast_bigints_to_number()`.
  Every u64 crossing IPC (`sizeBytes`, `sizeVramBytes`, `*DurationNs`, `maxContextLength`,
  pull `completed`/`total`, `durationMs`) is < 2^53. The bindings test and check script fail
  if `bigint` appears.
- **Unified serde mode** (`disable_serde_phases()`): one TS type per Rust type instead of
  `X_Serialize | X_Deserialize` unions. Consequences:
  - `Option<T>` fields export as `field?: T | null` (serde accepts a missing `Option` on
    deserialize). Rust always serializes them as `null`, so readers may treat `undefined`
    like `null` (`x ?? null`).
  - Contract types carry **no** `#[serde(default)]`, which would make the TS field optional.
    Files written by older builds are read with `models::from_json_with_defaults`, which deep-
    merges the stored JSON over `T::default()`; Task 1.1 adds versioned migrations on top.
- **Tagged unions.** `OllamaStreamChunk`, `AgentEvent` and `VoiceEvent` are adjacently tagged
  (`{ type, data }`, variants camelCase) because they have newtype variants carrying strings.
  `MessageBlock` is internally tagged (`{ type, ...fields }`). String unions from §3.2
  (`role`, `status`, `category`, `rightDrawerTab`, `ToolCallStatus`, `ApprovalDecision`,
  `DiffLine.kind`, `source`) are Rust enums with camelCase variants.
- **AppError** serializes as `{ kind: "<Variant>", message }` (PascalCase kinds, e.g.
  `"OllamaUnavailable"`). Generated command wrappers reject with that value (tauri-specta's
  default throwing mode); framework-level failures (unknown command, ACL denial) reject with
  a string. `From<reqwest::Error | io::Error | tauri::Error>` redact `user:pass@` in URLs.
- `VoiceEvent::AudioLevel` is `Vec<f32>` (always 24 values) rather than `[f32; 24]`.
- `ModelSummary.details` mirrors Ollama's `/api/tags` `details` object (`ModelDetails`).
- `AppSettings.modelRoot` defaults to an empty string; Task 0.8 resolves the documented
  backup path on the owner's machine.

## State

`AppState` (`src-tauri/src/state.rs`) holds per-key cancellation tokens with a generation id:
`begin(key)` cancels any previous run for that key, `finish(key, &run)` removes only its own
generation, `cancel(key)` backs `abort_stream` / `agent_abort`.

## Build configuration

- The `tauri` crate feature `protocol-asset` is present iff `app.security.assetProtocol.enable`
  is true (asset scope `$APPLOCALDATA/attachments/**` only). `scripts/check-config.test.ts`
  pins this and the CSP rule that `connect-src` never allows loopback ports.
- Vite 8 `build.rolldownOptions.output.codeSplitting` groups produce `vendor-react` etc.;
  `scripts/check-size.mjs` checks the real `dist/` output.
