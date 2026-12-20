import { errorCopy } from '../../../chat/chatController';
import type { AppErrorView } from '../../../shared/bindings';
import { AnimatedIcon } from '../../../design/icons/AnimatedIcon';
import { Button } from '../../../primitives/Button';
import { CommandSnippet } from '../CommandSnippet';
import s from '../Message.module.css';

export const OLLAMA_SERVE = 'ollama serve';
export const IMPORT_SCRIPT = 'scripts/import-local-models.ps1';

/** Reply failure (§5.6 Error row): one cause, one action, plus a copyable fix for first-run problems. */
export function ErrorBlock({ error, onRetry }: { error: AppErrorView | null | undefined; onRetry?: () => void }) {
  const { cause, action } = errorCopy(error);
  const kind = error?.kind;
  return (
    <div className={s.error} role="alert" data-error-kind={kind}>
      <div className={s.errorHead}>
        <AnimatedIcon name="error" size={14} className={s.errorIcon} play={1} />
        <span>{cause}</span>
      </div>
      {error?.message && <span className={s.errorMsg}>{error.message}</span>}
      {kind === 'OllamaUnavailable' && (
        <div className={s.errorRow}>
          <span className={s.errorMsg}>Start the daemon:</span>
          <CommandSnippet command={OLLAMA_SERVE} />
        </div>
      )}
      {kind === 'ModelNotFound' && (
        <div className={s.errorRow}>
          <span className={s.errorMsg}>Pick an installed model above, or import the local ones:</span>
          <CommandSnippet command={IMPORT_SCRIPT} />
        </div>
      )}
      {onRetry && <Button size="sm" icon="refresh" onClick={onRetry}>{action}</Button>}
    </div>
  );
}
