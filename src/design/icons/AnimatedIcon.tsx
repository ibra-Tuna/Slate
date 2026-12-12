import { useEffect, useId, useRef, type ComponentType, type CSSProperties } from 'react';
import { ICON_BODIES } from './generated/registry';
import type { IconBodyProps } from './types';
import { ANIMATED_META, type AnimatedIconName, type AnimatedIconStates } from './names';
import { cx, iconStyle } from './size';
import { safeUid } from './uid';

export type { AnimatedIconName };

export interface AnimatedIconProps<N extends AnimatedIconName = AnimatedIconName> {
  name: N;
  /** CSS px. Pixel glyphs default to 48, the rest to 16. */
  size?: number;
  /** `trigger: 'state'` icons only; defaults to the icon's first state. */
  state?: AnimatedIconStates[N];
  /**
   * Counter for one-shot playback (`once` icons, or a hover icon played on demand):
   * every change to a new truthy value restarts `si-play`. A value present at mount plays on mount.
   */
  play?: number;
  /** Pause a loop (keeps its current frame). */
  paused?: boolean;
  /** Force the hover animation on (e.g. while the host is busy). */
  hover?: boolean;
  className?: string;
  label?: string;
  style?: CSSProperties;
}

/**
 * Inline self-animating icon (§5.10). Only inner parts move (stroke draw, morph, dot-matrix
 * pulse); under reduced motion (`html[data-motion="reduce"]`, or the OS setting unless
 * `data-motion="full"`) every icon shows its static rest pose.
 */
export function AnimatedIcon<N extends AnimatedIconName>({ name, size, state, play, paused, hover, className, label, style }: AnimatedIconProps<N>) {
  const meta = ANIMATED_META[name];
  const Body: ComponentType<IconBodyProps> = ICON_BODIES[name];
  const uid = safeUid(useId());
  const ref = useRef<SVGSVGElement>(null);
  const px = size ?? (meta.kind === 'pixel' ? 48 : 16);
  const resolvedState = meta.trigger === 'state' ? (state ?? meta.states[0]) : undefined;

  useEffect(() => {
    const svg = ref.current;
    if (!play || !svg) return;
    svg.classList.remove('si-play');
    // Force a style flush so re-adding the class restarts the animation.
    void svg.getBoundingClientRect();
    svg.classList.add('si-play');
  }, [play]);

  return (
    <svg
      ref={ref}
      className={cx('icon si', meta.kind === 'pixel' ? 'si-pixel' : 'si-anim', `si-${name}`, paused && 'si-paused', hover && 'si-hover', className)}
      style={{ ...iconStyle(px), ...style }}
      viewBox={meta.viewBox}
      data-icon={name}
      data-trigger={meta.trigger}
      data-state={resolvedState}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <Body uid={uid} />
    </svg>
  );
}
