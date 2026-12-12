import type { AnimatedIconName, IconTrigger } from './names';

/**
 * §5.10 required set → name in the icon set (icons/SPEC.md). The set ships richer names; this
 * table is the contract between the roadmap and the generated icons.
 */
export const ROADMAP_ICON_SET: Record<string, { name: AnimatedIconName; trigger: IconTrigger }> = {
  'send-stop': { name: 'send-stop', trigger: 'state' },
  'copy-check': { name: 'copy-check', trigger: 'state' },
  thinking: { name: 'thinking', trigger: 'loop' },
  streaming: { name: 'streaming', trigger: 'loop' },
  'needs-input': { name: 'status-approval', trigger: 'loop' },
  'check-draw': { name: 'check-draw', trigger: 'once' },
  'mic/mic-off': { name: 'mic-toggle', trigger: 'state' },
  'audio-lines': { name: 'voice-wave', trigger: 'loop' },
  'panel-left': { name: 'panel-left-toggle', trigger: 'state' },
  'panel-right': { name: 'panel-right-toggle', trigger: 'state' },
  terminal: { name: 'terminal', trigger: 'hover' },
  chevron: { name: 'chevron-toggle', trigger: 'state' },
  'sun-moon': { name: 'theme-toggle', trigger: 'state' },
  trash: { name: 'trash', trigger: 'hover' },
  refresh: { name: 'refresh', trigger: 'hover' },
  branch: { name: 'branch', trigger: 'hover' },
  'spinner-dots': { name: 'spinner', trigger: 'loop' },
};
