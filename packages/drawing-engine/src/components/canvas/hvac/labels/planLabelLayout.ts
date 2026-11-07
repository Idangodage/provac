/**
 * One placer for the plan's overlay labels (drain fall, level and gully tags, an Auto route preview's pump and turn
 * tags): each label tries its places in order and takes the first where it covers no label already placed, no
 * obstacle (the duct size tags, the check signs, units and terminals) and stays inside the visible plan; failing all,
 * it waits until the user zooms in. The most important labels are placed first. Model millimetres throughout; `k` is
 * screen pixels per millimetre.
 */
import type { Point2D } from '../../../../types';
import { tagOverlapsObstacle, tagTextBox, type TagBox, type TagObstacle } from '../duct/ductTagLayout';

/** Plan tag text size on screen (px) and the pill's padding round it. */
export const PLAN_TAG_FONT_PX = 11;
const PLAN_TAG_PAD_X_PX = 6;
const PLAN_TAG_HALF_HEIGHT_PX = 9;

export interface PlanLabelPlace {
  point: Point2D;
  angleDeg: number;
  /** The words at this place, when they differ from the label's (a drain's fall on the straight it sits on). */
  text?: string;
}

export interface PlanLabelRequest {
  id: string;
  text: string;
  /** Placed before every label of a lower priority. */
  priority: number;
  /** Where it may go, best first. */
  places: readonly PlanLabelPlace[];
}

export interface PlacedPlanLabel {
  id: string;
  text: string;
  point: Point2D;
  angleDeg: number;
  box: TagBox;
}

export interface PlanLabelBounds { minX: number; minY: number; maxX: number; maxY: number }

/** A width for system-ui text at PLAN_TAG_FONT_PX, a little generous. */
export function estimatePlanTagTextPx(text: string): number {
  let em = 0;
  for (const char of text) {
    if (' .,:;·()|![]il'.includes(char)) em += 0.3;
    else if ('MWmw@Ø'.includes(char)) em += 0.84;
    else if (char >= 'A' && char <= 'Z') em += 0.66;
    else em += 0.56;
  }
  return em * PLAN_TAG_FONT_PX;
}

/** The box a plan tag (its pill) covers. */
export function planTagBox(point: Point2D, angleDeg: number, text: string, k: number): TagBox {
  const box = tagTextBox(point, angleDeg, estimatePlanTagTextPx(text) + 2 * PLAN_TAG_PAD_X_PX, k);
  return { ...box, halfAcross: PLAN_TAG_HALF_HEIGHT_PX / Math.max(k, 1e-6) };
}

function insideBounds(box: TagBox, bounds: PlanLabelBounds): boolean {
  const ax = Math.abs(box.axis.x);
  const ay = Math.abs(box.axis.y);
  const halfX = box.halfAlong * ax + box.halfAcross * ay;
  const halfY = box.halfAlong * ay + box.halfAcross * ax;
  return box.centre.x - halfX >= bounds.minX && box.centre.x + halfX <= bounds.maxX
    && box.centre.y - halfY >= bounds.minY && box.centre.y + halfY <= bounds.maxY;
}

/** The labels that fit, as described above; a label with no free place is left out. */
export function layoutPlanLabels(requests: readonly PlanLabelRequest[], k: number, options: {
  obstacles?: readonly TagObstacle[];
  /** Kept off where a place allows (the refrigerant lines); a label lies over one only when no place clears it. */
  softObstacles?: readonly TagObstacle[];
  /** The visible plan (model mm): a label must lie wholly inside it. */
  visible?: PlanLabelBounds;
} = {}): PlacedPlanLabel[] {
  const taken: TagObstacle[] = [...(options.obstacles ?? [])];
  const soft = options.softObstacles ?? [];
  const placed: PlacedPlanLabel[] = [];
  const order = requests.map((request, index) => ({ request, index }))
    .sort((left, right) => right.request.priority - left.request.priority || left.index - right.index);
  for (const { request } of order) {
    let chosen: PlacedPlanLabel | null = null;
    for (const clearOfSoft of soft.length ? [true, false] : [false]) {
      for (const place of request.places) {
        const text = place.text ?? request.text;
        const box = planTagBox(place.point, place.angleDeg, text, k);
        if (options.visible && !insideBounds(box, options.visible)) continue;
        if (taken.some((obstacle) => tagOverlapsObstacle(box, obstacle))) continue;
        if (clearOfSoft && soft.some((obstacle) => tagOverlapsObstacle(box, obstacle))) continue;
        chosen = { id: request.id, text, point: place.point, angleDeg: place.angleDeg, box };
        break;
      }
      if (chosen) break;
    }
    if (!chosen) continue;
    placed.push(chosen);
    taken.push(chosen.box);
  }
  return placed;
}

/** Places round a point (screen px away): above, below, right, left, then the diagonals. */
export function placesAround(point: Point2D, k: number, offsetPx: number, sideOffsetPx = offsetPx): PlanLabelPlace[] {
  const s = 1 / Math.max(k, 1e-6);
  const d = offsetPx * s;
  const w = sideOffsetPx * s;
  return [
    { point: { x: point.x, y: point.y - d }, angleDeg: 0 },
    { point: { x: point.x, y: point.y + d }, angleDeg: 0 },
    { point: { x: point.x + w, y: point.y }, angleDeg: 0 },
    { point: { x: point.x - w, y: point.y }, angleDeg: 0 },
    { point: { x: point.x + w, y: point.y - d }, angleDeg: 0 },
    { point: { x: point.x - w, y: point.y - d }, angleDeg: 0 },
    { point: { x: point.x + w, y: point.y + d }, angleDeg: 0 },
    { point: { x: point.x - w, y: point.y + d }, angleDeg: 0 },
  ];
}

/** Places along a straight a → b, on it, turned along it and kept upright: its middle, then towards its ends. */
export function placesAlong(a: Point2D, b: Point2D, stations: readonly number[] = [0.5, 0.35, 0.65, 0.2, 0.8]): PlanLabelPlace[] {
  let angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  if (angle > 90 || angle < -90) angle += angle > 0 ? -180 : 180;
  return stations.map((t) => ({ point: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, angleDeg: angle }));
}

/**
 * A unit's name short enough for a plan tag: its model code ("MHI 4-Way Cassette — FDT28KXZE1 (3D)" → "FDT28KXZE1"),
 * else the first word with a figure in it, else the name.
 */
export function compactUnitName(label: string): string {
  const afterDash = label.split(/\s[—–-]\s/).pop() ?? label;
  const cleaned = afterDash.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  const code = cleaned.split(/\s+/).find((word) => /\d/.test(word) && /[A-Za-z]/.test(word));
  return code ?? (cleaned || label);
}
