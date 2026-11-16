/**
 * The air paths and service spaces round the units that stand on a roof or the ground (16 November 2026, C4), from the
 * makers' clearances: a condensing unit's coil faces (the smaller of its two coil-side clearances, always kept) and its
 * control box's working space and the discharge above it; a packaged unit's clearance on each face and above it. Kept
 * clear of the routes (Auto route goes round them where it can) and checked (packagedChecks.ts). PURE.
 */
import { packagedSpecificationFor } from '../../../../data/packagedUnitSpecifications';
import type { HvacElement } from '../../../../types';
import type { OrthogonalRouteObstacle } from '../obstacleAwareOrthogonalRoute';
import { condensingUnitModel } from '../split/splitUnitModel';

import { unitSupportOf } from './packagedProjectBill';

type V3 = { x: number; y: number; z: number };

/** A zone in its unit's own frame (x along its width, y its depth, +y its front, from its footprint's centre; z up from
 * the surface it stands on), what it is for and how deep (mm). */
export interface UnitClearanceZone {
  unit: HvacElement;
  why: string;
  mm: number;
  min: V3;
  max: V3;
  /** The top of the surface the unit stands on (mm). */
  surfaceZ: number;
}

export function unitClearanceZones(scene: readonly HvacElement[]): UnitClearanceZone[] {
  const zones: UnitClearanceZone[] = [];
  for (const unit of scene) {
    let faces: Array<{ face: 'front' | 'back' | 'left' | 'right'; mm: number; why: string }> = [];
    let overhead: number | null = null;
    if (unit.type === 'condensing-unit') {
      const model = condensingUnitModel(unit);
      const clear = model.spec?.clearancesMm;
      if (!clear) continue;
      faces = model.coilFaces.map((face) => ({ face, mm: clear.otherCoilSide, why: 'coil\'s air path' }));
      const control = model.compartment.axis === 'x' ? (model.compartment.from < 0 ? 'left' : 'right') : 'front';
      faces.push({ face: control, mm: clear.controlBox, why: 'control box\'s working space' });
      overhead = clear.overhead;
    } else if (unit.type === 'packaged-ac' && (unit.properties.packagedStand === 'roof' || unit.properties.packagedStand === 'ground')) {
      const clear = packagedSpecificationFor(unit)?.clearancesMm;
      if (!clear) continue;
      for (const face of ['front', 'back', 'left', 'right'] as const) {
        const value = clear[face];
        if (value) faces.push({ face, mm: value, why: 'service and air clearance' });
      }
      overhead = clear.top;
    } else {
      continue;
    }
    const w = unit.width / 2;
    const d = unit.depth / 2;
    const surfaceZ = unit.elevation - (unitSupportOf(unit)?.heightMm ?? 0);
    const top = unit.elevation + unit.height - surfaceZ;
    for (const { face, mm, why } of faces) {
      if (mm <= 0) continue;
      const box = face === 'front' ? { min: { x: -w, y: d, z: 0 }, max: { x: w, y: d + mm, z: top } }
        : face === 'back' ? { min: { x: -w, y: -d - mm, z: 0 }, max: { x: w, y: -d, z: top } }
          : face === 'right' ? { min: { x: w, y: -d, z: 0 }, max: { x: w + mm, y: d, z: top } }
            : { min: { x: -w - mm, y: -d, z: 0 }, max: { x: -w, y: d, z: top } };
      zones.push({ unit, why, mm, surfaceZ, ...box });
    }
    if (overhead && overhead > 0) zones.push({ unit, why: 'discharge above it', mm: overhead, surfaceZ, min: { x: -w, y: -d, z: top }, max: { x: w, y: d, z: top + overhead } });
  }
  return zones;
}

/** A point (model frame) in its zone's unit's own frame. */
export function inUnitFrame(zone: Pick<UnitClearanceZone, 'unit' | 'surfaceZ'>, point: V3): V3 {
  const c = { x: zone.unit.position.x + zone.unit.width / 2, y: zone.unit.position.y + zone.unit.depth / 2 };
  const r = -((zone.unit.rotation ?? 0) * Math.PI) / 180;
  const dx = point.x - c.x;
  const dy = point.y - c.y;
  return { x: dx * Math.cos(r) - dy * Math.sin(r), y: dx * Math.sin(r) + dy * Math.cos(r), z: point.z - zone.surfaceZ };
}

/** The plan boxes (square to the plan) of the zones beside units, for a router to go round. */
export function clearanceObstacles(zones: readonly UnitClearanceZone[]): OrthogonalRouteObstacle[] {
  return zones.filter((zone) => zone.min.z <= 0).map((zone) => {
    const c = { x: zone.unit.position.x + zone.unit.width / 2, y: zone.unit.position.y + zone.unit.depth / 2 };
    const r = ((zone.unit.rotation ?? 0) * Math.PI) / 180;
    const corners = [[zone.min.x, zone.min.y], [zone.max.x, zone.min.y], [zone.max.x, zone.max.y], [zone.min.x, zone.max.y]].map(([x, y]) => ({
      x: c.x + x! * Math.cos(r) - y! * Math.sin(r), y: c.y + x! * Math.sin(r) + y! * Math.cos(r),
    }));
    return {
      minX: Math.min(...corners.map((p) => p.x)), minY: Math.min(...corners.map((p) => p.y)),
      maxX: Math.max(...corners.map((p) => p.x)), maxY: Math.max(...corners.map((p) => p.y)),
    };
  });
}
