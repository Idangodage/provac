/**
 * A packaged unit's ducts from its own collar into the ceiling void, where the auto layout takes over as it does from a
 * ducted unit's collar (ductAutoLayout):
 *
 *  - a down-flow rooftop unit: the drop from its base opening straight down through the curb and the roof, its elbow
 *    in the void turning along the opening's short side, toward the terminals (Trane RT-PRC121H: supply and return
 *    through the curb, the ductwork hung from the curb's duct supports);
 *  - a horizontal unit on a flat roof, on its plinths and frame: out of its side collar at the collar's own size,
 *    down in front of the unit, the transition to the void's section made in the drop (concentric, at the collar
 *    taper), then down through a duct curb of its own (flashed, its upstand above the roofing) and the roof into the
 *    void, its elbow there turning back under the unit where its terminals lie beyond it; on a full roof curb with its
 *    adapter, its ducts drop from the adapter's plenums inside the curb, as a down-flow unit's do;
 *  - a horizontal unit on the ground beside the building: out of its side collar toward the building, up beside the
 *    outside wall, and through it into the void (a weatherproof sleeve).
 *
 * In the void the connection has one section: the collar's, its height no more than the void takes (a side collar's
 * widened to keep its area, up to 4 : 1; a base opening's never wider than the opening, inside the curb, nor than
 * 4 : 1). The transition to it is made in the drop (a base opening's under the opening, a side collar's below its first
 * elbow on the roof); where a frame is too low to hold it there, right after the flexible connector. The duct hangs
 * under the soffit, clear of it by the hanger gap.
 *
 * The layout designs from the connection's end, the "entry": a collar in the void facing the way the duct goes on,
 * with `lead`, the connection's path and legs, which the run off it starts with (ductDraft). Everything else (the
 * fittings, the pressure, the bill of materials) comes from the run as built, as for any run.
 *
 * PURE.
 */
import type { HvacElement, Point2D } from '../../../../types';
import { packagedBaseTopMm } from '../packaged/packagedPlacement';

import { PACKAGED_COLLAR_TAPER_DEG, packagedStandsOnRoof } from './airSystemUnits';
import { listAirPorts, type DuctAirPort } from './ductAirPorts';
import { roundUp } from './ductAutoContext';
import type { DuctRoomOutline, DuctWall } from './ductBuilding';
import { soffitGapMm } from './ductClearance';
import { transitionMinLengthMm } from './ductFabricationPlanner';
import { transitionSlopeMm } from './ductFittingRules';
import { crossingParameter, DUCT_CURB_HEIGHT_MM, PENETRATION_JOINT_MARGIN_MM, wallSides } from './ductPenetrations';
import { ductVoidGaps, type DuctDesignSettings } from './ductSettings';
import { ductRectStepMm } from './ductSizeCatalog';
import { listTerminalPorts } from './ductTerminals';
import type { DuctLeg, DuctNodeOverride, DuctPoint3 } from './ductTypes';
import { insulationThicknessFor, type InsulationAirSettings } from './insulationDesign';

/** Least clear height of the connection's duct (mm): below it the void takes no duct. */
export const LEAST_DUCT_HEIGHT_MM = 150;
/** A side collar's connection widened to keep its area: at most this aspect ratio. */
const MAX_ASPECT = 4;
/** A flattened section keeps the collar's area when it has at least this share of it (the size steps round it). */
const AREA_KEPT = 0.98;
/** A ground unit's riser beside the outside wall: its insulation's face this far off the wall (mm, practice). */
const WALL_GAP_MM = 100;
/** Inside the outside wall, the entry this far past its inner face: the sleeve's straight (mm). */
const INSIDE_STRAIGHT_MM = 300;
/** A ground unit's collar looks this far for the building's outside wall (mm). */
const WALL_REACH_MM = 12_000;

/** A packaged unit's ('drop', 'roof-drop', 'wall-entry'); a split air handler's (airHandlerDuctConnection.ts: 'rise' from its top collar, 'riser' out of a side collar and up). */
export type PackagedConnectionKind = 'drop' | 'roof-drop' | 'wall-entry' | 'rise' | 'riser';

export interface PackagedConnection {
  kind: PackagedConnectionKind;
  /** The collar in the void the layout designs from; it carries the connection as its `lead`. */
  entry: DuctAirPort;
  section: DuctLeg;
  /** Where the connection passes through the roof (its drop) or the outside wall (plan); null: through neither. */
  through: { kind: 'roof' | 'wall'; point: Point2D; wallId?: string } | null;
}

/** `voidTooShallow`: no duct fits between the terminals' spigots and the soffit (the layout says it as a void too shallow). */
export type PackagedConnectionResult = { ok: true; connection: PackagedConnection } | { ok: false; message: string; voidTooShallow?: true };

export interface PackagedConnectionInput {
  unit: Pick<HvacElement, 'id' | 'label' | 'type' | 'width' | 'depth' | 'height' | 'elevation' | 'properties'>;
  /** The unit's own port (ductAirPorts). */
  port: DuctAirPort;
  /** The unit's other ports: a side collar's connection is no wider than the room beside the next one. */
  others: readonly DuctAirPort[];
  /** Where the service's terminals are (plan; their centre): a base opening's drop turns toward them. */
  towards: Point2D | null;
  /** The structure's underside over the void (mm): the duct hangs under it. */
  soffitZ: number;
  /** The lowest the duct's bottom may come (mm): above the terminals' spigots. Null: no floor known. */
  floorZ: number | null;
  /**
   * The duct's bottom over the terminals (mm): their plenums' tops, its insulation and a margin. A section whose bottom
   * would come down among the plenums runs at that level instead where it keeps the collar's area there (flattened, at
   * most 4 : 1), as a main runs above the terminals with their runouts dropping to the spigots. Null: not known.
   */
  overTerminalsZ?: number | null;
  insulationMm: number;
  settings: Pick<DuctDesignSettings,
    'flexibleConnectorAtUnit' | 'connectorFabricMm' | 'connectorMetalMm' | 'elbowNeckMm' | 'elbowCentrelineRatio' | 'rectStepMm' | 'sizeSeries'
    | 'transitionTaperDeg' | 'transitionMaxDivergingIncludedDeg' | 'transitionMaxConvergingIncludedDeg' | 'transitionMaxEccentricDeg' | 'voidHangerGapMm'>
    & InsulationAirSettings;
  walls: readonly DuctWall[];
  rooms: readonly DuctRoomOutline[];
}

function inRoom(point: Point2D, rooms: readonly DuctRoomOutline[]): boolean {
  return rooms.some((room) => {
    const ring = room.vertices;
    if (ring.length < 3) return false;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const a = ring[i]!;
      const b = ring[j]!;
      if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  });
}

/**
 * The connection's section: the collar's, no taller than the void takes. A side collar's is widened to keep its area
 * (at most 4 : 1, and no wider than `maxWidthMm`, the room beside the collar next to it); a base opening's keeps the
 * opening's width (it drops inside the curb).
 */
export function packagedConnectionSection(port: Pick<DuctAirPort, 'widthMm' | 'heightMm' | 'base'>, roomMm: number, stepMm: number, maxWidthMm = Infinity): DuctLeg | null {
  if (roomMm < LEAST_DUCT_HEIGHT_MM) return null;
  const height = Math.min(port.heightMm, Math.floor(roomMm / stepMm) * stepMm);
  if (height >= port.heightMm - 0.5) return { widthMm: port.widthMm, heightMm: port.heightMm };
  if (port.base) return { widthMm: Math.min(port.widthMm, MAX_ASPECT * height), heightMm: height };
  const widened = Math.min(MAX_ASPECT * height, roundUp((port.widthMm * port.heightMm) / height, stepMm));
  return { widthMm: Math.max(port.widthMm, Math.min(widened, Math.floor(maxWidthMm / stepMm) * stepMm)), heightMm: height };
}

/** Side by side on a face, each connection's duct and its insulation keep this clear of the other's (mm, practice). */
const SIDE_BY_SIDE_GAP_MM = 100;
/** Collars on one face this close (along it) enter side by side (mm). */
const SIDE_BY_SIDE_REACH_MM = 3000;
/** A connection turns inside toward its terminals only when they lie at least this far to one side (mm). */
const TURN_MIN_LATERAL_MM = 1000;
/** A roof drop's elbow turns back under the unit only when its terminals lie at least this far behind the face it leaves (mm). */
const TURN_BACK_MIN_MM = 1000;

/**
 * Side by side, the way a connection turns once inside: toward its own terminals where they lie on the side away from
 * the collar beside it (supply one way, return the other: each main is then free to grow, neither runs along the
 * other's). Null: straight on (no collar beside it, or its terminals ahead or on the other's side).
 */
export function turnAway(port: DuctAirPort, others: readonly DuctAirPort[], towards: Point2D | null): Point2D | null {
  if (!towards) return null;
  const left = { x: -port.normal.y, y: port.normal.x };
  const sideOf = (point: Point2D) => (point.x - port.lip.x) * left.x + (point.y - port.lip.y) * left.y;
  const neighbour = others.find((other) => !other.base && other.normal.x * port.normal.x + other.normal.y * port.normal.y > 0.99
    && Math.abs(sideOf(other.lip)) < SIDE_BY_SIDE_REACH_MM);
  if (!neighbour) return null;
  const lateral = sideOf(towards);
  if (Math.abs(lateral) < TURN_MIN_LATERAL_MM || Math.sign(lateral) === Math.sign(sideOf(neighbour.lip))) return null;
  // (+ 0: no negative zero in a heading.)
  return lateral > 0 ? { x: left.x + 0, y: left.y + 0 } : { x: -left.x + 0, y: -left.y + 0 };
}

/** The corner where a connection turns inside: a square vaned elbow (its setback short, clear of the wall or the drop). */
export const TURN_CORNER = { elbowStyle: 'square-vaned' as const };

/** Past a turned connection's corner, the straight that holds its elbow (setback half its width, its neck) and a margin. */
export function cornerRoom(section: DuctLeg, settings: Pick<DuctDesignSettings, 'elbowNeckMm'>): number {
  return section.widthMm / 2 + settings.elbowNeckMm + PENETRATION_JOINT_MARGIN_MM;
}

export function past(point: DuctPoint3, direction: Point2D, distance: number): DuctPoint3 {
  return { x: point.x + direction.x * distance, y: point.y + direction.y * distance, z: point.z };
}

/**
 * The rubber on the connection outside the building (insulationDesign.ts: never under the outdoor thickness, as the
 * planner lays it): the side-by-side ducts at the collars and the riser beside the wall are outdoors.
 */
function outdoorInsulationMm(input: Pick<PackagedConnectionInput, 'insulationMm' | 'port' | 'settings'>): number {
  if (input.insulationMm <= 0) return 0;
  return Math.max(input.insulationMm, insulationThicknessFor(input.port.kind === 'return' ? 'return' : 'supply', input.settings, 'outdoors'));
}

/** The widest a side collar's connection may be: up to the room beside the collar next to it on the same face. */
function roomBesideMm(port: DuctAirPort, others: readonly DuctAirPort[], insulationMm: number): number {
  let room = Infinity;
  for (const other of others) {
    if (other.base || other.normal.x * port.normal.x + other.normal.y * port.normal.y < 0.99) continue;
    const apart = Math.abs((other.lip.x - port.lip.x) * -port.normal.y + (other.lip.y - port.lip.y) * port.normal.x);
    room = Math.min(room, apart - SIDE_BY_SIDE_GAP_MM - 2 * insulationMm);
  }
  return room;
}

/** The first wall a ray from `from` along `direction` meets (its centre line), within the reach. */
function wallAhead(from: Point2D, direction: Point2D, walls: readonly DuctWall[]): { wall: DuctWall; distance: number } | null {
  const far = { x: from.x + direction.x * WALL_REACH_MM, y: from.y + direction.y * WALL_REACH_MM };
  let best: { wall: DuctWall; distance: number } | null = null;
  for (const wall of walls) {
    const t = crossingParameter(from, far, wall.a, wall.b);
    if (t === null) continue;
    const distance = t * WALL_REACH_MM;
    if (!best || distance < best.distance) best = { wall, distance };
  }
  return best;
}

/** The drop's transition: concentric (a vertical leg has no flat bottom), at the collar taper, its necks included (mm). */
export function dropTransitionMm(from: DuctLeg, to: DuctLeg, settings: PackagedConnectionInput['settings']): number {
  if (Math.abs(from.widthMm - to.widthMm) < 0.5 && Math.abs(from.heightMm - to.heightMm) < 0.5) return 0;
  return 2 * settings.elbowNeckMm + transitionSlopeMm(from, to, Math.max(settings.transitionTaperDeg, PACKAGED_COLLAR_TAPER_DEG), true);
}

export function entryPort(port: DuctAirPort, lip: DuctPoint3, normal: Point2D, section: DuctLeg, lead: NonNullable<DuctAirPort['lead']>): DuctAirPort {
  const tangent = { x: -normal.y, y: normal.x };
  const half = section.widthMm / 2;
  const { base: _base, vertical: _vertical, ...rest } = port;
  return {
    ...rest,
    lip,
    normal,
    widthMm: section.widthMm,
    heightMm: section.heightMm,
    collarDepthMm: 0,
    edgeA: { x: lip.x - tangent.x * half, y: lip.y - tangent.y * half },
    edgeB: { x: lip.x + tangent.x * half, y: lip.y + tangent.y * half },
    lead,
  };
}

/**
 * The room a connection takes (world plan corners and a level band each): its legs with their insulation, and past
 * its entry the elbow and a straight `stubMm` long. The other service's design keeps clear of it: a connection is
 * fixed by the unit, the design is not.
 */
export function packagedConnectionVolumes(connection: PackagedConnection, insulationMm: number, stubMm: number): Array<{ corners: Point2D[]; zMin: number; zMax: number }> {
  const lead = connection.entry.lead;
  if (!lead) return [];
  const heading = connection.entry.normal;
  const out: Array<{ corners: Point2D[]; zMin: number; zMax: number }> = [];
  const rectangle = (a: Point2D, b: Point2D, along: Point2D, halfAlong: number, halfAcross: number): Point2D[] => {
    const across = { x: -along.y, y: along.x };
    return [
      { x: a.x - along.x * halfAlong - across.x * halfAcross, y: a.y - along.y * halfAlong - across.y * halfAcross },
      { x: a.x - along.x * halfAlong + across.x * halfAcross, y: a.y - along.y * halfAlong + across.y * halfAcross },
      { x: b.x + along.x * halfAlong - across.x * halfAcross, y: b.y + along.y * halfAlong - across.y * halfAcross },
      { x: b.x + along.x * halfAlong + across.x * halfAcross, y: b.y + along.y * halfAlong + across.y * halfAcross },
    ];
  };
  // A vertical leg's heading: the level leg after it, else before it (the entry's, after a turn, is another).
  const levelHeading = (index: number): Point2D => {
    for (const k of [...Array.from({ length: lead.legs.length - index - 1 }, (_, j) => index + 1 + j), ...Array.from({ length: index }, (_, j) => index - 1 - j)]) {
      const a = lead.path[k]!;
      const b = lead.path[k + 1]!;
      const plan = Math.hypot(b.x - a.x, b.y - a.y);
      if (plan >= 0.5) return { x: (b.x - a.x) / plan, y: (b.y - a.y) / plan };
    }
    return heading;
  };
  lead.legs.forEach((leg, index) => {
    const a = lead.path[index]!;
    const b = lead.path[index + 1]!;
    const plan = Math.hypot(b.x - a.x, b.y - a.y);
    const zMin = Math.min(a.z, b.z) - insulationMm;
    const zMax = Math.max(a.z, b.z) + leg.heightMm + insulationMm;
    if (plan < 0.5) {
      out.push({ corners: rectangle(a, a, levelHeading(index), leg.heightMm / 2 + insulationMm, leg.widthMm / 2 + insulationMm), zMin, zMax });
      return;
    }
    const along = { x: (b.x - a.x) / plan, y: (b.y - a.y) / plan };
    out.push({ corners: rectangle(a, b, along, 0, leg.widthMm / 2 + insulationMm), zMin, zMax });
  });
  const entry = lead.path[lead.path.length - 1]!;
  const section = connection.section;
  const end = { x: entry.x + heading.x * stubMm, y: entry.y + heading.y * stubMm };
  out.push({ corners: rectangle(entry, end, heading, 0, section.widthMm / 2 + insulationMm), zMin: entry.z - insulationMm, zMax: entry.z + section.heightMm + insulationMm });
  return out;
}

/**
 * Where the duct tool starts at a packaged unit's collar: its connection's entry, so a run drawn by hand starts with
 * the drop (or the rise and the wall entry) as Auto route's does; the drop turns along the opening's default way. The
 * port itself, with the reason, where there is no connection to make; a ducted unit's port as it is.
 */
export function packagedDrawingPort(
  port: DuctAirPort,
  scene: readonly HvacElement[],
  settings: DuctDesignSettings,
  building: { walls: readonly DuctWall[]; rooms: readonly DuctRoomOutline[] },
  soffitZ: number,
): { port: DuctAirPort; message: string | null } {
  const unit = scene.find((element) => element.id === port.unitId);
  if (!unit || unit.type !== 'packaged-ac') return { port, message: null };
  const others = listAirPorts([unit]).filter((other) => other.portId !== port.portId);
  const lips = listTerminalPorts(scene).map((terminal) => terminal.lip.z);
  const insulationMm = settings.defaultConstruction === 'gi-nbr' ? insulationThicknessFor(port.kind === 'return' ? 'return' : 'supply', settings) : 0;
  const made = packagedDuctConnection({
    unit, port, others, towards: null, soffitZ, floorZ: lips.length ? Math.max(...lips) + ductVoidGaps(settings).spigotMm : null, insulationMm, settings,
    walls: building.walls, rooms: building.rooms,
  });
  return made.ok ? { port: made.connection.entry, message: null } : { port, message: made.message };
}

/**
 * The connection from a packaged unit's port into the void, or why there is none (the void too shallow, the unit too
 * close to the wall, its collar facing away from the building).
 */
export function packagedDuctConnection(input: PackagedConnectionInput): PackagedConnectionResult {
  const { port, settings, insulationMm } = input;
  const name = input.unit.label || 'The unit';
  const step = ductRectStepMm(settings);
  // (The layout's own room under the soffit, the gap the sheet keeps under it; the same here.)
  const top = input.soffitZ - soffitGapMm(ductVoidGaps(settings).hangerMm, insulationMm);
  const room = top - (input.floorZ ?? -Infinity);
  const beside = roomBesideMm(port, input.others, outdoorInsulationMm(input));
  const between = packagedConnectionSection(port, Number.isFinite(room) ? room : port.heightMm, step, beside);
  if (!between) {
    return { ok: false, voidTooShallow: true, message: `The void under the soffit takes no ${port.kind} duct (${Math.max(0, Math.round(room))} mm between the soffit and the terminals): ${name}'s ducts cannot be run.` };
  }
  // A section so tall that its bottom comes down among the terminals' plenums (a large collar kept whole) is
  // flattened to run over them where that keeps the collar's area (same velocity, flattened in the drop's transition)
  // and the connection holds the transition. Otherwise as low as the spigots allow (as before): a flattening that cost
  // area, or one both services took, can leave no room for one to cross the other.
  const over = input.overTerminalsZ ?? null;
  const amongPlenums = over !== null && top - between.heightMm < over - 0.5;
  const overSection = amongPlenums && top - over >= LEAST_DUCT_HEIGHT_MM ? packagedConnectionSection(port, top - over, step, beside) : null;
  if (overSection && overSection.widthMm * overSection.heightMm >= AREA_KEPT * port.widthMm * port.heightMm) {
    const made = connectionWith(input, overSection, top);
    if (made.ok) return made;
  }
  return connectionWith(input, between, top);
}

/** The connection at `section` in the void, its top under the soffit at `top`; or why it cannot be made. */
function connectionWith(input: PackagedConnectionInput, section: DuctLeg, top: number): PackagedConnectionResult {
  const { port, settings, insulationMm } = input;
  const name = input.unit.label || 'The unit';
  const step = ductRectStepMm(settings);
  const bottomZ = top - section.heightMm;
  // (A curb adapter's outlet has none: the unit's flexible connector is at its collar, inside the adapter.)
  const connector = settings.flexibleConnectorAtUnit && !port.adapter ? settings.connectorFabricMm + 2 * settings.connectorMetalMm : 0;
  const collar: DuctLeg = { widthMm: port.widthMm, heightMm: port.heightMm };
  const supply = port.kind === 'supply';
  // (A base opening's in its drop, as the planner makes it; a side collar's on the level, the shortest SMACNA allows.)
  const transition = port.base
    ? dropTransitionMm(collar, section, settings)
    : transitionMinLengthMm(collar, section, settings as DuctDesignSettings, supply);
  // The first elbow's room on the leg before it: a square vaned elbow's setback (half its in-plane size) and its neck.
  const elbowRoom = section.heightMm / 2 + settings.elbowNeckMm;
  const firstStraight = connector + transition + elbowRoom;

  if (port.base) {
    // The drop from the base opening, its elbow turning along the opening's short side toward the terminals.
    const towards = input.towards;
    const ahead = towards ? (towards.x - port.lip.x) * port.normal.x + (towards.y - port.lip.y) * port.normal.y : 0;
    // (+ 0: no negative zero in a heading.)
    const normal = ahead < 0 ? { x: -port.normal.x + 0, y: -port.normal.y + 0 } : { ...port.normal };
    const drop = port.lip.z - (bottomZ + section.heightMm / 2);
    if (drop < firstStraight - 0.5) {
      return { ok: false, message: `${name}'s ${port.kind} drop from the curb to its elbow in the void is ${Math.round(drop)} mm: its flexible connector, the transition down to ${section.heightMm} mm high (what the void leaves above the terminals) and the elbow need ${Math.round(firstStraight)} mm. A deeper void, or terminals that stand lower in it, give it room.` };
    }
    const lead = {
      path: [{ x: port.lip.x, y: port.lip.y, z: port.lip.z - section.heightMm / 2 }, { x: port.lip.x, y: port.lip.y, z: bottomZ }],
      legs: [{ ...section }],
    };
    return {
      ok: true,
      connection: {
        kind: 'drop', section,
        entry: entryPort(port, { x: port.lip.x, y: port.lip.y, z: bottomZ + section.heightMm / 2 }, normal, section, lead),
        through: { kind: 'roof', point: { x: port.lip.x, y: port.lip.y } },
      },
    };
  }

  const n = port.normal;
  const start: DuctPoint3 = { x: port.lip.x, y: port.lip.y, z: port.lip.z - port.heightMm / 2 };
  const at = (distance: number, z: number): DuctPoint3 => ({ x: start.x + n.x * distance, y: start.y + n.y * distance, z });
  // Side by side with the other collar, it turns away from it once in the void, toward its own terminals.
  const turn = turnAway(port, input.others, input.towards);
  if (packagedStandsOnRoof(input.unit, input.soffitZ)) {
    // On its frame: out of the side collar at the collar's size, down in front of the unit (its first elbow a square
    // vaned one, short), the transition to the void's section in the drop below that elbow, then down through the duct
    // curb and the roof. Where the frame is too low to hold the transition above the curb: right after the connector.
    const roofTopZ = packagedBaseTopMm(input.unit);
    const collarCentreZ = start.z + collar.heightMm / 2;
    const inDrop = dropTransitionMm(collar, section, settings);
    const topElbow = collar.heightMm / 2 + settings.elbowNeckMm;
    const transitionTopZ = collarCentreZ - topElbow;
    const bottomElbow = section.heightMm / 2 + settings.elbowNeckMm;
    const transitionInDrop = inDrop > 0
      && transitionTopZ - inDrop >= roofTopZ + DUCT_CURB_HEIGHT_MM + PENETRATION_JOINT_MARGIN_MM - 0.5
      && transitionTopZ - inDrop - bottomElbow >= bottomZ + section.heightMm / 2 - 0.5;
    // (No transition at all, or one in the drop: the level leg at the collar's section; else at the void's.)
    const level = transitionInDrop || inDrop === 0 ? collar : section;
    const out = roundUp(connector + (level === collar ? 0 : transition) + level.heightMm / 2 + settings.elbowNeckMm + 100, step);
    const dropAt = at(out, start.z);
    if (input.rooms.length && !inRoom(dropAt, input.rooms)) {
      return { ok: false, message: `${name}'s ${port.kind} collar faces off the roof: turn the unit so its collars face over the building, where its ducts can drop into the void.` };
    }
    // (The drop: the level leg, its upper part at the collar's section down to the transition, then the void's section.)
    const head: DuctPoint3[] = transitionInDrop
      ? [start, dropAt, { ...dropAt, z: transitionTopZ - collar.heightMm / 2 }, at(out, bottomZ)]
      : [start, dropAt, at(out, bottomZ)];
    const headLegs: DuctLeg[] = transitionInDrop ? [{ ...collar }, { ...collar }, { ...section }] : [{ ...level }, { ...section }];
    const taper: Record<string, DuctNodeOverride> = transitionInDrop
      ? { 2: { taperDeg: Math.max(settings.transitionTaperDeg, PACKAGED_COLLAR_TAPER_DEG) } } : {};
    const through = { kind: 'roof' as const, point: { x: dropAt.x, y: dropAt.y } };
    // Its terminals behind the face it leaves (beyond the unit): the drop's elbow in the void turns back, under the unit,
    // toward them, as a base opening's turns toward its terminals. Out in front, it would come back round the unit to
    // every one of them, across the other service's ducts. (+ 0: no negative zero in a heading.)
    const ahead = input.towards ? (input.towards.x - port.lip.x) * n.x + (input.towards.y - port.lip.y) * n.y : 0;
    const back = ahead < -TURN_BACK_MIN_MM;
    if (!turn || back) {
      const lead = { path: head, legs: headLegs, ...(transitionInDrop ? { nodeOverrides: taper } : {}) };
      const heading = back ? { x: -n.x + 0, y: -n.y + 0 } : { ...n };
      return {
        ok: true,
        connection: { kind: 'roof-drop', section, entry: entryPort(port, { ...at(out, bottomZ + section.heightMm / 2) }, heading, section, lead), through },
      };
    }
    const cornerAt = at(out + section.heightMm / 2 + section.widthMm / 2 + 2 * settings.elbowNeckMm + PENETRATION_JOINT_MARGIN_MM, bottomZ);
    const entryAt = past(cornerAt, turn, cornerRoom(section, settings));
    const lead = {
      path: [...head, cornerAt, entryAt], legs: [...headLegs, { ...section }, { ...section }],
      nodeOverrides: { ...taper, [head.length]: { ...TURN_CORNER } },
    };
    return {
      ok: true,
      connection: { kind: 'roof-drop', section, entry: entryPort(port, { ...entryAt, z: bottomZ + section.heightMm / 2 }, turn, section, lead), through },
    };
  }

  // On the ground: toward the building, up beside its outside wall, and through it.
  const hit = wallAhead(port.lip, n, input.walls);
  const crossing = hit ? { x: port.lip.x + n.x * hit.distance, y: port.lip.y + n.y * hit.distance } : null;
  const outside = hit && crossing && input.rooms.length ? wallSides(hit.wall, crossing, input.rooms).some((side) => side === null) : Boolean(hit);
  if (!hit || !crossing || !outside) {
    return { ok: false, message: `${name}'s ${port.kind} collar does not face the building: turn the unit so its collars face the outside wall its ducts go through (within ${WALL_REACH_MM / 1000} m).` };
  }
  // The riser's face clear of the wall, and its top elbow (a radius elbow at the project's ratio, its neck and the
  // joint margin) ended before the wall: a wall takes a plain straight through it.
  const riserFromFace = Math.max(WALL_GAP_MM + outdoorInsulationMm(input) + section.heightMm / 2,
    settings.elbowCentrelineRatio * section.heightMm + settings.elbowNeckMm + PENETRATION_JOINT_MARGIN_MM);
  const riserAt = hit.distance - hit.wall.thicknessMm / 2 - riserFromFace;
  if (riserAt < firstStraight - 0.5) {
    return { ok: false, message: `${name} is too close to the wall: its ${port.kind} duct needs ${Math.round(firstStraight - riserAt)} mm more between its collar and the wall to turn up beside it. Move the unit away from the wall.` };
  }
  // Straight on: the sleeve's straight inside. Turning: the corner a duct's width in from the wall's face (room for its
  // main to grow beside the wall), a square vaned elbow whose setback stays out of the wall.
  const inside = hit.distance + hit.wall.thicknessMm / 2 + (turn ? section.widthMm + 150 + insulationMm : INSIDE_STRAIGHT_MM);
  // Turning: the connection ends a short straight past its corner, so the layout starts on a plain straight.
  const entryAt = turn ? past(at(inside, bottomZ), turn, cornerRoom(section, settings)) : at(inside, bottomZ);
  if (input.rooms.length && (!inRoom(at(inside, bottomZ), input.rooms) || !inRoom(entryAt, input.rooms))) {
    return { ok: false, message: `${name}'s ${port.kind} duct would come through the wall into no room: move the unit in front of the room it serves.` };
  }
  const lead = turn
    ? {
      path: [start, at(riserAt, start.z), at(riserAt, bottomZ), at(inside, bottomZ), entryAt],
      legs: [{ ...section }, { ...section }, { ...section }, { ...section }],
      nodeOverrides: { 3: { ...TURN_CORNER } },
    }
    : { path: [start, at(riserAt, start.z), at(riserAt, bottomZ), entryAt], legs: [{ ...section }, { ...section }, { ...section }] };
  return {
    ok: true,
    connection: {
      kind: 'wall-entry', section,
      entry: entryPort(port, { ...entryAt, z: bottomZ + section.heightMm / 2 }, turn ?? { ...n }, section, lead),
      through: { kind: 'wall', point: crossing, wallId: hit.wall.id },
    },
  };
}
