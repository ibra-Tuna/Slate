import * as RT from '@radix-ui/react-tooltip';
import type { ReactElement, ReactNode } from 'react';
import { useDialogContainer } from './Dialog';
import { Kbd } from './Kbd';
import s from './Tooltip.module.css';

/** One provider at the root: 600 ms delay, 0 ms within 300 ms of the last tooltip (§5.4). */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <RT.Provider delayDuration={600} skipDelayDuration={300} disableHoverableContent>
      {children}
    </RT.Provider>
  );
}

export interface TooltipProps {
  label: ReactNode;
  shortcut?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  children: ReactElement;
}

/**
 * Portal tooltip with collision flip/shift (never clipped by overflow, LAYOUT-4).
 * It repeats the control's aria-label; it never replaces it (§5.6).
 */
export function Tooltip({ label, shortcut, side = 'bottom', children }: TooltipProps) {
  const container = useDialogContainer();
  return (
    <RT.Root>
      <RT.Trigger asChild>{children}</RT.Trigger>
      <RT.Portal container={container ?? undefined}>
        <RT.Content className={s.tip} side={side} sideOffset={6} collisionPadding={8}>
          <span>{label}</span>
          {shortcut && <Kbd combo={shortcut} plain className={s.keys} />}
        </RT.Content>
      </RT.Portal>
    </RT.Root>
  );
}
