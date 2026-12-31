import { describe, expect, it } from 'vitest';
import { MAX_SPEECH_CHARS, toSpeechText } from './speechText';

describe('toSpeechText', () => {
  it('strips markdown, fenced code, links, urls and emojis', () => {
    const raw = '## Summary\n\n- Fixed **App.tsx** in [the link](https://example.com/app) 🎉\n- Run `npm test` 😀\n\n```ts\nconst secret = 1;\n```\nVisit https://example.com\n\nDone.';
    const spoken = toSpeechText(raw);
    expect(spoken).toContain('Summary');
    expect(spoken).toContain('Fixed App.tsx in the link');
    expect(spoken).toContain('Run npm test');
    expect(spoken).toContain('Done.');
    expect(spoken).not.toContain('const secret');
    expect(spoken).not.toContain('https://');
    expect(spoken).not.toMatch(/[*`#🎉😀]|\n/);
  });

  it('keeps plain sentences intact and caps long replies at a sentence boundary', () => {
    expect(toSpeechText('Hello from Slate.')).toBe('Hello from Slate.');
    const long = 'This is useful. '.repeat(200);
    const spoken = toSpeechText(long);
    expect(spoken.length).toBeLessThanOrEqual(MAX_SPEECH_CHARS);
    expect(spoken.endsWith('.')).toBe(true);
    expect(toSpeechText('🎉 😀')).toBe('');
    expect(toSpeechText('')).toBe('');
    expect(toSpeechText('a'.repeat(MAX_SPEECH_CHARS + 1)).length).toBe(MAX_SPEECH_CHARS);
  });
});
