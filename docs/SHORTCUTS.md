# Keyboard shortcuts

`Mod` is **Ctrl** on Windows and Linux, **⌘** on macOS. `?` opens the in-app sheet (generated from
the same command registry and contextual key table as this page).

## Global

| Keys | Action |
|---|---|
| `Ctrl+K` | Command palette |
| `Ctrl+,` | Settings |
| `?` | Keyboard shortcuts sheet |
| `Ctrl+B` | Toggle threads / left panel |
| `Ctrl+1` | Threads pane |
| `Ctrl+2` | History pane |
| `Ctrl+3` | Files pane |
| `Ctrl+I` | Toggle inspector |
| `Ctrl+`` (Ctrl + backquote) | Toggle terminal (also `Ctrl+J`) |
| `Ctrl+M` | Open voice mode (local voice engines required) |
| `Ctrl+Shift+E` | End voice mode |
| `F11` | Fullscreen |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | Zoom in / out / reset (whole window) |
| `Ctrl+T` | New project tab |
| `Ctrl+W` | Close project tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous project tab |
| `Ctrl+Shift+A` | Focus oldest pending approval (in voice mode, minimizes the voice panel to the pill first) |
| `F6` / `Shift+F6` | Cycle regions forward / backward (rail, drawer, chat, inspector, terminal) |
| `Esc` | Close the top layer (dialog, palette, menu, drawer) |

## Composer

| Keys | Action |
|---|---|
| `Enter` | Send (queues while streaming) — configurable to `Mod+Enter` in Settings › Interface |
| `Shift+Enter` | New line |
| `Esc` | Close the `@` / `/` menu, else stop streaming |
| `↑` | Edit last message (when the composer is empty) |
| `@` | File mention menu |
| `/` | Built-in command menu (see below) |

### Slash commands

Type `/` in the composer to filter the built-in commands; `Enter` inserts the highlighted command,
then send. No external skill host or `list_skills` call is used.

| Command | Action |
|---|---|
| `/plan` | Toggle Plan mode (read-only) for this tab; edits, shell and OS actions are refused |
| `/compact` | Summarize older messages for the model (full history stays visible in the thread; local models only) |
| `/new` | Start a new session in this tab |
| `/model <name>` | Switch the model for this tab; `/model` lists the current/available models |
| `/review` | Open the Review (Changes) inspector pane |
| `/init` | Ask the agent to create an `AGENTS.md` in the open project folder |

The **Plan/Build** chip beside the model picker toggles the same per-tab read-only mode. Model
picks in the composer apply to the current tab instead of changing the saved default model.

## Approvals

| Keys | Action |
|---|---|
| `Enter` / `Esc` | Allow / Deny the focused approval card |
| `A` | Allow for this session |
| `Ctrl+Shift+A` | Focus the oldest pending approval |

## Panels and tree

- **File tree:** `↑`/`↓` move, `→` expand or enter folder, `←` collapse or go to parent, `Home`/`End`
  jump, `Enter`/`Space` open file or toggle folder.
- **Tabs:** `Delete` on a focused tab closes it; the right-click menu has Close / Close others.
- **Splitters:** arrow keys move the divider; `Enter` or double-click resets it.
- **Menus:** `Shift+F10` or the Menu key opens Slate's own context menu on messages, file rows,
  tabs, links and selections.

## Voice panel
`Ctrl+M` (or the composer voice button) replaces the composer with the in-flow voice panel on Chat.
Inside it: `M` mutes/unmutes in hands-free mode, `Space` interrupts, `Esc` closes the panel, and
`Ctrl+Shift+E` ends a live voice session. `Type instead` shows the text composer and mutes the mic;
`Use voice` (or the title-bar pill) reopens the panel and resumes listening. Minimize moves the
session to the title-bar pill; on Settings/Models only the pill shows and clicking it returns to
Chat and reopens the panel. Settings → Voice owns devices, gain, VAD, visualizer style, models and
auto-speak. The composer microphone button (`Dictate into message`) starts dictation: finalized
speech appends to the draft and never auto-sends; sending flushes any pending utterance; click
`Stop dictation` to cancel without changing the draft. Voice needs local Parakeet Ultra ONNX (STT)
and Chatterbox Nano v2 ONNX (TTS) models in the Model folder (see [SETUP.md](SETUP.md)); missing
DirectML or models show a typed error with Retry.

Voice sessions belong to the tab and conversation where they started. Switching tabs, chats or
workspaces keeps speech with that owner; the panel/pill shows the owner and offers **Move here** to
return ownership to the active chat. Auto-speak only plays while the owner conversation is active.
Closing the owner tab/conversation stops or clears its voice session safely.

Hands-free barge-in works while Slate is generating or speaking: start speaking and Slate stops the
owner conversation's response and playback, then captures your new request through the same voice
session. To reject Slate's own voice and ordinary noise, the backend watches a rolling noise floor
and, while audio is audible, pauses playback briefly (echo probe) to verify that speech persists
without the assistant's echo; a false alarm resumes playback and raises an echo guard. Practical
limits: with open speakers at high volume or a very noisy room, a quiet user voice may not exceed the
echo/noise gate; headphones or a close microphone give the most reliable hands-free interruption.
`Space`, **Interrupt**, and push-to-talk remain manual alternatives. Push-to-talk release flushes
the last phrase; muting or switching to `Type instead` never auto-interrupts.

Context compaction: when a long chat nears the effective model budget, Slate can summarize older
messages locally; `/compact` or **Compact context** in the Session menu/runtime popover runs it
manually. The banner above the transcript lets you inspect the summary, recompact or remove it, and
Cancel stops an in-flight run. Full messages are never deleted. Compaction uses a local model only;
cloud-model compaction is refused with a clear message.
