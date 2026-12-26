import { useRef, useState, type ChangeEvent } from 'react';
import { Button } from '../../primitives/Button';
import { Dialog } from '../../primitives/Dialog';
import { Menu } from '../../primitives/Menu';
import { sep, type MenuEntry } from '../../primitives/menuItems';
import { Tooltip } from '../../primitives/Tooltip';
import { AVATAR_ACCEPT, applyProfile, createProfile, readProfileAvatar, setProfileAvatar, useProfiles } from '../../lib/profiles';
import { useMainView } from '../settings/viewStore';
import { useAppStoreApi } from '../../store/StoreProvider';
import { ProfileAvatar } from './ProfileAvatar';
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
  const fileRef = useRef<HTMLInputElement>(null);
  const active = profiles.find(p => p.id === activeId) ?? profiles[0]!;

  const pickAvatar = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const avatar = await readProfileAvatar(file);
      setProfileAvatar(active.id, avatar);
    } catch (err) {
      store.getState().pushToast({ message: err instanceof Error ? err.message : 'Could not use that image.', tone: 'danger' });
    }
  };

  const items: MenuEntry[] = [
    { type: 'label', id: 'profiles', label: 'Profiles' },
    { type: 'radio', id: 'profile-list', value: activeId, options: profiles.map(p => ({ value: p.id, label: p.name })), onChange: id => applyProfile(id, store) },
    sep('profile-sep'),
    { type: 'item', id: 'profile-icon', label: 'Change profile icon…', icon: 'upload', onSelect: () => fileRef.current?.click() },
    ...(active.avatar ? [{ type: 'item' as const, id: 'profile-icon-remove', label: 'Remove profile icon', icon: 'trash' as const, onSelect: () => setProfileAvatar(active.id, null) }] : []),
    sep('profile-sep-2'),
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
                <ProfileAvatar profile={active} />
              </button>
            }
            items={items}
          />
        </span>
      </Tooltip>
      <input ref={fileRef} type="file" accept={AVATAR_ACCEPT} hidden aria-label="Upload profile icon" onChange={e => void pickAvatar(e)} />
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
