import { describe, expect, it } from 'vitest';
import { keyToBytes } from './keys';
import { VtScreen } from './VtScreen';

const key = (k: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean }> = {}) => ({
  key: k, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...mods,
});

describe('terminal keys', () => {
  it('maps Enter, arrows, Tab/Shift+Tab, Ctrl+C, Alt+Arrow and ignores Meta', () => {
    expect(keyToBytes(key('Enter'))).toBe('\r');
    expect(keyToBytes(key('ArrowUp'))).toBe('\x1b[A');
    expect(keyToBytes(key('Tab'))).toBe('\t');
    expect(keyToBytes(key('Tab', { shiftKey: true }))).toBe('\x1b[Z');
    expect(keyToBytes(key('c', { ctrlKey: true }))).toBe('\x03');
    expect(keyToBytes(key('ArrowUp', { altKey: true }))).toBe('\x1b\x1b[A');
    expect(keyToBytes(key('k', { metaKey: true }))).toBeNull();
  });
});

describe('VtScreen', () => {
  it('answers device status and device attribute queries', () => {
    const vt = new VtScreen(20, 5);
    const replies: string[] = [];
    vt.onReply = d => replies.push(d);
    vt.writeText('\x1b[2;3H\x1b[6n\x1b[c');
    expect(replies).toEqual(['\x1b[2;3R', '\x1b[?1;2c']);
  });

  it('clamps huge CSI repetitions instead of blowing up (CODE-71)', () => {
    const vt = new VtScreen(10, 3);
    vt.writeText('a\x1b[99999999Lb');
    expect(vt.totalLines).toBeGreaterThanOrEqual(3);
    expect(vt.cursor.y).toBeLessThan(3);
  });

  it('resets screen, cursor, colours and modes on reset/clear (CODE-79)', () => {
    const vt = new VtScreen(10, 4);
    vt.writeText('\x1b[?25l\x1b[?1049h\x1b[?2004h');
    expect(vt.isAlternate).toBe(true);
    expect(vt.bracketedPasteEnabled).toBe(true);
    expect(vt.cursorVisible).toBe(false);
    vt.clear();
    expect(vt.isAlternate).toBe(false);
    expect(vt.bracketedPasteEnabled).toBe(false);
    expect(vt.cursorVisible).toBe(true);
    expect(vt.cursor).toEqual({ x: 0, y: 0 });
  });

  it('keeps a saved cursor inside the resized screen', () => {
    const vt = new VtScreen(10, 20);
    vt.writeText('\x1b[15;1H\x1b7\x1b[?1049h\x1b[?1049l\x1b8');
    vt.resize(10, 5);
    vt.writeText('\x1b8X');
    expect(vt.cursor.y).toBeLessThan(5);
    expect(vt.totalLines).toBeGreaterThanOrEqual(5);
  });

  it('grows and trims scrollback in one block (SPEED-6)', () => {
    const vt = new VtScreen(5, 2, 10);
    for (let i = 0; i < 1100; i++) vt.writeText('x\r\n');
    expect(vt.scrollback.length).toBeLessThanOrEqual(1010);
    expect(vt.totalLines).toBe(vt.scrollback.length + 2);
  });
});
