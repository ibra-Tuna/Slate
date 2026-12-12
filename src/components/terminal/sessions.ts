import { useSyncExternalStore } from 'react';

/** Per-tab terminal status and controls, shared by TerminalView and the bar in BottomTerminal. */
export type TermState = 'idle' | 'starting' | 'running' | 'exited' | 'error';
export interface TermStatus { state: TermState; code?: number | null; message?: string }

export interface TermControls { clear: () => void; restart: () => void; focus: () => void }

const IDLE: TermStatus = { state: 'idle' };
const statuses = new Map<string, TermStatus>();
const controls = new Map<string, TermControls>();
const listeners = new Set<() => void>();
let version = 0;
const emit = () => { version++; listeners.forEach(l => l()); };

export function getStatus(tabId: string | null): TermStatus { return (tabId && statuses.get(tabId)) || IDLE; }
export function setStatus(tabId: string, status: TermStatus): void { statuses.set(tabId, status); emit(); }
export function forgetTab(tabId: string): void { statuses.delete(tabId); controls.delete(tabId); emit(); }
export function registerControls(tabId: string, c: TermControls): () => void {
  controls.set(tabId, c);
  emit();
  return () => { if (controls.get(tabId) === c) { controls.delete(tabId); emit(); } };
}
export function getControls(tabId: string | null): TermControls | undefined { return tabId ? controls.get(tabId) : undefined; }

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Re-renders when any status or control registration changes. */
export function useTerminalStatus(tabId: string | null): { status: TermStatus; controls: TermControls | undefined } {
  useSyncExternalStore(subscribe, () => version);
  return { status: getStatus(tabId), controls: getControls(tabId) };
}
