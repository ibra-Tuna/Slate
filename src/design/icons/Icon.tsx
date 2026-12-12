import { ICON_PATHS, type IconName } from './sprite';

export type { IconName };

export interface IconProps {
  name: IconName;
  /** CSS px; strokes compensate optically at 12–14px (§5.10). */
  size?: number;
  className?: string;
  /** Icons are decorative by default; pass a label only when the icon alone carries meaning. */
  label?: string;
}

/** Interim inline icon; Task 0.6 swaps the body for `<use href="#i-name"/>` on the generated sprite. */
export function Icon({ name, size = 16, className, label }: IconProps) {
  const stroke = size <= 12 ? 2 : size <= 14 ? 1.8 : undefined;
  return (
    <svg
      className={className ? `icon ${className}` : 'icon'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      data-icon={name}
      strokeWidth={stroke}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] }}
    />
  );
}
