import { waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AppSettings } from '../../shared/bindings';
import { createAppStore } from '../../store/createAppStore';
import { defaultSettings } from '../../store/defaults';
import { isAvailable } from '../../lib/capabilities';
import {
  NON_ROW_KEYS, rowById, searchSettingRows, SETTING_ROWS, type SettingRowSpec,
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
  schemaVersion: 3,
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  allowRemoteOllama: true,
  defaultModel: 'slate-vision',
  contextLength: 65536,
  autoFitContext: false,
  memoryProfile: 'low',
  thinkingSetting: 'on',
  keepAlive: '2h',
  modelRoot: 'D:\\models',
  modelRoles: { mode: 'manual', chat: 'slate-chat', tool: null, router: null, vision: 'slate-vision', embeddings: null },
  contextSafety: { warnRatio: 0.9, reserveTokens: 4096, dropOldestTurn: false },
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
  'voice.sttEngine': 'parakeet',
  'voice.sttModel': 'parakeet-tdt',
  'voice.ttsEngine': 'chatterbox',
  'voice.voiceId': 'nano-voice-1',
  'voice.vadEnabled': false,
  'voice.vadSensitivity': 0.8,
  'voice.autoSpeak': false,
  'voice.pushToTalk': true,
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
    expect(KEYS).toHaveLength(51);
    expect(new Set(KEYS).size).toBe(51);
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

  it('has one Default model row, in Models', () => {
    const rowsForModel = rows.filter(row => row.label === 'Default model');
    expect(rowsForModel.map(row => row.id)).toEqual(['general.defaultModel']);
    expect(rowsForModel.map(row => row.section)).toEqual(['models']);
    expect(rows.find(row => row.id === 'general.modelRoot')?.section).toBe('models');
  });

  it('leaves voice controls ungated now that the voice commands are wired', () => {
    const gated = rows.filter(row => row.gate);
    expect(gated.map(row => row.id)).toEqual([]);
    expect(isAvailable('voice')).toBe(true);
  });

  it('searches labels, hints, keywords and keys across sections', () => {
    const ids = (q: string) => searchSettingRows(q).map(row => row.id);
    expect(ids('')).toEqual([]);
    expect(ids('   ')).toEqual([]);
    expect(ids('visualizer')).toEqual(['voice.visualizer']);
    expect(ids('MODEL FOLDER')).toContain('general.modelRoot');
    expect(ids('shortcut')).toContain('interface.hints');
    expect(ids('ui.startup')).toEqual(['interface.startup']);
    expect(ids('thinking')).toContain('general.thinking');
    expect(ids('router')).toContain('agent.modelRoles');
    expect(ids('zzzz')).toEqual([]);
  });
});
