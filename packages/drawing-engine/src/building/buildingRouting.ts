/**
 * The building as Auto route and the checks read it: the levels every service keeps between, and where the
 * structure comes lower, or a ceiling sits higher, than those levels (keep-outs).
 *
 *  - The void's floor: the top of the ceiling system plus the clear space kept above it (room to lift a tile in),
 *    as most of the ceilings have it. Services stay above it.
 *  - The soffit: the structure's underside over the ceilings (slab soffit, beam bottom, roof underside). A flat
 *    slab gives one level. A pitched roof rises from its wall plate: the level is capped at the void's floor plus
 *    ROUTING_DEPTH_MM (services run low, above the ceiling, not up in the roof space).
 *  - Keep-outs: where the structure comes under that level (towards the eaves) and where a ceiling sits higher than
 *    the void's floor, boxes the services keep out of. Sampled on a grid over the ceilings only: outside the wall
 *    line (an overhang) nothing is kept out, so the way out to the outdoor unit stays open.
 *
 * Pure; plain data (it crosses to the route's worker).
 */
import type { Point2D } from '../types';

import { roofCovering } from './buildingCatalog';
import { envelopeAt, type ResolvedBuilding, type ResolvedCeiling } from './buildingModel';
import { pointInPolygon, ringBounds } from './polygon2d';

/** How far above the void's floor services may be laid at most, where the structure is higher still (mm). */
export const ROUTING_DEPTH_MM = 900;
/** The keep-out grid's cell, and the most cells it may have. */
const CELL_MM = 200;
const MAX_CELLS = 30_000;
/** A keep-out stands this far over the soffit level, and a ceiling's this far under the void's floor (mm). */
const OVERLAP_MM = 50;
/** Levels are compared and boxes merged at this step (mm). */
const STEP_MM = 10;

export interface BuildingKeepOut {
  id: string;
  /** structure: the slab or roof comes under the soffit level here; ceiling: a ceiling sits higher than the void's floor. */
  reason: 'structure' | 'ceiling';
  /** The part that makes it (the roof or slab, or the ceiling). */
  partId: string | null;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface BuildingRouting {
  /** Changes whenever anything a route reads here changes. */
  key: string;
  /** The ceiling face most of the ceilings have (mm); null without a ceiling. */
  ceilingFaceMm: number | null;
  /** The ceiling system's top most of the ceilings have (mm). */
  ceilingTopMm: number | null;
  /** The void's floor: services stay above it (mm). */
  voidBottomMm: number | null;
  /** The structure's underside services stay under (mm); null without a slab or roof over the ceilings. */
  soffitMm: number | null;
  /** The lowest underside over the ceilings (mm): a beam bottom, or the wall plate of a pitched roof. */
  lowestStructureMm: number | null;
  keepOuts: BuildingKeepOut[];
  /**
   * The building's wall line under its slabs and roofs (outer rings): a service coming from outside (the outdoor
   * unit) rises where it reaches them, just outside the wall, not out under an overhang.
   */
  outlines: Point2D[][];
  /** In one line: "Concrete slab · soffit 2700 · tiles 600 × 600 at 2400 · void 185 mm". */
  summary: string;
}

/** The value most of the samples have (by count, to the millimetre), or null. */
function mostCommon(values: readonly number[]): number | null {
  if (!values.length) return null;
  const counts = new Map<number, number>();
  for (const value of values) {
    const key = Math.round(value);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best: number | null = null;
  let bestCount = -1;
  for (const [value, count] of [...counts.entries()].sort((a, b) => a[0] - b[0])) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

const round = (value: number) => Math.round(value);
const roundUp = (value: number) => Math.ceil(value / STEP_MM - 1e-9) * STEP_MM;
const roundDown = (value: number) => Math.floor(value / STEP_MM + 1e-9) * STEP_MM;

/** Cells of one kind and band, merged into rectangles (rows first, then rows of equal span stacked). */
function mergeCells(
  cells: ReadonlyArray<{ column: number; row: number; band: [number, number]; partId: string | null }>,
  grid: { originX: number; originY: number; cellMm: number },
): Array<{ minX: number; minY: number; maxX: number; maxY: number; band: [number, number]; partId: string | null }> {
  const keyOf = (cell: { band: [number, number]; partId: string | null }) => `${cell.band[0]}:${cell.band[1]}:${cell.partId ?? ''}`;
  const byRow = new Map<number, Array<(typeof cells)[number]>>();
  for (const cell of cells) {
    const row = byRow.get(cell.row) ?? [];
    row.push(cell);
    byRow.set(cell.row, row);
  }
  // Runs along each row.
  const runs: Array<{ row: number; from: number; to: number; key: string; band: [number, number]; partId: string | null }> = [];
  for (const [row, list] of [...byRow.entries()].sort((a, b) => a[0] - b[0])) {
    list.sort((a, b) => a.column - b.column);
    let run: (typeof runs)[number] | null = null;
    for (const cell of list) {
      const key = keyOf(cell);
      if (run && run.key === key && cell.column === run.to + 1) run.to = cell.column;
      else {
        if (run) runs.push(run);
        run = { row, from: cell.column, to: cell.column, key, band: cell.band, partId: cell.partId };
      }
    }
    if (run) runs.push(run);
  }
  // Runs of the same span and kind in consecutive rows stacked into one rectangle.
  const open = new Map<string, { fromRow: number; toRow: number; run: (typeof runs)[number] }>();
  const rectangles: Array<{ fromRow: number; toRow: number; run: (typeof runs)[number] }> = [];
  for (const run of runs) {
    const spanKey = `${run.from}:${run.to}:${run.key}`;
    const current = open.get(spanKey);
    if (current && current.toRow === run.row - 1) current.toRow = run.row;
    else {
      if (current) rectangles.push(current);
      open.set(spanKey, { fromRow: run.row, toRow: run.row, run });
    }
  }
  rectangles.push(...open.values());
  return rectangles.map(({ fromRow, toRow, run }) => ({
    minX: grid.originX + run.from * grid.cellMm,
    maxX: grid.originX + (run.to + 1) * grid.cellMm,
    minY: grid.originY + fromRow * grid.cellMm,
    maxY: grid.originY + (toRow + 1) * grid.cellMm,
    band: run.band,
    partId: run.partId,
  }));
}

function describeCover(building: ResolvedBuilding): string {
  const roof = building.roofs[0]?.part;
  const slab = building.slabs[0]?.part;
  if (slab && roof) return 'Slab under a roof';
  if (slab) return slab.beams ? 'Concrete slab with beams' : 'Concrete slab';
  if (roof) return roof.form === 'flat' ? 'Flat roof' : `${roofCovering(roof.covering).label.replace(/\s*\(.*\)$/, '')} roof, ${roof.pitchDeg}°`;
  return 'No slab or roof';
}

function describeCeiling(ceiling: ResolvedCeiling | undefined): string | null {
  if (!ceiling || ceiling.part.system === 'open') return null;
  return ceiling.system.short.toLowerCase();
}

/** The building's routing envelope, or null when it has neither a slab or roof nor a ceiling. */
export function buildingRouting(building: ResolvedBuilding): BuildingRouting | null {
  if (building.empty) return null;
  const hasStructure = building.slabs.length > 0 || building.roofs.length > 0;
  const ceilings = building.ceilings.filter((ceiling) => ceiling.part.system !== 'open');
  if (!hasStructure && !ceilings.length) return null;
  // The area sampled: the ceilings; without any, the structure's own outline.
  const zones = ceilings.length
    ? ceilings.flatMap((ceiling) => ceiling.zones)
    : [...building.slabs.flatMap((slab) => slab.outline), ...building.roofs.flatMap((roof) => roof.geometry.outlines.map((ring) => [ring]))];
  if (!zones.length) return null;
  const bounds = zones.reduce((acc, zone) => {
    const b = ringBounds(zone[0] ?? []);
    return { minX: Math.min(acc.minX, b.minX), minY: Math.min(acc.minY, b.minY), maxX: Math.max(acc.maxX, b.maxX), maxY: Math.max(acc.maxY, b.maxY) };
  }, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  if (!Number.isFinite(bounds.minX)) return null;
  let cell = CELL_MM;
  while (((bounds.maxX - bounds.minX) / cell) * ((bounds.maxY - bounds.minY) / cell) > MAX_CELLS) cell *= 1.25;
  const columns = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) / cell));
  const rows = Math.max(1, Math.ceil((bounds.maxY - bounds.minY) / cell));
  const clearOf = new Map(building.ceilings.map((ceiling) => [ceiling.part.id, ceiling.system.clearAboveMm]));
  // The structure at the lattice's corners (a sloping underside is lowest at one of a cell's corners).
  const structureAt = (point: Point2D) => envelopeAt(building, point);
  // (Worked out only where a cell inside the ceilings asks: undefined until then, NaN where there is no structure.)
  const corner: Array<number | undefined> = new Array((columns + 1) * (rows + 1));
  const cornerPart: Array<string | null> = new Array((columns + 1) * (rows + 1)).fill(null);
  const cornerValue = (index: number, column: number, row: number): number => {
    let value = corner[index];
    if (value === undefined) {
      const at = structureAt({ x: bounds.minX + column * cell, y: bounds.minY + row * cell });
      value = at.structureMm ?? Number.NaN;
      corner[index] = value;
      cornerPart[index] = at.structureId;
    }
    return value;
  };
  const samples: Array<{ column: number; row: number; face: number | null; top: number | null; floor: number | null; ceilingId: string | null; structure: number | null; structureId: string | null }> = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const point = { x: bounds.minX + (column + 0.5) * cell, y: bounds.minY + (row + 0.5) * cell };
      if (!zones.some((zone) => pointInPolygon(point, zone))) continue;
      const at = structureAt(point);
      let structure = at.structureMm;
      let structureId = at.structureId;
      if (structure !== null) {
        for (const [dc, dr] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
          const index = (row + dr) * (columns + 1) + column + dc;
          const value = cornerValue(index, column + dc, row + dr);
          if (Number.isFinite(value) && value < structure) {
            structure = value;
            structureId = cornerPart[index] ?? structureId;
          }
        }
      }
      const clear = at.ceilingId ? clearOf.get(at.ceilingId) ?? 0 : 0;
      samples.push({
        column, row, face: at.ceilingFaceMm, top: at.ceilingTopMm,
        floor: at.ceilingTopMm !== null ? at.ceilingTopMm + clear : null,
        ceilingId: at.ceilingId, structure, structureId,
      });
    }
  }
  if (!samples.length) return null;
  const ceilingFaceMm = mostCommon(samples.flatMap((sample) => (sample.face !== null ? [sample.face] : [])));
  const ceilingTopMm = mostCommon(samples.flatMap((sample) => (sample.top !== null ? [sample.top] : [])));
  const voidBottomMm = mostCommon(samples.flatMap((sample) => (sample.floor !== null ? [sample.floor] : [])));
  const structures = samples.flatMap((sample) => (sample.structure !== null ? [sample.structure] : []));
  const lowestStructureMm = structures.length ? roundDown(Math.min(...structures)) : null;
  const highest = structures.length ? Math.max(...structures) : null;
  const cap = (voidBottomMm ?? Math.min(...structures)) + ROUTING_DEPTH_MM;
  // (A measured underside to the step below; the cap as it is.)
  const soffitMm = highest === null ? null : highest < cap ? roundDown(highest) : Math.round(cap);

  const grid = { originX: bounds.minX, originY: bounds.minY, cellMm: cell };
  const structureCells = soffitMm === null ? [] : samples.flatMap((sample) => (sample.structure !== null && sample.structure < soffitMm - STEP_MM / 2
    ? [{ column: sample.column, row: sample.row, band: [roundDown(sample.structure), soffitMm + OVERLAP_MM] as [number, number], partId: sample.structureId }]
    : []));
  const ceilingCells = voidBottomMm === null ? [] : samples.flatMap((sample) => (sample.floor !== null && sample.floor > voidBottomMm + STEP_MM / 2
    ? [{ column: sample.column, row: sample.row, band: [voidBottomMm - OVERLAP_MM, roundUp(sample.floor)] as [number, number], partId: sample.ceilingId }]
    : []));
  const keepOuts: BuildingKeepOut[] = [
    ...mergeCells(structureCells, grid).map((box, index) => ({ id: `building-structure-${index + 1}`, reason: 'structure' as const, partId: box.partId,
      minX: round(box.minX), minY: round(box.minY), maxX: round(box.maxX), maxY: round(box.maxY), minZ: box.band[0], maxZ: box.band[1] })),
    ...mergeCells(ceilingCells, grid).map((box, index) => ({ id: `building-ceiling-${index + 1}`, reason: 'ceiling' as const, partId: box.partId,
      minX: round(box.minX), minY: round(box.minY), maxX: round(box.maxX), maxY: round(box.maxY), minZ: box.band[0], maxZ: box.band[1] })),
  ];

  const ceilingWords = describeCeiling(ceilings[0]);
  const summary = [
    describeCover(building),
    soffitMm !== null ? `${building.roofs.length && !building.slabs.length ? 'underside' : 'soffit'} ${soffitMm === lowestStructureMm || lowestStructureMm === null ? soffitMm : `${lowestStructureMm}–${soffitMm}`}` : null,
    ceilingWords && ceilingFaceMm !== null ? `${ceilingWords} at ${ceilingFaceMm}` : 'no ceiling',
    soffitMm !== null && ceilingTopMm !== null ? `void ${lowestStructureMm !== null && lowestStructureMm < soffitMm ? `${Math.max(0, lowestStructureMm - ceilingTopMm)}–` : ''}${soffitMm - ceilingTopMm} mm` : null,
  ].filter(Boolean).join(' · ');
  const outlines = [
    ...building.slabs.flatMap((slab) => slab.outline.map((polygon) => polygon[0] ?? [])),
    ...building.roofs.flatMap((roof) => roof.geometry.outlines),
  ].filter((ring) => ring.length >= 3).map((ring) => ring.map((point) => ({ x: round(point.x), y: round(point.y) })));
  const key = JSON.stringify([ceilingFaceMm, ceilingTopMm, voidBottomMm, soffitMm, lowestStructureMm,
    keepOuts.map((box) => [box.reason, box.minX, box.minY, box.maxX, box.maxY, box.minZ, box.maxZ]), outlines]);
  return { key, ceilingFaceMm, ceilingTopMm, voidBottomMm, soffitMm, lowestStructureMm, keepOuts, outlines, summary };
}

const routingCache = new WeakMap<ResolvedBuilding, BuildingRouting | null>();

/** buildingRouting, kept for each resolved building (resolveBuilding keeps those for the same parts, walls and rooms). */
export function buildingRoutingOf(building: ResolvedBuilding): BuildingRouting | null {
  if (routingCache.has(building)) return routingCache.get(building)!;
  const routing = buildingRouting(building);
  routingCache.set(building, routing);
  return routing;
}

/** The keep-outs a point and level stand in (a check's question: is this service inside the structure?). */
export function keepOutsAt(routing: Pick<BuildingRouting, 'keepOuts'>, point: Point2D, z: number): BuildingKeepOut[] {
  return routing.keepOuts.filter((box) => point.x >= box.minX && point.x <= box.maxX && point.y >= box.minY && point.y <= box.maxY
    && z >= box.minZ && z <= box.maxZ);
}
