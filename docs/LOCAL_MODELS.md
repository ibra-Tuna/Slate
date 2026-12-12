# Local models

Slate talks to Ollama. The owner's local GGUFs are registered under four stable aliases. Weights stay where they are;
Ollama stores only small manifests that point at the original files plus its own blob copies as needed
(`ollama create` from a GGUF path copies the weights into Ollama's store, so budget disk for it; this is Ollama's behavior, unverified here).

Default folder (change it to where your GGUF files are; see "Point Slate at your models" below): `C:\Users\<you>\Documents\Slate-Models`
Override: env `SLATE_MODEL_ROOT` or `-ModelRoot` / `--model-root`.

| Alias | Model | File pattern (searched recursively, case-insensitive) | Modelfile |
|---|---|---|---|
| `slate-chat` | Qwen3.5-4B Uncensored Aggressive, Q4_K_M | `*Qwen3.5-4B*Q4_K_M*.gguf` (not mmproj) | `modelfiles/slate-chat.Modelfile` |
| `slate-router` | LFM2.5-230M, Q8_0 | `*LFM2.5-230M*Q8_0*.gguf` | `modelfiles/slate-router.Modelfile` |
| `slate-tool` | LFM2.5-1.2B Nova function calling, Q4_K_M | `*LFM2.5-1.2B*Nova*Q4_K_M*.gguf` | `modelfiles/slate-tool.Modelfile` |
| `slate-vision` | Qwen2.5-VL-3B Instruct Q4_K_M + mmproj Q8_0 | `*Qwen2.5-VL-3B*Q4_K_M*.gguf` + `*mmproj*Qwen2.5-VL-3B*Q8_0*.gguf` | `modelfiles/slate-vision.Modelfile` |

The roadmap (D-4) only requires chat and vision in v1; router and tool are imported too because the files exist. Use `-Only chat,vision` to skip them.

## Point Slate at your models

Your GGUF files can live anywhere. Set the folder once and every script and the app use it:

```powershell
setx SLATE_MODEL_ROOT "D:\path\to\your\models"     # then open a new terminal
scripts\import-local-models.ps1 -DryRun
```

Or pass `-ModelRoot` to the script. The app's Settings page shows the same folder. Keep the names of the GGUF files as they are; the import matches on them.

## What the import does

1. Locate each GGUF by pattern; report any that are missing.
2. If `MANIFEST.json` is in the model root (or its parent) check SHA-256 for the files it lists. A mismatch blocks that model. Manifest shape is guessed (list or map of path + sha256); files without an entry are warned about, not blocked. Needs `node` for the `.sh` version.
3. Render the Modelfile with the absolute path, run `ollama create`.
4. Vision only: confirm `ollama show` reports `vision`.
5. `ollama list`, then a one-word `ollama run` smoke prompt per model.

All Modelfiles set `num_ctx 4096` (6 GB card; a larger context grows the KV cache and can push layers to CPU).

## Facts checked in Ollama docs, and what is not verified

- GGUF import with `FROM <path>.gguf`, optional `TEMPLATE`, `PARAMETER stop`, `PARAMETER num_ctx`: documented.
- Ollama docs do **not** describe importing a vision model from a separate mmproj GGUF, and its new engine ships Qwen2.5-VL as a self-contained model.
  `slate-vision.Modelfile` therefore tries two `FROM` lines (weights, then projector). If Ollama refuses or does not report `vision`,
  the script falls back to `ollama pull qwen2.5vl:3b` then `ollama cp` to `slate-vision` and says so loudly. Whether the two-FROM form works is **unknown until run on real Ollama**.
  Roadmap D-4 says to ask the owner before accepting a switch to official models permanently; use `-NoFallback` to disable the automatic fallback.
- Qwen3.5 in Ollama uses a built-in renderer/parser (the official `qwen3.5:4b` page shows only `{{ .Prompt }}` as template, plus vision, tools and thinking). The Modelfile sets
  `RENDERER qwen3.5` / `PARSER qwen3.5`, which the public Modelfile page does not document; the script retries without them using a plain ChatML `TEMPLATE`
  (works for chat; tool calls and thinking blocks may not be parsed). Reports of Qwen3.5 tool-call problems in Ollama exist (ollama/ollama#14493). Unverified here.
- The `slate-router` / `slate-tool` ChatML templates follow LFM2's `<|im_start|>` format from memory; unverified.
- The official fallback for chat is `qwen3.5:4b` (3.3 GB + 2.6 GB projector, so it is bigger than the local text-only file); `qwen2.5vl:3b` is 3.2 GB.

## Later phases (documented only, not imported)

- STT: `stt\parakeet-ultra\` (ONNX, Parakeet TDT 0.6B, English).
- TTS: `tts\chatterbox-nano-v2\` (ONNX, Chatterbox Nano).
Both are loaded by the app through ONNX Runtime, not Ollama; see the roadmap (Task 4.7). Nothing to import now.
