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
| `Ctrl+J` | Toggle terminal |
| `Ctrl+M` | Open voice mode (local voice engines required) |
| `F11` | Fullscreen |
| `Ctrl+T` | New project tab |
| `Ctrl+W` | Close project tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous project tab |
| `Ctrl+Shift+A` | Focus oldest pending approval |
| `F6` | Cycle regions |
| `Esc` | Close the top layer (dialog, palette, menu, drawer) |

## Composer

| Keys | Action |
|---|---|
| `Enter` | Send (queues while streaming) — configurable to `Mod+Enter` in Settings › Interface |
| `Shift+Enter` | New line |
| `Esc` | Close the `@` / `/` menu, else stop streaming |
| `↑` | Edit last message (when the composer is empty) |
| `@` | File mention menu |
| `/` | Slash-command menu |

## Approvals

| Keys | Action |
|---|---|
| `Enter` / `Esc` | Allow / Deny the focused approval card |
| `A` | Always allow (session) |
| `Ctrl+Shift+A` | Focus the oldest pending approval |

## Panels and tree

- **File tree:** `↑`/`↓` move, `→` expand or enter folder, `←` collapse or go to parent, `Home`/`End`
  jump, `Enter`/`Space` open file or toggle folder.
- **Tabs:** `Delete` on a focused tab closes it; the right-click menu has Close / Close others.
- **Splitters:** arrow keys move the divider; `Enter` or double-click resets it.
- **Menus:** `Shift+F10` or the Menu key opens Slate's own context menu on messages, file rows,
  tabs, links and selections.

## Voice stage
`Ctrl+M` opens the local voice stage. Inside it: `M` mutes/unmutes in hands-free mode, `Space`
interrupts, `Esc` closes the stage, and `Ctrl+Shift+E` ends a live voice session. The composer
microphone button (`Dictate into message`) starts dictation: finalized speech appends to the draft
and never auto-sends; click `Stop dictation` to cancel without changing the draft. Voice needs local
Parakeet Ultra ONNX (STT) and Chatterbox Nano v2 ONNX (TTS) models in the Model folder (see
[SETUP.md](SETUP.md)); missing DirectML or models show a typed error with Retry / Voice settings.
## Unavailable (shown in the palette as "Coming soon")

These have entries in the command registry but no working action in v0.4.1: `New session`
(`Ctrl+N`), `Open folder…`, `Export thread`, `Clear thread`, `Compact thread`, `Save checkpoint`
(use the History pane button).
