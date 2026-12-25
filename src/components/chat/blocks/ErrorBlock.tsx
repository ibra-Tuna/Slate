import { errorCopy } from '../../../chat/chatController';
import type { AppErrorView } from '../../../shared/bindings';
import { AnimatedIcon } from '../../../design/icons/AnimatedIcon';
import { Button } from '../../../primitives/Button';
import { CommandSnippet } from '../CommandSnippet';
import { useMainView } from '../../settings/viewStore';
import s from '../Message.module.css';

export const OLLAMA_SERVE = 'ollama serve';
export const RECOMMENDED_MODEL = 'qwen3.5:4b';

/** Reply failure (§5.6 Error row): one cause, one action, plus a copyable fix for first-run problems. */
export function ErrorBlock({ error, onRetry, onContinue }: { error: AppErrorView | null | undefined; onRetry?: () => void; onContinue?: () => void }) {
  const { cause, action } = errorCopy(error);
  const kind = error?.kind;
  const canContinue = kind === 'StepLimitExceeded' || kind === 'ToolLoopDetected';
  const act = canContinue ? (onContinue ?? onRetry) : onRetry;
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
          <span className={s.errorMsg}>Pull a small recommended model in Models, or run:</span>
          <CommandSnippet command={`ollama pull ${RECOMMENDED_MODEL}`} />
          <Button size="sm" onClick={() => useMainView.getState().setView('models')}>Open Models</Button>
        </div>
      )}
      {act && <Button size="sm" icon={canContinue ? 'play' : 'refresh'} onClick={act}>{action}</Button>}
    </div>
  );
}
