import { waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AppSettings } from '../../shared/bindings';
import { createAppStore } from '../../store/createAppStore';
import { defaultSettings } from '../../store/defaults';
import { isAvailable } from '../../lib/capabilities';
import {
  gateReason, NON_ROW_KEYS, rowById, searchSettingRows, SETTING_ROWS, type SettingRowSpec,
} from './registry';

/** Leaves of the shape the Rust core persists: appearance/ui/voice nest once, maps stay whole. */
function leaves(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    const nested = value !== null && typeof value === 'object' && !Array.isArray(value);
    return nested && ['appearance', 'ui', 'voice'].includes(key)
      ? leaves(value as Record<string, unknown>, path)
      : [path];
  });
}

const KEYS = leaves(defaultSettings() as unknown as Record<string, unknown>);

/** One honest non-default value per key; the round-trip test writes and reads each in turn. */
const SAMPLES: Record<string, unknown> = {
  schemaVersion: 2,
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  allowRemoteOllama: true,
  defaultModel: 'slate-vision',
  contextLength: 65536,
  thinkingSetting: 'on',
  keepAlive: '2h',
  modelRoot: 'D:\\models',
  autoApproveReads: false,
  autoApproveEdits: true,
  autoApproveShell: true,
  shellAllowlist: ['npm test', 'git status'],
  allowOutsideWorkspace: true,
  maxToolSteps: 40,
  shortcuts: { 'view.inspector': 'Mod+Alt+I' },
  enabledSkills: { 'skills/pdf.md': 'abc123' },
  'appearance.theme': 'sand',
  'appearance.followSystem': true,
  'appearance.density': 'spacious',
  'appearance.fontSize': 16,
  'appearance.reduceMotion': 'reduce',
  'appearance.monoFont': 'System',
  'appearance.userAlign': 'left',
  'ui.drawerOpen': false,
  'ui.drawerWidth': 320,
  'ui.leftPane': 'files',
  'ui.inspectorOpen': true,
  'ui.inspectorWidth': 400,
  'ui.terminalOpen': true,
  'ui.terminalHeight': 200,
  'ui.sendKey': 'ctrlEnter',
  'ui.confirmDestructive': false,
  'ui.showHints': false,
  'ui.language': 'fr',
  'ui.startup': 'newSession',
  'voice.inputDeviceId': 'mic-2',
  'voice.outputDeviceId': 'speaker-2',
  'voice.micGain': 0.5,
  'voice.style': 'wave',
  'voice.startMinimized': true,
};

const rows = SETTING_ROWS as readonly SettingRowSpec[];
const readPath = (settings: AppSettings, path: string): unknown =>
  path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], settings);
const patchFor = (path: string, value: unknown) => {
  const [head, tail] = path.split('.');
  return (tail ? { [head!]: { [tail]: value } } : { [head!]: value }) as never;
};

describe('settings registry', () => {
  it('owns every persisted key exactly once, or explains why it has no row', () => {
    const owned = new Map<string, string>();
    for (const row of rows) {
      for (const key of row.keys) {
        expect(owned.has(key), `${key} is claimed by ${owned.get(key)} and ${row.id}`).toBe(false);
        expect(KEYS, `${row.id} points at a key the core does not persist`).toContain(key);
        owned.set(key, row.id);
      }
    }
    for (const key of KEYS) {
      const covered = owned.has(key) || key in NON_ROW_KEYS;
      expect(covered, `${key} has no row and no NON_ROW_KEYS reason`).toBe(true);
    }
    for (const [key, reason] of Object.entries(NON_ROW_KEYS)) {
      expect(KEYS, `NON_ROW_KEYS lists ${key}, which is not persisted`).toContain(key);
      expect(owned.has(key), `${key} has a row, so drop it from NON_ROW_KEYS`).toBe(false);
      expect(reason.length, `${key} needs a written reason`).toBeGreaterThan(20);
    }
    expect(KEYS).toHaveLength(40);
    expect(new Set(KEYS).size).toBe(40);
  });

  it('has a sample for every key, and every row id is unique', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual([...KEYS].sort());
    expect(new Set(rows.map(row => row.id)).size).toBe(rows.length);
    for (const row of rows) expect(rowById(row.id as never)).toBe(row);
  });

  it.each(KEYS)('%s survives the store and a reloaded settings file', async path => {
    const persisted: AppSettings[] = [];
    const store = createAppStore({ backend: { persistSettings: s => { persisted.push(s); }, persistDelayMs: 1 } });
    const sample = SAMPLES[path];
    store.getState().updateSettings(patchFor(path, sample));
    expect(readPath(store.getState().settings, path)).toEqual(sample);

    await waitFor(() => expect(persisted).toHaveLength(1));
    const reloaded = createAppStore();
    reloaded.getState().hydrateSettings(JSON.parse(JSON.stringify(persisted[0])) as AppSettings);
    expect(readPath(reloaded.getState().settings, path)).toEqual(sample);
  });

  it('gates only controls the build cannot serve, each with a reason', () => {
    const gated = rows.filter(row => row.gate);
    expect(gated.map(row => row.id).sort()).toEqual([
      'interface.startup', 'voice.mode', 'voice.startMinimized', 'voice.visualizer',
    ]);
    for (const row of gated) {
      const reason = gateReason(row.gate!);
      expect(reason.length, `${row.id} reason`).toBeGreaterThan(20);
      if ('capability' in row.gate!) expect(isAvailable(row.gate.capability)).toBe(false);
    }
  });

  it('searches labels, hints, keywords and keys across sections', () => {
    const ids = (q: string) => searchSettingRows(q).map(row => row.id);
    expect(ids('')).toEqual([]);
    expect(ids('   ')).toEqual([]);
    expect(ids('visualizer')).toEqual(['voice.visualizer']);
    expect(ids('MODEL FOLDER')).toContain('general.modelRoot');
    expect(ids('shortcut')).toContain('interface.hints');
    expect(ids('ui.startup')).toEqual(['interface.startup']);
    expect(ids('zzzz')).toEqual([]);
  });
});
