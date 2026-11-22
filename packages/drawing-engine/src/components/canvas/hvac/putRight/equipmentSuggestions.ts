/**
 * Equipment a drawing lacks, suggested where it would go (Put it right adds it on the copy it tries fixes on; the
 * review offers it once the routes are laid to it):
 *  - an outdoor unit: the smallest the library has that takes the indoor units within its connection limit (130 %),
 *    else the largest; outside the outside wall nearest the indoor units, its back to the wall and the clearance
 *    a condenser needs behind it;
 *  - a floor drain point (a gully with its tundish): against the wall nearest the units whose drains are left undone,
 *    inside their room, where the drop runs down the wall.
 * Pure.
 */
import { pointInRing } from '../../../../building/polygon2d';
import { DEFAULT_AC_EQUIPMENT_LIBRARY, type AcEquipmentDefinition } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D, Room, Wall } from '../../../../types';

/** Clear space behind an outdoor unit, off the wall's outer face (mm, makers' installation manuals: 300 at least). */
const OUTDOOR_WALL_CLEARANCE_MM = 500;
/** An outdoor unit takes indoor units up to this share of its own capacity (the connection limit Auto route checks). */
const MAX_CONNECTION_RATIO = 1.3;
/** A drain point's centre this far off the wall's inner face (mm): the drop runs down the wall to it. */
const DRAIN_WALL_OFFSET_MM = 200;

export interface EquipmentSuggestion {
  element: HvacElement;
  /** Where, in a few words ("outside the north wall"). */
  where: string;
}

type DrawingLike = { hvacElements: readonly HvacElement[]; walls: readonly Wall[]; rooms: readonly Room[] };

const centreOf = (element: Pick<HvacElement, 'position' | 'width' | 'depth'>) => ({ x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 });
const capacityOf = (element: HvacElement) => (typeof element.properties?.capacityKw === 'number' ? element.properties.capacityKw : 0);

function mean(points: readonly Point2D[]): Point2D {
  return { x: points.reduce((sum, point) => sum + point.x, 0) / points.length, y: points.reduce((sum, point) => sum + point.y, 0) / points.length };
}

/** "north", "east"...: the way `normal` points on the plan (y grows south). */
function compass(normal: Point2D): string {
  return Math.abs(normal.x) > Math.abs(normal.y) ? (normal.x > 0 ? 'east' : 'west') : (normal.y > 0 ? 'south' : 'north');
}

/** The element a library definition makes, centred at `centre`, turned `rotationDeg` (as the placement tool makes it). */
function elementFrom(definition: AcEquipmentDefinition, id: string, centre: Point2D, rotationDeg: number, label: string): HvacElement {
  return {
    id, type: definition.type, category: definition.equipmentCategory, subtype: definition.subtype, modelLabel: definition.modelLabel,
    position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 }, rotation: rotationDeg,
    width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: definition.elevationMm,
    mountType: definition.mountType, label, supplyZoneRatio: definition.supplyZoneRatio ?? 0.5,
    properties: { definitionId: definition.id, ...definition.defaultProperties, suggestedBy: 'auto-route' },
  } as HvacElement;
}

/** Each wall's nearest point to `target` and the side away from `inside` there (null: no wall). */
function nearestWallPoint(walls: readonly Wall[], target: Point2D, keep: (wall: Wall, normalOut: Point2D, at: Point2D) => boolean):
  { wall: Wall; at: Point2D; normal: Point2D; distance: number } | null {
  let best: { wall: Wall; at: Point2D; normal: Point2D; distance: number } | null = null;
  for (const wall of walls) {
    const a = wall.startPoint;
    const b = wall.endPoint;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 600) continue;
    const along = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    const t = Math.max(300, Math.min(length - 300, (target.x - a.x) * along.x + (target.y - a.y) * along.y));
    const at = { x: a.x + along.x * t, y: a.y + along.y * t };
    for (const normal of [{ x: -along.y, y: along.x }, { x: along.y, y: -along.x }]) {
      if (!keep(wall, normal, at)) continue;
      const distance = Math.hypot(target.x - at.x, target.y - at.y);
      if (!best || distance < best.distance) best = { wall, at, normal, distance };
    }
  }
  return best;
}

const insideAnyRoom = (rooms: readonly Room[], point: Point2D) => rooms.some((room) => room.vertices.length >= 3 && pointInRing(point, room.vertices));

/** The outdoor unit the drawing lacks, for `indoorIds` (see above); null without indoor units. */
export function suggestOutdoorUnit(drawing: DrawingLike, indoorIds: readonly string[], id: string): EquipmentSuggestion | null {
  const indoor = drawing.hvacElements.filter((element) => indoorIds.includes(element.id));
  if (!indoor.length) return null;
  const needKw = indoor.reduce((sum, element) => sum + capacityOf(element), 0);
  const outdoors = DEFAULT_AC_EQUIPMENT_LIBRARY.filter((definition) => definition.type === 'outdoor-unit')
    .map((definition) => ({ definition, kw: typeof definition.defaultProperties?.capacityKw === 'number' ? definition.defaultProperties.capacityKw : 0 }))
    .filter((entry) => entry.kw > 0)
    .sort((a, b) => a.kw - b.kw);
  if (!outdoors.length) return null;
  const chosen = outdoors.find((entry) => entry.kw * MAX_CONNECTION_RATIO >= needKw) ?? outdoors[outdoors.length - 1]!;
  const definition = chosen.definition;
  const centre = mean(indoor.map(centreOf));
  const label = definition.name.replace(/\s*\(3D\)\s*$/, '');
  // Outside the outside wall nearest the indoor units: one side of it in a room, the other in none.
  const wall = drawing.rooms.length ? nearestWallPoint(drawing.walls, centre, (candidate, normal, at) => {
    const probe = (side: number) => ({ x: at.x + normal.x * side * (candidate.thickness / 2 + 150), y: at.y + normal.y * side * (candidate.thickness / 2 + 150) });
    return !insideAnyRoom(drawing.rooms, probe(1)) && insideAnyRoom(drawing.rooms, probe(-1));
  }) : null;
  if (wall) {
    const off = wall.wall.thickness / 2 + OUTDOOR_WALL_CLEARANCE_MM + definition.depthMm / 2;
    const at = { x: wall.at.x + wall.normal.x * off, y: wall.at.y + wall.normal.y * off };
    // Its back to the wall: its front (+y of its own frame) facing out.
    const rotation = ((Math.atan2(wall.normal.y, wall.normal.x) * 180) / Math.PI - 90 + 360) % 360;
    return { element: elementFrom(definition, id, at, Math.round(rotation), label), where: `outside the ${compass(wall.normal)} wall` };
  }
  // No outside wall drawn: beside the indoor units, clear of them.
  const right = Math.max(...indoor.map((element) => element.position.x + element.width));
  return { element: elementFrom(definition, id, { x: right + 3000, y: centre.y }, 0, label), where: 'beside the indoor units' };
}

/** The floor drain point the drawing lacks, for the units `unitIds` (see above); null without them. */
export function suggestDrainPoint(drawing: DrawingLike, unitIds: readonly string[], id: string): EquipmentSuggestion | null {
  const units = drawing.hvacElements.filter((element) => unitIds.includes(element.id));
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === 'condensate-floor-gully');
  if (!units.length || !definition) return null;
  const centre = mean(units.map(centreOf));
  // Against the wall nearest the units, on the room's side of it.
  const wall = nearestWallPoint(drawing.walls, centre, (candidate, normal, at) => {
    const probe = { x: at.x + normal.x * (candidate.thickness / 2 + 150), y: at.y + normal.y * (candidate.thickness / 2 + 150) };
    return !drawing.rooms.length || insideAnyRoom(drawing.rooms, probe);
  });
  const at = wall
    ? { x: wall.at.x + wall.normal.x * (wall.wall.thickness / 2 + DRAIN_WALL_OFFSET_MM), y: wall.at.y + wall.normal.y * (wall.wall.thickness / 2 + DRAIN_WALL_OFFSET_MM) }
    : { x: centre.x + 1500, y: centre.y };
  return { element: elementFrom(definition, id, at, 0, 'Floor drain'), where: wall ? `against the ${compass({ x: -wall.normal.x, y: -wall.normal.y })} wall` : 'beside the units' };
}
