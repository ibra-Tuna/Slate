import { useId, type CSSProperties } from 'react';
import { HOVER_BODIES } from './generated/hover';
import { HOVER_ICON_NAMES, type HoverIconName, type IconName } from './names';
import { cx, iconStyle } from './size';
import { safeUid } from './uid';

export type { IconName };

export interface IconProps {
  name: IconName;
  /** CSS px; the stroke compensates optically below 16px (§5.10). */
  size?: number;
  className?: string;
  /** Icons are decorative by default; pass a label only when the icon alone carries meaning. */
  label?: string;
  /**
   * Use the hover drop-in when one exists: the icon's own parts animate while its interactive
   * host (button, link, menu item, `.si-host`) is hovered or keyboard-focused. Rest pose is the
   * static icon. Buttons and menu items pass this for you.
   */
  animate?: boolean;
  style?: CSSProperties;
}

/** A sprite icon: `<svg class="icon"><use href="#i-name"/></svg>` (the sprite is inlined in index.html). */
export function Icon({ name, size = 16, className, label, animate = false, style }: IconProps) {
  if (animate && HOVER_ICON_NAMES.has(name)) {
    return <HoverIcon name={name as HoverIconName} size={size} className={className} label={label} style={style} />;
  }
  return (
    <svg
      className={cx('icon', className)}
      style={{ ...iconStyle(size), ...style }}
      data-icon={name}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <use href={`#i-${name}`} />
    </svg>
  );
}

function HoverIcon({ name, size, className, label, style }: { name: HoverIconName; size: number; className?: string; label?: string; style?: CSSProperties }) {
  const uid = safeUid(useId());
  const Body = HOVER_BODIES[name];
  return (
    <svg
      className={cx('icon si si-anim', `si-${name}`, className)}
      style={{ ...iconStyle(size), ...style }}
      viewBox="0 0 24 24"
      data-icon={name}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <Body uid={uid} />
    </svg>
  );
}
