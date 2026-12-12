import { Button } from '../primitives/Button';
import { Dialog } from '../primitives/Dialog';
import { useAppStore } from '../store/StoreProvider';

/** Store-driven confirm (`requestConfirm`): Cancel + a named verb, danger uses --status-danger (§5.6). */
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
          <Button variant={req?.danger ? 'danger' : 'primary'} onClick={() => settle(true)}>{req?.confirmLabel}</Button>
        </>
      }
    >
      {req?.body}
    </Dialog>
  );
}
