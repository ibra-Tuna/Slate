import type { CSSProperties } from 'react';
import { BRAND } from '../../design/brand';
import { buildWordPixels } from './glyphs';
import s from './Brand.module.css';

const WORD = buildWordPixels(BRAND.wordmark);
/** A hairline overlap keeps the grid reading as one pixel mass (no anti-aliased seams). */
const BLEED = 0.035;

export interface WordmarkProps {
  /** CSS height in px; width follows the 5-row grid. */
  height?: number;
  /** Column cascade + dot blink (boot). Reduced motion turns it off in motion.css. */
  animated?: boolean;
  /** Keeps the full-stop blinking in a loop (empty-state hero). */
  blinkDot?: boolean;
  className?: string;
  /** Decorative by default; pass a label when it is the only brand text. */
  label?: string;
}

export function Wordmark({ height = 20, animated, blinkDot, className, label }: WordmarkProps) {
  const size = 1 + BLEED * 2;
  return (
    <svg
      className={[s.word, animated ? s.animated : '', blinkDot ? s.blinkDot : '', className].filter(Boolean).join(' ')}
      viewBox={`0 0 ${WORD.width} ${WORD.height}`}
      height={height}
      width={(height * WORD.width) / WORD.height}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      shapeRendering="geometricPrecision"
    >
      {WORD.pixels.map(p => (
        <rect
          key={`${p.x}-${p.y}`}
          className={[s.px, p.isDot ? s.dot : ''].filter(Boolean).join(' ')}
          x={p.x - BLEED}
          y={p.y - BLEED}
          width={size}
          height={size}
          style={{ '--col': p.x } as CSSProperties}
        />
      ))}
    </svg>
  );
}
