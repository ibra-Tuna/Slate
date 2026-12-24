/** Pointer-intent corridor geometry for hover/flyout menus (safe-polygon pattern). */
export interface PointerPoint { x: number; y: number }
export interface PointerRect { left: number; top: number; right: number; bottom: number }

/** Hover intent delay for opening, switching and closing hover/flyout menus. */
export const HOVER_INTENT_MS = 50;

/** Bounding box of an element, or null when it has no measurable layout (e.g. hidden). */
export function rectFromElement(el: Element | null | undefined): PointerRect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}

export function pointInRect(point: PointerPoint, rect: PointerRect): boolean {
  return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
}

function cross(o: PointerPoint, a: PointerPoint, b: PointerPoint): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/**
 * Convex hull of the current pointer plus the target's four corners: the pointer-intent
 * corridor. A diagonal move from the pointer to any corner of the target stays inside it;
 * moving away leaves the corridor and lets the intent timer close the menu.
 */
export function safePolygon(pointer: PointerPoint, rect: PointerRect): PointerPoint[] {
  const points: PointerPoint[] = [
    { x: pointer.x, y: pointer.y },
    { x: rect.left, y: rect.top },
    { x: rect.right, y: rect.top },
    { x: rect.right, y: rect.bottom },
    { x: rect.left, y: rect.bottom },
  ].sort((a, b) => a.x - b.x || a.y - b.y);
  const unique = points.filter((p, i) => i === 0 || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y);
  if (unique.length <= 2) return unique;
  const lower: PointerPoint[] = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: PointerPoint[] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

export function pointInPolygon(point: PointerPoint, polygon: readonly PointerPoint[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    const crosses = a.y > point.y !== b.y > point.y;
    if (crosses && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** True when the pointer is inside the target or within the corridor from `from` to it. */
export function inSafeCorridor(point: PointerPoint, from: PointerPoint, target: PointerRect): boolean {
  return pointInRect(point, target) || pointInPolygon(point, safePolygon(from, target));
}
