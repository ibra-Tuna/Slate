import type { ReactNode } from 'react';
import { Chip } from '../../primitives/Chip';
import { gateReason, rowById, rowDomId, type SettingRowId } from './registry';
import s from './SettingsView.module.css';

type RowProps = {
  htmlFor?: string;
  wide?: boolean;
  /** Dynamic truthful copy for rows whose hint depends on current settings (DATA-2). */
  hintOverride?: ReactNode;
  children: ReactNode;
} & (
  | { setting: SettingRowId; label?: never; hint?: never }
  | { setting?: never; label: ReactNode; hint?: ReactNode }
);

/**
 * One labelled setting: text on the left, control on the right (stacks under 640px).
 * A registry-backed row takes its copy and availability from `registry.ts`; when the row is
 * gated the control sits in a disabled fieldset and the reason is spelled out, never hidden.
 */
export function SettingRow(props: RowProps) {
  const spec = props.setting === undefined ? undefined : rowById(props.setting);
  const label = spec ? spec.label : props.label;
  const hint = props.hintOverride !== undefined ? props.hintOverride : (spec ? spec.hint : props.hint);
  const reason = spec?.gate ? gateReason(spec.gate) : null;
  return (
    <div
      className={s.setRow}
      data-wide={props.wide ? '' : undefined}
      data-setting={spec?.id}
      data-gated={reason ? '' : undefined}
      id={spec ? rowDomId(spec.id) : undefined}
      tabIndex={spec ? -1 : undefined}
    >
      <div className={s.setText}>
        <label className={s.setLabel} htmlFor={props.htmlFor}>{label}</label>
        {hint && <p className={s.setHint}>{hint}</p>}
        {reason && (
          <div className={s.setGate}>
            <Chip icon="lock" tone="warn">Not available yet</Chip>
            <p className={s.setReason}>{reason}</p>
          </div>
        )}
      </div>
      <fieldset className={s.setControl} disabled={reason !== null}>{props.children}</fieldset>
    </div>
  );
}
