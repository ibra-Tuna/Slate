# Changelog

Notable changes to Slate, newest first. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions use
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.0] - 2026-12-13

### Added

- **Cloud models.** Settings → Cloud adds OpenAI, Anthropic, OpenRouter, Groq or any
  OpenAI-compatible endpoint. Cloud models appear next to local ones in the composer picker.
  Keys go straight into the OS keychain (Windows Credential Manager, macOS Keychain, Secret
  Service) and are read by the Rust core, never by the window; a saved key shows only its last
  four characters. Requests are proxied through Rust so every provider reply streams as the
  same channel Ollama uses, and plain `http` is accepted only on this machine. Ids use the
  `cloud:<provider>:<model>` form so they cannot collide with Ollama tags.
- **Provider model discovery.** Settings → Cloud gets a **Fetch models** action that asks the
  provider for its model ids and proves the saved key works without sending a chat turn; a
  missing key disables it, and failures name the cause (rejected key, no model list, unreachable).
- **Provider guide.** Every API-key provider is documented in Settings → Cloud (key page,
  endpoint, auth shape, free options, verified date) and in `docs/PROVIDERS.md`. Groq ships
  free-plan models only; the Llama 3 ids are Enterprise and are not offered.
- **Custom right-click menu.** Messages, file rows, project tabs, links and selections get
  Slate's own menu (copy message/reply, copy path, copy link, close tab/others, select all,
  command palette, inspector, settings). Text fields and the terminal keep the native menu.
  `Shift+F10` and the Menu key open it from the keyboard.
- **Animated view changes.** Switching project tabs or moving between Chat, Models and
  Settings cross-fades the stage without remounting the transcript.
- **Inspector toggle in the title bar**, beside the window controls.
- **Cloud-aware labels.** The composer chip, chat header, message metadata and runtime
  popover show the provider or plain model name instead of the raw `cloud:` id.
- **New application icon** generated from `icons/app-icon.svg`, with the full Windows and
  macOS icon set rebuilt.

### Changed

- **Boot intro** always plays its 4.2 s canvas sequence (dot-matrix decode into the ambient
  wave). The "click to skip" hint is gone; reduced motion still gets a static mark.
- **Empty state to chat.** The first message morphs the composer capsule itself into the
  bottom dock with a Web Animations FLIP, so the dock padding difference no longer makes it
  jump.
- **Rail state.** A closed side panel no longer highlights its rail button; the ink pill is
  the only open-state cue.
- **Theme switch** lives only in Settings → Appearance, so the title bar stays focused on
  window and inspector controls.
- **Settings that previously did nothing now work:** the send key (plain Enter or
  Ctrl/⌘+Enter), message alignment, and the code font (JetBrains Mono or System mono).
  The startup toggle is disabled with a note that workspace restore is still pending rather
  than pretending to work.
- **Profiles, longer tab close and stage timings** were tuned so exits feel deliberate
  instead of abrupt.
- **README** documents opt-in cloud models and adds a Cloud screenshot; screenshot gallery
  refreshed for the empty state, Settings and the new Cloud section.

### Fixed

- **Animations died after maximizing.** A theme wipe that was interrupted while the window
  was occluded or maximized could leave `theme-switching` on forever and switch off every
  transition. The cleanup is now token-guarded and always runs on a timer, not only through
  `requestAnimationFrame` or `ViewTransition.finished`.
- **The preload gate could stick** for the same reason; a timer plus visibility, focus and
  resize wake-ups now clear it.
- **Cloud failures say something useful.** Browser network errors become "Could not reach
  the provider..." instead of a bare "Failed to fetch".
- **Removing a cloud provider** clears the default model when it pointed at that provider.
- **Message metadata** no longer shows the raw provider id after a cloud reply.

### Security

- Cloud API keys are stored in the app profile's `localStorage`, not the OS keychain, and
  are sent only to the base URL entered for that provider. The Cloud section states this
  in the UI. CSP `connect-src` allows `https:` plus loopback HTTP for local-compatible
  endpoints.

### Known gaps

- Cloud replies stream as text; tools, approvals and image attachments still require a
  local model.
- Voice, the dev server/proxy and worktree tabs remain open in [docs/PLAN.md](docs/PLAN.md).
