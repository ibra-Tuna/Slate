import { AUDIO_LEVEL_BINS } from './voiceStore';

const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value);

/** Decodes base64 24 kHz mono PCM16LE (the `speechAudioChunk` payload) to floats in [-1, 1]. */
export function decodePcm16Base64(payload: string): Float32Array {
  if (!payload) return new Float32Array(0);
  let binary: string;
  try {
    if (typeof globalThis.atob !== 'function') return new Float32Array(0);
    binary = globalThis.atob(payload);
  } catch {
    return new Float32Array(0);
  }
  const sampleCount = Math.floor(binary.length / 2);
  const samples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    const lo = binary.charCodeAt(i * 2);
    const hi = binary.charCodeAt(i * 2 + 1);
    const raw = (hi << 8) | lo;
    const signed = raw >= 0x8000 ? raw - 0x10000 : raw;
    samples[i] = signed / 32768;
  }
  return samples;
}

/** Splits samples into 24 RMS bins normalized like the Rust pipeline (`rms * 6`, clamped). */
export function pcm16Levels(samples: Float32Array, bins = AUDIO_LEVEL_BINS): Float32Array {
  const out = new Float32Array(bins);
  const n = samples.length;
  if (n === 0 || bins <= 0) return out;
  for (let bin = 0; bin < bins; bin += 1) {
    const start = Math.floor((bin * n) / bins);
    const end = Math.max(start + 1, Math.floor(((bin + 1) * n) / bins));
    const stop = Math.min(n, end);
    let sum = 0;
    for (let i = start; i < stop; i += 1) {
      const v = samples[i] ?? 0;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / Math.max(1, stop - start));
    out[bin] = Math.min(1, rms * 6);
  }
  return out;
}

/** Copies an `audioLevel` event (24 values, nullable) into a fixed-size normalized buffer. */
export function levelsFromAudioEvent(values: ReadonlyArray<number | null | undefined> | null | undefined, bins = AUDIO_LEVEL_BINS): Float32Array {
  const out = new Float32Array(bins);
  if (!values) return out;
  for (let i = 0; i < bins; i += 1) {
    const value = values[i];
    out[i] = typeof value === 'number' && Number.isFinite(value) ? clamp01(value) : 0;
  }
  return out;
}
