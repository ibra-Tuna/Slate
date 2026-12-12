export const gb = (b: number) => `${(b / 1e9).toFixed(1)} GB`;
export const ctxLabel = (n: number | null | undefined) => (n ? (n >= 1000 ? `${Math.round(n / 1024)}k` : String(n)) : null);
/** Imported local GGUFs use the slate-* aliases (Task 0.8). */
export const isLocalImport = (name: string) => /^slate-/.test(name);
