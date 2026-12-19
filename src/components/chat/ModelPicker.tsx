import { useState, type ReactNode } from 'react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { Icon } from '../../design/icons/Icon';
import { Chip } from '../../primitives/Chip';
import { Popover } from '../../primitives/Popover';
import { activeModelOf } from '../../store/slices/models';
import { cloudModelId, parseCloudModel } from '../../store/slices/cloud';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import s from './ModelPicker.module.css';

const CAP_LABEL: Record<string, string> = { thinking: 'Thinking', vision: 'Vision', tools: 'Tools' };
const gb = (b: number) => `${(b / 1e9).toFixed(1)} GB`;

function PickerList({ label, children }: { label: string; children: ReactNode }) {
  const [listRef] = useAutoAnimate<HTMLUListElement>({ duration: 150, easing: 'ease-out' });
  return <ul ref={listRef} role="listbox" aria-label={label} className={s.pickerList}>{children}</ul>;
}

/** Capability badges: text + icon, never color alone. */
export function CapBadges({ caps }: { caps: string[] | undefined }) {
  const shown = (caps ?? []).filter(c => CAP_LABEL[c]);
  return <>{shown.map(c => <Chip key={c} font="sans" icon={c === 'vision' ? 'eye' : c === 'tools' ? 'code' : 'sparkles'}>{CAP_LABEL[c]}</Chip>)}</>;
}

/** Local and cloud models in one picker; both write `settings.defaultModel`. */
export function ModelPicker() {
  const store = useAppStoreApi();
  const [open, setOpen] = useState(false);
  const models = useAppStore(st => st.models);
  const caps = useAppStore(st => st.capabilities);
  const loading = useAppStore(st => st.modelsLoading);
  const providers = useAppStore(st => st.cloud.providers);
  const active = useAppStore(activeModelOf);
  const busy = useAppStore(st => st.streams[st.activeTabId ?? '']?.status === 'streaming');
  const cloudModel = parseCloudModel(active);
  const provider = cloudModel ? providers.find(p => p.id === cloudModel.providerId) : undefined;
  const cloud = providers.filter(p => p.hasKey && p.models.length > 0);
  const label = active
    ? (provider ? `${provider.name} · ${cloudModel!.model}` : cloudModel ? cloudModel.model : active)
    : (loading ? 'Loading models…' : 'No model');
  const isCloud = !!cloudModel;
  const pick = (id: string) => { store.getState().updateSettings({ defaultModel: id }); setOpen(false); };
  return (
    <Popover
      open={open} onOpenChange={setOpen} label="Models" side="top" align="start" className={s.pickerPop}
      trigger={
        <button type="button" className={s.pickerBtn} aria-label={`Model: ${label}`} aria-haspopup="listbox" aria-expanded={open} disabled={busy} data-cloud={isCloud ? '' : undefined}>
          <Icon name={isCloud ? 'cloud' : 'cpu'} size={13} />
          <span className={s.pickerName}>{label}</span>
          <Icon name="chevron-down" size={12} />
        </button>
      }
    >
      {models.length === 0 && cloud.length === 0 ? (
        <p className={s.pickerEmpty}>No models installed. Add a local model or a cloud API key in Settings.</p>
      ) : (
        <>
          {models.length > 0 && (
            <>
              {cloud.length > 0 && <p className={s.pickerGroup}>On this machine</p>}
              <PickerList label="Installed models">
                {models.map(m => (
                  <li key={m.name} role="option" aria-selected={m.name === active}>
                    <button
                      type="button" className={s.pickerItem} data-active={m.name === active ? '' : undefined}
                      onClick={() => pick(m.name)}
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
              </PickerList>
            </>
          )}
          {cloud.map(p => (
            <div key={p.id}>
              <p className={s.pickerGroup}><Icon name="cloud" size={11} />{p.name}</p>
              <PickerList label={`${p.name} models`}>
                {p.models.map(name => {
                  const id = cloudModelId(p.id, name);
                  return (
                    <li key={id} role="option" aria-selected={id === active}>
                      <button type="button" className={s.pickerItem} data-active={id === active ? '' : undefined} onClick={() => pick(id)}>
                        <span className={s.pickerRow}>
                          <span className={s.pickerCheck}>{id === active && <Icon name="check" size={12} />}</span>
                          <span className={s.pickerModel}>{name}</span>
                          <span className={s.pickerMeta}>Cloud</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </PickerList>
            </div>
          ))}
        </>
      )}
    </Popover>
  );
}
