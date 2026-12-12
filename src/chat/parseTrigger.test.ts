import { describe, expect, it } from 'vitest';
import { applyTrigger, parseTrigger } from './parseTrigger';

describe('parseTrigger (CHAT-4)', () => {
  it('opens only at the start of a token', () => {
    expect(parseTrigger('@', 1)).toEqual({ kind: '@', start: 0, query: '' });
    expect(parseTrigger('check @src/a', 12)).toEqual({ kind: '@', start: 6, query: 'src/a' });
    expect(parseTrigger('/tes', 4)).toEqual({ kind: '/', start: 0, query: 'tes' });
    expect(parseTrigger('run\n/te', 7)).toEqual({ kind: '/', start: 4, query: 'te' });
  });
  it('ignores paths, mail addresses and finished tokens', () => {
    expect(parseTrigger('please check src/design/', 24)).toBeNull();
    expect(parseTrigger('me@example.com', 14)).toBeNull();
    expect(parseTrigger('/usr/bin', 8)).toBeNull();
    expect(parseTrigger('/test ', 6)).toBeNull();
    expect(parseTrigger('', 0)).toBeNull();
  });
  it('uses the caret, not the end of the text', () => {
    expect(parseTrigger('@ab rest', 3)).toEqual({ kind: '@', start: 0, query: 'ab' });
    expect(parseTrigger('@ab rest', 6)).toBeNull();
  });
  it('replaces from the token start to the caret', () => {
    const t = parseTrigger('run /tes now', 8)!;
    expect(applyTrigger('run /tes now', 8, t, '/test')).toEqual({ text: 'run /test now', caret: 10 });
    const t2 = parseTrigger('/tes', 4)!;
    expect(applyTrigger('/tes', 4, t2, '/test')).toEqual({ text: '/test ', caret: 6 });
  });
});
