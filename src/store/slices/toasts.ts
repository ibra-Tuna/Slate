import type { Toast } from '../../shared/uiTypes';
import type { SliceCreator } from '../types';

export interface ToastInput {
  message: string;
  tone?: Toast['tone'];
  action?: Toast['action'];
  /** Hold time; default 4 s, 8 s with an action (§5.4). */
  ms?: number;
}

export interface ConfirmRequest {
  id: string;
  title: string;
  body?: string;
  /** Never "OK" (§5.6): "Delete", "Clear", "Restore"… */
  confirmLabel: string;
  danger?: boolean;
  /** Irreversible actions require press-and-hold on the confirm button. */
  hold?: boolean;
  resolve: (ok: boolean) => void;
}

export interface SaveIssue {
  key: string;
  reason: string;
  retry?: () => void | Promise<void>;
  /** Started read-only: show the warning but do not retry (SURV-1). */
  readOnly?: boolean;
}

export interface ToastsSlice {
  toasts: Toast[];
  pushToast: (t: ToastInput) => string;
  dismissToast: (id: string) => void;
  /** Last save failure shown in a lasting banner (SURV-1). */
  saveIssue: SaveIssue | null;
  setSaveIssue: (issue: SaveIssue | null) => void;
  confirmRequest: ConfirmRequest | null;
  /** Opens the ConfirmDialog; resolves true on confirm, false on cancel/Esc. */
  requestConfirm: (req: Omit<ConfirmRequest, 'id' | 'resolve'>) => Promise<boolean>;
  settleConfirm: (ok: boolean) => void;
}

export const MAX_TOASTS = 3;
let n = 0;

export const createToastsSlice: SliceCreator<ToastsSlice> = (set, get) => ({
  toasts: [],
  pushToast: ({ message, tone = 'neutral', action, ms }) => {
    const id = `toast-${++n}`;
    // Errors stay until dismissed; success/neutral keep their short lifetimes (UI-22).
    const toast: Toast = { id, message, tone, ms: ms ?? (tone === 'danger' ? 0 : action ? 8000 : 4000), ...(action ? { action } : {}) };
    // newest first, at most three
    set(s => ({ toasts: [toast, ...s.toasts].slice(0, MAX_TOASTS) }));
    return id;
  },
  dismissToast: id => set(s => ({ toasts: s.toasts.filter(t => t.id !== id) })),
  saveIssue: null,
  setSaveIssue: issue => set({ saveIssue: issue }),
  confirmRequest: null,
  requestConfirm: req =>
    new Promise<boolean>(resolve => {
      get().confirmRequest?.resolve(false);
      set({ confirmRequest: { ...req, id: `confirm-${++n}`, resolve } });
    }),
  settleConfirm: ok => {
    const req = get().confirmRequest;
    if (!req) return;
    set({ confirmRequest: null });
    req.resolve(ok);
  },
});
