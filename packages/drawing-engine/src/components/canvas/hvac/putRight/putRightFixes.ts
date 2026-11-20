/**
 * Put it right's fixes: what the Auto route panel offers one click at a time, applied together to the drawing (each
 * committed without an undo step of its own: the round's caller makes the one step, or takes the round back).
 *
 * In order, as each needs the one before: the slab or roof raised where the void is too shallow (with the terminals
 * that are then seated flush in the ceiling), units and terminals seated, far terminals given to nearer units, units
 * turned to face their terminals, the terminals each service needs added, the return through the ceiling where no
 * ducted return is laid, and a pump on a unit whose drain is short of fall. A fix is tried once (`tried`): a round
 * that does not help is not made again.
 */
import { raiseSoffitCommand, soffitWithSeatedTerminals } from '../../../../building/buildingCommands';
import { resolveBuilding } from '../../../../building/buildingModel';
import { unitFits } from '../../../../building/unitFit';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import { generateId } from '../../../../utils/geometry';
import { condensateEditContext } from '../condensate/condensateEditController';
import { farAssignments } from '../duct/airSystemAssignment';
import { assignmentWallsOf, planReassignToNearestUnits } from '../duct/airSystemController';
import { ceilingReturnChange } from '../duct/ceilingReturn';
import type { AutoRouteDuctAdvice, AutoRouteDuctUnit } from '../duct/ductAutoRoute';
import { isDuctTerminalElement } from '../duct/ductTerminals';
import { proposeTerminals } from '../duct/ductUnitAdvice';
import { seatUnitsCommand } from '../move/seatUnits';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';
import { planDuctedUnitTurns, unitTurnUpdates } from '../unitOrientation';

import { putRightProblems } from './putRightProblems';

export type PutRightChangeKind = 'raise' | 'seat' | 'reassign' | 'turn' | 'add-terminals' | 'ceiling-return' | 'pump' | 'move-terminal' | 'relay-terminals' | 'move-unit';

/** Where an element stood before a change (the plan draws it there, faint, with the way it went). */
export interface PutRightPlace {
  id: string;
  x: number;
  y: number;
  width: number;
  depth: number;
  rotation: number;
}

/** One change Put it right made, as the review lists it and the plan marks it. */
export interface PutRightChange {
  /** What it is, so the same fix is never tried twice ("turn:<unit>", "raise:<part>:<level>"). */
  key: string;
  kind: PutRightChangeKind;
  /** In words: "Turned DU-1 180°". */
  title: string;
  /** Why: what Auto route said. */
  why: string;
  /** The elements it changed (the review lights them up, the plan marks them). */
  elementIds: string[];
  /** Where the turned or moved elements stood before. */
  before?: PutRightPlace[];
  /** The new elements among `elementIds` (terminals added). */
  addedIds?: string[];
  /** Its tag on the plan ("turned 180°", "pump fitted"). */
  tag?: string;
  /** The units it is for (a round that lays no more keeps the changes of the units it put right). */
  unitIds: string[];
}

const centreOf = (element: Pick<HvacElement, 'position' | 'width' | 'depth'>) => ({ x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 });
const placeOf = (element: HvacElement): PutRightPlace => ({
  id: element.id, x: element.position.x, y: element.position.y, width: element.width, depth: element.depth, rotation: element.rotation ?? 0,
});
const labelOf = (unit: Pick<AutoRouteDuctUnit, 'tag' | 'unitLabel'>) => unit.tag ?? unit.unitLabel;
const isLocked = (element: HvacElement | undefined) => element?.properties?.locked === true;

/** The part a unit stands on (a packaged unit on a roof slab), as its placement recorded it. */
function standsOnPartId(element: HvacElement | undefined): string | undefined {
  const id = element?.properties?.packagedRoofPartId;
  return typeof id === 'string' ? id : undefined;
}

/** The unit a terminal belongs to (its air system), else the element itself (a unit). */
function unitOf(element: HvacElement | undefined): string | null {
  if (!element) return null;
  const unitId = (element.properties?.airSystem as { unitId?: unknown } | null | undefined)?.unitId;
  return typeof unitId === 'string' ? unitId : isDuctTerminalElement(element) ? null : element.id;
}

/**
 * Applies every fix `result` calls for that has not been tried, in order; returns what it changed. Only the units
 * something is wrong with are changed (a unit laid stays as it is, its advice for another day); a slab raised, units
 * and terminals seated and far terminals reassigned serve the drawing as a whole. `only`: exactly these changes again
 * (their keys, as a round made them), the round taken back without the rest.
 */
export function applyPutRightFixes(result: UnifiedAutoRouteResult, tried: Set<string>, say: (stage: string) => void,
  options: { only?: ReadonlySet<string> } = {}): PutRightChange[] {
  const { only } = options;
  const changes: PutRightChange[] = [];
  const units = result.ducts?.units ?? [];
  const focus = new Set(putRightProblems(result).flatMap((problem) => ('unitId' in problem ? [problem.unitId] : [])));
  /** Whether to make the change `key` (and, if so, it is not made again). */
  const take = (key: string) => {
    const go = only ? only.has(key) : !tried.has(key);
    if (go) tried.add(key);
    return go;
  };
  const takesKind = (prefix: string) => !only || [...only].some((key) => key.startsWith(prefix));
  const adviceOf = <K extends AutoRouteDuctAdvice['kind']>(kind: K) => units.flatMap((unit) => (unit.advice ?? [])
    .filter((advice): advice is Extract<AutoRouteDuctAdvice, { kind: K }> => advice.kind === kind).map((advice) => ({ unit, advice })));

  // 1. The void too shallow: the slab or roof over it raised to the level its deepest main needs, and as much again
  // as its terminals rise when they are seated flush in the ceiling (which the void then takes).
  for (const { unit, advice } of adviceOf('raise-soffit').sort((a, b) => b.advice.neededSoffitMm - a.advice.neededSoffitMm)) {
    const state = useSmartDrawingStore.getState();
    const element = state.hvacElements.find((candidate) => candidate.id === unit.unitId);
    const standsOn = standsOnPartId(element);
    const ids = new Set(unit.terminalIds ?? []);
    const terminals = state.hvacElements.filter((candidate) => ids.has(candidate.id));
    const target = state.buildingSettings.routeInsideVoid
      ? soffitWithSeatedTerminals(advice.soffitMm, advice.neededSoffitMm, state.buildingParts, state.walls, state.rooms, terminals, standsOn)
      : { soffitMm: advice.neededSoffitMm, riseMm: 0 };
    const made = raiseSoffitCommand(advice.soffitMm, target.soffitMm, state.buildingParts, state.walls, state.rooms, state.hvacElements, standsOn);
    if (!made) continue;
    const key = `raise:${made.part.id}:${made.topMm}`;
    if (!take(key)) continue;
    const name = made.part.kind === 'roof' ? 'roof' : made.part.role === 'roof' ? 'roof slab' : 'slab';
    say(`Raising the ${name} to ${made.topMm} mm`);
    state.commitBuildingCommand(made.part.kind === 'slab' ? 'Raise the slab' : 'Raise the roof', made.command, { skipHistory: true });
    changes.push({
      key, kind: 'raise', elementIds: [unit.unitId], unitIds: [unit.unitId], tag: `${name} → ${made.topMm} mm`,
      title: `Raised the ${name} to ${made.topMm} mm: its underside from ${advice.soffitMm} to ${target.soffitMm} mm`,
      why: target.riseMm > 0
        ? `${advice.message} ${target.riseMm} mm of it for the terminals, seated flush in the ceiling once the void takes them.`
        : advice.message,
    });
  }

  // 2. Units and terminals off their place (hanging under the ceiling, or a unit not where its ceiling holds it): seated.
  {
    const state = useSmartDrawingStore.getState();
    if (state.buildingParts.length && state.buildingSettings.routeInsideVoid && takesKind('seat:')) {
      const byId = new Map(state.hvacElements.map((element) => [element.id, element]));
      const fits = unitFits(state.hvacElements, resolveBuilding(state.buildingParts, state.walls, state.rooms))
        .filter((fit) => fit.status === 'off' && fit.seatElevationMm !== null && !isLocked(byId.get(fit.unitId))
          && (only || !tried.has(`seat:${fit.unitId}:${fit.seatElevationMm}`)));
      if (fits.length) {
        say(`Seating ${fits.length} unit${fits.length === 1 ? '' : 's'} and terminal${fits.length === 1 ? '' : 's'} in the ceiling`);
        for (const fit of fits) tried.add(`seat:${fit.unitId}:${fit.seatElevationMm}`);
        const seated = seatUnitsCommand(state.hvacElements, fits, { ductSettings: state.ductSettings, condensate: condensateEditContext(), ceilingVoid: null });
        if (seated.command && seated.seatedIds.length) {
          state.commitHvacElementCommand('Seat units in the ceiling', seated.command, { skipHistory: true });
          const levels = [...new Set(fits.filter((fit) => seated.seatedIds.includes(fit.unitId)).map((fit) => fit.seatElevationMm!))];
          const terminalCount = seated.seatedIds.filter((id) => { const element = byId.get(id); return element && isDuctTerminalElement(element); }).length;
          const unitCount = seated.seatedIds.length - terminalCount;
          const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
          const what = [unitCount ? counted(unitCount, 'unit') : null, terminalCount ? counted(terminalCount, 'terminal') : null].filter(Boolean).join(' and ');
          changes.push({
            key: `seat:${seated.seatedIds.join(',')}`, kind: 'seat', elementIds: seated.seatedIds, tag: 'seated',
            unitIds: [...new Set(seated.seatedIds.map((id) => unitOf(byId.get(id))).filter((id): id is string => id !== null))],
            title: `Seated ${what} flush in the ceiling${levels.length === 1 ? ` (at ${levels[0]} mm)` : ''}`,
            why: `${seated.seatedIds.length === 1 ? 'It hung' : 'They hung'} off ${seated.seatedIds.length === 1 ? 'its' : 'their'} place in the ceiling: the void is worked out from where ${seated.seatedIds.length === 1 ? 'it sits' : 'they sit'}.`,
          });
        }
      }
    }
  }

  // 3. Terminals served by a far unit when another in their room is much nearer: given to the nearer unit.
  if (takesKind('reassign:')) {
    const state = useSmartDrawingStore.getState();
    const routed = new Set(units.flatMap((unit) => unit.terminalIds ?? []));
    const far = farAssignments(state.hvacElements, state.rooms, assignmentWallsOf(state.walls), state.ductSettings)
      .filter((entry) => !entry.ducted && routed.has(entry.terminalId) && (only || !tried.has(`reassign:${entry.terminalId}`)));
    if (far.length) {
      for (const entry of far) tried.add(`reassign:${entry.terminalId}`);
      const planned = planReassignToNearestUnits(far.map((entry) => entry.terminalId));
      if (planned.updates) {
        const byId = new Map(state.hvacElements.map((element) => [element.id, element]));
        say('Giving far terminals to nearer units');
        state.commitHvacElementCommand(planned.action, { updates: planned.updates }, { skipHistory: true });
        changes.push({
          key: `reassign:${planned.moved.map((entry) => entry.terminalId).join(',')}`, kind: 'reassign', tag: 'reassigned',
          elementIds: planned.moved.map((entry) => entry.terminalId),
          unitIds: [...new Set(planned.moved.flatMap((entry) => [entry.unitId, unitOf(byId.get(entry.terminalId))]).filter((id): id is string => Boolean(id)))],
          title: planned.message.replace(/^Air systems: /, 'Gave terminals to nearer units: '),
          why: 'They were served by a unit far across the room: their ducts would cross it and box in the nearer units\' ducts.',
        });
      }
    }
  }

  // 4. Units whose terminals are behind their collars: turned to face them (a unit turned by hand too: the user asked;
  // never one locked or with ducts, pipes or drains of its own).
  {
    const state = useSmartDrawingStore.getState();
    const wanted = units.filter((unit) => unit.status === 'kept' && unit.advice?.some((advice) => advice.kind === 'turn-unit') && take(`turn:${unit.unitId}`));
    if (wanted.length) {
      const planned = planDuctedUnitTurns(state.hvacElements, wanted, { walls: state.walls, replaceable: new Set(), turnHandTurned: true });
      if (planned.turns.length) {
        const before = new Map(state.hvacElements.map((element) => [element.id, element]));
        say(planned.turns.length === 1 ? `Turning ${planned.turns[0]!.label} ${planned.turns[0]!.angleDeg}°` : `Turning ${planned.turns.length} units`);
        state.commitHvacElementCommand('Turn units to face their terminals', { updates: unitTurnUpdates(state.hvacElements, planned.turns) }, { skipHistory: true });
        for (const turn of planned.turns) {
          const unit = wanted.find((candidate) => candidate.unitId === turn.unitId)!;
          const advice = unit.advice!.find((entry) => entry.kind === 'turn-unit')!;
          changes.push({
            key: `turn:${turn.unitId}`, kind: 'turn', elementIds: [turn.unitId], unitIds: [turn.unitId], before: [placeOf(before.get(turn.unitId)!)], tag: `turned ${turn.angleDeg}°`,
            title: `Turned ${labelOf(unit)} ${turn.angleDeg}° (to ${Math.round(turn.toDeg)}°)`,
            why: advice.message,
          });
        }
      }
    }
  }

  // 5. The terminals each service of a unit left undone needs for its airflow (each neck within its velocity limit),
  // laid out as the panel proposes them: in rows ahead of the collar (a unit turned above, as turned), clear of walls
  // and bodies.
  for (const { unit, advice } of adviceOf('add-terminals')) {
    if (!focus.has(unit.unitId)) continue;
    const key = `terminals:${unit.unitId}:${advice.service}`;
    if (!take(key)) continue;
    const state = useSmartDrawingStore.getState();
    const element = state.hvacElements.find((candidate) => candidate.id === unit.unitId);
    if (!element || isLocked(element)) continue;
    const proposal = proposeTerminals(state.hvacElements, state.rooms, unit.unitId, unit.terminalIds ?? [], advice.service, advice.airflowM3h, state.ductSettings, generateId);
    if (!proposal || (!proposal.add.length && !proposal.updates.length)) continue;
    const kind = advice.service === 'supply' ? 'diffuser' : 'return grille';
    say(proposal.add.length ? `Adding ${proposal.add.length} ${kind}${proposal.add.length === 1 ? '' : 's'} for ${labelOf(unit)}` : `Re-necking ${labelOf(unit)}'s ${kind}s`);
    const byId = new Map(state.hvacElements.map((candidate) => [candidate.id, candidate]));
    const moved = proposal.updates.filter((updated) => {
      const was = byId.get(updated.id);
      return was && Math.hypot(centreOf(was).x - centreOf(updated).x, centreOf(was).y - centreOf(updated).y) > 1;
    });
    state.commitHvacElementCommand('Add air terminals', {
      add: proposal.add,
      updates: proposal.updates.map((updated) => ({ id: updated.id, updates: {
        modelLabel: updated.modelLabel, subtype: updated.subtype, position: updated.position,
        width: updated.width, depth: updated.depth, height: updated.height, properties: updated.properties,
      } })),
    }, { skipHistory: true });
    const added = proposal.add.map((terminal) => terminal.id);
    changes.push({
      key, kind: 'add-terminals', elementIds: [...added, ...proposal.updates.map((updated) => updated.id)], unitIds: [unit.unitId], addedIds: added,
      ...(moved.length ? { before: moved.map((updated) => placeOf(byId.get(updated.id)!)) } : {}),
      title: proposal.add.length
        ? `Added ${proposal.add.length} ${kind}${proposal.add.length === 1 ? '' : 's'} for ${labelOf(unit)}: ${proposal.total} × Ø${proposal.neckMm} in all`
        : `Made ${labelOf(unit)}'s ${kind}s Ø${proposal.neckMm}`,
      why: advice.message,
    });
  }

  // 6. A return no ducted layout reaches while the supply is laid: its air back through the ceiling void.
  for (const { unit, advice } of adviceOf('ceiling-return')) {
    if (!focus.has(unit.unitId)) continue;
    const key = `ceiling:${unit.unitId}`;
    if (!take(key)) continue;
    const state = useSmartDrawingStore.getState();
    if (isLocked(state.hvacElements.find((candidate) => candidate.id === unit.unitId))) continue;
    const change = ceilingReturnChange(state.hvacElements, state.rooms, unit.unitId, true);
    if (change.refused || !change.updates.length) continue;
    say(`Returning ${labelOf(unit)}'s air through the ceiling`);
    state.commitHvacElementCommand('Return through the ceiling', {
      updates: change.updates.map((updated) => ({ id: updated.id, updates: { properties: updated.properties, height: updated.height } })),
    }, { skipHistory: true });
    changes.push({ key, kind: 'ceiling-return', elementIds: [unit.unitId], unitIds: [unit.unitId], tag: 'return via ceiling',
      title: `${labelOf(unit)}'s return air through the ceiling void (its grilles open to it)`, why: advice.message });
  }

  // 7. A drain short of fall that a pump would lift: the unit's condensate pump fitted.
  for (const drain of result.condensate?.perUnit ?? []) {
    if (drain.status !== 'infeasible' || !drain.pumpWouldHelp) continue;
    const key = `pump:${drain.unitId}`;
    if (!take(key)) continue;
    const state = useSmartDrawingStore.getState();
    const element = state.hvacElements.find((candidate) => candidate.id === drain.unitId);
    if (!element || isLocked(element) || element.properties?.hasDrainPump === true) continue;
    say(`Fitting a condensate pump to ${drain.label}`);
    state.commitHvacElementCommand('Fit condensate pump', {
      updates: [{ id: drain.unitId, updates: { properties: { ...element.properties, hasDrainPump: true, drainPumpSetBy: 'user' } } }],
    }, { skipHistory: true });
    changes.push({ key, kind: 'pump', elementIds: [drain.unitId], unitIds: [drain.unitId], tag: 'pump fitted',
      title: `Fitted a condensate pump to ${drain.label}`, why: drain.reason ?? 'Its drain is short of fall.' });
  }

  return changes;
}
