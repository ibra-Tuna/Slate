import { useProfiles, type Profile } from '../../lib/profiles';
import s from './profiles.module.css';

/** Square profile avatar: the uploaded icon when present, otherwise the profile initial. */
export function ProfileAvatar({ profile, className, decorative = true }: { profile?: Profile; className?: string; decorative?: boolean }) {
  const { profiles, activeId } = useProfiles();
  const active = profile ?? profiles.find(p => p.id === activeId) ?? profiles[0]!;
  const cls = [s.avatarVisual, className].filter(Boolean).join(' ');
  if (active.avatar) {
    return (
      <span className={cls} data-avatar="custom" aria-hidden={decorative ? 'true' : undefined}>
        <img className={s.avatarImage} src={active.avatar} alt="" draggable={false} />
      </span>
    );
  }
  return (
    <span className={cls} data-avatar="initial" aria-hidden={decorative ? 'true' : undefined}>
      {active.name.trim().slice(0, 1).toUpperCase() || '?'}
    </span>
  );
}
