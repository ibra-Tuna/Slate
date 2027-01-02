# Slate patch for `chatterbox-rs` 0.2.0

This is the upstream `chatterbox-rs` 0.2.0 crate (MIT OR Apache-2.0; see `LICENSE-MIT` and
`LICENSE-APACHE`) with two small local changes:

- `src/models/language_model.rs`: add `KvCacheDevice::Dml { device_id }`, which allocates the
  language model's KV cache with ONNX Runtime's DirectML device allocator (`AllocationDevice::DIRECTML`)
  instead of host memory.
- `src/chatterbox_turbo.rs`: add `ChatterboxTurbo::generate_with_voice_cancellable(..., cancelled)`
  and `Error::Cancelled`. The autoregressive loop checks the callback before every token step and
  around the decoder run, so a barge-in/cancel stops speech promptly instead of waiting for the
  whole sentence to finish. `generate_with_voice` delegates to it with `|| false`.

## Performance measurements that led to the current placement

Measured on the owner's GTX 1060 6 GB (debug DirectML build, 24 kHz Chatterbox Nano v2 FP32):

| Pipeline (same text/settings) | Warm 2.80 s reply | Realistic 9.0 s reply |
|---|---|---|
| Language model + embed on DirectML, CPU KV cache | RTF 1.83 | RTF 1.67 |
| Language model on DirectML, DirectML KV cache | RTF 1.36 | RTF 1.38–1.40 |
| Language model + embed on ORT CPU EP, CPU KV cache (current) | RTF 0.62–0.67 | RTF 0.54–0.71 |

The DirectML KV cache is a real ~25% improvement over CPU KV for the GPU language-model path (and
the generated speech-token counts/sample durations matched the CPU-KV path), but the language model
is a single-token, 12-layer graph where DirectML pays per-node dispatch overhead (~13 ms/token on
the CPU EP vs ~38 ms/token on DirectML in our profile). Slate therefore runs the language model and
token embedder on the ORT CPU EP (also keeping their weights out of the shared 6 GB VRAM budget
while Ollama is resident) and keeps the convolutional speech encoder/decoder on DirectML. The DML
KV variant remains available in this vendored crate for GPU-LM experiments/other configurations.
Switching the language model/embedder back to DirectML needs only the session builders in
`src-tauri/src/services/voice/tts.rs`.

Pinned in `src-tauri/Cargo.toml` with `[patch.crates-io]`. To update upstream, re-apply the
`KvCacheDevice::Dml` variant and `generate_with_voice_cancellable`/`Error::Cancelled` and keep this
file/notice with the vendored source.
