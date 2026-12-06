/**
 * What Auto route advises for a ducted unit it cannot serve well, each with
 * the change that puts it right:
 *  - a unit turned away from its terminals (a duct leaves a collar forwards):
 *    the quarter turn that puts them ahead of their collars;
 *  - too few terminals for the unit's airflow (every neck over its velocity
 *    limit): how many it needs at each catalogue neck, and a proposal that
 *    adds them in rows ahead of the collar, and re-necks the ones there, so
 *    each neck stays within the limit; supply diffusers laid out for the air
 *    they throw (ASHRAE's ADPI, ductAirDistribution.ts).
 * Pure: elements in, advice and elements out.
 */
import { DEFAULT_AC_EQUIPMENT_LIBRARY, type AcEquipmentDefinition } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D, Room } from '../../../../types';
import { isPointInPolygon } from '../../../../utils/geometry';

import { isPackagedUnit } from './airSystemUnits';
import { airDistribution, typicalThrowM, type AirDistribution } from './ductAirDistribution';
import { resolveUnitAirPorts, type DuctAirPort } from './ductAirPorts';
import type { DuctDesignSettings } from './ductSettings';
import { neckVelocityMs } from './ductSizing';
import { USUAL_LARGEST_NECK_MM, type DuctTerminalKind } from './ductTerminalCatalog';
import { nextTerminalTag, readDuctTerminalSpec, terminalCeilingPlane } from './ductTerminals';
import type { DuctService } from './ductTypes';
import { roomLoadWm2, terminalSpotRules, TERMINAL_GRID_STEP_MM, TERMINAL_WALL_CLEARANCE_MM } from './terminalPlacement';

const centreOf = (element: Pick<HvacElement, 'position' | 'width' | 'depth'>): Point2D => ({
  x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2,
});

/** The quarter turn that puts more of a unit's terminals ahead of their collars. */
export interface UnitTurnAdvice {
  angleDeg: 90 | 180 | 270;
  /** Terminals ahead of their collar after the turn, and now. */
  ahead: number;
  aheadNow: number;
  total: number;
}

/**
 * The quarter turn (180° first: the unit keeps its footprint) that puts the
 * most of these terminals ahead of their collars, when that is more than now;
 * null when no turn helps. A terminal is ahead when its centre lies in front
 * of the plane of its service's collar.
 */
export function unitTurnToFaceTerminals(unit: HvacElement, terminals: readonly HvacElement[]): UnitTurnAdvice | null {
  // A packaged unit's ducts reach the void through their own connection: a down-flow unit's drop turns toward its
  // terminals by itself, and a horizontal unit's collars must face the building (or over the roof), not its terminals.
  if (isPackagedUnit(unit)) return null;
  const served = terminals.flatMap((terminal) => {
    const spec = readDuctTerminalSpec(terminal);
    return spec ? [{ centre: centreOf(terminal), service: spec.service }] : [];
  });
  if (!served.length) return null;
  const aheadAfter = (turnDeg: number) => {
    const ports = resolveUnitAirPorts({ ...unit, rotation: (unit.rotation ?? 0) + turnDeg }).filter((port) => !port.vertical);
    return served.filter(({ centre, service }) => {
      const port = ports.find((candidate) => candidate.kind === service);
      return port !== undefined && (centre.x - port.lip.x) * port.normal.x + (centre.y - port.lip.y) * port.normal.y > 0;
    }).length;
  };
  const aheadNow = aheadAfter(0);
  let best: UnitTurnAdvice | null = null;
  for (const angleDeg of [180, 90, 270] as const) {
    const ahead = aheadAfter(angleDeg);
    if (ahead > aheadNow && (!best || ahead > best.ahead)) best = { angleDeg, ahead, aheadNow, total: served.length };
  }
  return best;
}

/** The most air a round neck takes within a velocity limit (m³/h). */
export function neckCapacityM3h(neckMm: number, maxVelocityMs: number): number {
  return maxVelocityMs * Math.PI * (neckMm / 2000) ** 2 * 3600;
}

/** A service whose terminals cannot pass the unit's airflow within the neck velocity limit. */
export interface TerminalShortfall {
  service: DuctService;
  airflowM3h: number;
  count: number;
  /** Each terminal's equal share (m³/h). */
  perTerminalM3h: number;
  /** The smallest neck among them, and the velocity its share gives there. */
  neckMm: number;
  velocityMs: number;
  capMs: number;
  /**
   * The fewest terminals that keep every neck within the limit, at each usual catalogue neck of their face (to Ø300,
   * or from theirs where it is larger; largest first); `faceMm` where that neck's face is not one tile (a two-tile
   * grille, nominally 1200 × 600).
   */
  needed: Array<{ neckMm: number; count: number; faceMm?: { widthMm: number; depthMm: number } }>;
}

/** The catalogue's terminals for a face and service, smallest neck first. */
export function catalogueTerminals(kind: DuctTerminalKind, service: DuctService): AcEquipmentDefinition[] {
  return DEFAULT_AC_EQUIPMENT_LIBRARY.filter((definition) => {
    const spec = definition.defaultProperties?.terminal as { kind?: string; service?: string; neckDiameterMm?: number; filter?: unknown } | undefined;
    return spec?.kind === kind && spec.service === service && !spec.filter && typeof spec.neckDiameterMm === 'number';
  }).sort((a, b) => (a.defaultProperties!.terminal as { neckDiameterMm: number }).neckDiameterMm
    - (b.defaultProperties!.terminal as { neckDiameterMm: number }).neckDiameterMm);
}

/**
 * Whether one service's terminals can pass the unit's airflow: each takes an
 * equal share, and the share must keep its neck within the velocity limit.
 * Null when they can (or there are none).
 */
export function terminalShortfall(
  terminals: readonly HvacElement[], service: DuctService, airflowM3h: number, settings: Pick<DuctDesignSettings, 'autoMaxNeckVelocitySupplyMs' | 'autoMaxNeckVelocityReturnMs'>,
): TerminalShortfall | null {
  const specs = terminals.flatMap((terminal) => {
    const spec = readDuctTerminalSpec(terminal);
    return spec && spec.service === service ? [spec] : [];
  });
  if (!specs.length || !(airflowM3h > 0)) return null;
  const capMs = service === 'return' ? settings.autoMaxNeckVelocityReturnMs : settings.autoMaxNeckVelocitySupplyMs;
  const perTerminalM3h = airflowM3h / specs.length;
  const neckMm = Math.min(...specs.map((spec) => spec.neckDiameterMm));
  const velocityMs = neckVelocityMs({ neckDiameterMm: neckMm }, perTerminalM3h);
  if (velocityMs <= capMs * 1.001) return null;
  const kind = mostCommon(specs.map((spec) => spec.kind));
  const definitions = catalogueTerminals(kind, service);
  const neckOf = (definition: AcEquipmentDefinition) => (definition.defaultProperties!.terminal as { neckDiameterMm: number }).neckDiameterMm;
  const necks = [...new Set(definitions.map(neckOf))].filter((neck) => neck >= neckMm).sort((a, b) => b - a);
  const needed = (necks.length ? necks : [neckMm]).map((neck) => {
    const count = Math.ceil(airflowM3h / neckCapacityM3h(neck, capMs) - 1e-9);
    // (Nominal: a 1195 × 595 lay-in face is a 1200 × 600 grille.)
    const definition = definitions.find((entry) => neckOf(entry) === neck);
    return definition && kind !== 'linear-slot' && Math.abs(definition.widthMm - definition.depthMm) > 1
      ? { neckMm: neck, count, faceMm: { widthMm: Math.round(definition.widthMm / 50) * 50, depthMm: Math.round(definition.depthMm / 50) * 50 } }
      : { neckMm: neck, count };
  });
  // The usual necks (to Ø300), unless the terminals there are larger already: a larger neck's plenum box is taller,
  // and its runout and take-off need more room than the void over the terminals usually gives (an FDU224's Ø400
  // diffusers found no room for their take-offs; in the user's IntelliPak-50 hall Ø400 diffusers and two-tile Ø500
  // grilles left the ducts a 610 mm void, and neither service a layout). Larger ones are the designer's choice.
  const usual = needed.filter((entry) => entry.neckMm <= USUAL_LARGEST_NECK_MM);
  return { service, airflowM3h, count: specs.length, perTerminalM3h, neckMm, velocityMs, capMs, needed: usual.length ? usual : needed };
}


function mostCommon<T>(values: readonly T[]): T {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]![0];
}

/** Terminals added (and re-necked) for one service of a unit: shown as a preview, applied as one undo. */
export interface TerminalProposal {
  unitId: string;
  service: DuctService;
  neckMm: number;
  /** Terminals the service will have, and has now. */
  total: number;
  current: number;
  add: HvacElement[];
  /** The service's terminals there, as they will be: in the unit's air system, a smaller neck made the chosen one. */
  updates: HvacElement[];
  /** Supply diffusers: the air distribution the proposal gives the room (null: no typical throw for the face, or no room). */
  air: AirDistribution | null;
  /** The room ahead of the supply collar takes one row of diffusers only: the unit's place is what limits the air. */
  oneRowAhead?: boolean;
}

/** Clear distances the proposal keeps (mm, practice): from walls, the unit, other bodies, and the other service. */
const WALL_CLEARANCE_MM = TERMINAL_WALL_CLEARANCE_MM;
/** A row of terminals: at least this far ahead of the collar, terminals within this of it on it, its stations' step (mm). */
const ROW_MIN_AHEAD_MM = 2500;
const ROW_TOLERANCE_MM = 1200;
const ROW_STEP_MM = 50;
/** The step of the candidate positions (a ceiling-tile module). */
const GRID_STEP_MM = TERMINAL_GRID_STEP_MM;
/** Laid out for the air: up to this many more diffusers than the necks need, in up to this many rows. */
const EXTRA_FOR_AIR = 6;
const ROWS_FOR_AIR = 8;
/** Half-width of the central street kept clear along the collar axis on wide rooms so mains never run over terminals (mm). */
const TRUNK_STREET_HALF_MM = 1650;

/**
 * The terminals one service of a unit needs for its airflow, at a usual neck
 * (to Ø300; see terminalShortfall): return grilles the fewest (the largest
 * neck); supply diffusers at the largest neck whose layout keeps the room's
 * air even (ASHRAE's ADPI guide), else the one whose diffusers come closest.
 * The ones there are re-necked to it, the rest
 * added as a designer lays them out: in a row parallel to the collar's face
 * with the service's terminals already there, in its free places (see
 * rowsLayout); supply diffusers with a typical throw in the rows, and the
 * number, that give the room the most even air (rowsForAir); where no row
 * takes them, each where it is farthest from the service's other terminals.
 * Always inside the room of the unit (or of its terminals), at least 1.5 m
 * ahead of the service's collar (a duct leaves a collar forwards), clear of
 * the walls, the unit, other equipment and, where the room allows, the other
 * service's terminals (supply and return apart, so the air does not
 * short-circuit). Null when nothing is short or there is no room to place in.
 */
export function proposeTerminals(
  scene: readonly HvacElement[], rooms: readonly Room[], unitId: string, terminalIds: readonly string[], service: DuctService,
  airflowM3h: number, settings: Pick<DuctDesignSettings, 'autoMaxNeckVelocitySupplyMs' | 'autoMaxNeckVelocityReturnMs' | 'defaultCollarEntry'>,
  newId: () => string,
): TerminalProposal | null {
  const unit = scene.find((element) => element.id === unitId);
  if (!unit) return null;
  const ids = new Set(terminalIds);
  const own = scene.filter((element) => ids.has(element.id) && readDuctTerminalSpec(element)?.service === service);
  const shortfall = terminalShortfall(own, service, airflowM3h, settings);
  if (!shortfall) return null;
  const at = (choice: { neckMm: number; count: number }, makeId: () => string) => proposeAtNeck(scene, rooms, unit, ids, own, service, airflowM3h, settings, makeId, choice);
  let choice = shortfall.needed[0]!;
  if (service === 'supply' && shortfall.needed.length > 1) {
    // Each neck laid out as it would be (ids made up: only the chosen one is proposed), the air each gives judged.
    const judged = shortfall.needed.flatMap((entry) => {
      const air = at(entry, () => 'trial')?.air;
      return air ? [{ entry, air }] : [];
    });
    const even = judged.find((trial) => trial.air.verdict === 'even');
    // None even: the one whose diffusers come closest to the range, on average (fewer of them is no merit), the larger at a tie.
    const off = (trial: (typeof judged)[number]) => trial.air.badness / Math.max(1, trial.air.total);
    const closest = judged.reduce<(typeof judged)[number] | null>((best, trial) => (!best || off(trial) < off(best) - 1e-9 ? trial : best), null);
    choice = (even ?? closest)?.entry ?? choice;
  }
  return at(choice, newId);
}

/**
 * One service's terminals of a unit laid out again where a designer lays them (Put it right, where no single move lets
 * a duct reach them): the same terminals, as many places as there are of them, in rows ahead of the collar (supply
 * diffusers with a typical throw in the rows that give the room the most even air, others in one row), clear of the
 * walls, the unit, other bodies and the other service where the room allows; each terminal takes the nearest place
 * left. Null: fewer than two terminals, no collar, or no room for the rows.
 */
export function relayTerminals(scene: readonly HvacElement[], rooms: readonly Room[], unitId: string, terminalIds: readonly string[],
  service: DuctService, airflowM3h: number): Map<string, Point2D> | null {
  const unit = scene.find((element) => element.id === unitId);
  if (!unit) return null;
  const ids = new Set(terminalIds);
  const own = scene.filter((element) => ids.has(element.id) && readDuctTerminalSpec(element)?.service === service);
  if (own.length < 2) return null;
  const halfFace = Math.max(...own.map((element) => Math.max(element.width, element.depth))) / 2;
  const rules = terminalSpotRules(scene, rooms, unit, service, halfFace, ids);
  const collar = resolveUnitAirPorts(unit).find((port) => port.kind === service && !port.vertical);
  const room = rules.room;
  if (!collar || !room) return null;
  const fits = (point: Point2D) => rules.fits(point, room);
  const spec = readDuctTerminalSpec(own[0]!)!;
  const loadWm2 = service === 'supply' && airflowM3h > 0 ? roomLoadWm2(unit, airflowM3h, room) : null;
  const thrown = loadWm2 !== null && typicalThrowM(spec.kind, spec.neckDiameterMm, airflowM3h / own.length) !== null;
  const judge = (points: readonly Point2D[]) => (loadWm2 !== null ? airDistribution(points, spec.kind, spec.neckDiameterMm, airflowM3h, room.vertices, loadWm2) : null);
  let places: Point2D[] | null = null;
  if (thrown) places = rowsForAir(collar, room, [], own.length, rules.gapMm, fits, judge, 0)?.add ?? null;
  if (!places || places.length < own.length) {
    const ahead = singleRowAhead(collar, room, []);
    places = ahead === null ? null : rowsLayout(collar, room, [], [{ ahead, count: own.length }], own.length, rules.gapMm, fits)?.add ?? null;
  }
  if (!places || places.length < own.length) return null;
  // Each terminal to the nearest place left, the shortest moves first.
  const pairs = own.flatMap((element) => places!.map((point, index) => ({ id: element.id, index, distance: Math.hypot(point.x - centreOf(element).x, point.y - centreOf(element).y) })))
    .sort((a, b) => a.distance - b.distance);
  const placed = new Map<string, Point2D>();
  const taken = new Set<number>();
  for (const pair of pairs) {
    if (placed.has(pair.id) || taken.has(pair.index)) continue;
    placed.set(pair.id, places[pair.index]!);
    taken.add(pair.index);
  }
  return placed.size === own.length ? placed : null;
}

/** The proposal at one neck and the fewest terminals of it that pass the airflow (see proposeTerminals). */
function proposeAtNeck(
  scene: readonly HvacElement[], rooms: readonly Room[], unit: HvacElement, ids: ReadonlySet<string>, own: readonly HvacElement[], service: DuctService,
  airflowM3h: number, settings: Pick<DuctDesignSettings, 'defaultCollarEntry'>, newId: () => string, choice: { neckMm: number; count: number },
): TerminalProposal | null {
  const unitId = unit.id;
  const neckMm = choice.neckMm;
  const minimum = Math.max(own.length, choice.count);
  const kind = mostCommon(own.map((element) => readDuctTerminalSpec(element)!.kind));
  const definition = catalogueTerminals(kind, service).find((entry) => (entry.defaultProperties!.terminal as { neckDiameterMm: number }).neckDiameterMm === neckMm);
  if (!definition) return null;
  const spec = definition.defaultProperties!.terminal as Record<string, unknown>;

  // Where to place: the room holding the unit, else the rooms holding its terminals.
  const roomOf = (point: Point2D) => rooms.find((room) => room.vertices.length >= 3 && isPointInPolygon(point, room.vertices));
  const unitRoom = roomOf(centreOf(unit));
  const places = unitRoom ? [unitRoom] : [...new Set(own.map((element) => roomOf(centreOf(element))).filter((room): room is Room => Boolean(room)))];
  const halfFace = Math.max(definition.widthMm, definition.depthMm) / 2;
  // The places a designer takes (terminalPlacement.ts): in the room, clear of its walls, the unit, other bodies in the
  // ceiling plane and the other service; ahead of the service's collar (a duct leaves a collar forwards).
  const rules = terminalSpotRules(scene, rooms, unit, service, halfFace, ids);
  const collar = resolveUnitAirPorts(unit).find((port) => port.kind === service && !port.vertical);
  const ahead = rules.ahead;
  const gap = rules.gapMm;
  const fits = (point: Point2D, room: Room) => rules.fits(point, room);
  const placed: Point2D[] = own.map(centreOf);
  // The air supply diffusers give the room, where their face has a typical throw (ASHRAE's ADPI).
  const loadWm2 = unitRoom && service === 'supply' ? roomLoadWm2(unit, airflowM3h, unitRoom) : null;
  const judge = (points: readonly Point2D[]) => (unitRoom && loadWm2 !== null ? airDistribution(points, kind, neckMm, airflowM3h, unitRoom.vertices, loadWm2) : null);
  const thrown = loadWm2 !== null && typicalThrowM(kind, neckMm, airflowM3h / minimum) !== null;
  // Rows first, as a designer lays them out, parallel to the collar's face: supply diffusers with a throw in the rows,
  // and the number, that give the room the most even air; others in one row where the service's terminals already
  // are, else halfway across the room ahead of the collar. The terminals there move onto their places in it (a
  // proposal, shown before it is applied); the new ones take its free places.
  const forAir = thrown && minimum > own.length && collar && unitRoom
    ? rowsForAir(collar, unitRoom, placed, minimum, gap, (point) => fits(point, unitRoom), judge) : null;
  const total = forAir?.total ?? minimum;
  const count = total - own.length;
  const rowAhead = !forAir && count > 0 && collar && unitRoom ? singleRowAhead(collar, unitRoom, placed) : null;
  const row = forAir ?? (rowAhead !== null && collar && unitRoom
    ? rowsLayout(collar, unitRoom, placed, [{ ahead: rowAhead, count: total }], count, gap, (point) => fits(point, unitRoom)) : null);

  // The service's terminals there: each joins the unit's air system, one with a smaller neck takes the catalogue
  // entry with the chosen neck, and one on the row moves onto its place (each centred where it then is).
  const updates = own.flatMap((element, index): HvacElement[] => {
    const reneck = readDuctTerminalSpec(element)!.neckDiameterMm < neckMm;
    const joins = (element.properties.airSystem as { unitId?: unknown } | undefined)?.unitId !== unitId;
    const moveTo = row?.snapped[index] ?? null;
    if (!reneck && !joins && !moveTo) return [];
    const centre = moveTo ?? centreOf(element);
    const joined = { ...element, properties: { ...element.properties, airSystem: { unitId } } };
    if (!reneck) return [{ ...joined, position: { x: centre.x - element.width / 2, y: centre.y - element.depth / 2 } }];
    const old = (element.properties.terminal ?? {}) as Record<string, unknown>;
    return [{
      ...joined, modelLabel: definition.modelLabel, subtype: definition.subtype,
      position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
      width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm,
      properties: { ...joined.properties, definitionId: definition.id, terminal: { ...spec, ...pick(old, ['spigotSide', 'spigotEntry', 'designAirflowM3h']) } },
    }];
  });

  const add: HvacElement[] = [];
  if (count > 0 && places.length) {
    const chosen: Point2D[] = [...(row?.add ?? [])];
    const settledPlaces = own.map((element, index) => row?.snapped[index] ?? centreOf(element));
    // Where no row takes them all: the free spot farthest from the service's terminals, one by one.
    if (chosen.length < count) {
      const candidates = places.flatMap((room) => {
        const xs = room.vertices.map((vertex) => vertex.x);
        const ys = room.vertices.map((vertex) => vertex.y);
        const out: Point2D[] = [];
        for (let x = Math.min(...xs) + GRID_STEP_MM / 2; x < Math.max(...xs); x += GRID_STEP_MM) {
          for (let y = Math.min(...ys) + GRID_STEP_MM / 2; y < Math.max(...ys); y += GRID_STEP_MM) {
            const point = { x, y };
            if (ahead(point) && fits(point, room)) out.push(point);
          }
        }
        return out;
      });
      const clearOfOther = rules.clearOfOtherService;
      while (chosen.length < count) {
        const taken = [...settledPlaces, ...chosen];
        const pool = candidates.filter((point) => taken.every((centre) => Math.hypot(point.x - centre.x, point.y - centre.y) >= gap));
        const preferred = pool.filter(clearOfOther);
        const choices = preferred.length ? preferred : pool;
        if (!choices.length) break;
        chosen.push(choices.reduce((winner, point) => (nearest(point, taken) > nearest(winner, taken) ? point : winner)));
      }
    }
    for (const best of chosen) {
      const label = nextTerminalTag([...scene, ...add], readDuctTerminalSpec({ type: definition.type, properties: definition.defaultProperties ?? {} })!);
      add.push({
        id: newId(), type: definition.type, category: definition.equipmentCategory, subtype: definition.subtype, modelLabel: definition.modelLabel,
        position: { x: best.x - definition.widthMm / 2, y: best.y - definition.depthMm / 2 }, rotation: 0,
        width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm,
        elevation: terminalCeilingPlane([...scene]), mountType: definition.mountType, label,
        ...(unitRoom ?? roomOf(best) ? { roomId: (unitRoom ?? roomOf(best))!.id } : {}),
        supplyZoneRatio: definition.supplyZoneRatio ?? 0.5,
        properties: {
          definitionId: definition.id, ...(definition.defaultProperties ?? {}), airSystem: { unitId },
          ...(settings.defaultCollarEntry === 'top' ? { terminal: { ...spec, spigotEntry: 'top' } } : {}),
        },
      } as HvacElement);
    }
  }
  if (!add.length && !updates.length) return null;
  const settled = [...own.map((element, index) => row?.snapped[index] ?? centreOf(element)), ...add.map(centreOf)];
  return {
    unitId, service, neckMm, total: own.length + add.length, current: own.length, add, updates, air: judge(settled),
    ...(forAir?.oneRowAhead ? { oneRowAhead: true } : {}),
  };
}

/** A layout's places: the new terminals, and where each terminal already there moves (null: it stays). */
interface RowsPlacement { add: Point2D[]; snapped: Array<Point2D | null> }

/**
 * The depth of one row of terminals: where the service's terminals already
 * are (at least 2.5 m ahead; the median of theirs), else halfway across the
 * room ahead of the collar. Null when the room gives no row that far ahead.
 */
function singleRowAhead(collar: DuctAirPort, room: Room, existing: readonly Point2D[]): number | null {
  const aheadOf = (point: Point2D) => (point.x - collar.lip.x) * collar.normal.x + (point.y - collar.lip.y) * collar.normal.y;
  const reach = Math.max(...room.vertices.map(aheadOf)) - WALL_CLEARANCE_MM;
  const already = existing.map(aheadOf).filter((value) => value >= ROW_MIN_AHEAD_MM).sort((a, b) => a - b);
  const ahead = Math.min(already.length ? already[Math.floor(already.length / 2)]! : Math.max(ROW_MIN_AHEAD_MM, reach / 2), reach);
  return ahead < ROW_MIN_AHEAD_MM ? null : ahead;
}

/**
 * Rows of terminals parallel to the collar's face, each at its depth ahead
 * of the collar with its number of places: across the longest stretch of the
 * room there, cut into equal strips, a place at the middle of each (each
 * terminal serving an equal share of the room). A terminal near a row moves
 * onto the nearest free place of the row nearest it (where it fits); the new
 * ones (`count`) take the free places left, those farthest from the terminals
 * first, each moved along its row (up to a quarter of the spacing) where a
 * wall or equipment is too near its place. Null when a row finds no stretch.
 */
function rowsLayout(collar: DuctAirPort, room: Room, existing: readonly Point2D[], rows: ReadonlyArray<{ ahead: number; count: number }>,
  count: number, gap: number, fits: (point: Point2D) => boolean): RowsPlacement | null {
  const n = collar.normal;
  const t = { x: -n.y, y: n.x };
  const lip = collar.lip;
  const aheadOf = (point: Point2D) => (point.x - lip.x) * n.x + (point.y - lip.y) * n.y;
  const acrossOf = (point: Point2D) => (point.x - lip.x) * t.x + (point.y - lip.y) * t.y;
  const at = (ahead: number, across: number): Point2D => ({ x: lip.x + n.x * ahead + t.x * across, y: lip.y + n.y * ahead + t.y * across });
  const span = Math.max(...room.vertices.map((vertex) => Math.hypot(vertex.x - lip.x, vertex.y - lip.y))) + 1000;
  const lines: Array<{ ahead: number; spacing: number }> = [];
  const slots: Array<{ row: number; across: number }> = [];
  for (const row of rows) {
    let best: { from: number; to: number } | null = null;
    let run: { from: number; to: number } | null = null;
    for (let across = -span; across <= span; across += ROW_STEP_MM) {
      if (isPointInPolygon(at(row.ahead, across), room.vertices)) {
        run = run ? { from: run.from, to: across } : { from: across, to: across };
        if (!best || run.to - run.from > best.to - best.from) best = { ...run };
      } else run = null;
    }
    if (!best || best.to <= best.from || row.count < 1) return null;
    const totalNeeded = existing.length + count;
    const leftTo = Math.min(best.to, -TRUNK_STREET_HALF_MM);
    const rightFrom = Math.max(best.from, TRUNK_STREET_HALF_MM);
    const dualBankFits = totalNeeded >= 6 && row.count >= 2
      && leftTo - best.from >= Math.max(0, Math.ceil(row.count / 2) - 1) * gap
      && best.to - rightFrom >= Math.max(0, Math.floor(row.count / 2) - 1) * gap;
    if (dualBankFits) {
      const leftCount = Math.floor(row.count / 2) + (row.count % 2 === 1 ? (lines.length % 2 === 0 ? 1 : 0) : 0);
      const rightCount = row.count - leftCount;
      const bankStations = (from: number, to: number, nSlots: number): number[] => {
        if (nSlots <= 0) return [];
        if (nSlots === 1) return [(from + to) / 2];
        const step = (to - from) / nSlots;
        return step >= gap
          ? Array.from({ length: nSlots }, (_, idx) => from + (idx + 0.5) * step)
          : Array.from({ length: nSlots }, (_, idx) => from + (idx * (to - from)) / (nSlots - 1));
      };
      const stations = [...bankStations(best.from, leftTo, leftCount), ...bankStations(rightFrom, best.to, rightCount)];
      const approxSpacing = Math.max(gap, (best.to - best.from - TRUNK_STREET_HALF_MM * 2) / Math.max(1, row.count));
      for (const across of stations) slots.push({ row: lines.length, across });
      lines.push({ ahead: row.ahead, spacing: approxSpacing });
    } else {
      const spacing = (best.to - best.from) / row.count;
      for (let index = 0; index < row.count; index += 1) slots.push({ row: lines.length, across: best.from + (index + 0.5) * spacing });
      lines.push({ ahead: row.ahead, spacing });
    }
  }
  // The terminals near a row onto their nearest free places (where they fit there), nearest first.
  const taken = new Set<number>();
  const snapped: Array<Point2D | null> = existing.map(() => null);
  const near = existing.flatMap((point, index) => {
    const row = lines.reduce((winner, line, k) => (Math.abs(line.ahead - aheadOf(point)) < Math.abs(lines[winner]!.ahead - aheadOf(point)) ? k : winner), 0);
    if (Math.abs(aheadOf(point) - lines[row]!.ahead) > ROW_TOLERANCE_MM) return [];
    const slot = slots.reduce((winner, candidate, k) => (candidate.row === row
      && (winner < 0 || Math.abs(candidate.across - acrossOf(point)) < Math.abs(slots[winner]!.across - acrossOf(point))) ? k : winner), -1);
    return [{ index, slot, off: Math.abs(slots[slot]!.across - acrossOf(point)) }];
  }).sort((a, b) => a.off - b.off);
  for (const { index, slot, off } of near) {
    const { row, across } = slots[slot]!;
    if (taken.has(slot) || off >= lines[row]!.spacing / 2) continue;
    const point = at(lines[row]!.ahead, across);
    if (!fits(point)) continue;
    taken.add(slot);
    snapped[index] = point;
  }
  const settled = existing.map((point, index) => snapped[index] ?? point);
  const fromSettled = (slot: { row: number; across: number }) => nearest(at(lines[slot.row]!.ahead, slot.across), settled);
  const free = slots.filter((_, k) => !taken.has(k)).sort((a, b) => fromSettled(b) - fromSettled(a));
  const add: Point2D[] = [];
  for (const slot of free) {
    if (add.length >= count) break;
    const { ahead, spacing } = lines[slot.row]!;
    const shifts = [0];
    for (let shift = 150; shift <= spacing / 4; shift += 150) shifts.push(shift, -shift);
    for (const shift of shifts) {
      const point = at(ahead, slot.across + shift);
      const clear = (other: Point2D) => Math.hypot(point.x - other.x, point.y - other.y) >= gap;
      if (fits(point) && settled.every(clear) && add.every(clear)) { add.push(point); break; }
    }
  }
  return { add, snapped };
}

/**
 * Supply diffusers laid out for the air they throw: one to three rows
 * parallel to the collar's face (one row where the service's terminals are,
 * halfway, nearest the collar or farthest from it; several cutting the room
 * ahead of the collar, or the band rows may take, into equal strips), from
 * the fewest diffusers the necks allow up to four more. The layout whose
 * diffusers' T50/L lie within ASHRAE's range for the room's load, else
 * nearest it on average; then the fewest diffusers, the fewest rows, and the
 * T50/L nearest the best. Null when no layout places them all.
 */
function rowsForAir(collar: DuctAirPort, room: Room, existing: readonly Point2D[], minimum: number, gap: number,
  fits: (point: Point2D) => boolean, judge: (points: readonly Point2D[]) => AirDistribution | null, extra = EXTRA_FOR_AIR): (RowsPlacement & { total: number; oneRowAhead: boolean }) | null {
  const aheadOf = (point: Point2D) => (point.x - collar.lip.x) * collar.normal.x + (point.y - collar.lip.y) * collar.normal.y;
  const far = Math.max(...room.vertices.map(aheadOf));
  const reach = far - WALL_CLEARANCE_MM;
  if (reach < ROW_MIN_AHEAD_MM) return null;
  const clamp = (value: number) => Math.round(Math.min(Math.max(value, ROW_MIN_AHEAD_MM), reach));
  const one = singleRowAhead(collar, room, existing);
  const depthChoices = (rows: number): number[][] => {
    const choices = rows === 1
      ? [one ?? far / 2, far / 2, ROW_MIN_AHEAD_MM, reach].map((depth) => [clamp(depth)])
      : [Array.from({ length: rows }, (_, k) => clamp(((k + 0.5) * far) / rows)),
        Array.from({ length: rows }, (_, k) => clamp(ROW_MIN_AHEAD_MM + (k * (reach - ROW_MIN_AHEAD_MM)) / (rows - 1)))];
    // Rows too close to hold their terminals apart are not rows.
    const apart = choices.filter((depths) => depths.every((depth, k) => k === 0 || depth - depths[k - 1]! >= gap));
    return apart.filter((depths, index) => apart.findIndex((other) => other.every((depth, k) => Math.abs(depth - depths[k]!) < 100)) === index);
  };
  let best: { placement: RowsPlacement; total: number; key: number[] } | null = null;
  for (let total = minimum; total <= minimum + extra; total += 1) {
    for (let rows = 1; rows <= Math.min(ROWS_FOR_AIR, total); rows += 1) {
      for (const depths of depthChoices(rows)) {
        const plan = depths.map((ahead, k) => ({ ahead, count: Math.floor(total / rows) + (k < total % rows ? 1 : 0) }));
        const placement = rowsLayout(collar, room, existing, plan, total - existing.length, gap, fits);
        if (!placement || placement.add.length < total - existing.length) continue;
        const air = judge([...existing.map((point, index) => placement.snapped[index] ?? point), ...placement.add]);
        if (!air) continue;
        const middle = (air.ratio[0] + air.ratio[1]) / 2;
        const key = [Math.round((air.badness / air.total) * 20) / 20, total, rows, Math.abs(Math.log(middle / air.guide.bestRatio))];
        if (!best || firstSmaller(key, best.key)) best = { placement, total, key };
      }
    }
  }
  return best ? { ...best.placement, total: best.total, oneRowAhead: !depthChoices(2).length } : null;
}

/** Whether `a` comes first in order of its keys, the first that differ deciding. */
function firstSmaller(a: readonly number[], b: readonly number[]): boolean {
  const k = a.findIndex((value, index) => value !== b[index]);
  return k >= 0 && a[k]! < b[k]!;
}

function pick(source: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));
}

const nearest = (point: Point2D, centres: readonly Point2D[]) => centres.reduce((least, centre) => Math.min(least, Math.hypot(point.x - centre.x, point.y - centre.y)), Number.POSITIVE_INFINITY);

