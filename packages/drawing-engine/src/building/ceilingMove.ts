/**
 * A ceiling moved up or down, and what goes with it (plans/unit-height-and-ceiling-move.md):
 *  - every cassette, diffuser and return grille flush with it rides along (it stays flush);
 *  - a ducted unit in it rides along: seated on it (its bottom on the void's floor), or lower, in its clear space or
 *    flush with its face (it keeps where it was against the ceiling; Seat is what puts it right); one higher up stays
 *    where it is, unless the rising ceiling comes up to it, when it is lifted just enough to stay seated;
 *  - the ceiling stops short where its top would meet the slab or roof, or where a unit it carries would reach it
 *    (with room for the hangers), and says what holds it.
 * Off-ceiling units (not flush, not seated) are left to the fit checks. Pure; the services that follow the units are
 * the move model's (hvac/move/ceilingMoveCommand.ts).
 */
import type { BuildingPart, HvacElement, Point2D, Room, Wall } from '../types';

import { lowestStructureAt, resolveBuilding, type ResolvedBuilding, type ResolvedCeiling } from './buildingModel';
import { labelPoint } from './buildingOutline';
import { pointInPolygon, ringBounds } from './polygon2d';
import { FLUSH_TYPES, UNIT_TOP_CLEARANCE_MM, unitFootprint } from './unitFit';

/** How near a unit must be to count as flush with, or seated on, the ceiling (mm). */
const ON_CEILING_MM = 5;
/** The lowest a ceiling goes (mm), as its drag handle allows. */
export const LOWEST_CEILING_MM = 1800;
const STEP_MM = 5;

export interface CeilingUnitMove {
  unitId: string;
  dz: number;
  /** flush: a cassette or terminal on the ceiling; seated: a ducted unit on it (or in it); lifted: one the ceiling reached. */
  why: 'flush' | 'seated' | 'lifted';
}

export interface CeilingMovePlan {
  partId: string;
  /** The ceiling's level (its face) now, and where it goes: as asked, or stopped short. */
  fromMm: number;
  levelMm: number;
  /** What stopped it short (a unit, or the structure over the ceiling), or null. */
  limitedBy: { unitId: string | null; reason: string } | null;
  /** The units that move with it (none when the level does not change). */
  moves: CeilingUnitMove[];
  /** The void it leaves, at its least and most over the ceiling (mm; null without a slab or roof over it). */
  voidMm: { min: number; max: number } | null;
  /** In one line: "Ceiling 2,450 · 4 cassettes, 23 terminals and 1 ducted unit follow · void 220–900 mm". */
  readout: string;
}

const mm = (value: number) => Math.round(value).toLocaleString('en-GB');
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** Points over the ceiling's zones to read the structure at (a grid, plus each zone's middle). */
function zonePoints(ceiling: ResolvedCeiling): Point2D[] {
  const points: Point2D[] = [];
  for (const zone of ceiling.zones) {
    const bounds = ringBounds(zone[0] ?? []);
    const step = Math.max(300, Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) / 20);
    const middle = labelPoint([zone]);
    if (middle) points.push(middle);
    for (let x = bounds.minX + step / 2; x < bounds.maxX; x += step) {
      for (let y = bounds.minY + step / 2; y < bounds.maxY; y += step) if (pointInPolygon({ x, y }, zone)) points.push({ x, y });
    }
  }
  return points;
}

interface Carried {
  element: HvacElement;
  kind: 'flush' | 'ducted';
  /** The lowest structure over its footprint (null: none). */
  structureMm: number | null;
}

/** The plan for moving one ceiling part to `levelMm`, or null when it is not a ceiling. */
export function planCeilingMove(
  parts: readonly BuildingPart[],
  walls: readonly Wall[],
  rooms: readonly Room[],
  elements: readonly HvacElement[],
  request: { partId: string; levelMm: number },
  resolved: ResolvedBuilding = resolveBuilding(parts, walls, rooms),
): CeilingMovePlan | null {
  const ceiling = resolved.ceilings.find((candidate) => candidate.part.id === request.partId);
  if (!ceiling) return null;
  const from = ceiling.faceMm;
  const depth = ceiling.system.depthMm;
  const clear = ceiling.system.clearAboveMm;
  const oldFloor = from + depth + clear;
  const inside = (point: Point2D) => ceiling.zones.some((zone) => pointInPolygon(point, zone));
  // What it carries: the flush units on it and the ducted units over it.
  const carried: Carried[] = [];
  for (const element of elements) {
    const flush = FLUSH_TYPES.has(element.type);
    if (!flush && element.type !== 'ducted-ac') continue;
    const footprint = unitFootprint(element);
    if (!inside(footprint[0]!)) continue;
    if (flush && Math.abs(element.elevation - from) > ON_CEILING_MM) continue;
    const structures = footprint.map((point) => lowestStructureAt(resolved, point)).filter((value): value is number => value !== null);
    carried.push({ element, kind: flush ? 'flush' : 'ducted', structureMm: structures.length ? Math.min(...structures) : null });
  }
  const movesFor = (delta: number): CeilingUnitMove[] => carried.flatMap((unit): CeilingUnitMove[] => {
    if (unit.kind === 'flush') return [{ unitId: unit.element.id, dz: delta, why: 'flush' }];
    const bottom = unit.element.elevation;
    // On the void's floor, or in the ceiling below it (down to its face): it goes with it, as it was.
    if (bottom >= from - ON_CEILING_MM && bottom <= oldFloor + ON_CEILING_MM) return [{ unitId: unit.element.id, dz: delta, why: 'seated' }];
    const lift = oldFloor + delta - bottom;
    return delta > 0 && lift > 0 ? [{ unitId: unit.element.id, dz: lift, why: 'lifted' }] : [];
  });
  // The structure over the ceiling: its top may come up to the lowest of it, no further.
  const structures = zonePoints(ceiling).map((point) => lowestStructureAt(resolved, point)).filter((value): value is number => value !== null);
  const lowestStructure = structures.length ? Math.min(...structures) : null;
  const highestStructure = structures.length ? Math.max(...structures) : null;
  const blocker = (delta: number): { unitId: string | null; reason: string } | null => {
    if (lowestStructure !== null && from + delta + depth > lowestStructure + 0.5) {
      return { unitId: null, reason: `The ceiling meets the ${resolved.slabs.length && !resolved.roofs.length ? 'slab' : 'roof'} at ${mm(lowestStructure)} mm${resolved.roofs.length ? ' (its lowest, at the walls)' : ''}.` };
    }
    for (const move of movesFor(delta)) {
      if (move.dz <= 0) continue;
      const unit = carried.find((candidate) => candidate.element.id === move.unitId)!;
      if (unit.structureMm === null) continue;
      const top = unit.element.elevation + move.dz + Math.max(0, unit.element.height) + UNIT_TOP_CLEARANCE_MM;
      if (top > unit.structureMm + 0.5) {
        return { unitId: unit.element.id, reason: `${unit.element.label || 'A unit'} reaches the ${resolved.slabs.length && !resolved.roofs.length ? 'slab' : 'roof'} at ${mm(unit.structureMm)} mm.` };
      }
    }
    return null;
  };
  let delta = Math.max(LOWEST_CEILING_MM, request.levelMm) - from;
  let limitedBy: CeilingMovePlan['limitedBy'] = request.levelMm < LOWEST_CEILING_MM
    ? { unitId: null, reason: `A ceiling goes no lower than ${mm(LOWEST_CEILING_MM)} mm.` } : null;
  const stop = delta > 0 ? blocker(delta) : null;
  if (stop) {
    // The highest it can go, to the step below; what holds it is what blocks just above that (the binding one).
    let low = 0;
    let high = delta;
    for (let iteration = 0; iteration < 24; iteration += 1) {
      const middle = (low + high) / 2;
      if (blocker(middle)) high = middle; else low = middle;
    }
    limitedBy = blocker(Math.min(delta, high + 0.5)) ?? stop;
    delta = Math.floor(low / STEP_MM) * STEP_MM;
  }
  const levelMm = from + delta;
  const moves = Math.abs(delta) < 0.5 ? [] : movesFor(delta).filter((move) => Math.abs(move.dz) >= 0.5);
  const top = levelMm + depth;
  const voidMm = lowestStructure !== null && highestStructure !== null ? { min: Math.max(0, lowestStructure - top), max: Math.max(0, highestStructure - top) } : null;
  const byType = (test: (element: HvacElement) => boolean) => moves.filter((move) => test(carried.find((unit) => unit.element.id === move.unitId)!.element)).length;
  const cassettes = byType((element) => element.type === 'ceiling-cassette-ac');
  const terminals = byType((element) => element.type === 'diffuser' || element.type === 'return-grille');
  const ducted = byType((element) => element.type === 'ducted-ac');
  const followers = [cassettes ? plural(cassettes, 'cassette') : null, terminals ? plural(terminals, 'terminal') : null, ducted ? plural(ducted, 'ducted unit') : null].filter(Boolean) as string[];
  const followText = followers.length ? `${followers.length > 1 ? `${followers.slice(0, -1).join(', ')} and ${followers.at(-1)}` : followers[0]} follow${followers.length === 1 && /^1 /.test(followers[0]!) ? 's' : ''}` : 'nothing on it moves';
  const readout = [`Ceiling ${mm(levelMm)}`, followText, voidMm ? `void ${voidMm.min === voidMm.max ? mm(voidMm.min) : `${mm(voidMm.min)}–${mm(voidMm.max)}`} mm` : null].filter(Boolean).join(' · ');
  return { partId: request.partId, fromMm: from, levelMm, limitedBy, moves, voidMm, readout };
}
