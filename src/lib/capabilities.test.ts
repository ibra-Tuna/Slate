import { describe, expect, it } from 'vitest';
import { CAPABILITIES, isAvailable, unavailableReason, type CapabilityName } from './capabilities';

// The contract: every false flag names a reason, and only proven commands are true.
describe('capability flags', () => {
  it('gives every unavailable capability a user-facing reason', () => {
    for (const [name, flag] of Object.entries(CAPABILITIES) as [CapabilityName, typeof CAPABILITIES[CapabilityName]][]) {
      if (flag.available) expect(flag.reason, name).toBe('');
      else expect(flag.reason.trim().length, name).toBeGreaterThan(20);
    }
  });

  it('keeps unbacked panels false until their Rust command lands', () => {
    expect(isAvailable('devServer')).toBe(false);
    expect(isAvailable('skills')).toBe(false);
    expect(isAvailable('mcp')).toBe(false);
    expect(isAvailable('worktrees')).toBe(false);
    expect(unavailableReason('devServer')).toMatch(/dev-server/i);
  });

  it('marks shipped cloud providers and local voice as available', () => {
    expect(isAvailable('cloud')).toBe(true);
    expect(isAvailable('voice')).toBe(true);
  });
});
