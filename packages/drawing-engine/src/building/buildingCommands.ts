/**
 * What a building change does to the drawing, as one command (one undo): the
 * parts it adds, changes or removes, and the walls and rooms that follow them.
 *
 *  - "Apply to the building": a scenario's slab or roof made on the walls'
 *    outline and its ceiling over every room, in place of the parts made that
 *    way before (drawn parts and a room's own ceiling are kept).
 *  - Walls follow: a wall under a slab reaches its soffit; under a roof, the
 *    wall plate (the roof's gable ends fill above it). Walls low by design
 *    (half-height and top-clearance partitions) are left alone.
 *  - Room ceiling heights follow the ceilings (loads and volumes use them).
 * Pure.
 */
import type {
  BuildingPart,
  BuildingScenarioId,
  CeilingPart,
  HvacElement,
  Point2D,
  RoofPart,
  Room,
  SlabPart,
  Wall,
} from '../types';
import { generateId } from '../utils/geometry';

import {
  BUILDING_DEFAULTS,
  buildingScenario,
  ceilingSystem,
  defaultCeiling,
  defaultRoof,
  defaultSlab,
  roofCovering,
} from './buildingCatalog';
import { resolveBuilding } from './buildingModel';
import { buildingOutline, outerRings, roomRef } from './buildingOutline';
import { pointInPolygon, polygonsArea, rectilinearAngle, type Polygon } from './polygon2d';
import { FLUSH_TYPES, unitFits } from './unitFit';

export interface BuildingCommand {
  add?: BuildingPart[];
  removeIds?: string[];
  updates?: Array<{ id: string; updates: Partial<BuildingPart> }>;
  wallUpdates?: Array<{ id: string; updates: Partial<Wall> }>;
  roomUpdates?: Array<{ id: string; ceilingHeight: number }>;
  /** The units, ducts, pipes and drains that go with the change (a ceiling carrying its cassettes): the same undo step. */
  hvac?: { add?: HvacElement[]; removeIds?: string[]; updates?: Array<{ id: string; updates: Partial<HvacElement> }> };
  selectedIds?: string[];
}

type RoomLike = Pick<Room, 'id' | 'vertices' | 'properties3D'> & Partial<Pick<Room, 'holes' | 'name'>>;

/** Made from the walls or for every room: what a scenario replaces. */
export function isGeneratedPart(part: BuildingPart): boolean {
  return part.source.kind === 'building' || (part.source.kind === 'rooms' && part.source.rooms === 'all');
}

/** The direction a gable's ridge runs on this outline: along its longer side. */
export function longAxisDeg(polygons: readonly Polygon[]): number {
  let best: { polygon: Polygon; area: number } | null = null;
  for (const polygon of polygons) {
    const area = polygonsArea([polygon]);
    if (!best || area > best.area) best = { polygon, area };
  }
  const ring = best?.polygon[0];
  if (!ring || ring.length < 3) return 0;
  const angle = rectilinearAngle(ring, 2) ?? 0;
  const u = { x: Math.cos(angle), y: Math.sin(angle) };
  const v = { x: -u.y, y: u.x };
  const span = (d: Point2D) => {
    const values = ring.map((point) => point.x * d.x + point.y * d.y);
    return Math.max(...values) - Math.min(...values);
  };
  const deg = (angle * 180) / Math.PI;
  return Math.round((span(u) >= span(v) ? deg : deg + 90) * 1000) / 1000;
}

const SLAB_NAME = 'Concrete slab';
const roofName = (part: Pick<RoofPart, 'covering'>) => `${roofCovering(part.covering).short} roof`;
const ceilingName = (part: Pick<CeilingPart, 'system'>) => `Ceiling · ${ceilingSystem(part.system).short}`;

/** Walls whose middle is under these polygons, other than those low by design. */
function wallsUnder(walls: readonly Wall[], polygons: readonly Polygon[]): Wall[] {
  return walls.filter((wall) => {
    if (wall.partitionMode === 'half' || wall.partitionMode === 'top') return false;
    const middle = { x: (wall.startPoint.x + wall.endPoint.x) / 2, y: (wall.startPoint.y + wall.endPoint.y) / 2 };
    return polygons.some((polygon) => pointInPolygon(middle, polygon));
  });
}

/** The height updates that take walls up (or down) to a level. */
export function wallsToLevel(walls: readonly Wall[], polygons: readonly Polygon[], levelMm: number): Array<{ id: string; updates: Partial<Wall> }> {
  return wallsUnder(walls, polygons).flatMap((wall) => {
    const base = wall.properties3D?.baseElevation ?? 0;
    const height = Math.round(levelMm - base);
    if (height < 300 || Math.abs((wall.properties3D?.height ?? 0) - height) < 1) return [];
    return [{ id: wall.id, updates: { properties3D: { ...wall.properties3D, height } } }];
  });
}

/** The level the walls under a part reach: the slab's soffit, or a roof's wall plate. */
export function partWallLevel(part: SlabPart | RoofPart): number {
  return part.kind === 'slab' ? part.topMm - part.thicknessMm : part.wallPlateMm;
}

/** Room ceiling heights brought in step with the ceilings over them. */
export function roomCeilingUpdates(parts: readonly BuildingPart[], walls: readonly Wall[], rooms: readonly RoomLike[]): Array<{ id: string; ceilingHeight: number }> {
  const resolved = resolveBuilding(parts, walls, rooms);
  const out: Array<{ id: string; ceilingHeight: number }> = [];
  for (const room of rooms) {
    if (room.vertices.length < 3) continue;
    const ceiling = resolved.ceilings.find((candidate) => candidate.part.system !== 'open' && candidate.roomIds.includes(room.id)
      && candidate.zones.length > 0);
    if (!ceiling) continue;
    if (Math.abs((room.properties3D?.ceilingHeight ?? 0) - ceiling.faceMm) >= 1) out.push({ id: room.id, ceilingHeight: ceiling.faceMm });
  }
  return out;
}

export interface ScenarioOptions {
  /** Levels the scenario uses (mm); defaults from practice. */
  wallTopMm?: number;
  ceilingMm?: number;
  newId?: () => string;
}

/** The command that applies a scenario to the building. */
export function applyScenarioCommand(
  scenarioId: BuildingScenarioId,
  existing: readonly BuildingPart[],
  walls: readonly Wall[],
  rooms: readonly RoomLike[],
  options: ScenarioOptions = {},
): BuildingCommand {
  const scenario = buildingScenario(scenarioId);
  const newId = options.newId ?? generateId;
  const wallTop = options.wallTopMm ?? BUILDING_DEFAULTS.wallTopMm;
  const ceilingLevel = options.ceilingMm ?? BUILDING_DEFAULTS.ceilingMm;
  const outline = buildingOutline(walls, rooms);
  const removeIds = existing.filter(isGeneratedPart).map((part) => part.id);
  const add: BuildingPart[] = [];
  const wallUpdates: Array<{ id: string; updates: Partial<Wall> }> = [];
  if (scenario.cover === 'slab' || scenario.cover === 'slab-and-roof') {
    const slab: SlabPart = {
      ...defaultSlab('roof'),
      edgeMm: 0,
      topMm: wallTop + BUILDING_DEFAULTS.slabThicknessMm,
      id: newId(),
      name: SLAB_NAME,
      source: { kind: 'building' },
    };
    add.push(slab);
    if (outline.length) wallUpdates.push(...wallsToLevel(walls, outline, partWallLevel(slab)));
  }
  if ((scenario.cover === 'roof' || scenario.cover === 'slab-and-roof') && scenario.roof) {
    const plate = scenario.cover === 'slab-and-roof' ? wallTop + BUILDING_DEFAULTS.slabThicknessMm : wallTop;
    const roof: RoofPart = {
      ...defaultRoof(scenario.roof.covering, scenario.roof.form, plate),
      directionDeg: longAxisDeg(outline),
      id: newId(),
      name: '',
      source: { kind: 'building' },
    };
    roof.name = roofName(roof);
    add.push(roof);
    if (scenario.cover === 'roof' && outline.length) wallUpdates.push(...wallsToLevel(walls, outline.map((polygon) => [polygon[0]!]), roof.wallPlateMm));
  }
  if (scenario.cover !== 'none') {
    const ceiling: CeilingPart = { ...defaultCeiling(scenario.ceiling, ceilingLevel), id: newId(), name: '', source: { kind: 'rooms', rooms: 'all' } };
    ceiling.name = ceilingName(ceiling);
    add.push(ceiling);
  }
  const next = [...existing.filter((part) => !removeIds.includes(part.id)), ...add];
  return {
    add,
    removeIds,
    wallUpdates,
    roomUpdates: roomCeilingUpdates(next, walls, rooms),
    selectedIds: [],
  };
}

/**
 * The command for a part changed in place: its walls follow a new slab soffit or wall plate, rooms their ceiling, and
 * (given the drawing's units) the units and roof drains standing on a slab or roof ride with its top.
 */
export function updatePartCommand(
  id: string,
  updates: Partial<BuildingPart>,
  existing: readonly BuildingPart[],
  walls: readonly Wall[],
  rooms: readonly RoomLike[],
  hvacElements: readonly HvacElement[] = [],
): BuildingCommand {
  const before = existing.find((part) => part.id === id);
  if (!before) return {};
  const after = { ...before, ...updates } as BuildingPart;
  const next = existing.map((part) => (part.id === id ? after : part));
  const command: BuildingCommand = { updates: [{ id, updates }] };
  if ((after.kind === 'slab' || after.kind === 'roof') && before.kind === after.kind) {
    const levelBefore = partWallLevel(before as SlabPart | RoofPart);
    const levelAfter = partWallLevel(after);
    if (Math.abs(levelBefore - levelAfter) >= 1) {
      const outline = resolveBuilding(next, walls, rooms);
      const polygons = after.kind === 'slab'
        ? outline.slabs.find((slab) => slab.part.id === id)?.outline ?? []
        : (outline.roofs.find((roof) => roof.part.id === id)?.geometry.outlines ?? []).map((ring) => [ring]);
      // Only walls that met the old level follow (a wall the user set lower stays).
      const met = walls.filter((wall) => Math.abs((wall.properties3D?.baseElevation ?? 0) + (wall.properties3D?.height ?? 0) - levelBefore) < 2);
      command.wallUpdates = wallsToLevel(met, polygons, levelAfter);
    }
    const riding = ridingOnPart(id, partTopShiftMm(before as SlabPart | RoofPart, after), hvacElements);
    if (riding.length) command.hvac = { updates: riding };
  }
  if (after.kind === 'ceiling') command.roomUpdates = roomCeilingUpdates(next, walls, rooms);
  return command;
}

/**
 * How far a slab's or roof's top moves with a change (mm): a slab's top; a roof's wall plate, where only its level
 * changes (a new pitch, form or depth moves its surface unevenly: nothing on it is carried).
 */
function partTopShiftMm(before: SlabPart | RoofPart, after: SlabPart | RoofPart): number {
  if (before.kind === 'slab' && after.kind === 'slab') return after.topMm - before.topMm;
  if (before.kind === 'roof' && after.kind === 'roof') {
    const same = before.form === after.form && before.pitchDeg === after.pitchDeg && before.depthMm === after.depthMm && before.directionDeg === after.directionDeg;
    return same ? after.wallPlateMm - before.wallPlateMm : 0;
  }
  return 0;
}

/**
 * The units and roof drains standing on a part (as their placement recorded it: `packagedRoofPartId`), moved up or
 * down with its top: their elevation and the levels they recorded (a packaged unit's base top, a drain's inlet).
 */
export function ridingOnPart(partId: string, shiftMm: number, hvacElements: readonly HvacElement[]): Array<{ id: string; updates: Partial<HvacElement> }> {
  if (Math.abs(shiftMm) < 1) return [];
  return hvacElements.filter((element) => element.properties?.packagedRoofPartId === partId).map((element) => {
    const properties: Record<string, unknown> = { ...element.properties };
    for (const key of ['packagedBaseTopMm', 'inletElevationMm']) {
      const level = properties[key];
      if (typeof level === 'number' && Number.isFinite(level)) properties[key] = level + shiftMm;
    }
    return { id: element.id, updates: { elevation: element.elevation + shiftMm, properties: properties as HvacElement['properties'] } };
  });
}

/** A slab's or roof's underside where it bears on the walls (mm): the soffit the services under it meet. */
function partSoffitMm(part: SlabPart | RoofPart): number {
  return part.kind === 'slab' ? part.topMm - part.thicknessMm - (part.beams?.downstandMm ?? 0) : part.wallPlateMm;
}

/**
 * Auto route's "raise the roof" advice as a command: the slab or roof whose soffit is at `fromMm` (else the one the
 * unit stands on) moved up until it is at `toMm`; its walls follow and what stands on it rides with it (one undo).
 * Null where no part gives that soffit.
 */
export function raiseSoffitCommand(
  fromMm: number,
  toMm: number,
  existing: readonly BuildingPart[],
  walls: readonly Wall[],
  rooms: readonly RoomLike[],
  hvacElements: readonly HvacElement[],
  standsOnPartId?: string,
): { part: SlabPart | RoofPart; topMm: number; command: BuildingCommand } | null {
  const candidates = existing.filter((part): part is SlabPart | RoofPart => part.kind === 'slab' || part.kind === 'roof');
  const part = candidates.find((candidate) => candidate.id === standsOnPartId && Math.abs(partSoffitMm(candidate) - fromMm) < 2)
    ?? candidates.find((candidate) => Math.abs(partSoffitMm(candidate) - fromMm) < 2)
    ?? candidates.find((candidate) => candidate.id === standsOnPartId);
  const shift = toMm - fromMm;
  if (!part || shift <= 0) return null;
  const updates: Partial<BuildingPart> = part.kind === 'slab' ? { topMm: part.topMm + shift } : { wallPlateMm: part.wallPlateMm + shift };
  return {
    part, topMm: part.kind === 'slab' ? part.topMm + shift : part.wallPlateMm + shift,
    command: updatePartCommand(part.id, updates, existing, walls, rooms, hvacElements),
  };
}

/**
 * The soffit a raise must reach for the ducts to have `toMm` once the unit's terminals sit where Auto route then puts
 * them. A flush terminal (a diffuser, a grille) the void could not take hangs under its ceiling as drawn; once the
 * soffit is up it fits, and Auto route seats it flush with the ceiling first (the drawing's "seat units first"), its
 * spigot and the ducts' floor rising with it (the user's room of 19 November: diffusers at 2400 under a 2600 mm
 * ceiling, seated once the slab went up to 3350, left the ducts 200 mm short again). `toMm` where nothing rises.
 */
export function soffitWithSeatedTerminals(
  fromMm: number,
  toMm: number,
  existing: readonly BuildingPart[],
  walls: readonly Wall[],
  rooms: readonly RoomLike[],
  terminals: readonly HvacElement[],
  standsOnPartId?: string,
): { soffitMm: number; riseMm: number } {
  const flush = terminals.filter((element) => FLUSH_TYPES.has(element.type));
  if (!flush.length) return { soffitMm: toMm, riseMm: 0 };
  const highest = Math.max(...flush.map((element) => element.elevation));
  let target = toMm;
  // (Raised further, more terminals may fit: a few passes until the level stands.)
  for (let pass = 0; pass < 3; pass += 1) {
    const made = raiseSoffitCommand(fromMm, target, existing, walls, rooms, [], standsOnPartId);
    if (!made) break;
    const raised = existing.map((part): BuildingPart => (part.id !== made.part.id ? part
      : part.kind === 'slab' ? { ...part, topMm: made.topMm } : part.kind === 'roof' ? { ...part, wallPlateMm: made.topMm } : part));
    const fits = unitFits(flush, resolveBuilding(raised, walls, rooms));
    const seated = flush.map((element) => {
      const fit = fits.find((entry) => entry.unitId === element.id);
      return fit?.status === 'off' && fit.seatElevationMm !== null ? fit.seatElevationMm : element.elevation;
    });
    const next = toMm + Math.max(0, Math.max(...seated) - highest);
    if (Math.abs(next - target) < 1) break;
    target = next;
  }
  return { soffitMm: target, riseMm: target - toMm };
}

/** A new part from a drawn polygon or chosen rooms, with the drawing's levels. */
export function newPart(
  kind: BuildingPart['kind'],
  source: BuildingPart['source'],
  existing: readonly BuildingPart[],
  walls: readonly Wall[],
  rooms: readonly RoomLike[],
  template?: { covering?: RoofPart['covering']; form?: RoofPart['form']; system?: CeilingPart['system'] },
  newId: () => string = generateId,
): BuildingPart {
  const wallTop = topOfWalls(walls) ?? BUILDING_DEFAULTS.wallTopMm;
  if (kind === 'slab') return { ...defaultSlab('roof'), edgeMm: 0, topMm: wallTop + BUILDING_DEFAULTS.slabThicknessMm, id: newId(), name: SLAB_NAME, source };
  if (kind === 'roof') {
    const lastRoof = [...existing].reverse().find((part): part is RoofPart => part.kind === 'roof');
    const covering = template?.covering ?? lastRoof?.covering ?? 'clay-tile';
    const form = template?.form ?? lastRoof?.form ?? 'gable';
    const roof: RoofPart = { ...defaultRoof(covering, form, lastRoof?.wallPlateMm ?? wallTop), id: newId(), name: '', source };
    const outline = resolveBuilding([roof], walls, rooms).roofs[0]?.geometry.outlines ?? [];
    roof.directionDeg = longAxisDeg(outline.map((ring) => [ring]));
    roof.name = roofName(roof);
    return roof;
  }
  const lastCeiling = [...existing].reverse().find((part): part is CeilingPart => part.kind === 'ceiling');
  const ceiling: CeilingPart = {
    ...defaultCeiling(template?.system ?? lastCeiling?.system ?? 'board', lastCeiling?.levelMm ?? BUILDING_DEFAULTS.ceilingMm),
    ...(lastCeiling ? { access: { ...lastCeiling.access } } : {}),
    id: newId(),
    name: '',
    source,
  };
  ceiling.name = ceilingName(ceiling);
  return ceiling;
}

/** The most common top of the drawing's full-height walls (mm), or null without walls. */
export function topOfWalls(walls: readonly Wall[]): number | null {
  const counts = new Map<number, number>();
  for (const wall of walls) {
    if (wall.partitionMode === 'half' || wall.partitionMode === 'top') continue;
    const top = Math.round((wall.properties3D?.baseElevation ?? 0) + (wall.properties3D?.height ?? 0));
    if (top > 0) counts.set(top, (counts.get(top) ?? 0) + 1);
  }
  let best: [number, number] | null = null;
  for (const entry of counts) if (!best || entry[1] > best[1] || (entry[1] === best[1] && entry[0] > best[0])) best = entry;
  return best ? best[0] : null;
}

/** The parts' names refreshed after a change of covering or system. */
/** A room's own ceiling: a copy of `template` (its system, level, grid and access) over that room alone. */
export function ownRoomCeiling(room: Pick<Room, 'id' | 'vertices' | 'name'> & Partial<Pick<Room, 'holes'>>, template: CeilingPart | null, id = generateId()): CeilingPart {
  const ceiling: CeilingPart = {
    ...(template ? { ...template, grid: { ...template.grid }, access: { ...template.access } } : defaultCeiling('board')),
    kind: 'ceiling',
    id,
    name: '',
    source: { kind: 'rooms', rooms: [roomRef(room)] },
  };
  ceiling.name = `${renamedPart(ceiling)} · ${room.name}`;
  return ceiling;
}

export function renamedPart(part: BuildingPart): string {
  if (part.kind === 'roof') return roofName(part);
  if (part.kind === 'ceiling') return ceilingName(part);
  return part.name || SLAB_NAME;
}

/** The outline polygons of the building's top for a quick look (the roof sits on the outer rings). */
export function coverOutline(walls: readonly Wall[], rooms: readonly RoomLike[]): Polygon[] {
  return outerRings(buildingOutline(walls, rooms)).map((ring) => [ring]);
}
