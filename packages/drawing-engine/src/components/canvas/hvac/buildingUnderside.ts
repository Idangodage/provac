/**
 * Where a hanger rod anchors: the building's underside over a plan point (the slab's soffit, a beam's bottom, the
 * roof's underside: building/buildingModel.ts envelopeAt), for the rods the 3D draws and the schedules count, so a
 * rod under a pitched roof reaches the roof wherever it hangs. The drawing keeps it in step with its roof, slab and
 * ceiling parts, walls and rooms (synced as it renders, before any child builds a mesh). Without a slab or roof
 * every rod reaches the soffit the settings give, exactly as before.
 */
import { envelopeAt, resolveBuilding } from '../../../building/buildingModel';
import type { BuildingPart, Point2D, Room, Wall } from '../../../types';

interface ActiveUnderside {
  revision: number;
  at: (point: Point2D) => number | null;
}

let active: ActiveUnderside | null = null;
let revisions = 0;
let lastSource: { parts: unknown; walls: unknown; rooms: unknown } = { parts: null, walls: null, rooms: null };

/** Keeps the underside in step with the drawing (worked out again only when the parts, walls or rooms change, by identity). */
export function syncActiveBuildingUnderside(parts: readonly BuildingPart[], walls: readonly Wall[], rooms: readonly Room[]): number | null {
  if (parts === lastSource.parts && walls === lastSource.walls && rooms === lastSource.rooms) return active?.revision ?? null;
  lastSource = { parts, walls, rooms };
  const building = parts.length ? resolveBuilding(parts, walls, rooms) : null;
  active = building && (building.slabs.length || building.roofs.length)
    ? { revision: (revisions += 1), at: (point) => envelopeAt(building, point).structureMm }
    : null;
  return active?.revision ?? null;
}

/** Runs `work` under another drawing's underside, then puts back the one before (a check of what a run would lay). */
export function withActiveBuildingUnderside<T>(parts: readonly BuildingPart[], walls: readonly Wall[], rooms: readonly Room[], work: () => T): T {
  const before = active;
  const beforeSource = lastSource;
  syncActiveBuildingUnderside(parts, walls, rooms);
  try {
    return work();
  } finally {
    active = before;
    lastSource = beforeSource;
  }
}

/** Changes whenever a rod's anchor may have (null without a slab or roof): meshes and cached supports depend on it. */
export function buildingUndersideRevision(): number | null {
  return active?.revision ?? null;
}

/** Where a rod at this point anchors: the building's underside there, else `fallback` (the settings' soffit). */
export function hangerTopAt(point: Point2D, fallback: number): number {
  return active?.at(point) ?? fallback;
}
