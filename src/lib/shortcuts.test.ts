import { canonical, comboKeys, eventToCombo, formatCombo, isBareKey, ShortcutRegistry } from './shortcuts';

const key = (k: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}) =>
  ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });

describe('shortcuts (SHORT-1)', () => {
  it('canonicalizes modifier order and aliases', () => {
    expect(canonical('shift+ctrl+k')).toBe('Mod+Shift+K');
    expect(canonical('Cmd+,')).toBe('Mod+,');
    expect(canonical('Shift+?')).toBe('?');
    expect(canonical('Ctrl+Shift')).toBeNull();
  });

  it('the recorder captures Ctrl+Shift+K (and ⌘ on macOS); bare modifiers record nothing', () => {
    const reg = new ShortcutRegistry();
    expect(reg.record(key('K', { ctrlKey: true, shiftKey: true }), false)).toBe('Mod+Shift+K');
    expect(reg.record(key('k', { metaKey: true, shiftKey: true }), true)).toBe('Mod+Shift+K');
    expect(reg.record(key('Shift', { shiftKey: true }), false)).toBeNull();
    expect(eventToCombo(key('?', { shiftKey: true }), false)).toBe('?');
  });

  it('flags a duplicate combo in the same scope, and global vs scoped clashes', () => {
    const reg = new ShortcutRegistry();
    reg.register('palette', 'Mod+K');
    reg.register('other', 'Ctrl+K');
    reg.register('composer.send', 'Mod+Enter', 'composer');
    reg.register('global.run', 'Mod+Enter');
    const conflicts = reg.detectConflicts();
    expect(conflicts).toContainEqual({ combo: 'Mod+K', scope: 'global', ids: ['palette', 'other'] });
    expect(conflicts.some(c => c.scope === 'composer' && c.ids.includes('global.run'))).toBe(true);
    expect(reg.conflictsFor('new', 'Mod+K')).toEqual(['palette', 'other']);
  });

  it('rejects bare single-letter combos unless scoped to the voice stage', () => {
    const reg = new ShortcutRegistry();
    expect(isBareKey('M')).toBe(true);
    expect(isBareKey('Shift+M')).toBe(true);
    expect(isBareKey('Mod+M')).toBe(false);
    expect(() => reg.register('mute', 'M')).toThrow(/single-letter/);
    expect(() => reg.register('mute', 'M', 'voiceStage')).not.toThrow();
    expect(() => reg.register('interrupt', 'Space', 'global')).toThrow();
  });

  it('formats per OS', () => {
    expect(formatCombo('Mod+Shift+K', false)).toBe('Ctrl Shift K');
    expect(formatCombo('Mod+Shift+K', true)).toBe('⌘⇧K');
    expect(comboKeys('Escape', false)).toEqual(['Esc']);
  });

  it('CODE-66: uses the physical e.code for non-Latin layouts', () => {
    // Russian "Л" and Greek "Ι" on the physical K key still trigger Ctrl+K.
    expect(eventToCombo({ ...key('Л', { ctrlKey: true }), code: 'KeyK' }, false)).toBe('Mod+K');
    expect(eventToCombo({ ...key('Ι', { ctrlKey: true }), code: 'KeyK' }, false)).toBe('Mod+K');
    // Latin layouts keep e.key (the user's own layout mapping).
    expect(eventToCombo({ ...key('a', { ctrlKey: true }), code: 'KeyQ' }, false)).toBe('Mod+A');
  });
});
