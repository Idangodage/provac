/**
 * Where a searched layout may lie in plan (docs/hvac-route-quality.md, step 2): inside the room it serves.
 *
 * The engine's walls stop a duct only up to their tops, and a duct in the void over a lower wall passes over it, an
 * outside wall as well: on the user's second room of 18 November (walls 2,700 high, ducts at 2,905) today's route ran
 * 900 mm outside the building and the first searched layout 646 mm, and no check said so. So the search keeps to the
 * room, and a layout as built that leaves it has a fault (layoutChoice.ts). PURE.
 */
import type { Point2D } from '../../../../../types';
import { isPointInPolygon } from '../../../../../utils/geometry';
import type { ServiceCtx } from '../ductAutoContext';
import { crossingParameter } from '../ductPenetrations';

/** A body on the room's outline itself is inside: its corners are drawn in this much before they are asked (mm). */
const FLUSH_MM = 2;

export type LayoutGround =
  /** Nothing drawn round it: no bound. */
  | { kind: 'open' }
  /** The one room that holds every terminal of the service and where its ducts start. */
  | { kind: 'room'; outline: readonly Point2D[] }
  /** Walls or rooms are drawn and no one room holds them all: none to keep to, so no layout is searched. */
  | { kind: 'none' };

export function layoutGround(ctx: ServiceCtx): LayoutGround {
  const rooms = ctx.rooms ?? [];
  if (!rooms.length && !ctx.walls?.length) return { kind: 'open' };
  const points: Point2D[] = [
    ctx.port.lip,
    ...ctx.terminals.map(({ element }) => ({ x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 })),
  ];
  const room = rooms.find(({ vertices }) => vertices.length >= 3 && points.every((point) => isPointInPolygon(point, vertices)));
  return room ? { kind: 'room', outline: room.vertices } : { kind: 'none' };
}

/**
 * Whether a convex body, given by its corners in plan (any order), lies inside the outline: every corner does, and no
 * edge of the outline cuts between two of them (a notch of the room reaching into it).
 */
export function insideOutline(body: readonly Point2D[], outline: readonly Point2D[]): boolean {
  let midX = 0;
  let midY = 0;
  for (const point of body) {
    midX += point.x / body.length;
    midY += point.y / body.length;
  }
  const corners: Point2D[] = [];
  for (const point of body) {
    const away = Math.sqrt((midX - point.x) * (midX - point.x) + (midY - point.y) * (midY - point.y));
    const pull = away > FLUSH_MM ? FLUSH_MM / away : 1;
    const corner = { x: point.x + (midX - point.x) * pull, y: point.y + (midY - point.y) * pull };
    if (!isPointInPolygon(corner, outline as Point2D[])) return false;
    corners.push(corner);
  }
  for (let edge = 0; edge < outline.length; edge += 1) {
    const from = outline[edge]!;
    const to = outline[(edge + 1) % outline.length]!;
    for (let i = 0; i < corners.length; i += 1) {
      for (let j = i + 1; j < corners.length; j += 1) {
        if (crossingParameter(corners[i]!, corners[j]!, from, to) !== null) return false;
      }
    }
  }
  return true;
}

/** Whether a runout, by its centreline's samples and the radius round them, lies inside the outline. */
export function runoutInside(samples: readonly Point2D[], radiusMm: number, outline: readonly Point2D[]): boolean {
  const inside = (x: number, y: number) => isPointInPolygon({ x, y }, outline as Point2D[]);
  return samples.every(({ x, y }) => inside(x + radiusMm, y) && inside(x - radiusMm, y) && inside(x, y + radiusMm) && inside(x, y - radiusMm));
}
