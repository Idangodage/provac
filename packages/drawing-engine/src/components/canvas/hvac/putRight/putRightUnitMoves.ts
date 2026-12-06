/**
 * Put it right's unit moves: an indoor unit whose own place is why its services are not laid (its ducts no layout
 * clears, its pipes or drain no route reaches) is moved and turned within its room, as a designer would: its body
 * clear of the walls by its service space and of the bodies round it, its collars' straight inside the room. The
 * places are judged first (for ducts: its terminals ahead of their collars and away from its body; for pipes and
 * drains: room round its body), then the best few tried in the background worker (its ducts alone; for pipes and
 * drains the whole drawing): the first that lays it goes into the drawing. Never a unit locked, a rooftop unit, or one
 * with ducts, pipes or drains of its own (they would be left behind).
 */
import type { HvacElement } from '../../../../types';
import { isCondensateGully } from '../condensate/condensateTypes';
import { isPackagedUnit } from '../duct/airSystemUnits';
import { resolveUnitAirPorts } from '../duct/ductAirPorts';
import { ductWallsFromWalls } from '../duct/ductBuilding';
import { boxOf, footprintOf } from '../duct/ductCollarReroute';
import { readDuctTerminalSpec } from '../duct/ductTerminals';
import { centreOf, roomAt, TERMINAL_AHEAD_OF_COLLAR_MM, TERMINAL_UNIT_CLEARANCE_MM } from '../duct/terminalPlacement';
import { unitBandObstacles, unitPoseClearance, unitPoseFits } from '../move/unitPlacement';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';
import { ORIENTATION_SET_BY, unitRuns } from '../unitOrientation';

import { liveWorkspace, type DrawingWorkspace } from './drawingWorkspace';
import type { PutRightChange } from './putRightFixes';
import type { DuctTrial } from './putRightMoves';
import { putRightProblems, putRightScore, scoreImproves, type PutRightProblem } from './putRightProblems';
import { replaceableServiceRunIds, staleReplaceableIdsForMovedUnits } from './putRightRoomLayout';

/** How far a unit may move (mm), and the step of its places. */
export const UNIT_MOVE_LIMIT_MM = 3000;
const UNIT_STEP_MM = 300;
/** Tries: its ducts alone (quick), the whole drawing (a whole run). */
const DUCT_TRIES = 4;
const WHOLE_TRIES = 2;
/** A turn weighs as much as a move this long, in choosing the nearest place (mm). */
const TURN_WEIGHT_MM = { 90: 600, 180: 450, 270: 600 } as const;
/** Room round its body worth having, in steps (mm), for pipes and a drain to reach it. */
const ROOM_STEP_MM = 300;
const ROOM_CAP_MM = 1200;

/** One try of the whole drawing as it would be (its result, null: none came back, 'stop': cancelled). */
export type WholeTrial = (scene: HvacElement[], words: string) => Promise<UnifiedAutoRouteResult | null | 'stop'>;

const COMPASS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'] as const;
const direction = (dx: number, dy: number) => COMPASS[Math.round((((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360) / 45) % 8];

/** The unit at a place: moved by (dx, dy) and turned `turn` degrees on its centre, marked as Auto route's turn. */
function posed(unit: HvacElement, dx: number, dy: number, turn: number): HvacElement {
  return {
    ...unit, position: { x: unit.position.x + dx, y: unit.position.y + dy },
    rotation: (((unit.rotation ?? 0) + turn) % 360 + 360) % 360,
    properties: turn ? { ...unit.properties, [ORIENTATION_SET_BY]: 'auto-route' } : unit.properties,
  };
}

/** Its terminals a duct cannot reach from it at this place: behind their collar or under 1.5 m ahead, or crowding its body. */
function misplaced(pose: HvacElement, terminals: readonly HvacElement[]): number {
  const ports = resolveUnitAirPorts(pose).filter((port) => !port.vertical);
  const body = boxOf(footprintOf(pose));
  return terminals.filter((terminal) => {
    const spec = readDuctTerminalSpec(terminal);
    const port = spec ? ports.find((candidate) => candidate.kind === spec.service) : undefined;
    if (!port) return false;
    const at = centreOf(terminal);
    const ahead = (at.x - port.lip.x) * port.normal.x + (at.y - port.lip.y) * port.normal.y;
    const dx = Math.max(body.minX - at.x, 0, at.x - body.maxX);
    const dy = Math.max(body.minY - at.y, 0, at.y - body.maxY);
    return ahead < TERMINAL_AHEAD_OF_COLLAR_MM || Math.hypot(dx, dy) < TERMINAL_UNIT_CLEARANCE_MM;
  }).length;
}

const WHY: Record<PutRightProblem['kind'], string> = {
  ducts: 'no duct layout cleared it where it stood',
  refrigerant: 'no refrigerant route reached it where it stood',
  drain: 'no drain could be laid from it where it stood',
  terminals: '', occupied: '', blocked: '', fit: '',
};

/**
 * Moves (and turns) each unit `best` left without a service where its own place is the cause, where a try lays it;
 * returns the changes made (committed without an undo step of their own), or 'stop' (cancelled).
 */
export async function moveUnitsForServices(best: UnifiedAutoRouteResult, tried: Set<string>, context: {
  say: (stage: string) => void; ductTrial: DuctTrial; wholeTrial: WholeTrial; deadline: number;
  /** Where the moves go: the drawing (default), or a copy (a fix tried before it is offered). */
  workspace?: DrawingWorkspace;
}): Promise<PutRightChange[] | 'stop'> {
  const ws = context.workspace ?? liveWorkspace();
  const changes: PutRightChange[] = [];
  const problems = putRightProblems(best);
  const scene = ws.state().hvacElements;
  // (Refrigerant with no outdoor unit, a drain with no drain point: no place of the unit's gives them.)
  const noOutdoor = !scene.some((element) => element.type === 'outdoor-unit');
  const noDrainPoint = !scene.some(isCondensateGully);
  const byUnit = new Map<string, PutRightProblem[]>();
  for (const problem of problems) {
    if (problem.kind !== 'ducts' && problem.kind !== 'refrigerant' && problem.kind !== 'drain') continue;
    if ((problem.kind === 'refrigerant' && noOutdoor) || (problem.kind === 'drain' && noDrainPoint)) continue;
    byUnit.set(problem.unitId, [...(byUnit.get(problem.unitId) ?? []), problem]);
  }
  const proposed = best.ducts?.elementsToAdd ?? [];
  for (const [unitId, own] of byUnit) {
    if (Date.now() > context.deadline) break;
    const key = `move-unit:${unitId}`;
    if (tried.has(key)) continue;
    tried.add(key);
    const state = ws.state();
    const unit = state.hvacElements.find((element) => element.id === unitId);
    const replaceable = replaceableServiceRunIds(state, best.services);
    if (!unit || unit.properties?.locked === true || isPackagedUnit(unit) || unitRuns(state.hvacElements, unit.id).some((run) => !replaceable.has(run.id))) continue;
    const room = roomAt(state.rooms, centreOf(unit));
    if (!room) continue;
    const staleIds = staleReplaceableIdsForMovedUnits(state.hvacElements, new Set([unit.id]), replaceable);
    const staleSet = new Set(staleIds);
    const baseElements = staleSet.size ? state.hvacElements.filter((element) => !staleSet.has(element.id)) : state.hvacElements;
    const ductUnit = best.ducts?.units.find((entry) => entry.unitId === unitId);
    const terminalIds = ductUnit?.terminalIds ?? [];
    const terminals = baseElements.filter((element) => terminalIds.includes(element.id));
    const ductsFail = own.some((problem) => problem.kind === 'ducts');
    const obstacles = unitBandObstacles(baseElements, unit, ductWallsFromWalls(state.walls));
    // The collars that carry ducts: those of the services its terminals are (a cassette: none).
    const ducted = new Set(terminals.map((terminal) => readDuctTerminalSpec(terminal)?.service).filter((service): service is 'supply' | 'return' => Boolean(service)));
    // Every place within reach, every quarter turn: those a unit may take, judged.
    const steps = Math.floor(UNIT_MOVE_LIMIT_MM / UNIT_STEP_MM);
    const places: Array<{ dx: number; dy: number; turn: 0 | 90 | 180 | 270; pose: HvacElement; misplaced: number; room: number; cost: number }> = [];
    const nowMisplaced = misplaced(unit, terminals);
    for (let i = -steps; i <= steps; i += 1) {
      for (let j = -steps; j <= steps; j += 1) {
        const distance = Math.hypot(i, j) * UNIT_STEP_MM;
        if (distance > UNIT_MOVE_LIMIT_MM + 1) continue;
        for (const turn of [0, 90, 180, 270] as const) {
          if (!i && !j && !turn) continue;
          const pose = posed(unit, i * UNIT_STEP_MM, j * UNIT_STEP_MM, turn);
          if (!unitPoseFits(pose, room, obstacles, ducted)) continue;
          const wrong = misplaced(pose, terminals);
          // (Its ducts failing: a place leaving more of its terminals out of reach is no place.)
          if (ductsFail && wrong > nowMisplaced) continue;
          places.push({
            dx: i * UNIT_STEP_MM, dy: j * UNIT_STEP_MM, turn, pose, misplaced: wrong,
            room: Math.floor(unitPoseClearance(pose, obstacles, ROOM_CAP_MM) / ROOM_STEP_MM),
            cost: distance + (turn ? TURN_WEIGHT_MM[turn] : 0),
          });
        }
      }
    }
    if (!places.length) continue;
    places.sort(ductsFail
      ? (a, b) => a.misplaced - b.misplaced || b.room - a.room || a.cost - b.cost
      : (a, b) => b.room - a.room || a.cost - b.cost);
    const label = ductUnit?.tag || unit.label || unit.modelLabel || 'the unit';
    let chosen: (typeof places)[number] | null = null;
    const tries = places.slice(0, ductsFail ? DUCT_TRIES : WHOLE_TRIES);
    for (const [index, place] of tries.entries()) {
      if (Date.now() > context.deadline) break;
      const scene = baseElements.map((element) => (element.id === unit.id ? place.pose : element));
      const words = `trying place ${index + 1} of ${tries.length} for ${label}`;
      if (ductsFail) {
        const result = await context.ductTrial([...scene, ...proposed], unit.id, terminalIds, words);
        if (result === 'stop') return 'stop';
        if (result?.status === 'designed') { chosen = place; break; }
      } else {
        const result = await context.wholeTrial(scene, words);
        if (result === 'stop') return 'stop';
        const left = result ? putRightProblems(result).filter((problem) => 'unitId' in problem && problem.unitId === unit.id) : null;
        if (result && left && !left.length && scoreImproves(putRightScore(result), putRightScore(best))) { chosen = place; break; }
      }
    }
    if (!chosen) continue;
    context.say(`Moving ${label}`);
    ws.commitHvac('Move a unit', {
      updates: [{ id: unit.id, updates: { position: chosen.pose.position, rotation: chosen.pose.rotation, properties: chosen.pose.properties } }],
      ...(staleIds.length ? { removeIds: staleIds } : {}),
    });
    const moved = Math.round(Math.hypot(chosen.dx, chosen.dy) / 10) * 10;
    const what = [moved ? `${moved} mm ${direction(chosen.dx, chosen.dy)}` : null, chosen.turn ? `turned ${chosen.turn}°` : null].filter(Boolean).join(' and ');
    changes.push({
      key: `move-unit:${unit.id}:${chosen.dx},${chosen.dy},${chosen.turn}`, kind: 'move-unit', elementIds: [unit.id], unitIds: [unit.id],
      tag: chosen.turn && !moved ? `turned ${chosen.turn}°` : 'moved',
      before: [{ id: unit.id, x: unit.position.x, y: unit.position.y, width: unit.width, depth: unit.depth, rotation: unit.rotation ?? 0 }],
      title: `Moved ${label} ${what}`,
      why: `${own.map((problem) => WHY[problem.kind]).filter(Boolean).join('; ').replace(/^./, (first) => first.toUpperCase())}; there, it is laid.`,
    });
  }
  return changes;
}

