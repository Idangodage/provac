/**
 * Put it right's fixes: what the Auto route panel offers one click at a time, applied together to the drawing (each
 * committed without an undo step of its own: the round's caller makes the one step, or takes the round back).
 *
 * In order, as each needs the one before: the slab or roof raised where the void is too shallow (with the terminals
 * that are then seated flush in the ceiling), or the ceiling lowered where that is the card's choice (ceilingOptions.ts),
 * and likewise for units and terminals the void cannot take where they are; units and terminals seated, far terminals
 * given to nearer units, units turned to face their terminals, the terminals each service needs added, the return
 * through the ceiling where no ducted return is laid, a pump on a unit whose drain is short of fall, and the equipment
 * the drawing lacks (an outdoor unit, a floor drain point) where it would go. A fix is tried once (`tried`): a round
 * that does not help is not made again.
 */
import { raiseSoffitCommand } from '../../../../building/buildingCommands';
import { resolveBuilding } from '../../../../building/buildingModel';
import { unitFits } from '../../../../building/unitFit';
import type { HvacElement } from '../../../../types';
import { generateId } from '../../../../utils/geometry';
import { condensateEditContext } from '../condensate/condensateEditController';
import { isCondensateGully } from '../condensate/condensateTypes';
import { farAssignments } from '../duct/airSystemAssignment';
import { assignmentWallsOf, planReassignToNearestUnits } from '../duct/airSystemController';
import { ceilingReturnChange } from '../duct/ceilingReturn';
import type { AutoRouteDuctAdvice, AutoRouteDuctUnit } from '../duct/ductAutoRoute';
import { isDuctTerminalElement } from '../duct/ductTerminals';
import { proposeTerminals } from '../duct/ductUnitAdvice';
import { ceilingMoveBuildingCommand, ceilingMoveCondensate, ceilingMoveStructureMm } from '../move/ceilingMoveCommand';
import { seatUnitsCommand } from '../move/seatUnits';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';
import { planDuctedUnitTurns, unitTurnUpdates } from '../unitOrientation';

import { lowerOption, raiseOption, standsOnPartId, type CeilingShortage } from './ceilingOptions';
import { liveWorkspace, type DrawingWorkspace } from './drawingWorkspace';
import { suggestDrainPoint, suggestOutdoorUnit } from './equipmentSuggestions';
import { putRightProblems } from './putRightProblems';

export type PutRightChangeKind = 'raise' | 'lower-ceiling' | 'seat' | 'reassign' | 'turn' | 'add-terminals' | 'ceiling-return' | 'pump' | 'move-terminal' | 'relay-terminals' | 'move-unit'
  | 'add-outdoor' | 'add-drain';

/** A void too shallow: put right by raising the slab or roof (Put it right's own way) or by lowering the ceiling. */
export type CeilingChoice = 'raise' | 'lower';

export interface PutRightFixOptions {
  /** Exactly these changes again (their keys, as a round made them): the round taken back without the rest. */
  only?: ReadonlySet<string>;
  /** How a void too shallow is put right (default: the slab or roof raised). */
  ceiling?: CeilingChoice;
  /** Only changes of these kinds (the card's ceiling buttons: the ceiling change and the seating it needs). */
  kinds?: ReadonlySet<PutRightChangeKind>;
  /** Where the changes go: the drawing (default), or a copy (a fix tried before it is offered). */
  workspace?: DrawingWorkspace;
}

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
/** A level as the card says it: "3,550 mm". */
const mmText = (value: number) => `${Math.round(value).toLocaleString('en-GB')} mm`;

/** The unit a terminal belongs to (its air system), else the element itself (a unit). */
function unitOf(element: HvacElement | undefined): string | null {
  if (!element) return null;
  const unitId = (element.properties?.airSystem as { unitId?: unknown } | null | undefined)?.unitId;
  return typeof unitId === 'string' ? unitId : isDuctTerminalElement(element) ? null : element.id;
}

/**
 * Applies every fix `result` calls for that has not been tried, in order; returns what it changed. Only the units
 * something is wrong with are changed (a unit laid stays as it is, its advice for another day); a slab raised (or a
 * ceiling lowered), units and terminals seated and far terminals reassigned serve the drawing as a whole. `only`:
 * exactly these changes again (their keys, as a round made them), the round taken back without the rest.
 */
export function applyPutRightFixes(result: UnifiedAutoRouteResult, tried: Set<string>, say: (stage: string) => void,
  options: PutRightFixOptions = {}): PutRightChange[] {
  const { only } = options;
  const ws = options.workspace ?? liveWorkspace();
  const allowed = (kind: PutRightChangeKind) => !options.kinds || options.kinds.has(kind);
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

  // 1. The void too shallow for a unit's ducts or its terminals' boxes: the slab or roof over it raised to the level they
  // need, and as much again as its terminals rise when they are seated flush in the ceiling (which the void then takes);
  // or, the card's other choice, their ceiling lowered by as much, everything on it riding (ceilingOptions.ts). Then the
  // units and terminals the void cannot take where the ducts were laid, by the most any of them is short.
  const shortages: Array<{ shortage: CeilingShortage; unitIds: string[]; label: string; why: string }> = [];
  for (const { unit, advice } of adviceOf('raise-soffit').sort((a, b) => b.advice.neededSoffitMm - a.advice.neededSoffitMm)) {
    shortages.push({
      shortage: { unitId: unit.unitId, terminalIds: unit.terminalIds ?? [], soffitMm: advice.soffitMm, neededSoffitMm: advice.neededSoffitMm, floorAtTerminals: unit.ceiling?.floorAtTerminals ?? false },
      unitIds: [unit.unitId], label: labelOf(unit), why: advice.message,
    });
  }
  {
    const said = new Set(units.flatMap((unit) => (unit.ceiling && unit.status !== 'designed' ? [unit.unitId, ...unit.ceiling.terminalIds] : [])));
    const fits = (result.ceilingFits ?? []).filter((fit) => !said.has(fit.unitId) && fit.neededMm !== undefined && fit.availableMm !== undefined && fit.structureMm !== null);
    if (fits.length) {
      const worst = fits.reduce((best, fit) => (fit.neededMm! - fit.availableMm! > best.neededMm! - best.availableMm! ? fit : best));
      const short = worst.neededMm! - worst.availableMm!;
      const byId = new Map(ws.state().hvacElements.map((element) => [element.id, element]));
      shortages.push({
        shortage: { unitId: null, terminalIds: fits.map((fit) => fit.unitId), soffitMm: worst.structureMm!, neededSoffitMm: worst.structureMm! + short, floorAtTerminals: true },
        unitIds: [...new Set(fits.map((fit) => unitOf(byId.get(fit.unitId))).filter((id): id is string => id !== null))],
        label: fits.length === 1 ? worst.label : `${fits.length} units and terminals`,
        why: `${fits.length === 1 ? `${worst.label} reaches` : `${fits.length} units and terminals reach`} into the structure: ${worst.label} needs ${worst.neededMm} mm over ${worst.kind === 'flush' ? 'the ceiling' : 'the void\'s floor'}, the void has ${worst.availableMm} mm.`,
      });
    }
  }
  for (const { shortage, unitIds, label, why } of shortages) {
    const state = ws.state();
    if (options.ceiling === 'lower') {
      if (!allowed('lower-ceiling')) continue;
      const lower = lowerOption(state, shortage).option;
      if (!lower) continue;
      const key = `lower-ceiling:${lower.partId}:${lower.toMm}`;
      if (!take(key)) continue;
      say(`Lowering the ceiling to ${lower.toMm} mm`);
      const made = ceilingMoveBuildingCommand(state, lower.plan, {
        ductSettings: state.ductSettings, rooms: state.rooms,
        condensate: ceilingMoveCondensate(condensateEditContext(state), lower.plan, ceilingMoveStructureMm(state, lower.plan)),
      });
      ws.commitBuilding(made.label, made.command);
      changes.push({
        key, kind: 'lower-ceiling', elementIds: shortage.unitId ? [shortage.unitId] : [...shortage.terminalIds], unitIds, tag: `ceiling → ${mmText(lower.toMm)}`,
        title: `Lowered the ceiling to ${mmText(lower.toMm)} (from ${mmText(lower.fromMm)}) for ${label}`,
        why: `${why} ${lower.plan.readout}.`,
      });
      continue;
    }
    if (!allowed('raise')) continue;
    const element = shortage.unitId ? state.hvacElements.find((candidate) => candidate.id === shortage.unitId) : undefined;
    const target = raiseOption(state, shortage);
    if (!target) continue;
    const made = raiseSoffitCommand(shortage.soffitMm, target.soffitMm, state.buildingParts, state.walls, state.rooms, state.hvacElements, standsOnPartId(element));
    if (!made) continue;
    const key = `raise:${made.part.id}:${made.topMm}`;
    if (!take(key)) continue;
    say(`Raising the ${target.name} to ${made.topMm} mm`);
    ws.commitBuilding(made.part.kind === 'slab' ? 'Raise the slab' : 'Raise the roof', made.command);
    changes.push({
      key, kind: 'raise', elementIds: shortage.unitId ? [shortage.unitId] : [...shortage.terminalIds], unitIds, tag: `${target.name} → ${mmText(made.topMm)}`,
      title: `Raised the ${target.name} to ${mmText(made.topMm)}: its underside from ${mmText(shortage.soffitMm)} to ${mmText(target.soffitMm)}`,
      why: target.riseMm > 0
        ? `${why} ${target.riseMm} mm of it for the terminals, seated flush in the ceiling once the void takes them.`
        : why,
    });
  }

  // 2. Units and terminals off their place (hanging under the ceiling, or a unit not where its ceiling holds it): seated.
  {
    const state = ws.state();
    if (state.buildingParts.length && state.buildingSettings.routeInsideVoid && takesKind('seat:') && allowed('seat')) {
      const byId = new Map(state.hvacElements.map((element) => [element.id, element]));
      const fits = unitFits(state.hvacElements, resolveBuilding(state.buildingParts, state.walls, state.rooms))
        .filter((fit) => fit.status === 'off' && fit.seatElevationMm !== null && !isLocked(byId.get(fit.unitId))
          && (only || !tried.has(`seat:${fit.unitId}:${fit.seatElevationMm}`)));
      if (fits.length) {
        say(`Seating ${fits.length} unit${fits.length === 1 ? '' : 's'} and terminal${fits.length === 1 ? '' : 's'} in the ceiling`);
        for (const fit of fits) tried.add(`seat:${fit.unitId}:${fit.seatElevationMm}`);
        const seated = seatUnitsCommand(state.hvacElements, fits, { ductSettings: state.ductSettings, condensate: condensateEditContext(state), ceilingVoid: null });
        if (seated.command && seated.seatedIds.length) {
          ws.commitHvac('Seat units in the ceiling', seated.command);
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
  if (takesKind('reassign:') && allowed('reassign')) {
    const state = ws.state();
    const routed = new Set(units.flatMap((unit) => unit.terminalIds ?? []));
    const far = farAssignments(state.hvacElements, state.rooms, assignmentWallsOf(state.walls), state.ductSettings)
      .filter((entry) => !entry.ducted && routed.has(entry.terminalId) && (only || !tried.has(`reassign:${entry.terminalId}`)));
    if (far.length) {
      for (const entry of far) tried.add(`reassign:${entry.terminalId}`);
      const planned = planReassignToNearestUnits(far.map((entry) => entry.terminalId), state);
      if (planned.updates) {
        const byId = new Map(state.hvacElements.map((element) => [element.id, element]));
        say('Giving far terminals to nearer units');
        ws.commitHvac(planned.action, { updates: planned.updates });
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
    const state = ws.state();
    const wanted = allowed('turn') ? units.filter((unit) => unit.status === 'kept' && unit.advice?.some((advice) => advice.kind === 'turn-unit') && take(`turn:${unit.unitId}`)) : [];
    if (wanted.length) {
      const planned = planDuctedUnitTurns(state.hvacElements, wanted, { walls: state.walls, replaceable: new Set(), turnHandTurned: true });
      if (planned.turns.length) {
        const before = new Map(state.hvacElements.map((element) => [element.id, element]));
        say(planned.turns.length === 1 ? `Turning ${planned.turns[0]!.label} ${planned.turns[0]!.angleDeg}°` : `Turning ${planned.turns.length} units`);
        ws.commitHvac('Turn units to face their terminals', { updates: unitTurnUpdates(state.hvacElements, planned.turns) });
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
    if (!focus.has(unit.unitId) || !allowed('add-terminals')) continue;
    const key = `terminals:${unit.unitId}:${advice.service}`;
    if (!take(key)) continue;
    const state = ws.state();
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
    ws.commitHvac('Add air terminals', {
      add: proposal.add,
      updates: proposal.updates.map((updated) => ({ id: updated.id, updates: {
        modelLabel: updated.modelLabel, subtype: updated.subtype, position: updated.position,
        width: updated.width, depth: updated.depth, height: updated.height, properties: updated.properties,
      } })),
    });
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
    if (!focus.has(unit.unitId) || !allowed('ceiling-return')) continue;
    const key = `ceiling:${unit.unitId}`;
    if (!take(key)) continue;
    const state = ws.state();
    if (isLocked(state.hvacElements.find((candidate) => candidate.id === unit.unitId))) continue;
    const change = ceilingReturnChange(state.hvacElements, state.rooms, unit.unitId, true);
    if (change.refused || !change.updates.length) continue;
    say(`Returning ${labelOf(unit)}'s air through the ceiling`);
    ws.commitHvac('Return through the ceiling', {
      updates: change.updates.map((updated) => ({ id: updated.id, updates: { properties: updated.properties, height: updated.height } })),
    });
    changes.push({ key, kind: 'ceiling-return', elementIds: [unit.unitId], unitIds: [unit.unitId], tag: 'return via ceiling',
      title: `${labelOf(unit)}'s return air through the ceiling void (its grilles open to it)`, why: advice.message });
  }

  // 7. A drain short of fall that a pump would lift: the unit's condensate pump fitted.
  for (const drain of result.condensate?.perUnit ?? []) {
    if (drain.status !== 'infeasible' || !drain.pumpWouldHelp || !allowed('pump')) continue;
    const key = `pump:${drain.unitId}`;
    if (!take(key)) continue;
    const state = ws.state();
    const element = state.hvacElements.find((candidate) => candidate.id === drain.unitId);
    if (!element || isLocked(element) || element.properties?.hasDrainPump === true) continue;
    say(`Fitting a condensate pump to ${drain.label}`);
    ws.commitHvac('Fit condensate pump', {
      updates: [{ id: drain.unitId, updates: { properties: { ...element.properties, hasDrainPump: true, drainPumpSetBy: 'user' } } }],
    });
    changes.push({ key, kind: 'pump', elementIds: [drain.unitId], unitIds: [drain.unitId], tag: 'pump fitted',
      title: `Fitted a condensate pump to ${drain.label}`, why: drain.reason ?? 'Its drain is short of fall.' });
  }

  // 8. Equipment the drawing lacks, where it would go (equipmentSuggestions.ts): an outdoor unit for the refrigerant
  // left undone with none in the drawing, a floor drain point for the drains left undone with none.
  {
    const state = ws.state();
    const offRefrigerant = result.refrigerant?.unconnectedIndoorIds ?? [];
    if (offRefrigerant.length && allowed('add-outdoor') && !state.hvacElements.some((element) => element.type === 'outdoor-unit') && take('add-outdoor')) {
      const suggestion = suggestOutdoorUnit(state, offRefrigerant, generateId());
      if (suggestion) {
        say(`Adding an outdoor unit ${suggestion.where}`);
        ws.commitHvac('Add an outdoor unit', { add: [suggestion.element] });
        changes.push({
          key: 'add-outdoor', kind: 'add-outdoor', elementIds: [suggestion.element.id], addedIds: [suggestion.element.id], unitIds: [...offRefrigerant], tag: 'added',
          title: `Added an outdoor unit (${suggestion.element.modelLabel}) ${suggestion.where}`,
          why: `The drawing has no outdoor unit, so the refrigerant of ${offRefrigerant.length} indoor unit${offRefrigerant.length === 1 ? '' : 's'} had nowhere to go; it takes their capacity within its connection limit.`,
        });
      }
    }
    // (With no drain point at all the drains name no unit: every indoor unit of the drawing is one left undrained.)
    const listed = (result.condensate?.perUnit ?? []).filter((unit) => unit.status === 'infeasible' || unit.status === 'skipped').map((unit) => unit.unitId);
    const drainsOpen = listed.length > 0 || Boolean(result.services.condensate && result.condensate && result.condensate.metrics.unitsConnected < result.condensate.metrics.unitsTotal)
      || (result.condensate?.issues ?? []).some((issue) => /condensate termination/i.test(issue));
    const undrained = listed.length ? listed : drainsOpen ? state.hvacElements.filter((element) => element.category === 'indoor-unit').map((element) => element.id) : [];
    if (undrained.length && allowed('add-drain') && !state.hvacElements.some(isCondensateGully) && take('add-drain')) {
      const suggestion = suggestDrainPoint(ws.state(), undrained, generateId());
      if (suggestion) {
        say(`Adding a floor drain point ${suggestion.where}`);
        ws.commitHvac('Add a floor drain point', { add: [suggestion.element] });
        changes.push({
          key: 'add-drain', kind: 'add-drain', elementIds: [suggestion.element.id], addedIds: [suggestion.element.id], unitIds: [...undrained], tag: 'added',
          title: `Added a floor drain point ${suggestion.where}`,
          why: `The drawing has no floor gully or drain point, so the drains of ${undrained.length} unit${undrained.length === 1 ? '' : 's'} had nowhere to go.`,
        });
      }
    }
  }

  return changes;
}
