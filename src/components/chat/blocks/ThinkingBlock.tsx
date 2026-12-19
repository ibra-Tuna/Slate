import { useEffect, useRef, useState } from 'react';
import { AnimatedIcon } from '../../../design/icons/AnimatedIcon';
import { Foldout } from '../../../primitives/Foldout';
import s from '../Message.module.css';

export interface ThinkingProps { content: string; isComplete: boolean; durationMs?: number | null }

const fmt = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`);

/**
 * Collapsible reasoning (THINK-1). Open while the model is thinking, collapses on its own
 * when thinking ends; once the user toggles it, their choice sticks.
 */
export function ThinkingBlock({ content, isComplete, durationMs }: ThinkingProps) {
  const [open, setOpen] = useState(!isComplete);
  const touched = useRef(false);
  useEffect(() => {
    if (isComplete && !touched.current) setOpen(false);
  }, [isComplete]);
  const label = isComplete ? 'Thought' : 'Thinking…';
  return (
    <div className={[s.think, isComplete ? '' : s.thinkLive].filter(Boolean).join(' ')} data-testid="thinking-block">
      <button
        type="button" className={s.thinkHead} aria-expanded={open}
        onClick={() => { touched.current = true; setOpen(o => !o); }}
      >
        <AnimatedIcon name="chevron-toggle" size={12} state={open ? 'expanded' : 'collapsed'} />
        <span className={s.thinkLabel}>{label}</span>
        {isComplete && durationMs != null && <span className={s.thinkTime}>{fmt(durationMs)}</span>}
      </button>
      <Foldout open={open} contentClassName={s.thinkBody} role="region" label="Model reasoning">
        {content}
      </Foldout>
    </div>
  );
}
