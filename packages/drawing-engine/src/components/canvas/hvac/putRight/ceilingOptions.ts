/**
 * The two ways to give a unit's ducts and terminals the ceiling void they need, as the review's card offers them and
 * Put it right makes them (each previewed before anything is kept):
 *  - the slab or roof over them raised until its underside is at the level they need (its walls follow, what stands
 *    on it rides with it; the terminals then seated flush in the ceiling rise as much again);
 *  - their ceiling lowered by as much, its terminals, the units seated on it and their services riding with it, where
 *    that is possible: no lower than a ceiling goes (LOWEST_CEILING_MM), nor below the heads of the doors and windows
 *    of the rooms under it, and only where what the ducts stand on rides with it (the terminals' spigots for a rooftop
 *    unit's ducts; the unit itself for a ducted unit's).
 * Reads the drawing; changes nothing.
 */
import { raiseSoffitCommand, soffitWithSeatedTerminals } from '../../../../building/buildingCommands';
import { resolveBuilding, type ResolvedCeiling } from '../../../../building/buildingModel';
import { LOWEST_CEILING_MM, planCeilingMove, type CeilingMovePlan } from '../../../../building/ceilingMove';
import { pointInPolygon } from '../../../../building/polygon2d';
import type { BuildingPart, BuildingSettings, HvacElement, Room, Wall } from '../../../../types';

/** A void too shallow, as the options read it: whose ducts or boxes, and the soffit now and the level it needs (mm). */
export interface CeilingShortage {
  /** The unit whose ducts need it (null: terminals or units that do not fit, whoever serves them). */
  unitId: string | null;
  /** Its terminals (the ceiling under them is the one lowered; their seating raises a raise further). */
  terminalIds: readonly string[];
  soffitMm: number;
  neededSoffitMm: number;
  /** The ducts stand on the terminals' spigots (a rooftop unit's or an air handler's), not on the unit's collar. */
  floorAtTerminals: boolean;
}

export interface RaiseOption {
  /** What goes up, as the button says it. */
  name: 'slab' | 'roof slab' | 'roof';
  partId: string;
  /** Its top (or wall plate) as raised, and the underside it gives (mm). */
  topMm: number;
  soffitMm: number;
  /** Of the rise, how much is for the terminals seated flush once the void takes them (mm). */
  riseMm: number;
}

export interface LowerOption {
  partId: string;
  fromMm: number;
  toMm: number;
  plan: CeilingMovePlan;
}

export interface CeilingOptions {
  raise: RaiseOption | null;
  lower: LowerOption | null;
  /** Why the ceiling cannot be lowered that far, in a few words (null: it can, or there is no ceiling). */
  lowerWhyNot: string | null;
}

export type CeilingOptionsState = {
  buildingParts: readonly BuildingPart[];
  walls: readonly Wall[];
  rooms: readonly Room[];
  hvacElements: readonly HvacElement[];
  buildingSettings: Pick<BuildingSettings, 'routeInsideVoid'>;
};

const mm = (value: number) => `${Math.round(value).toLocaleString('en-GB')} mm`;
/** The ceiling's level steps (mm, as its drag moves it). */
const CEILING_STEP_MM = 5;

/** Where the unit stands on a slab or roof (its placement recorded it), that part's id. */
export function standsOnPartId(element: HvacElement | undefined): string | undefined {
  const id = element?.properties?.packagedRoofPartId;
  return typeof id === 'string' ? id : undefined;
}

const centreOf = (element: HvacElement) => ({ x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 });

/** The slab or roof raised to the level the shortage needs (null: no part gives its soffit). */
export function raiseOption(state: CeilingOptionsState, shortage: CeilingShortage): RaiseOption | null {
  const unit = shortage.unitId ? state.hvacElements.find((element) => element.id === shortage.unitId) : undefined;
  const standsOn = standsOnPartId(unit);
  const ids = new Set(shortage.terminalIds);
  const terminals = state.hvacElements.filter((element) => ids.has(element.id));
  const target = state.buildingSettings.routeInsideVoid
    ? soffitWithSeatedTerminals(shortage.soffitMm, shortage.neededSoffitMm, state.buildingParts, state.walls, state.rooms, terminals, standsOn)
    : { soffitMm: shortage.neededSoffitMm, riseMm: 0 };
  const made = raiseSoffitCommand(shortage.soffitMm, target.soffitMm, state.buildingParts, state.walls, state.rooms, [], standsOn);
  if (!made) return null;
  const name = made.part.kind === 'roof' ? 'roof' : made.part.role === 'roof' ? 'roof slab' : 'slab';
  return { name, partId: made.part.id, topMm: made.topMm, soffitMm: target.soffitMm, riseMm: target.riseMm };
}

/** The highest head of the doors and windows in the rooms under a ceiling (null: none). */
function highestOpeningHead(ceiling: ResolvedCeiling, walls: readonly Wall[], rooms: readonly Room[]): { headMm: number; kind: 'door' | 'window' } | null {
  const under = ceiling.roomIds.length
    ? rooms.filter((room) => ceiling.roomIds.includes(room.id))
    : rooms.filter((room) => ceiling.zones.some((zone) => pointInPolygon(room.centroid, zone)));
  const wallIds = new Set(under.flatMap((room) => room.wallIds ?? []));
  let best: { headMm: number; kind: 'door' | 'window' } | null = null;
  for (const wall of walls) {
    if (!wallIds.has(wall.id)) continue;
    for (const opening of wall.openings ?? []) {
      const headMm = (opening.type === 'window' ? opening.sillHeight ?? 0 : 0) + opening.height;
      if (!best || headMm > best.headMm) best = { headMm, kind: opening.type };
    }
  }
  return best;
}

/** Their ceiling lowered by as much as the shortage, or why not. */
export function lowerOption(state: CeilingOptionsState, shortage: CeilingShortage): { option: LowerOption | null; whyNot: string | null } {
  const resolved = resolveBuilding(state.buildingParts, state.walls, state.rooms);
  const byId = new Map(state.hvacElements.map((element) => [element.id, element]));
  const standing = [...shortage.terminalIds, ...(shortage.unitId ? [shortage.unitId] : [])].flatMap((id) => {
    const element = byId.get(id);
    return element ? [centreOf(element)] : [];
  });
  const ceiling = resolved.ceilings.find((candidate) => standing.some((point) => candidate.zones.some((zone) => pointInPolygon(point, zone))));
  if (!ceiling) return { option: null, whyNot: null };
  const short = shortage.neededSoffitMm - shortage.soffitMm;
  if (short <= 0) return { option: null, whyNot: null };
  const toMm = Math.floor((ceiling.faceMm - short) / CEILING_STEP_MM) * CEILING_STEP_MM;
  if (toMm < LOWEST_CEILING_MM) {
    return { option: null, whyNot: `lowered ${mm(short)} it would be at ${mm(toMm)}, under the lowest a ceiling goes (${mm(LOWEST_CEILING_MM)})` };
  }
  const head = highestOpeningHead(ceiling, state.walls, state.rooms);
  if (head && toMm < head.headMm) {
    return { option: null, whyNot: `lowered ${mm(short)} it would be at ${mm(toMm)}, under the ${head.kind} heads at ${mm(head.headMm)}` };
  }
  const plan = planCeilingMove(state.buildingParts, state.walls, state.rooms, state.hvacElements, { partId: ceiling.part.id, levelMm: toMm }, resolved);
  if (!plan || Math.abs(plan.levelMm - toMm) > 1) return { option: null, whyNot: plan?.limitedBy?.reason ?? 'the ceiling does not move there' };
  // What the ducts stand on must come down with it: the terminals' spigots, or the unit on its collar.
  const riding = new Set(plan.moves.map((move) => move.unitId));
  if (!shortage.floorAtTerminals && shortage.unitId && !riding.has(shortage.unitId)) {
    return { option: null, whyNot: 'the unit hangs above the ceiling, so lowering it gives the ducts no more room' };
  }
  if (shortage.floorAtTerminals && shortage.terminalIds.length && !shortage.terminalIds.some((id) => riding.has(id))) {
    return { option: null, whyNot: 'its terminals are not on that ceiling, so lowering it gives the ducts no more room' };
  }
  return { option: { partId: ceiling.part.id, fromMm: ceiling.faceMm, toMm, plan }, whyNot: null };
}

/** Both options for a shortage (see above). */
export function ceilingOptions(state: CeilingOptionsState, shortage: CeilingShortage): CeilingOptions {
  const lower = lowerOption(state, shortage);
  return { raise: raiseOption(state, shortage), lower: lower.option, lowerWhyNot: lower.whyNot };
}
