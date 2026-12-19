import { useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react';
import { Dialog } from '../primitives/Dialog';
import { IconButton } from '../primitives/IconButton';
import { useAppStore } from '../store/StoreProvider';
import s from './ImageViewer.module.css';

const clampZoom = (z: number) => Math.min(8, Math.max(0.25, z));

/** Zoom (wheel, +/−, 0 resets) and pan; Esc closes and focus returns to the opener (§5.6). */
export function ImageViewer() {
  const img = useAppStore(st => st.imageViewer);
  const openImage = useAppStore(st => st.openImage);
  return img ? <ViewerBody key={img.src} src={img.src} alt={img.alt} onClose={() => openImage(null)} /> : null;
}

function ViewerBody({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const reset = () => { setZoom(1); setPan({ x: 0, y: 0 }); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === '+' || e.key === '=') setZoom(z => clampZoom(z * 1.25));
    else if (e.key === '-') setZoom(z => clampZoom(z / 1.25));
    else if (e.key === '0') reset();
  };
  const onWheel = (e: WheelEvent) => setZoom(z => clampZoom(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
    setDragging(true);
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (d) setPan({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y });
  };
  const onUp = () => { drag.current = null; setDragging(false); };
  return (
    <Dialog open onClose={onClose} title={alt} bare className={s.viewer}>
      <div className={s.bar} onKeyDown={onKey}>
        <span className={s.name}>{alt}</span>
        <IconButton icon="zoom-out" size="sm" label="Zoom out" shortcut="-" onClick={() => setZoom(z => clampZoom(z / 1.25))} />
        <span className={s.zoom} aria-live="polite">{Math.round(zoom * 100)}%</span>
        <IconButton icon="zoom-in" size="sm" label="Zoom in" shortcut="=" onClick={() => setZoom(z => clampZoom(z * 1.25))} />
        <IconButton icon="refresh" size="sm" label="Reset zoom" shortcut="0" onClick={reset} />
        <IconButton icon="x" size="sm" label="Close" onClick={onClose} data-autofocus />
      </div>
      <div
        className={s.stage}
        data-dragging={dragging ? '' : undefined}
        onWheel={onWheel}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={onKey}
        tabIndex={0}
        aria-label="Image, use plus and minus to zoom, 0 to reset"
      >
        <img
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
