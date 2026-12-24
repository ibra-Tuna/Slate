import { describe, expect, it } from 'vitest';
import { decodePcm16Base64, levelsFromAudioEvent, pcm16Levels } from './audioAnalysis';

const encodePcm16 = (samples: Int16Array): string => {
  let binary = '';
  for (const byte of new Uint8Array(samples.buffer)) binary += String.fromCharCode(byte);
  return btoa(binary);
};

describe('voice audio analysis', () => {
  it('decodes base64 PCM16LE to normalized floats', () => {
    const pcm = new Int16Array([0, 16384, -16384, -32768]);
    const decoded = decodePcm16Base64(encodePcm16(pcm));
    expect(Array.from(decoded).map(v => Math.round(v * 1000) / 1000)).toEqual([0, 0.5, -0.5, -1]);
  });

  it('returns silence for malformed base64', () => {
    expect(decodePcm16Base64('%%%')).toHaveLength(0);
    expect(decodePcm16Base64('')).toHaveLength(0);
    expect(Array.from(pcm16Levels(new Float32Array(0)))).toEqual(new Array(24).fill(0));
  });

  it('splits samples into 24 normalized RMS bins', () => {
    const loud = new Float32Array(2400).fill(0.5);
    const levels = pcm16Levels(loud);
    expect(levels).toHaveLength(24);
    expect(Array.from(levels).every(v => v === 1)).toBe(true);
    const quiet = pcm16Levels(new Float32Array(2400).fill(0.05));
    expect(Array.from(quiet).every(v => v > 0 && v < 0.5)).toBe(true);
  });

  it('normalizes nullable audioLevel events to 24 bins', () => {
    const raw: (number | null)[] = [0.5, null, 2, -1, 0.25];
    const levels = levelsFromAudioEvent(raw);
    expect(levels).toHaveLength(24);
    expect(levels[0]).toBe(0.5);
    expect(levels[1]).toBe(0);
    expect(levels[2]).toBe(1);
    expect(levels[3]).toBe(0);
    expect(levels[4]).toBe(0.25);
    expect(levels[10]).toBe(0);
    expect(levelsFromAudioEvent(null)[0]).toBe(0);
  });
});
