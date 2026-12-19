import { Button } from '../primitives/Button';
import { Dialog } from '../primitives/Dialog';
import { HoldToConfirm } from '../primitives/HoldToConfirm';
import { useAppStore } from '../store/StoreProvider';
import s from './ConfirmDialog.module.css';

/** Store-driven confirm (`requestConfirm`): Cancel + a named verb, danger uses --status-danger (A5.6). */
export function ConfirmDialog() {
  const req = useAppStore(s => s.confirmRequest);
  const settle = useAppStore(s => s.settleConfirm);
  return (
    <Dialog
      open={!!req}
      onClose={() => settle(false)}
      title={req?.title}
      hideClose
      footer={
        <>
          <Button variant="secondary" onClick={() => settle(false)} data-autofocus>Cancel</Button>
          {req?.hold ? (
            <span className={s.hold}>
              <span id="confirm-hold-hint" className={s.hint}>Hold to confirm</span>
              <HoldToConfirm label={req.confirmLabel} describedBy="confirm-hold-hint" onConfirm={() => settle(true)} />
            </span>
          ) : (
            <Button variant={req?.danger ? 'danger' : 'primary'} onClick={() => settle(true)}>{req?.confirmLabel}</Button>
          )}
        </>
      }
    >
      {req?.body}
    </Dialog>
  );
}
