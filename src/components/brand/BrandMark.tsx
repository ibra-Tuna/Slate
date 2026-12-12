import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { BRAND } from '../../design/brand';
import { buildWordPixels } from './glyphs';
import s from './Brand.module.css';

const MONO = buildWordPixels(BRAND.monogram);

function Monogram() {
  const bleed = 0.06;
  const size = 1 + bleed * 2;
  return (
    <svg className={s.monogram} viewBox={`0 0 ${MONO.width} ${MONO.height}`} aria-hidden="true" shapeRendering="geometricPrecision">
      {MONO.pixels.map(p => <rect key={`${p.x}-${p.y}`} x={p.x - bleed} y={p.y - bleed} width={size} height={size} />)}
    </svg>
  );
}

/** Title-bar mark: the "s." monogram in ink. As a button it opens the File menu (§5.6). */
export const BrandMark = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { asButton?: boolean }>(
  function BrandMark({ asButton, className, ...rest }, ref) {
    if (!asButton) return <span className={[s.mark, className].filter(Boolean).join(' ')} role="img" aria-label={BRAND.name}><Monogram /></span>;
    return (
      <button ref={ref} type="button" className={[s.mark, className].filter(Boolean).join(' ')} aria-label={`${BRAND.name} menu`} {...rest}>
        <Monogram />
      </button>
    );
  },
);

function squirclePath(size: number, inset: number, exponent = 5, steps = 120) {
  const half = size / 2 - inset;
  const pts: string[] = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const c = Math.cos(t), sn = Math.sin(t);
    pts.push(`${(size / 2 + Math.sign(c) * half * Math.abs(c) ** (2 / exponent)).toFixed(2)},${(size / 2 + Math.sign(sn) * half * Math.abs(sn) ** (2 / exponent)).toFixed(2)}`);
  }
  return `M ${pts.join(' L ')} Z`;
}
const SQ = squirclePath(100, 1.2);
const SQ_IN = squirclePath(100, 2.6);

/** App-icon squircle with the monogram (About, boot); colors from tokens. */
export function BrandSquircle({ size = 64 }: { size?: number }) {
  const u = 9.2, bleed = 0.14;
  const ox = (100 - MONO.width * u) / 2 + 0.6, oy = (100 - MONO.height * u) / 2;
  return (
    <svg className={s.squircle} viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={`${BRAND.name} icon`}>
      <path d={SQ} className={s.sqBg} />
      <path d={SQ_IN} className={s.sqInner} />
      <g className={s.sqInk} shapeRendering="geometricPrecision">
        {MONO.pixels.map(p => <rect key={`${p.x}-${p.y}`} x={ox + p.x * u - bleed} y={oy + p.y * u - bleed} width={u + bleed * 2} height={u + bleed * 2} />)}
      </g>
    </svg>
  );
}
