/**
 * Capability flags (docs/UI-CONTRACT.md §2).
 *
 * A flag is `true` only when the backend command it needs exists; defaults are false until that
 * proof lands. The UI reads the flag and gates its control with `reason` — it never hides the
 * control and never guesses from a rejected promise.
 *
 * To flip one: land the Rust command, the caller and a test, then set `available: true`, drop the
 * reason and replace the gated state at the call site. Do not branch on ad-hoc booleans.
 */
export type CapabilityName = 'cloud' | 'cloudTools' | 'voice' | 'devServer' | 'skills' | 'mcp' | 'worktrees' | 'fileTreePaging';

export interface CapabilityFlag {
  available: boolean;
  /** User-facing reason, shown next to "Not available yet". Empty when available. */
  reason: string;
}

export const CAPABILITIES: Record<CapabilityName, CapabilityFlag> = {
  cloud: { available: true, reason: '' },
  cloudTools: { available: false, reason: 'Cloud turns send text only; tool calls need a provider adapter.' },
  voice: { available: false, reason: 'Microphone capture and speech playback are not in this release.' },
  devServer: { available: false, reason: 'No dev-server or preview proxy in this build, so nothing can run here.' },
  skills: { available: false, reason: 'Skill discovery and enablement commands are not in this build yet.' },
  mcp: { available: false, reason: 'MCP server management is not in this build yet.' },
  worktrees: { available: false, reason: 'Git worktree commands are not in this build yet.' },
  fileTreePaging: { available: false, reason: 'The file tree loads in one request; paged reads are not available yet.' },
};

export const isAvailable = (name: CapabilityName): boolean => CAPABILITIES[name].available;

export const unavailableReason = (name: CapabilityName): string => CAPABILITIES[name].reason;
