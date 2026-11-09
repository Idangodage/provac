/**
 * The building's checks (the Design checks panel's Building group), read against the roof, slab and ceiling parts:
 *  - a unit or terminal that does not fit the ceiling void where it stands, or sits off its place (Seat fixes it);
 *  - refrigerant or a drain reaching into the slab or roof, or running in the space kept over the ceiling (inside
 *    the ceiling system or the room to lift a tile in) — below the ceiling face the refrigerant and drain checks
 *    already say so, and a duct reaching the slab or roof is the ducts' own check (DU_SOFFIT, read at each hanger);
 *  - a roof pitched under its covering's usual minimum; a ceiling at or above the structure (no void).
 * A level stretch is judged at stations along it; a unit's own connection at its port, and a drain's hose, are not.
 * Pure.
 */
import { roofCovering } from '../../../building/buildingCatalog';
import { envelopeAt, type ResolvedBuilding } from '../../../building/buildingModel';
import { labelPoint } from '../../../building/buildingOutline';
import { pointInPolygon, ringBounds } from '../../../building/polygon2d';
import { roofUndersideAt } from '../../../building/roofGeometry';
import { unitFits } from '../../../building/unitFit';
import type { HvacElement, Point2D } from '../../../types';
import type { VrfValidationIssue, VrfValidationReport } from '../../../vrf/rules';

import { condensateInsulatedRadiusMm, isCondensatePipe, readCondensatePipeSpec } from './condensate/condensateTypes';
import { normalizePipeRouteNodes3d } from './pipeRoute3d';
import { resolveRefrigerantPipeSpec } from './refrigerantPipePairModel';

/** Stations along a level stretch (mm), and what is ignored at a connection's end (mm). */
const STATION_MM = 400;
const PORT_END_MM = 150;
const TOLERANCE_MM = 2;

type Node3 = { x: number; y: number; z: number };

interface ServiceRun {
  element: HvacElement;
  nodes: Node3[];
  radiusMm: number;
  /** Level stretches at these heights are a unit's own connection (its port's level). */
  portLevels: number[];
  /** Plan length from the start not judged (a drain's hose). */
  skipStartMm: number;
  kind: 'refrigerant' | 'drain';
}

function serviceRuns(elements: readonly HvacElement[]): ServiceRun[] {
  const runs: ServiceRun[] = [];
  for (const element of elements) {
    if (element.type === 'refrigerant-pipe') {
      const spec = resolveRefrigerantPipeSpec(element.properties);
      const nodes = normalizePipeRouteNodes3d(element.properties.routeNodes3d);
      if (nodes.length < 2) continue;
      const portLevels = [spec.startConnection, spec.endConnection]
        .filter((connection) => connection?.connectionKind === 'unit-port').map((connection) => connection!.elevationMm);
      runs.push({ element, nodes, radiusMm: spec.outerDiameterMm / 2, portLevels, skipStartMm: 0, kind: 'refrigerant' });
    } else if (isCondensatePipe(element)) {
      const spec = readCondensatePipeSpec(element);
      if (spec.routeNodes3d.length < 2) continue;
      runs.push({ element, nodes: spec.routeNodes3d, radiusMm: condensateInsulatedRadiusMm(spec), portLevels: [],
        skipStartMm: spec.drainStart ? spec.drainHoseLengthMm + PORT_END_MM : 0, kind: 'drain' });
    }
  }
  return runs;
}

/** How far a run reaches into the structure, and into the space over the ceiling, at its worst (mm; 0: not at all). */
function runIntrusions(run: ServiceRun, building: ResolvedBuilding, clearOf: (ceilingId: string) => number): { structure: number; lift: number; at: Point2D | null } {
  let structure = 0;
  let lift = 0;
  let at: Point2D | null = null;
  let travelled = 0;
  for (let index = 1; index < run.nodes.length; index += 1) {
    const a = run.nodes[index - 1]!;
    const b = run.nodes[index]!;
    const plan = Math.hypot(b.x - a.x, b.y - a.y);
    const start = travelled;
    travelled += plan;
    if (plan < 1 || Math.abs(b.z - a.z) > 1) continue;
    if (run.portLevels.some((level) => Math.abs(level - a.z) < 1)) continue;
    const from = Math.max(PORT_END_MM, run.skipStartMm - start);
    const to = plan - PORT_END_MM;
    if (to < from) continue;
    const count = Math.max(1, Math.ceil((to - from) / STATION_MM));
    for (let k = 0; k <= count; k += 1) {
      const s = from + ((to - from) * k) / count;
      const point = { x: a.x + ((b.x - a.x) * s) / plan, y: a.y + ((b.y - a.y) * s) / plan };
      const envelope = envelopeAt(building, point);
      const top = a.z + run.radiusMm;
      const bottom = a.z - run.radiusMm;
      if (envelope.structureMm !== null && top > envelope.structureMm + TOLERANCE_MM && top - envelope.structureMm > structure) {
        structure = top - envelope.structureMm;
        at = point;
      }
      if (envelope.ceilingTopMm !== null && envelope.ceilingFaceMm !== null && envelope.ceilingId && bottom >= envelope.ceilingFaceMm - TOLERANCE_MM) {
        const floor = envelope.ceilingTopMm + clearOf(envelope.ceilingId);
        if (bottom < floor - TOLERANCE_MM && floor - bottom > lift) {
          lift = floor - bottom;
          at ??= point;
        }
      }
    }
  }
  return { structure, lift, at };
}

const mm = (value: number) => `${Math.round(value).toLocaleString('en-GB')} mm`;

/** The lowest structure over a point: a slab's soffit (beam bottom where it has beams) or a roof's underside. */
function structureOver(building: ResolvedBuilding, point: Point2D): number | null {
  let lowest: number | null = null;
  for (const slab of building.slabs) {
    if (!slab.polygons.some((polygon) => pointInPolygon(point, polygon))) continue;
    const underside = slab.soffitMm - (slab.part.beams ? slab.part.beams.downstandMm : 0);
    lowest = lowest === null ? underside : Math.min(lowest, underside);
  }
  for (const roof of building.roofs) {
    const z = roofUndersideAt(roof.geometry, point);
    if (z !== null) lowest = lowest === null ? z : Math.min(lowest, z);
  }
  return lowest;
}

export function checkBuilding(elements: readonly HvacElement[], building: ResolvedBuilding): VrfValidationIssue[] {
  if (building.empty) return [];
  const issues: VrfValidationIssue[] = [];
  const clear = new Map(building.ceilings.map((ceiling) => [ceiling.part.id, ceiling.system.clearAboveMm]));
  const clearOf = (id: string) => clear.get(id) ?? 0;
  const coverWord = building.slabs.length && !building.roofs.length ? 'slab' : building.roofs.length && !building.slabs.length ? 'roof' : 'slab or roof';

  // Units and terminals against the void.
  for (const fit of unitFits(elements, building)) {
    if (fit.status === 'cannot') {
      issues.push({ id: `BUILDING_UNIT_FIT:${fit.unitId}`, level: 'warning', code: 'BUILDING_UNIT_FIT', entityId: fit.unitId, message: fit.message,
        suggestedFix: 'Lower the ceiling or raise the slab or roof (Building → Roof, slab & ceiling), or choose a slimmer unit.', fix: { kind: 'open-building-panel' } });
    } else if (fit.status === 'off') {
      issues.push({ id: `BUILDING_UNIT_OFF:${fit.unitId}`, level: 'warning', code: 'BUILDING_UNIT_OFF', entityId: fit.unitId, message: fit.message,
        suggestedFix: 'Seat it in the ceiling: its pipes, ducts and drains follow (one undo).', fix: { kind: 'seat-units', unitIds: [fit.unitId] } });
    }
  }

  // Refrigerant and drains in the structure, or in the space kept over the ceiling.
  for (const run of serviceRuns(elements)) {
    const { structure, lift } = runIntrusions(run, building, clearOf);
    const label = run.element.label || (run.kind === 'refrigerant' ? 'This refrigerant line' : 'This drain');
    if (structure > 0) {
      issues.push({ id: `BUILDING_IN_STRUCTURE:${run.element.id}`, level: 'error', code: 'BUILDING_IN_STRUCTURE', entityId: run.element.id,
        message: `${label} reaches ${mm(structure)} into the ${coverWord}.`,
        suggestedFix: `Lower it under the ${coverWord} (Auto route keeps services inside the ceiling void).` });
    } else if (lift > 0) {
      issues.push({ id: `BUILDING_LIFT_SPACE:${run.element.id}`, level: 'warning', code: 'BUILDING_LIFT_SPACE', entityId: run.element.id,
        message: `${label} runs ${mm(lift)} into the space kept over the ceiling (its system and the room to lift a tile in).`,
        suggestedFix: 'Raise it into the void, or lower the ceiling (Building → Roof, slab & ceiling).' });
    }
  }

  // Roofs pitched under their covering's usual minimum.
  for (const roof of building.roofs) {
    const part = roof.part;
    const covering = roofCovering(part.covering);
    if (part.form === 'flat' || part.pitchDeg >= covering.minPitchDeg) continue;
    issues.push({ id: `BUILDING_PITCH_LOW:${part.id}`, level: 'advisory', code: 'BUILDING_PITCH_LOW', entityId: part.id,
      message: `${part.name || 'The roof'} is pitched at ${part.pitchDeg}°, under the ${covering.minPitchDeg}° a ${covering.label.toLowerCase()} usually needs (the maker's minimum decides).`,
      suggestedFix: `Steepen it to ${covering.minPitchDeg}° or more, or choose a covering for low pitches.`, fix: { kind: 'open-building-panel' } });
  }

  // Ceilings at or above the structure over part of their area.
  for (const ceiling of building.ceilings) {
    if (ceiling.part.system === 'open') continue;
    let worst = Number.POSITIVE_INFINITY;
    for (const zone of ceiling.zones) {
      const bounds = ringBounds(zone[0] ?? []);
      const step = Math.max(400, Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) / 12);
      const points: Point2D[] = [labelPoint([zone]) ?? { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 }];
      for (let x = bounds.minX + step / 2; x < bounds.maxX; x += step) {
        for (let y = bounds.minY + step / 2; y < bounds.maxY; y += step) if (pointInPolygon({ x, y }, zone)) points.push({ x, y });
      }
      for (const point of points) {
        // (The structure as it is: envelopeAt would pass over a slab the ceiling has gone above.)
        const structure = structureOver(building, point);
        if (structure !== null) worst = Math.min(worst, structure - ceiling.topMm);
      }
    }
    if (worst <= 0) {
      issues.push({ id: `BUILDING_CEILING_HIGH:${ceiling.part.id}`, level: 'warning', code: 'BUILDING_CEILING_HIGH', entityId: ceiling.part.id,
        message: `${ceiling.part.name || 'A ceiling'} reaches ${worst < 0 ? `${mm(-worst)} above` : 'up to'} the ${coverWord} in places: no void for services there.`,
        suggestedFix: `Lower the ceiling, or raise the ${coverWord}.`, fix: { kind: 'open-building-panel' } });
    }
  }
  return issues;
}

/** The checks as a report, to merge with the others. */
export function buildingCheckReport(elements: readonly HvacElement[], building: ResolvedBuilding): VrfValidationReport {
  const issues = checkBuilding(elements, building);
  const counts = { error: 0, warning: 0, advisory: 0, information: 0 };
  for (const issue of issues) counts[issue.level] += 1;
  return { issues, commitBlocked: false, counts };
}
