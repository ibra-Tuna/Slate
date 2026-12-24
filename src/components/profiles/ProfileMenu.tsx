import { useState } from 'react';
import { Button } from '../../primitives/Button';
import { Dialog } from '../../primitives/Dialog';
import { Menu } from '../../primitives/Menu';
import { sep, type MenuEntry } from '../../primitives/menuItems';
import { Tooltip } from '../../primitives/Tooltip';
import { applyProfile, createProfile, useProfiles } from '../../lib/profiles';
import { useMainView } from '../settings/viewStore';
import { useAppStoreApi } from '../../store/StoreProvider';
import s from './profiles.module.css';

/**
 * Rail avatar: the active local profile. Switching applies that profile's theme, density,
 * font size and default model; the dialog creates one from the current settings.
 */
export function ProfileMenu() {
  const { profiles, activeId } = useProfiles();
  const store = useAppStoreApi();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const active = profiles.find(p => p.id === activeId) ?? profiles[0]!;

  const items: MenuEntry[] = [
    { type: 'label', id: 'profiles', label: 'Profiles' },
    { type: 'radio', id: 'profile-list', value: activeId, options: profiles.map(p => ({ value: p.id, label: p.name })), onChange: id => applyProfile(id, store) },
    sep('profile-sep'),
    { type: 'item', id: 'profile-new', label: 'New profile…', icon: 'plus', onSelect: () => { setName(''); setCreating(true); } },
    { type: 'item', id: 'profile-settings', label: 'Manage profiles', icon: 'sliders', onSelect: () => useMainView.getState().setView('settings', 'profiles') },
  ];

  const submit = () => {
    createProfile(name, store);
    setCreating(false);
  };

  return (
    <>
      <Tooltip label={`Profile: ${active.name}`} side="right">
        <span className={s.avatarWrap}>
          <Menu
            label="Profiles"
            side="right"
            align="end"
            trigger={
              <button type="button" className={s.avatar} aria-label={`Profile: ${active.name}`} data-initial={active.name.slice(0, 1).toUpperCase()}>
                <span aria-hidden="true">{active.name.slice(0, 1).toUpperCase()}</span>
              </button>
            }
            items={items}
          />
        </span>
      </Tooltip>
      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title="New profile"
        description="Saves the current theme, density, font size and default model under a new name."
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setCreating(false)}>Cancel</Button>
            <Button size="sm" variant="primary" onClick={submit} disabled={!name.trim()}>Create profile</Button>
          </>
        }
      >
        <label className={s.field}>
          <span className={s.fieldLabel}>Name</span>
          <input
            className={s.input}
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && name.trim()) submit(); }}
            placeholder="Work, Personal, Research…"
            maxLength={32}
            data-autofocus
          />
        </label>
      </Dialog>
    </>
  );
}
