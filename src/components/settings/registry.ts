import { unavailableReason, type CapabilityName } from '../../lib/capabilities';
import { fuzzyScore } from '../../lib/fuzzy';
import type { SettingsSection } from './viewStore';

/**
 * Settings registry (UI-REVAMP P5-A1): one entry per settings row, holding the copy, the
 * persisted keys it edits and whether the backend can serve it. Rows read their label and hint
 * from here, so a control cannot drift away from its contract; `registry.test.ts` keeps every
 * persisted key owned by exactly one row (or listed in `NON_ROW_KEYS` with a reason).
 */

/** Why a row is not interactive: a capability flag, or a literal build-level reason. */
export type RowGate = { capability: CapabilityName } | { reason: string };

/** Nav order and labels; search results group by the same list. */
export const SETTINGS_SECTIONS: readonly { id: SettingsSection; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'models', label: 'Models' },
  { id: 'cloud', label: 'Cloud' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'agent', label: 'Agent' },
  { id: 'interface', label: 'Interface' },
  { id: 'profiles', label: 'Profiles' },
  { id: 'voice', label: 'Voice' },
  { id: 'about', label: 'About' },
];

export interface SettingRowSpec {
  /** Stable row id, also the DOM anchor (`rowDomId`). */
  readonly id: string;
  readonly section: SettingsSection;
  readonly label: string;
  readonly hint?: string;
  /** Persisted keys this row edits; empty for read-only and action rows. */
  readonly keys: readonly string[];
  readonly gate?: RowGate;
  /** Extra search terms the label and hint do not contain. */
  readonly keywords?: string;
}

export const SETTING_ROWS = [
  {
    id: 'general.defaultModel', section: 'general', label: 'Default model',
    hint: 'Used for new replies. The model picker in the composer changes the same setting.',
    keys: ['defaultModel'], keywords: 'model ollama cloud composer',
  },
  {
    id: 'general.ollamaAddress', section: 'general', label: 'Ollama address',
    hint: 'Loopback by default. Point Slate at another machine only when you trust that network.',
    keys: ['ollamaBaseUrl', 'allowRemoteOllama'], keywords: 'server url host remote',
  },
  {
    id: 'general.modelRoot', section: 'general', label: 'Model folder',
    hint: 'Read by the model manager when it verifies a local folder. The import script takes -ModelRoot or SLATE_MODEL_ROOT instead.',
    keys: ['modelRoot'], keywords: 'gguf backup path import',
  },
  {
    id: 'general.context', section: 'general', label: 'Context size',
    hint: "Upper limit in tokens. The model's own maximum and your VRAM can lower it.",
    keys: ['contextLength'], keywords: 'tokens window vram',
  },
  {
    id: 'general.keepAlive', section: 'general', label: 'Keep model loaded',
    hint: 'How long Ollama keeps a model in memory after the last reply.',
    keys: ['keepAlive'], keywords: 'memory unload timeout',
  },
  {
    id: 'models.installed', section: 'models', label: 'Installed models',
    hint: 'The local Ollama models Slate can run.', keys: [], keywords: 'ollama list',
  },
  {
    id: 'models.defaultModel', section: 'models', label: 'Default model',
    hint: 'Used for new replies until you pick another one in the composer.', keys: [],
  },
  {
    id: 'models.manager', section: 'models', label: 'Model manager',
    hint: 'Pull a model by name, unload it from memory, delete it, or re-verify the local model folder.',
    keys: [], keywords: 'pull delete unload verify',
  },
  {
    id: 'cloud.add', section: 'cloud', label: 'Add a provider',
    hint: "Cloud models run on the provider's servers. Slate stores the key in your OS keychain and sends it only to the endpoint below, never through this window.",
    keys: [], keywords: 'openai anthropic openrouter groq key',
  },
  {
    id: 'cloud.none', section: 'cloud', label: 'No cloud providers',
    hint: 'Add OpenAI, Anthropic, OpenRouter, Groq, or any OpenAI-compatible endpoint. Then pick a cloud model in the composer.',
    keys: [], keywords: 'local only',
  },
  {
    id: 'cloud.tools', section: 'cloud', label: 'Cloud tools',
    hint: 'Cloud replies stream as plain text for now; tools, approvals and image attachments stay with local models.',
    keys: [], keywords: 'text only tool calls',
  },
  {
    id: 'appearance.theme', section: 'appearance', label: 'Theme',
    hint: 'Twelve themes. Neutral ones are pure grey; the rest carry a tint.',
    keys: ['appearance.theme'], keywords: 'colour color dark light swatch',
  },
  {
    id: 'appearance.followSystem', section: 'appearance', label: 'Follow system',
    hint: "Follow the operating system's light/dark setting, using your last theme of each tone.",
    keys: ['appearance.followSystem'], keywords: 'automatic os system dark light',
  },
  {
    id: 'appearance.fontSize', section: 'appearance', label: 'Font size',
    keys: ['appearance.fontSize'], keywords: 'text size px',
  },
  {
    id: 'appearance.density', section: 'appearance', label: 'Density',
    hint: 'Row height and spacing in lists and menus.',
    keys: ['appearance.density'], keywords: 'compact comfortable spacious spacing',
  },
  {
    id: 'appearance.motion', section: 'appearance', label: 'Motion',
    hint: 'Reduced turns off slides and wipes; fades stay.',
    keys: ['appearance.reduceMotion'], keywords: 'animation reduce accessibility',
  },
  {
    id: 'appearance.align', section: 'appearance', label: 'Your messages',
    hint: 'Which side of the transcript your own messages sit on.',
    keys: ['appearance.userAlign'], keywords: 'alignment left right transcript',
  },
  {
    id: 'appearance.mono', section: 'appearance', label: 'Code font',
    keys: ['appearance.monoFont'], keywords: 'mono jetbrains system code',
  },
  {
    id: 'agent.reads', section: 'agent', label: 'Auto-approve reads',
    hint: 'Let the agent read files in the workspace without asking.',
    keys: ['autoApproveReads'], keywords: 'approval permission read',
  },
  {
    id: 'agent.edits', section: 'agent', label: 'Auto-approve edits',
    hint: 'Applies file edits without a review prompt. Diffs still land in Review.',
    keys: ['autoApproveEdits'], keywords: 'approval diff write',
  },
  {
    id: 'agent.shell', section: 'agent', label: 'Auto-approve shell',
    hint: 'Run every command without asking. Only for sandboxes you trust.',
    keys: ['autoApproveShell'], keywords: 'approval command terminal',
  },
  {
    id: 'agent.allowlist', section: 'agent', label: 'Shell allowlist',
    hint: 'One exact argv prefix per line, e.g. npm test or git status. Matching commands skip the prompt.',
    keys: ['shellAllowlist'], keywords: 'command prefix argv',
  },
  {
    id: 'agent.outside', section: 'agent', label: 'Allow outside workspace',
    hint: 'Let reads, edits and commands reach paths outside the project root.',
    keys: ['allowOutsideWorkspace'], keywords: 'sandbox path escape',
  },
  {
    id: 'agent.steps', section: 'agent', label: 'Max tool steps',
    hint: 'Upper bound on tool calls in one agent run.',
    keys: ['maxToolSteps'], keywords: 'tools limit loop',
  },
  {
    id: 'interface.sendKey', section: 'interface', label: 'Send key',
    hint: 'Enter sends and Shift+Enter adds a line, or the other way round.',
    keys: ['ui.sendKey'], keywords: 'enter composer shortcut',
  },
  {
    id: 'interface.startup', section: 'interface', label: 'On startup',
    hint: 'Which session Slate opens when it starts.',
    keys: ['ui.startup'], keywords: 'restore last new session launch',
    gate: { reason: 'Workspace restore is not in this build, so Slate always starts on a fresh tab.' },
  },
  {
    id: 'interface.confirm', section: 'interface', label: 'Confirm destructive actions',
    hint: 'Ask before deleting, reverting or overwriting.',
    keys: ['ui.confirmDestructive'], keywords: 'delete revert overwrite dialog',
  },
  {
    id: 'interface.hints', section: 'interface', label: 'Show hints',
    hint: 'Keyboard shortcut hints inside tooltips.',
    keys: ['ui.showHints'], keywords: 'tooltip shortcut keyboard keys',
  },
  {
    id: 'interface.language', section: 'interface', label: 'Language',
    hint: 'Sets the document language for screen readers and spell-check.',
    keys: ['ui.language'], keywords: 'lang locale spellcheck screen reader',
  },
  {
    id: 'profiles.create', section: 'profiles', label: 'Create a profile',
    hint: 'Saves the current theme, density, font size and default model under a name.',
    keys: [], keywords: 'preset save switch',
  },
  {
    id: 'voice.mode', section: 'voice', label: 'Voice mode',
    hint: 'Microphone input and speech playback.',
    keys: [], keywords: 'microphone speech audio', gate: { capability: 'voice' },
  },
  {
    id: 'voice.visualizer', section: 'voice', label: 'Visualizer',
    hint: 'Style used by the voice stage.',
    keys: ['voice.style'], keywords: 'orb wave pillars style', gate: { capability: 'voice' },
  },
  {
    id: 'voice.startMinimized', section: 'voice', label: 'Start minimized',
    keys: ['voice.startMinimized'], keywords: 'collapsed composer', gate: { capability: 'voice' },
  },
  {
    id: 'about.slate', section: 'about', label: 'Slate', keys: [], keywords: 'version',
  },
  {
    id: 'about.ollama', section: 'about', label: 'Ollama',
    hint: 'Slate talks to the local Ollama daemon. Nothing leaves this computer.',
    keys: [], keywords: 'daemon version status',
  },
  {
    id: 'about.license', section: 'about', label: 'License', keys: [], keywords: 'mit',
  },
] as const satisfies readonly SettingRowSpec[];

export type SettingRowId = (typeof SETTING_ROWS)[number]['id'];

/** Widened view for code that reads optional fields across the literal union. */
const ALL_ROWS: readonly SettingRowSpec[] = SETTING_ROWS;

const BY_ID = new Map<string, SettingRowSpec>(SETTING_ROWS.map(row => [row.id, row]));

export function rowById(id: SettingRowId): SettingRowSpec {
  const row = BY_ID.get(id);
  if (!row) throw new Error(`settings registry: unknown row ${id}`);
  return row;
}

/** DOM anchor for a row, so search can move focus to it after navigating sections. */
export const rowDomId = (id: string): string => `setting-${id.replace(/\./g, '-')}`;

/** Resolve a gate to the reason a person reads next to "Not available yet". */
export function gateReason(gate: RowGate): string {
  return 'capability' in gate ? unavailableReason(gate.capability) : gate.reason;
}

/** Registry-order matches across every section. Empty query matches nothing, on purpose. */
export function searchSettingRows(query: string): SettingRowSpec[] {
  const q = query.trim();
  if (!q) return [];
  const needle = q.toLowerCase();
  return ALL_ROWS.filter(row => {
    const fields = [row.label, row.hint ?? '', row.keywords ?? '', ...row.keys];
    if (fields.join(' ').toLowerCase().includes(needle)) return true;
    // Identifiers with punctuation stay literal; plain words fall back to forgiving subsequences.
    if (/[.:/_-]/.test(q)) return false;
    return fields.some(field => fuzzyScore(q, field) !== null);
  });
}

/**
 * Persisted keys with no Settings row. Every entry carries the reason it has no control;
 * the registry test fails when a key appears or disappears without updating this table.
 */
export const NON_ROW_KEYS: Readonly<Record<string, string>> = {
  schemaVersion: 'Written by the Rust core when it migrates the settings file.',
  thinkingSetting: 'Read when a turn starts; no control writes it yet (key-level gap, UI-REVAMP §3).',
  shortcuts: 'No keybinding editor in this release; overrides persist for when it lands.',
  enabledSkills: 'Skill enablement is gated by the skills flag; no editor ships yet.',
  'ui.drawerOpen': 'Driven by the shell (Ctrl+B) and persisted by the layout slice.',
  'ui.drawerWidth': 'Driven by the drawer splitter and persisted by the layout slice.',
  'ui.leftPane': 'Driven by the rail buttons, not a settings control.',
  'ui.inspectorOpen': 'Driven by the shell (Ctrl+I) and persisted by the layout slice.',
  'ui.inspectorWidth': 'Driven by the inspector splitter and persisted by the layout slice.',
  'ui.terminalOpen': 'Driven by the shell (Ctrl+J) and persisted by the layout slice.',
  'ui.terminalHeight': 'Driven by the terminal splitter and persisted by the layout slice.',
  'voice.inputDeviceId': 'No capture pipeline; the voice stage will own device selection.',
  'voice.outputDeviceId': 'No playback pipeline; the voice stage will own device selection.',
  'voice.micGain': 'No capture pipeline; the voice stage will own gain.',
};
