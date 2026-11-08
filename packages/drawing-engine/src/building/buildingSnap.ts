/**
 * Where a corner drawn for a slab, roof or ceiling zone lands: on a corner of
 * the building's outer outline, a room, or a wall's end when one is near;
 * square to the previous corner while Shift is held; else on a 10 mm grid.
 * Pure.
 */
import type { Point2D, Room, Wall } from '../types';

import { buildingOutline } from './buildingOutline';

export interface SnapResult {
  point: Point2D;
  /** What it snapped to (null: the 10 mm grid). */
  kind: 'corner' | 'square' | null;
}

const cache = new WeakMap<object, WeakMap<object, Point2D[]>>();

/** The corners a drawn corner may snap to. */
export function buildingSnapPoints(walls: readonly Wall[], rooms: ReadonlyArray<Pick<Room, 'id' | 'vertices'>>): Point2D[] {
  const byRooms = cache.get(walls);
  const cached = byRooms?.get(rooms);
  if (cached) return cached;
  const points: Point2D[] = [];
  for (const polygon of buildingOutline(walls, rooms)) for (const ring of polygon) points.push(...ring);
  for (const room of rooms) points.push(...room.vertices);
  for (const wall of walls) points.push(wall.startPoint, wall.endPoint);
  const unique: Point2D[] = [];
  const seen = new Set<string>();
  for (const point of points) {
    const key = `${Math.round(point.x)}:${Math.round(point.y)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ x: point.x, y: point.y });
  }
  const map = byRooms ?? new WeakMap<object, Point2D[]>();
  map.set(rooms, unique);
  if (!byRooms) cache.set(walls, map);
  return unique;
}

/** A pointer position made a corner: snapped within `thresholdMm`, squared to `previous` with `square`. */
export function snapCorner(point: Point2D, candidates: readonly Point2D[], thresholdMm: number, previous: Point2D | null, square: boolean): SnapResult {
  let best: { point: Point2D; distance: number } | null = null;
  for (const candidate of candidates) {
    const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);
    if (distance <= thresholdMm && (!best || distance < best.distance)) best = { point: candidate, distance };
  }
  if (best) return { point: { ...best.point }, kind: 'corner' };
  if (square && previous) {
    const dx = Math.abs(point.x - previous.x);
    const dy = Math.abs(point.y - previous.y);
    return { point: dx >= dy ? { x: Math.round(point.x / 10) * 10, y: previous.y } : { x: previous.x, y: Math.round(point.y / 10) * 10 }, kind: 'square' };
  }
  return { point: { x: Math.round(point.x / 10) * 10, y: Math.round(point.y / 10) * 10 }, kind: null };
}

/** The four corners of the rectangle with opposite corners a and b. */
export function rectangleCorners(a: Point2D, b: Point2D): Point2D[] {
  return [{ x: a.x, y: a.y }, { x: b.x, y: a.y }, { x: b.x, y: b.y }, { x: a.x, y: b.y }];
}
