/**
 * Put it right's diffuser moves: a duct unit left without a layout because its run says which terminals no duct
 * reaches (behind its collar, under its main, out of every runout's reach, or in a clash) gets those terminals moved
 * to nearby places a designer would take: in their room, clear of walls, the unit, other bodies and each other, ahead
 * of the collar, on the ceiling's 300 mm module, never leaving the room's air draughty. The places are tried in the
 * background worker first, the unit's ducts designed alone around the other units' proposed ducts: the smallest move
 * that lays it goes into the drawing (anything attached follows, as a hand move does).
 */
import type { HvacElement, Point2D } from '../../../../types';
import { condensateEditContext } from '../condensate/condensateEditController';
import { airDistribution, typicalThrowM } from '../duct/ductAirDistribution';
import type { AutoRouteDuctUnit, DuctUnitDiagnosis } from '../duct/ductAutoRoute';
import { basisAirflowM3h } from '../duct/ductSystemSizing';
import { readDuctTerminalSpec } from '../duct/ductTerminals';
import type { DuctService } from '../duct/ductTypes';
import { relayTerminals } from '../duct/ductUnitAdvice';
import {
  centreOf, roomAt, roomLoadWm2, terminalSpotRules, TERMINAL_GRID_STEP_MM,
} from '../duct/terminalPlacement';
import { hvacMoveCommand, planHvacMove } from '../move/hvacMoveModel';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { liveWorkspace, type DrawingWorkspace } from './drawingWorkspace';
import type { PutRightChange, PutRightPlace } from './putRightFixes';

/** How far a terminal may move (mm). */
export const TERMINAL_MOVE_LIMIT_MM = 1500;
/** Places tried for each terminal (the best first). */
const PLACES_PER_TERMINAL = 3;
/** A clash or check this near a terminal is the terminal's to move (mm). */
const NEAR_POINT_MM = 2500;
/** A place this far across the collar's axis is out of the straight run ahead of it, where a main leaves it (mm). */
const CLEAR_OF_MAIN_MM = 900;

/** One try: the unit's ducts designed alone in `scene` (its result, null: none came back, 'stop': cancelled). */
export type DuctTrial = (scene: HvacElement[], unitId: string, terminalIds: string[], words: string) => Promise<AutoRouteDuctUnit | null | 'stop'>;

/** Why a terminal is moved: what the run named, or (where it named none) that it breaks the placement rules itself. */
type CulpritWhy = DuctUnitDiagnosis['why'] | 'misplaced';

interface Culprit {
  element: HvacElement;
  service: DuctService;
  why: CulpritWhy;
}

const COMPASS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'] as const;
/** "600 mm east" (the plan's y grows down: south). */
function moveWords(from: Point2D, to: Point2D): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const angle = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
  return `${Math.round(Math.hypot(dx, dy) / 10) * 10} mm ${COMPASS[Math.round(angle / 45) % 8]}`;
}

const WHY_WORDS: Record<CulpritWhy, string> = {
  misplaced: 'it sat where a duct leaving the collar cannot reach it (closer than 1.5 m ahead of the collar, behind it, or crowding a wall or a body)',
  behind: 'it was behind its collar, where a duct leaving the collar cannot reach',
  stranded: 'no runout from a branch could reach it where it was',
  'under-main': 'it lay under its main, where no branch off the main reaches',
  clash: 'its duct ran into something there',
  overloaded: 'too much air for its neck',
};

/**
 * The sets of terminals to move for a kept unit, the likeliest first: those its run names (behind the collar, under
 * its main, out of every runout's reach; too much air for a neck aside: a move does not help that), with the terminal
 * nearest most of the points where its checks failed; then with the next such terminal instead.
 */
function culpritSets(unit: AutoRouteDuctUnit, scene: readonly HvacElement[]): Culprit[][] {
  const byId = new Map(scene.map((element) => [element.id, element]));
  const own = (unit.terminalIds ?? []).map((id) => byId.get(id)).filter((element): element is HvacElement => Boolean(element));
  const named = new Map<string, Culprit>();
  const votes = new Map<string, { culprit: Culprit; count: number; distance: number }>();
  for (const entry of unit.diagnosis ?? []) {
    if (entry.why === 'overloaded') continue;
    if (entry.terminalIds.length) {
      for (const id of entry.terminalIds) {
        const element = byId.get(id);
        const spec = element ? readDuctTerminalSpec(element) : null;
        if (element && spec && element.properties?.locked !== true && !named.has(id)) named.set(id, { element, service: spec.service, why: entry.why });
      }
      continue;
    }
    if (!entry.point) continue;
    const nearest = nearestTerminal(own, entry.point, entry.service);
    if (!nearest || nearest.element.properties?.locked === true) continue;
    const vote = votes.get(nearest.element.id) ?? { culprit: { element: nearest.element, service: entry.service, why: entry.why }, count: 0, distance: 0 };
    vote.count += 1;
    vote.distance += nearest.distance;
    votes.set(nearest.element.id, vote);
  }
  const ranked = [...votes.values()].filter((vote) => !named.has(vote.culprit.element.id))
    .sort((a, b) => b.count - a.count || a.distance / a.count - b.distance / b.count).map((vote) => vote.culprit);
  const sets: Culprit[][] = [];
  if (named.size || ranked.length) sets.push([...named.values(), ...ranked.slice(0, 1)]);
  if (ranked.length > 1) sets.push([...named.values(), ranked[1]!]);
  return sets;
}

/**
 * The terminals of a kept unit's failing services that break the placement rules where they are (closer than 1.5 m
 * ahead of the collar, behind it, crowding a wall, a body or each other): where its run names none, these are the ones
 * a designer would move first.
 */
function misplacedTerminals(unitResult: AutoRouteDuctUnit, scene: readonly HvacElement[], rooms: Parameters<typeof terminalSpotRules>[1], unit: HvacElement,
  own: readonly HvacElement[]): Culprit[] {
  const failing = new Set<DuctService>([
    ...(unitResult.diagnostics ?? []).filter((issue) => issue.code === 'DU_AUTO_NO_LAYOUT' && issue.service).map((issue) => issue.service!),
    ...(unitResult.diagnosis ?? []).map((entry) => entry.service),
  ]);
  const out: Culprit[] = [];
  for (const element of own) {
    const spec = readDuctTerminalSpec(element);
    if (!spec || element.properties?.locked === true || (failing.size && !failing.has(spec.service))) continue;
    const rules = terminalSpotRules(scene, rooms, unit, spec.service, Math.max(element.width, element.depth) / 2, new Set(own.map((terminal) => terminal.id)));
    const at = centreOf(element);
    const crowded = own.some((other) => other.id !== element.id && readDuctTerminalSpec(other)?.service === spec.service
      && Math.hypot(centreOf(other).x - at.x, centreOf(other).y - at.y) < rules.gapMm);
    if (!rules.ahead(at) || !rules.fits(at) || crowded) out.push({ element, service: spec.service, why: 'misplaced' });
  }
  return out;
}

function nearestTerminal(own: readonly HvacElement[], point: Point2D, service: DuctService): { element: HvacElement; distance: number } | null {
  let best: { element: HvacElement; distance: number } | null = null;
  for (const element of own) {
    if (readDuctTerminalSpec(element)?.service !== service) continue;
    const centre = centreOf(element);
    const distance = Math.hypot(centre.x - point.x, centre.y - point.y);
    if (distance <= NEAR_POINT_MM && (!best || distance < best.distance)) best = { element, distance };
  }
  return best;
}

/**
 * The places for a culprit, best first: out of the straight run ahead of the collar (where a main leaves it; further
 * across it than it was where it lay under its main), then clear of the other service, then the room's air the most
 * even, then the nearest. Every one in its room, clear of walls, bodies and the service's other terminals, ahead of
 * the collar.
 */
function placesFor(scene: readonly HvacElement[], rooms: Parameters<typeof terminalSpotRules>[1], unit: HvacElement,
  culprit: Culprit, own: readonly HvacElement[]): Point2D[] {
  const element = culprit.element;
  const from = centreOf(element);
  const halfFace = Math.max(element.width, element.depth) / 2;
  const rules = terminalSpotRules(scene, rooms, unit, culprit.service, halfFace, new Set(own.map((terminal) => terminal.id)));
  const room = rules.room ?? roomAt(rooms, from);
  if (!room) return [];
  const mates = own.filter((terminal) => terminal.id !== element.id && readDuctTerminalSpec(terminal)?.service === culprit.service).map(centreOf);
  // The room's air (supply diffusers with a typical throw): judged with the terminal at each place.
  const spec = readDuctTerminalSpec(element)!;
  const airflow = basisAirflowM3h(unit, { airflowM3h: null, fanSpeed: 'hi' }).airflowM3h ?? 0;
  const load = culprit.service === 'supply' && airflow > 0 ? roomLoadWm2(unit, airflow, room) : null;
  const judged = load !== null && typicalThrowM(spec.kind, spec.neckDiameterMm, airflow / (mates.length + 1)) !== null;
  const air = (point: Point2D) => (judged ? airDistribution([...mates, point], spec.kind, spec.neckDiameterMm, airflow, room.vertices, load!) : null);
  const now = air(from);
  const across = (point: Point2D) => Math.abs(rules.collarFrame(point)?.across ?? Infinity);
  const steps = Math.floor(TERMINAL_MOVE_LIMIT_MM / TERMINAL_GRID_STEP_MM);
  const places: Array<{ point: Point2D; asked: boolean; apart: boolean; badness: number; distance: number }> = [];
  for (let i = -steps; i <= steps; i += 1) {
    for (let j = -steps; j <= steps; j += 1) {
      if (!i && !j) continue;
      const point = { x: from.x + i * TERMINAL_GRID_STEP_MM, y: from.y + j * TERMINAL_GRID_STEP_MM };
      const distance = Math.hypot(point.x - from.x, point.y - from.y);
      if (distance > TERMINAL_MOVE_LIMIT_MM + 1) continue;
      if (!rules.fits(point, room) || !rules.ahead(point)) continue;
      if (mates.some((mate) => Math.hypot(point.x - mate.x, point.y - mate.y) < rules.gapMm)) continue;
      const judgedHere = air(point);
      // Never to draughts the room did not have.
      if (judgedHere && now && (judgedHere.verdict === 'draughts' || judgedHere.verdict === 'uneven') && now.verdict !== judgedHere.verdict && now.verdict === 'even') continue;
      // Out of the straight run ahead of the collar, where a main leaves it (and further across than one under its main lay).
      const asked = culprit.why === 'under-main' ? across(point) >= Math.max(CLEAR_OF_MAIN_MM, across(from) + TERMINAL_GRID_STEP_MM) : across(point) >= CLEAR_OF_MAIN_MM;
      places.push({ point, asked, apart: rules.clearOfOtherService(point), badness: judgedHere?.badness ?? 0, distance });
    }
  }
  places.sort((a, b) => Number(b.asked) - Number(a.asked) || Number(b.apart) - Number(a.apart)
    || Math.round(a.badness * 10) - Math.round(b.badness * 10) || a.distance - b.distance);
  return places.slice(0, PLACES_PER_TERMINAL).map((place) => place.point);
}

/** `scene` with each terminal centred on its place. */
function withPlaces(scene: readonly HvacElement[], places: ReadonlyMap<string, Point2D>): HvacElement[] {
  return scene.map((element) => {
    const to = places.get(element.id);
    return to ? { ...element, position: { x: to.x - element.width / 2, y: to.y - element.depth / 2 } } : element;
  });
}

/**
 * Moves the terminals of each unit `best` left without ducts that its run names, where a try lays the unit; returns
 * the changes made (committed without an undo step of their own), or 'stop' (cancelled).
 */
export async function moveTerminalsForDucts(best: UnifiedAutoRouteResult, tried: Set<string>, context: {
  say: (stage: string) => void; trial: DuctTrial; deadline: number;
  /** Where the moves go: the drawing (default), or a copy (a fix tried before it is offered). */
  workspace?: DrawingWorkspace;
}): Promise<PutRightChange[] | 'stop'> {
  const ws = context.workspace ?? liveWorkspace();
  const movePlaces = (places: ReadonlyMap<string, Point2D>) => movePlacesIn(ws, places);
  const changes: PutRightChange[] = [];
  const proposed = best.ducts?.elementsToAdd ?? [];
  for (const unitResult of best.ducts?.units ?? []) {
    if (unitResult.status === 'designed' || Date.now() > context.deadline) continue;
    const key = `move-terminals:${unitResult.unitId}`;
    if (tried.has(key)) continue;
    tried.add(key);
    const state = ws.state();
    const unit = state.hvacElements.find((element) => element.id === unitResult.unitId);
    if (!unit) continue;
    const own = state.hvacElements.filter((element) => (unitResult.terminalIds ?? []).includes(element.id));
    const label = unitResult.tag ?? unitResult.unitLabel;
    let laid: Map<string, Point2D> | null = null;
    let options: Array<{ culprit: Culprit; places: Point2D[] }> = [];
    let names = '';
    // What the run names first; then those breaking the placement rules where they are.
    const sets = culpritSets(unitResult, state.hvacElements);
    const misplaced = misplacedTerminals(unitResult, state.hvacElements, state.rooms, unit, own);
    if (misplaced.length && !sets.some((set) => set.length === misplaced.length && set.every((culprit) => misplaced.some((other) => other.element.id === culprit.element.id)))) sets.push(misplaced);
    for (const set of sets) {
      options = set.map((culprit) => ({ culprit, places: placesFor(state.hvacElements, state.rooms, unit, culprit, own) })).filter((entry) => entry.places.length);
      if (!options.length) continue;
      names = options.map((entry) => entry.culprit.element.label || 'a terminal').join(', ');
      // The k-th best place of each at once (they were in each other's way as often as not), the best first.
      const tries = Math.max(...options.map((entry) => entry.places.length));
      for (let k = 0; k < tries && !laid; k += 1) {
        if (Date.now() > context.deadline) break;
        const places = new Map(options.map((entry) => [entry.culprit.element.id, entry.places[Math.min(k, entry.places.length - 1)]!]));
        const scene = [...withPlaces(state.hvacElements, places), ...proposed];
        const result = await context.trial(scene, unit.id, own.map((terminal) => terminal.id),
          `trying place ${k + 1} of ${tries} for ${names} (${label})`);
        if (result === 'stop') return 'stop';
        if (result?.status === 'designed') laid = places;
      }
      if (laid) break;
    }
    if (laid) {
      context.say(`Moving ${names}`);
      const before = movePlaces(laid);
      for (const entry of options) {
        const was = before.get(entry.culprit.element.id);
        const to = laid.get(entry.culprit.element.id);
        if (!was || !to) continue;
        changes.push({
          key: `move:${was.id}`, kind: 'move-terminal', elementIds: [was.id], unitIds: [unit.id], tag: 'moved', before: [was],
          title: `Moved ${entry.culprit.element.label || 'a terminal'} ${moveWords(centreOf({ position: { x: was.x, y: was.y }, width: was.width, depth: was.depth }), to)} (${label})`,
          why: `${WHY_WORDS[entry.culprit.why][0]!.toUpperCase()}${WHY_WORDS[entry.culprit.why].slice(1)}; moved, ${label}'s ducts are laid.`,
        });
      }
      continue;
    }
    // No single move did: the failing service's terminals laid out again in rows ahead of the collar (one change).
    const airflow = basisAirflowM3h(unit, { airflowM3h: null, fanSpeed: 'hi' }).airflowM3h ?? 0;
    const services = [...new Set((unitResult.diagnosis ?? []).map((entry) => entry.service))];
    const candidatesToTry = services.length ? services : (['supply', 'return'] as const);
    let relaidSolved = false;
    for (const service of candidatesToTry) {
      if (Date.now() > context.deadline) break;
      const relaid = relayTerminals(state.hvacElements, state.rooms, unit.id, own.map((terminal) => terminal.id), service, airflow);
      if (!relaid || [...relaid].some(([id]) => state.hvacElements.find((element) => element.id === id)?.properties?.locked === true)) continue;
      const kind = service === 'supply' ? 'diffusers' : 'return grilles';
      const result = await context.trial([...withPlaces(state.hvacElements, relaid), ...proposed], unit.id, own.map((terminal) => terminal.id),
        `laying ${label}'s ${relaid.size} ${kind} out again in rows`);
      if (result === 'stop') return 'stop';
      if (result?.status !== 'designed') continue;
      context.say(`Laying ${label}'s ${kind} out again`);
      const before = movePlaces(relaid);
      changes.push({
        key: `relay:${unit.id}:${service}`, kind: 'relay-terminals', elementIds: [...relaid.keys()], unitIds: [unit.id], tag: 'moved',
        before: [...before.values()],
        title: `Laid ${label}'s ${relaid.size} ${kind} out again in rows ahead of its collar`,
        why: `No single move of a terminal let a duct reach them all; in rows, ${label}'s ducts are laid.`,
      });
      relaidSolved = true;
      break;
    }
    // When both supply and return had scattered terminals, try laying both services out in rows together.
    if (!relaidSolved && Date.now() <= context.deadline) {
      const supplyRelay = relayTerminals(state.hvacElements, state.rooms, unit.id, own.map((terminal) => terminal.id), 'supply', airflow);
      if (supplyRelay && ![...supplyRelay].some(([id]) => state.hvacElements.find((element) => element.id === id)?.properties?.locked === true)) {
        const afterSupply = withPlaces(state.hvacElements, supplyRelay);
        const returnRelay = relayTerminals(afterSupply, state.rooms, unit.id, own.map((terminal) => terminal.id), 'return', airflow);
        if (returnRelay && ![...returnRelay].some(([id]) => state.hvacElements.find((element) => element.id === id)?.properties?.locked === true)) {
          const combined = new Map<string, Point2D>([...supplyRelay, ...returnRelay]);
          const result = await context.trial([...withPlaces(state.hvacElements, combined), ...proposed], unit.id, own.map((terminal) => terminal.id),
            `laying ${label}'s diffusers and return grilles out again in rows`);
          if (result === 'stop') return 'stop';
          if (result?.status === 'designed') {
            context.say(`Laying ${label}'s diffusers and return grilles out again`);
            const before = movePlaces(combined);
            changes.push({
              key: `relay:${unit.id}:both`, kind: 'relay-terminals', elementIds: [...combined.keys()], unitIds: [unit.id], tag: 'moved',
              before: [...before.values()],
              title: `Laid ${label}'s ${supplyRelay.size} diffusers and ${returnRelay.size} return grilles out again in rows ahead of its collars`,
              why: `Both supply and return had terminals no duct could reach together; in rows, ${label}'s ducts are laid.`,
            });
          }
        }
      }
    }
  }
  return changes;
}

/**
 * Each terminal to its place through the move model, as a hand move (what is attached follows), committed without an
 * undo step of its own; returns where each stood before.
 */
function movePlacesIn(ws: DrawingWorkspace, places: ReadonlyMap<string, Point2D>): Map<string, PutRightPlace> {
  const before = new Map<string, PutRightPlace>();
  for (const [id, to] of places) {
    const latest = ws.state();
    const element = latest.hvacElements.find((candidate) => candidate.id === id);
    if (!element) continue;
    const from = centreOf(element);
    before.set(id, { id, x: element.position.x, y: element.position.y, width: element.width, depth: element.depth, rotation: element.rotation ?? 0 });
    if (Math.hypot(to.x - from.x, to.y - from.y) < 1) continue;
    const plan = planHvacMove(latest.hvacElements, { ids: [id], delta: { x: to.x - from.x, y: to.y - from.y, z: 0 } },
      { ductSettings: latest.ductSettings, condensate: condensateEditContext(latest), ceilingVoid: null });
    ws.commitHvac('Move a terminal', hvacMoveCommand(plan));
  }
  return before;
}
