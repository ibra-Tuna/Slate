# Slate patch for `chatterbox-rs` 0.2.0

This is the upstream `chatterbox-rs` 0.2.0 crate (MIT OR Apache-2.0; see `LICENSE-MIT` and
`LICENSE-APACHE`) with one small local change in `src/models/language_model.rs`:

- add `KvCacheDevice::Dml { device_id }`, which allocates the language model's KV cache with
  ONNX Runtime's DirectML device allocator (`AllocationDevice::DIRECTML`) instead of host memory.

Slate's Chatterbox Nano v2 TTS runs its FP32 graphs on DirectML on Windows. Keeping the KV
cache on the same device avoids copying the growing cache across the PCIe bus on every generated
token. Measured on the owner's GTX 1060 6 GB (debug build, warm 2.8 s utterance): RTF improved
from ~1.6 to ~1.4 and time-to-first-audio / cancellation latency dropped accordingly, with the
same audio sample counts and the same Parakeet transcript round-trip.

Pinned in `src-tauri/Cargo.toml` with `[patch.crates-io]`. To update upstream, re-apply the
`KvCacheDevice::Dml` variant and keep this file/notice with the vendored source.
