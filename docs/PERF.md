# Performance notes

Measured on 2026-12-13 on the owner's Windows machine, commit `63036e3` (v0.2.0 work).
Every row names how it was measured; unmeasured rows are listed at the end rather than guessed.

## Bundle (frontend, production build)

`npm run build` then measured on `dist/`; gzip from `npm run check:size`.

| Metric | Value | Method |
|---|---|---|
| Entry JS, gzip | 199.4 KB | `check-size` budget gate (limit 200 KB) |
| All JS, raw | 1256 KB across 25 files | `Get-ChildItem dist -Recurse *.js` summed |
| Largest lazy chunk | `vendor-codemirror` 277 KB | same listing, sorted |
| All CSS, raw | 233.9 KB across 9 files | same listing, `*.css` |
| `dist/` total | 1.77 MB | same listing, all files |

The entry budget is the only enforced number; new Settings UI (provider guide) lives in the
lazy `SettingsView` chunk and does not change the entry beyond noise (199.3 -> 199.4 KB).

## Not measured yet

These need the installed 0.2.0 build and a real model, so they belong to the release smoke step:

- Cold start to first paint (installed app).
- First-token latency, local model (`slate-chat`) and Groq free model.
- Idle RSS after one conversation.

Record them here once measured; do not copy numbers from a different build.
