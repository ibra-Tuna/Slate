import { Button } from '../primitives/Button';
import { Dialog } from '../primitives/Dialog';
import { HoldToConfirm } from '../primitives/HoldToConfirm';
import { useAppStore } from '../store/StoreProvider';

const SUCCESS_LABEL: Record<string, string> = {
  Delete: 'Deleted', Remove: 'Removed', Forget: 'Forgotten', Revert: 'Reverted', Clear: 'Cleared',
};
const successLabel = (verb: string) => SUCCESS_LABEL[verb] ?? SUCCESS_LABEL[verb.split(' ')[0] ?? ''] ?? 'Done';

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
            <HoldToConfirm
              label={req.confirmLabel}
              successLabel={successLabel(req.confirmLabel)}
              onConfirm={() => settle(true)}
            />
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
