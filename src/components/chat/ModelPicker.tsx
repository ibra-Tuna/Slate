import { useState } from 'react';
import * as RDM from '@radix-ui/react-dropdown-menu';
import { Icon } from '../../design/icons/Icon';
import { Chip } from '../../primitives/Chip';
import { activeModelOf } from '../../store/slices/models';
import { cloudModelId, parseCloudModel } from '../../store/slices/cloud';
import { providerReady } from '../../chat/cloudTarget';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import s from './ModelPicker.module.css';

const CAP_LABEL: Record<string, string> = { thinking: 'Thinking', vision: 'Vision', tools: 'Tools' };
const gb = (b: number) => `${(b / 1e9).toFixed(1)} GB`;

/** Capability badges: text + icon, never color alone. */
export function CapBadges({ caps }: { caps: string[] | undefined }) {
  const shown = (caps ?? []).filter(c => CAP_LABEL[c]);
  return <>{shown.map(c => <Chip key={c} icon={c === 'vision' ? 'eye' : c === 'tools' ? 'code' : 'sparkles'}>{CAP_LABEL[c]}</Chip>)}</>;
}

/**
 * Local and cloud models in one Radix radio menu: arrow keys, Enter, typeahead and focus on
 * the current model come from the menu primitive (UI-21). Picking here overrides the active
 * tab only; the saved default stays unchanged.
 */
export function ModelPicker() {
  const store = useAppStoreApi();
  const [open, setOpen] = useState(false);
  const models = useAppStore(st => st.models);
  const caps = useAppStore(st => st.capabilities);
  const providers = useAppStore(st => st.cloud.providers);
  const active = useAppStore(activeModelOf);
  const defaultModel = useAppStore(st => st.settings.defaultModel);
  const activeTabId = useAppStore(st => st.activeTabId);
  const loading = useAppStore(st => st.modelsLoading);
  const busy = useAppStore(st => st.streams[st.activeTabId ?? '']?.status === 'streaming');
  const cloudModel = parseCloudModel(active);
  const provider = cloudModel ? providers.find(p => p.id === cloudModel.providerId) : undefined;
  const remote = models.find(m => m.name === active)?.remoteHost ?? null;
  const cloud = providers.filter(p => providerReady(p) && p.models.length > 0);
  const label = active
    ? (provider ? `${provider.name} · ${cloudModel!.model}` : cloudModel ? cloudModel.model : active)
    : loading ? 'Looking for Ollama\u2026' : 'No model';
  const isCloud = !!cloudModel || !!remote;
  const pick = (id: string) => {
    // Per-thread override: the composer switches this tab without silently changing the global default.
    if (activeTabId) {
      const fallback = defaultModel ?? models[0]?.name ?? null;
      store.getState().setTabModel(activeTabId, id === fallback ? null : id);
    } else {
      store.getState().updateSettings({ defaultModel: id });
    }
    setOpen(false);
  };
  return (
    <RDM.Root open={open} onOpenChange={setOpen} modal={false}>
      <RDM.Trigger asChild>
        <button type="button" className={s.pickerBtn} aria-label={`Model: ${label}`} aria-haspopup="menu" aria-expanded={open} disabled={busy} data-cloud={isCloud ? '' : undefined}>
          <Icon name={isCloud ? 'cloud' : 'cpu'} size={14} />
          <span className={s.pickerName}>{label}</span>
          <Icon name="chevron-down" size={14} />
        </button>
      </RDM.Trigger>
      <RDM.Portal>
        <RDM.Content
          className={s.pickerPop}
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          aria-label="Models"
        >
          {models.length === 0 && cloud.length === 0 ? (
            loading
              ? <p className={s.pickerEmpty} data-testid="model-picker-loading">Looking for Ollama{'\u2026'}</p>
              : <p className={s.pickerEmpty}>No models installed. Add a local model or a cloud API key in Settings.</p>
          ) : (
            <>
              {models.length > 0 && (
                <>
                  {cloud.length > 0 && <p className={s.pickerGroup}>On this machine</p>}
                  <RDM.RadioGroup value={active ?? ''} onValueChange={pick} className={s.pickerList}>
                    {models.map(m => (
                      <RDM.RadioItem
                        key={m.name}
                        value={m.name}
                        className={s.pickerItem}
                        data-active={m.name === active ? '' : undefined}
                        autoFocus={m.name === active}
                        onSelect={() => pick(m.name)}
                      >
                        <span className={s.pickerRow}>
                          <span className={s.pickerCheck}>{m.name === active && <Icon name="check" size={12} />}</span>
                          <span className={s.pickerModel}>{m.name}</span>
                          <span className={s.pickerMeta}>
                            {m.remoteHost ? `${m.remoteHost} (cloud)` : <>{m.details.parameterSize} · {gb(m.sizeBytes)}</>}
                          </span>
                        </span>
                        <span className={s.pickerBadges}>
                          {m.remoteHost && <Chip icon="cloud">Cloud</Chip>}
                          <CapBadges caps={caps[m.name]?.capabilities} />
                        </span>
                      </RDM.RadioItem>
                    ))}
                  </RDM.RadioGroup>
                </>
              )}
              {cloud.map(p => (
                <div key={p.id}>
                  <p className={s.pickerGroup}><Icon name="cloud" size={11} />{p.name}</p>
                  <RDM.RadioGroup value={active ?? ''} onValueChange={pick} className={s.pickerList}>
                    {p.models.map(name => {
                      const id = cloudModelId(p.id, name);
                      return (
                        <RDM.RadioItem
                          key={id}
                          value={id}
                          className={s.pickerItem}
                          data-active={id === active ? '' : undefined}
                          autoFocus={id === active}
                          onSelect={() => pick(id)}
                        >
                          <span className={s.pickerRow}>
                            <span className={s.pickerCheck}>{id === active && <Icon name="check" size={12} />}</span>
                            <span className={s.pickerModel}>{name}</span>
                            <span className={s.pickerMeta}>Cloud</span>
                          </span>
                        </RDM.RadioItem>
                      );
                    })}
                  </RDM.RadioGroup>
                </div>
              ))}
            </>
          )}
        </RDM.Content>
      </RDM.Portal>
    </RDM.Root>
  );
}
