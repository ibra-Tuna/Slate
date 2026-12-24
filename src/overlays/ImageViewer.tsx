import { useId, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react';
import { prefersReducedMotion } from '../lib/motionPref';
import { Dialog } from '../primitives/Dialog';
import { IconButton } from '../primitives/IconButton';
import { rubberBand } from '../primitives/rubberBand';
import { useAppStore } from '../store/StoreProvider';
import s from './ImageViewer.module.css';

const clampZoom = (z: number) => Math.min(8, Math.max(0.25, z));
const PAN_ELASTIC = { resistance: 0.35, maxOvershoot: 24 } as const;

/**
 * Zoom (wheel, +/-, 0 resets, double-click resets) and pan; Esc closes and focus returns to
 * the opener. Pan clamps to the scaled image bounds and rubber-bands past them while
 * dragging (hard clamp under reduced motion); release springs back to the boundary.
 */
export function ImageViewer() {
  const img = useAppStore(st => st.imageViewer);
  const openImage = useAppStore(st => st.openImage);
  return img ? <ViewerBody key={img.src} src={img.src} alt={img.alt} onClose={() => openImage(null)} /> : null;
}

function ViewerBody({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const titleId = useId();
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const zoomRef = useRef(1);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number; clampedX: number; clampedY: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const boundsFor = (z: number) => {
    const stage = stageRef.current;
    const image = imgRef.current;
    if (!stage || !image) return { x: 0, y: 0 };
    return {
      x: Math.max(0, (image.offsetWidth * z - stage.clientWidth) / 2),
      y: Math.max(0, (image.offsetHeight * z - stage.clientHeight) / 2),
    };
  };
  const clampPan = (x: number, y: number, z: number) => {
    const b = boundsFor(z);
    return { x: Math.min(b.x, Math.max(-b.x, x)), y: Math.min(b.y, Math.max(-b.y, y)) };
  };
  const applyZoom = (next: number) => {
    const z = clampZoom(next);
    zoomRef.current = z;
    setZoom(z);
    setPan(prev => clampPan(prev.x, prev.y, z));
  };
  const reset = () => { zoomRef.current = 1; setZoom(1); setPan({ x: 0, y: 0 }); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === '+' || e.key === '=') applyZoom(zoomRef.current * 1.25);
    else if (e.key === '-') applyZoom(zoomRef.current / 1.25);
    else if (e.key === '0') reset();
  };
  const onWheel = (e: WheelEvent) => applyZoom(zoomRef.current * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y, clampedX: pan.x, clampedY: pan.y };
    setDragging(true);
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const z = zoomRef.current;
    const b = boundsFor(z);
    const rawX = d.px + e.clientX - d.x;
    const rawY = d.py + e.clientY - d.y;
    const clampedX = Math.min(b.x, Math.max(-b.x, rawX));
    const clampedY = Math.min(b.y, Math.max(-b.y, rawY));
    d.clampedX = clampedX;
    d.clampedY = clampedY;
    if (prefersReducedMotion()) {
      setPan({ x: clampedX, y: clampedY });
      return;
    }
    const rx = rubberBand(rawX, -b.x, b.x, PAN_ELASTIC);
    const ry = rubberBand(rawY, -b.y, b.y, PAN_ELASTIC);
    setPan({ x: rx.value + rx.overshoot, y: ry.value + ry.overshoot });
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    if (d) setPan({ x: d.clampedX, y: d.clampedY });
  };
  return (
    <Dialog open onClose={onClose} title={alt} bare labelledBy={titleId} className={s.viewer}>
      <h2 id={titleId} className="sr-only">{alt}</h2>
      <div className={s.bar} onKeyDown={onKey}>
        <span className={s.name}>{alt}</span>
        <IconButton icon="zoom-out" size="sm" label="Zoom out" shortcut="-" onClick={() => applyZoom(zoomRef.current / 1.25)} />
        <span className={s.zoom} aria-live="polite">{Math.round(zoom * 100)}%</span>
        <IconButton icon="zoom-in" size="sm" label="Zoom in" shortcut="=" onClick={() => applyZoom(zoomRef.current * 1.25)} />
        <IconButton icon="refresh" size="sm" label="Reset zoom" shortcut="0" onClick={reset} />
        <IconButton icon="x" size="sm" label="Close" onClick={onClose} data-autofocus />
      </div>
      <div
        ref={stageRef}
        className={s.stage}
        data-dragging={dragging ? '' : undefined}
        onWheel={onWheel}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={reset}
        onKeyDown={onKey}
        tabIndex={0}
        aria-label="Image, use plus and minus to zoom, 0 to reset"
      >
        <img
          ref={imgRef}
          className={`${s.img} mask-reveal`}
          src={src}
          alt={alt}
          draggable={false}
          // transform is geometry, not color: allowed inline (check-tokens rule 5 covers colors)
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
        />
      </div>
    </Dialog>
  );
}
