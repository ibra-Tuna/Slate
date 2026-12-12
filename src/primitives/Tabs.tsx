import * as RTabs from '@radix-ui/react-tabs';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import s from './Tabs.module.css';

/** Radix Tabs (roving tabindex, ←/→, Home/End) with token styling. */
export const Tabs = RTabs.Root;

export function TabsList({ className, ...p }: ComponentPropsWithoutRef<typeof RTabs.List>) {
  return <RTabs.List className={[s.list, className].filter(Boolean).join(' ')} {...p} />;
}
export function TabsTrigger({ className, count, children, ...p }: ComponentPropsWithoutRef<typeof RTabs.Trigger> & { count?: ReactNode }) {
  return (
    <RTabs.Trigger className={[s.trigger, className].filter(Boolean).join(' ')} {...p}>
      {children}
      {count != null && <span className={s.count}>{count}</span>}
    </RTabs.Trigger>
  );
}
export function TabsContent({ className, ...p }: ComponentPropsWithoutRef<typeof RTabs.Content>) {
  return <RTabs.Content className={[s.content, className].filter(Boolean).join(' ')} {...p} />;
}
