import type { ReactNode } from 'react';
import s from './SettingsView.module.css';

/** One labelled setting: text on the left, control on the right (stacks under 640px). */
export function SettingRow({ label, hint, htmlFor, wide, children }: { label: string; hint?: ReactNode; htmlFor?: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={s.setRow} data-wide={wide ? '' : undefined}>
      <div className={s.setText}>
        <label className={s.setLabel} htmlFor={htmlFor}>{label}</label>
        {hint && <p className={s.setHint}>{hint}</p>}
      </div>
      <div className={s.setControl}>{children}</div>
    </div>
  );
}
