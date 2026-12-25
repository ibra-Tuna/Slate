import { commands } from '../shared/bindings';

export interface ReportResult {
  path: string;
  /** True when the system file manager was asked to reveal the report (capability may deny). */
  revealed: boolean;
  /** True when the path was copied to the clipboard as a fallback. */
  copied: boolean;
}

/** SURV-6: creates the core diagnostics zip and never sends it anywhere. */
export async function createReport(): Promise<ReportResult> {
  const bundle = await commands.diagnosticsBundle();
  let revealed = false;
  let copied = false;
  try {
    const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
    await revealItemInDir(bundle.path);
    revealed = true;
  } catch {
    try {
      await navigator.clipboard.writeText(bundle.path);
      copied = true;
    } catch { /* clipboard unavailable; the path is still shown */ }
  }
  return { path: bundle.path, revealed, copied };
}
