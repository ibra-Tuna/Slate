import { useState } from 'react';
import { Icon } from '../../design/icons/Icon';
import { Chip } from '../../primitives/Chip';
import { Popover } from '../../primitives/Popover';
import { activeModelOf } from '../../store/slices/models';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import s from './Composer.module.css';

const CAP_LABEL: Record<string, string> = { thinking: 'Thinking', vision: 'Vision', tools: 'Tools' };
const gb = (b: number) => `${(b / 1e9).toFixed(1)} GB`;

/** Capability badges: text + icon, never color alone. */
export function CapBadges({ caps }: { caps: string[] | undefined }) {
  const shown = (caps ?? []).filter(c => CAP_LABEL[c]);
  return <>{shown.map(c => <Chip key={c} font="sans" icon={c === 'vision' ? 'eye' : c === 'tools' ? 'code' : 'sparkles'}>{CAP_LABEL[c]}</Chip>)}</>;
}

/** Model picker over `list_models`; the saved default (slate-chat first) is preselected. */
export function ModelPicker() {
  const store = useAppStoreApi();
  const [open, setOpen] = useState(false);
  const models = useAppStore(st => st.models);
  const caps = useAppStore(st => st.capabilities);
  const loading = useAppStore(st => st.modelsLoading);
  const active = useAppStore(activeModelOf);
  const busy = useAppStore(st => st.streams[st.activeTabId ?? '']?.status === 'streaming');
  const label = active ?? (loading ? 'Loading models…' : 'No model');
  return (
    <Popover
      open={open} onOpenChange={setOpen} label="Models" side="top" align="start" className={s.pickerPop}
      trigger={
        <button type="button" className={s.pickerBtn} aria-label={`Model: ${label}`} aria-haspopup="listbox" aria-expanded={open} disabled={busy}>
          <Icon name="cpu" size={13} />
          <span className={s.pickerName}>{label}</span>
          <Icon name="chevron-down" size={12} />
        </button>
      }
    >
      {models.length === 0 ? (
        <p className={s.pickerEmpty}>No models installed.</p>
      ) : (
        <ul role="listbox" aria-label="Installed models" className={s.pickerList}>
          {models.map(m => (
            <li key={m.name} role="option" aria-selected={m.name === active}>
              <button
                type="button" className={s.pickerItem} data-active={m.name === active ? '' : undefined}
                onClick={() => { store.getState().updateSettings({ defaultModel: m.name }); setOpen(false); }}
              >
                <span className={s.pickerRow}>
                  <span className={s.pickerCheck}>{m.name === active && <Icon name="check" size={12} />}</span>
                  <span className={s.pickerModel}>{m.name}</span>
                  <span className={s.pickerMeta}>{m.details.parameterSize} · {gb(m.sizeBytes)}</span>
                </span>
                <span className={s.pickerBadges}><CapBadges caps={caps[m.name]?.capabilities} /></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Popover>
  );
}
