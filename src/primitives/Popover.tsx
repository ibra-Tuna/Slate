import * as RP from '@radix-ui/react-popover';
import type { ReactElement, ReactNode } from 'react';
import { useDialogContainer } from './Dialog';
import { useLayer } from './LayerStackProvider';
import s from './Popover.module.css';

export interface PopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactElement;
  children: ReactNode;
  label: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  className?: string;
}

/**
 * Non-modal popover (Radix + Floating UI flip/shift/size): always inside the viewport
 * (LAYOUT-1), max-height from the available space, Esc through the LayerStack.
 */
export function Popover({ open, onOpenChange, trigger, children, label, side = 'bottom', align = 'center', className }: PopoverProps) {
  useLayer(open, { kind: 'popover', returnFocus: false, onEscape: () => onOpenChange(false) });
  const container = useDialogContainer();
  return (
    <RP.Root open={open} onOpenChange={onOpenChange}>
      <RP.Trigger asChild>{trigger}</RP.Trigger>
      <RP.Portal container={container ?? undefined}>
        <RP.Content
          className={[s.content, className].filter(Boolean).join(' ')}
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          aria-label={label}
        >
          {children}
        </RP.Content>
      </RP.Portal>
    </RP.Root>
  );
}
