/**
 * Dragging a slab, roof or ceiling by its handles, the same in every view:
 * where each handle sits (at the part's real height) and what a drag of it
 * does to the part, snapped as a builder would set it out.
 *
 *  - corner / edge (drawn parts): a corner moves on the part's level; an edge
 *    moves square to itself, taking both its corners.
 *  - move (drawn parts): the whole outline, a corner snapping to the building.
 *  - level: a slab's soffit, a ceiling's level, a roof's wall plate (up/down).
 *  - pitch: a roof's ridge (or apex, or high edge) dragged up or down.
 *  - overhang: a roof's eave dragged out or in.
 * Snaps: corners to the building's corners (Shift: square to the previous
 * corner); levels to the given levels (the walls' tops, the units' faces)
 * within 30 mm, else 10 mm; pitch to 0.5°, the covering's usual minimum and
 * default and 5° marks within 0.75°; overhang to 50 mm within 20 mm. With
 * Ctrl nothing snaps (10 mm and 0.5° steps only).
 * Pure.
 */
import type { BuildingPart, Point2D, RoofPart } from '../types';

import { ceilingSystem, roofCovering } from './buildingCatalog';
import type { ResolvedBuilding } from './buildingModel';
import { labelPoint } from './buildingOutline';
import { snapCorner } from './buildingSnap';
import { interiorPoint, ringBounds } from './polygon2d';
import { planeZ, roofUndersideAt } from './roofGeometry';

export type BuildingHandleKind = 'corner' | 'edge' | 'move' | 'level' | 'pitch' | 'overhang';

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

export interface BuildingHandle {
  /** `${partId}:${kind}[:index]`. */
  id: string;
  partId: string;
  kind: BuildingHandleKind;
  /** A corner's or edge's index (from that corner to the next). */
  index?: number;
  /** Where it sits (model mm). */
  point: Point3;
  /** How it moves: on the part's level, or up and down. */
  motion: 'plane' | 'vertical';
  /** An overhang handle's outward direction on the plan (unit). */
  outward?: Point2D;
}

export interface DragInput {
  /** The pointer on the drag surface at the start, and now (model mm). */
  start: Point3;
  now: Point3;
  shift: boolean;
  ctrl: boolean;
}

export interface DragContext {
  /** Corners a corner snaps to. */
  snapPoints: readonly Point2D[];
  /** How near a corner snaps (mm on the plan, from the screen's 12 px). */
  snapMm: number;
  /** Levels a level snaps to (the walls' tops, the units' faces). */
  levels: readonly number[];
}

export interface DragResult {
  updates: Partial<BuildingPart>;
  /** What the readout by the pointer says. */
  readout: string;
  /** The undo step's name. */
  label: string;
}

const round = (value: number, step: number) => Math.round(value / step) * step;
const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value));
const metres = (mm: number) => `${(mm / 1000).toFixed(2)} m`;

function snapLevel(value: number, levels: readonly number[], ctrl: boolean): number {
  if (!ctrl) {
    let best: { level: number; d: number } | null = null;
    for (const level of levels) {
      const d = Math.abs(level - value);
      if (d <= 30 && (!best || d < best.d)) best = { level, d };
    }
    if (best) return best.level;
  }
  return round(value, 10);
}

/** The height the part's plan handles sit at. */
function partLevel(part: BuildingPart): number {
  if (part.kind === 'slab') return part.topMm;
  if (part.kind === 'roof') return part.wallPlateMm;
  return part.levelMm + Math.min(ceilingSystem(part.system).depthMm, 15);
}

/** The highest point of a roof's underside, and where it is (its ridge's middle, apex or high edge). */
function roofPeak(building: ResolvedBuilding, partId: string): { point: Point2D; underside: number; top: number } | null {
  const roof = building.roofs.find((entry) => entry.part.id === partId);
  if (!roof) return null;
  const { geometry } = roof;
  let best: { point: Point2D; underside: number } | null = null;
  const consider = (point: Point2D, z: number) => {
    if (!best || z > best.underside + 0.5) best = { point, underside: z };
  };
  for (const line of geometry.lines) {
    if (line.kind !== 'ridge' && line.kind !== 'hip') continue;
    const face = geometry.faces[line.faces[0] ?? -1];
    if (!face) continue;
    const mid = { x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 };
    if (line.kind === 'ridge') consider(mid, planeZ(face.plane, mid));
    else {
      consider(line.a, planeZ(face.plane, line.a));
      consider(line.b, planeZ(face.plane, line.b));
    }
  }
  if (!best) {
    // A mono-pitch roof: the highest corner of the wall line, moved to its high edge's middle.
    for (const ring of geometry.outlines) {
      for (let i = 0; i < ring.length; i += 1) {
        const a = ring[i]!;
        const b = ring[(i + 1) % ring.length]!;
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const z = roofUndersideAt(geometry, { x: mid.x + (b.y - a.y) * 1e-4, y: mid.y - (b.x - a.x) * 1e-4 }) ?? roofUndersideAt(geometry, mid);
        if (z !== null) consider(mid, z);
      }
    }
  }
  if (!best) return null;
  const found = best as { point: Point2D; underside: number };
  return { point: found.point, underside: found.underside, top: found.underside + geometry.verticalDepthMm };
}

/** The handles a selected part offers (drawn parts add corners, edges and move). */
export function buildingHandles(part: BuildingPart, building: ResolvedBuilding): BuildingHandle[] {
  const out: BuildingHandle[] = [];
  const z = partLevel(part);
  const drawn = part.source.kind === 'drawn' ? part.source.points : null;
  if (drawn && drawn.length >= 3) {
    drawn.forEach((point, index) => {
      out.push({ id: `${part.id}:corner:${index}`, partId: part.id, kind: 'corner', index, point: { x: point.x, y: point.y, z }, motion: 'plane' });
      const next = drawn[(index + 1) % drawn.length]!;
      out.push({ id: `${part.id}:edge:${index}`, partId: part.id, kind: 'edge', index, point: { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2, z }, motion: 'plane' });
    });
  }
  // The part's middle: the move handle (drawn parts) on its level, the level handle a little above it.
  const polygons = part.kind === 'slab' ? building.slabs.find((slab) => slab.part.id === part.id)?.outline
    : part.kind === 'roof' ? building.roofs.find((roof) => roof.part.id === part.id)?.geometry.outlines.map((ring) => [ring])
      : building.ceilings.find((ceiling) => ceiling.part.id === part.id)?.zones;
  const middle = polygons?.length ? labelPoint(polygons) : null;
  if (middle && drawn) out.push({ id: `${part.id}:move`, partId: part.id, kind: 'move', point: { x: middle.x, y: middle.y, z }, motion: 'plane' });
  if (part.kind === 'roof') {
    const roof = building.roofs.find((entry) => entry.part.id === part.id);
    const ring = roof?.geometry.outlines[0];
    if (roof && ring && ring.length >= 3) {
      // The wall plate at the middle of the longest wall-line edge; the overhang at its eave, outward.
      let longest = 0;
      for (let i = 1; i < ring.length; i += 1) {
        const length = Math.hypot(ring[(i + 1) % ring.length]!.x - ring[i]!.x, ring[(i + 1) % ring.length]!.y - ring[i]!.y);
        const best = Math.hypot(ring[(longest + 1) % ring.length]!.x - ring[longest]!.x, ring[(longest + 1) % ring.length]!.y - ring[longest]!.y);
        if (length > best) longest = i;
      }
      const a = ring[longest]!;
      const b = ring[(longest + 1) % ring.length]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const outward = { x: (b.y - a.y) / length, y: -(b.x - a.x) / length };
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      out.push({ id: `${part.id}:level`, partId: part.id, kind: 'level', point: { x: mid.x + outward.x * 1, y: mid.y + outward.y * 1, z: part.wallPlateMm }, motion: 'vertical' });
      const t = Math.tan((Math.max(0, part.form === 'flat' ? 0 : part.pitchDeg) * Math.PI) / 180);
      const eave = { x: mid.x + outward.x * part.overhangMm, y: mid.y + outward.y * part.overhangMm };
      out.push({ id: `${part.id}:overhang`, partId: part.id, kind: 'overhang', point: { x: eave.x, y: eave.y, z: part.wallPlateMm - part.overhangMm * t }, motion: 'plane', outward });
      if (part.form !== 'flat') {
        const peak = roofPeak(building, part.id);
        if (peak) out.push({ id: `${part.id}:pitch`, partId: part.id, kind: 'pitch', point: { x: peak.point.x, y: peak.point.y, z: peak.top }, motion: 'vertical' });
      }
    }
  } else if (middle) {
    const levelZ = part.kind === 'slab' ? part.topMm - part.thicknessMm : part.levelMm;
    out.push({ id: `${part.id}:level`, partId: part.id, kind: 'level', point: { x: middle.x + 1, y: middle.y, z: levelZ }, motion: 'vertical' });
  }
  return out;
}

function movePoints(points: readonly Point2D[], dx: number, dy: number): Point2D[] {
  return points.map((point) => ({ x: Math.round(point.x + dx), y: Math.round(point.y + dy) }));
}

/** What a drag of a handle does to its part (null: nothing to do). */
export function applyHandleDrag(part: BuildingPart, handle: BuildingHandle, input: DragInput, context: DragContext): DragResult | null {
  const dz = input.now.z - input.start.z;
  const drawn = part.source.kind === 'drawn' ? part.source.points : null;
  switch (handle.kind) {
    case 'corner': {
      if (!drawn || handle.index === undefined) return null;
      const previous = drawn[(handle.index - 1 + drawn.length) % drawn.length] ?? null;
      const others = context.snapPoints.filter((point) => Math.hypot(point.x - drawn[handle.index!]!.x, point.y - drawn[handle.index!]!.y) > 1);
      const at = input.ctrl ? { x: round(input.now.x, 10), y: round(input.now.y, 10) }
        : snapCorner({ x: input.now.x, y: input.now.y }, others, context.snapMm, previous, input.shift).point;
      const points = drawn.map((point, i) => (i === handle.index ? at : { ...point }));
      const side = previous ? Math.hypot(at.x - previous.x, at.y - previous.y) : 0;
      return { updates: { source: { kind: 'drawn', points } }, readout: previous ? `Side ${metres(side)}` : 'Corner', label: 'Move a corner' };
    }
    case 'edge': {
      if (!drawn || handle.index === undefined) return null;
      const a = drawn[handle.index]!;
      const b = drawn[(handle.index + 1) % drawn.length]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const n = { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
      const offset = round((input.now.x - input.start.x) * n.x + (input.now.y - input.start.y) * n.y, 10);
      const points = drawn.map((point, i) => (i === handle.index || i === (handle.index! + 1) % drawn.length
        ? { x: Math.round(point.x + n.x * offset), y: Math.round(point.y + n.y * offset) } : { ...point }));
      return { updates: { source: { kind: 'drawn', points } }, readout: `Edge ${offset >= 0 ? '+' : ''}${metres(offset)}`, label: 'Move an edge' };
    }
    case 'move': {
      if (!drawn) return null;
      let dx = input.now.x - input.start.x;
      let dy = input.now.y - input.start.y;
      if (input.shift) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      if (!input.ctrl) {
        // The corner nearest a building corner snaps onto it (the smallest correction wins).
        let best: { cx: number; cy: number; d: number } | null = null;
        for (const point of drawn) {
          const moved = { x: point.x + dx, y: point.y + dy };
          for (const candidate of context.snapPoints) {
            const d = Math.hypot(candidate.x - moved.x, candidate.y - moved.y);
            if (d <= context.snapMm && (!best || d < best.d)) best = { cx: candidate.x - moved.x, cy: candidate.y - moved.y, d };
          }
        }
        if (best && !input.shift) {
          dx += best.cx;
          dy += best.cy;
        } else {
          dx = round(dx, 10);
          dy = round(dy, 10);
        }
      }
      return { updates: { source: { kind: 'drawn', points: movePoints(drawn, dx, dy) } }, readout: `Move ${metres(Math.hypot(dx, dy))}`, label: 'Move a part' };
    }
    case 'level': {
      if (part.kind === 'slab') {
        const soffit = clamp(snapLevel(part.topMm - part.thicknessMm + dz, context.levels, input.ctrl), 1800, 20000);
        return { updates: { topMm: soffit + part.thicknessMm }, readout: `Soffit ${Math.round(soffit)} mm`, label: 'Slab soffit' };
      }
      if (part.kind === 'ceiling') {
        const level = clamp(snapLevel(part.levelMm + dz, context.levels, input.ctrl), 1800, 20000);
        return { updates: { levelMm: level }, readout: `Ceiling ${Math.round(level)} mm`, label: 'Ceiling level' };
      }
      const plate = clamp(snapLevel(part.wallPlateMm + dz, context.levels, input.ctrl), 1800, 20000);
      return { updates: { wallPlateMm: plate }, readout: `Wall plate ${Math.round(plate)} mm`, label: 'Wall plate' };
    }
    case 'pitch': {
      if (part.kind !== 'roof' || part.form === 'flat') return null;
      return pitchDrag(part, handle, dz, input.ctrl);
    }
    case 'overhang': {
      if (part.kind !== 'roof' || !handle.outward) return null;
      const delta = (input.now.x - input.start.x) * handle.outward.x + (input.now.y - input.start.y) * handle.outward.y;
      let overhang = clamp(part.overhangMm + delta, 0, 3000);
      const to50 = round(overhang, 50);
      overhang = !input.ctrl && Math.abs(to50 - overhang) <= 20 ? to50 : round(overhang, 10);
      return { updates: { overhangMm: overhang }, readout: `Overhang ${Math.round(overhang)} mm`, label: 'Roof overhang' };
    }
    default:
      return null;
  }
}

/**
 * The pitch a ridge dragged by `dz` gives: the ridge's run from the eaves stays (the underside rises at the pitch
 * from the wall plate), its rise changes.
 */
function pitchDrag(part: RoofPart, handle: BuildingHandle, dz: number, ctrl: boolean): DragResult | null {
  const t0 = Math.tan((part.pitchDeg * Math.PI) / 180);
  const cos0 = 1 / Math.sqrt(1 + t0 * t0);
  const topRise = handle.point.z - part.wallPlateMm - part.depthMm / cos0;
  if (t0 <= 1e-6 || topRise <= 1) return null;
  const run = topRise / t0;
  const rise = Math.max(1, topRise + dz);
  let pitch = clamp((Math.atan(rise / run) * 180) / Math.PI, 1, 60);
  pitch = round(pitch, 0.5);
  if (!ctrl) {
    const info = roofCovering(part.covering);
    const marks = [info.minPitchDeg, info.defaultPitchDeg, ...Array.from({ length: 12 }, (_, k) => (k + 1) * 5)];
    for (const mark of marks) if (Math.abs(mark - pitch) <= 0.75) pitch = mark;
  }
  const info = roofCovering(part.covering);
  const warning = pitch < info.minPitchDeg ? ` · under the usual ${info.minPitchDeg}°` : '';
  return { updates: { pitchDeg: pitch }, readout: `Pitch ${pitch}°${warning}`, label: 'Roof pitch' };
}

/** The levels a level handle snaps to: the walls' tops, the units' and terminals' faces, the parts' own levels. */
export function snapLevels(input: { wallTops: readonly number[]; faces: readonly number[]; parts: readonly BuildingPart[] }): number[] {
  const levels = new Set<number>();
  for (const value of [...input.wallTops, ...input.faces]) if (Number.isFinite(value) && value > 0) levels.add(Math.round(value));
  for (const part of input.parts) {
    if (part.kind === 'slab') levels.add(Math.round(part.topMm - part.thicknessMm));
    else if (part.kind === 'roof') levels.add(Math.round(part.wallPlateMm));
    else levels.add(Math.round(part.levelMm));
  }
  return [...levels].sort((a, b) => a - b);
}

/** Whether a drag's updates change the part at all: a click on a handle, or a jitter that snapped back, is not an edit. */
export function changesPart(part: BuildingPart, updates: Partial<BuildingPart>): boolean {
  const current = part as unknown as Record<string, unknown>;
  return Object.entries(updates).some(([key, value]) => JSON.stringify(current[key]) !== JSON.stringify(value));
}

/** The middle of a part on the plan (for a readout or a tag), or null. */
export function partMiddle(part: BuildingPart, building: ResolvedBuilding): Point2D | null {
  const polygons = part.kind === 'slab' ? building.slabs.find((slab) => slab.part.id === part.id)?.outline
    : part.kind === 'roof' ? building.roofs.find((roof) => roof.part.id === part.id)?.geometry.outlines.map((ring) => [ring])
      : building.ceilings.find((ceiling) => ceiling.part.id === part.id)?.zones;
  if (!polygons?.length) return null;
  const point = labelPoint(polygons);
  if (point) return point;
  const bounds = ringBounds(polygons[0]![0] ?? []);
  return interiorPoint(polygons[0]!) ?? { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
}
