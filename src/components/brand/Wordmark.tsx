import { BRAND } from '../../design/brand';
import { buildWordPixels } from './glyphs';
import s from './Brand.module.css';

const WORD = buildWordPixels(BRAND.wordmark);
/** A hairline overlap keeps the grid reading as one pixel mass (no anti-aliased seams). */
const BLEED = 0.035;

export interface WordmarkProps {
  /** CSS height in px; width follows the 5-row grid. */
  height?: number;
  className?: string;
  /** Decorative by default; pass a label when it is the only brand text. */
  label?: string;
}

/** Static dot-matrix wordmark: the reduced-motion / no-canvas fallback for the monogram hero. */
export function Wordmark({ height = 20, className, label }: WordmarkProps) {
  const size = 1 + BLEED * 2;
  return (
    <svg
      className={[s.word, className].filter(Boolean).join(' ')}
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
          x={p.x - BLEED}
          y={p.y - BLEED}
          width={size}
          height={size}
        />
      ))}
    </svg>
  );
}
