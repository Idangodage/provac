/**
 * Where a packaged unit stands (Phase 2): on a flat roof where one covers it — a roof slab, open to the sky, or a
 * flat roof — its base at the roof's top, a down-flow unit's at its curb's top; else on the ground outside the
 * building. Not on a pitched roof, not partly off a roof, not on the ground inside a room; a down-flow unit only on a
 * roof (its supply and return drop through its curb into the void below).
 *
 * PURE: the resolved building and the unit's plan footprint in, where it stands out.
 */
import type { ResolvedBuilding } from '../../../../building/buildingModel';
import { pointInPolygon } from '../../../../building/polygon2d';
import { roofUndersideAt } from '../../../../building/roofGeometry';
import type { Point2D } from '../../../../types';

export interface PackagedStand {
  kind: 'roof' | 'ground';
  /** The unit's base (mm above the floor): the roof's top, the curb's height over it under a down-flow unit; 0 on the ground. */
  elevationMm: number;
  roofTopMm: number | null;
  /** The roof part it stands on. */
  partId: string | null;
  /** Why it cannot stand here (null: it can). */
  invalidReason: string | null;
}

interface FlatTop { topMm: number; partId: string; covers: (point: Point2D) => boolean }

const invalid = (reason: string): PackagedStand => ({ kind: 'ground', elevationMm: 0, roofTopMm: null, partId: null, invalidReason: reason });

/** `footprint`: the casing's corners in plan; `insideRoom`: its centre is inside a room. */
export function packagedStandAt(
  building: ResolvedBuilding,
  footprint: readonly Point2D[],
  options: { downflow: boolean; curbHeightMm: number; insideRoom: boolean },
): PackagedStand {
  const centre = {
    x: footprint.reduce((sum, point) => sum + point.x, 0) / Math.max(1, footprint.length),
    y: footprint.reduce((sum, point) => sum + point.y, 0) / Math.max(1, footprint.length),
  };
  // Roof slabs first (open to the sky); a flat roof on its structure next; the highest that covers the centre wins.
  const tops: FlatTop[] = building.slabs
    .filter((slab) => slab.part.role === 'roof')
    .map((slab) => ({ topMm: slab.topMm, partId: slab.part.id, covers: (point: Point2D) => slab.polygons.some((polygon) => pointInPolygon(point, polygon)) }));
  let pitched = false;
  for (const roof of building.roofs) {
    const underside = roofUndersideAt(roof.geometry, centre);
    if (underside === null) continue;
    if (roof.part.form !== 'flat') { pitched = true; continue; }
    tops.push({ topMm: underside + roof.part.depthMm, partId: roof.part.id, covers: (point) => roofUndersideAt(roof.geometry, point) !== null });
  }
  const under = tops.filter((top) => top.covers(centre)).sort((a, b) => b.topMm - a.topMm)[0];
  if (under) {
    if (!footprint.every((corner) => under.covers(corner))) return invalid('Partly off the roof: move it fully onto the roof.');
    return { kind: 'roof', elevationMm: under.topMm + (options.downflow ? options.curbHeightMm : 0), roofTopMm: under.topMm, partId: under.partId, invalidReason: null };
  }
  if (pitched) return invalid('A rooftop unit needs a flat roof: this roof is pitched.');
  if (options.downflow) return invalid('A down-flow unit stands on a roof curb: place it on a flat roof.');
  if (options.insideRoom) return invalid('Place it on the ground outside the building, or on a flat roof.');
  return { kind: 'ground', elevationMm: 0, roofTopMm: null, partId: null, invalidReason: null };
}
