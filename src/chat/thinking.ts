import type { ModelCapabilities } from '../shared/bindings';

/** Safe explicit default: reasoning models stay off unless the user opts in. */
export const DEFAULT_THINKING_SETTING = 'off';

/** Normalizes a persisted thinking setting; unset/null becomes explicit `"off"`. */
export function normalizeThinkingSetting(value: string | null | undefined): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed || DEFAULT_THINKING_SETTING;
}

/** The setting sent with chat and agent requests: never null, so models do not think by default. */
export function thinkingSettingOf(settings: { thinkingSetting?: string | null }): string {
  return normalizeThinkingSetting(settings.thinkingSetting);
}

export interface ThinkingSupport {
  supported: boolean;
  canDisable: boolean;
  namedLevels: string[];
  defaultLabel: string | null;
}

/** Reads `/api/show` thinking capabilities for the model-aware Settings note. */
export function thinkingSupport(caps: ModelCapabilities | null | undefined): ThinkingSupport {
  if (!caps) return { supported: false, canDisable: false, namedLevels: [], defaultLabel: null };
  const values = caps.thinkingValues ?? [];
  const namedLevels = values.filter((v): v is string => typeof v === 'string');
  const canDisable = values.some(v => v === false);
  const supported = caps.capabilities.includes('thinking') || values.some(v => v !== false);
  const rawDefault = caps.thinkingDefault;
  const defaultLabel = rawDefault === true
    ? 'on'
    : rawDefault === false
      ? 'off'
      : typeof rawDefault === 'string' && rawDefault
        ? rawDefault
        : null;
  return { supported, canDisable, namedLevels, defaultLabel };
}
