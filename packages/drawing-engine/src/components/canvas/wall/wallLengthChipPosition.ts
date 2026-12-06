import type { Point2D } from '../../../types';

import { getWallGripLayout } from './wallGripLayout';

/** Place the editable measurement beside its wall, clear of the grip hit areas. */
export function wallLengthChipPosition(
  start: Point2D, end: Point2D, thickness: number, centerlineOffset: number,
  chip: { width: number; height: number }, viewport: { width: number; height: number },
): Point2D | null {
  const layout = getWallGripLayout(start, end, thickness, centerlineOffset);
  const { mid } = layout;
  if (mid.x < 0 || mid.y < 0 || mid.x > viewport.width || mid.y > viewport.height) return null;
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  const tx = length ? (end.x - start.x) / length : 1;
  const ty = length ? (end.y - start.y) / length : 0;
  const targets = [layout.start, layout.end, layout.center, layout.interior, layout.exterior, layout.rotation];
  // Prefer below horizontal walls and to the right of vertical walls, independent of draw order.
  const side = Math.abs(tx) >= Math.abs(ty) ? Math.sign(tx) || 1 : -Math.sign(ty);
  const pad = 5;
  const clamp = (value: number, max: number) => Math.max(pad, Math.min(value, max - pad));
  const along = Math.min(115, length * 0.26);
  const reach = (Math.abs(ty) * chip.width + Math.abs(tx) * chip.height) / 2;
  for (const extra of [0, 30, 60]) {
    for (const direction of [side, -side]) {
      const offset = direction * (reach + thickness / 2 + 19 + extra) + centerlineOffset;
      for (const shift of [along, -along, 0]) {
        const x = clamp(mid.x + tx * shift - ty * offset - chip.width / 2, viewport.width - chip.width);
        const y = clamp(mid.y + ty * shift + tx * offset - chip.height / 2, viewport.height - chip.height);
        const overlaps = targets.some(p => p.x >= x - 15 && p.x <= x + chip.width + 15 &&
          p.y >= y - 15 && p.y <= y + chip.height + 15);
        if (!overlaps) return { x, y };
      }
    }
  }
  return null;
}
