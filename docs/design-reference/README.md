# Design reference files

- `slate_workspace.html`, `styles.css`, `app.js` — static design reference for the Slate
  workspace shell. The icon sprite in `slate_workspace.html` uses Lucide geometry; its ISC
  licence text is in [`LICENSE-lucide.txt`](LICENSE-lucide.txt). The shipping app uses its own
  icon set (`icons/src` → `src/design/icons`) and does not depend on this page.
- **Editable design file (not yet exported into this folder):** the design lives in Penpot as the
  project **"Karen Project"** (file id `7d5e2cb5-c062-80eb-8009-092e4832bfa5`, owned by the
  repository owner). Penpot has no automatic export checked into the repository yet; if you
  change the design file, export the pages to this folder (`.pen` or PNG/PDF) and commit them.
  The design intent captured from that file is recorded in [`DECISIONS.md`](../../DECISIONS.md).
