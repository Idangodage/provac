/**
 * Put it right's fixes: what the Auto route panel offers one click at a time, applied together to the drawing (each
 * committed without an undo step of its own: the round's caller makes the one step, or takes the round back).
 *
 * In order, as each needs the one before: the slab or roof raised where the void is too shallow (with the terminals
 * that are then seated flush in the ceiling), or the ceiling lowered where that is the card's choice (ceilingOptions.ts),
 * and likewise for units and terminals the void cannot take where they are; units and terminals seated, far terminals
 * given to nearer units, units turned to face their terminals, the terminals each service needs added, the return
 * through the ceiling where no ducted return is laid, a pump on a unit whose drain is short of fall, and the equipment
 * the drawing lacks (an outdoor unit, a floor drain point) where it would go; terminals no unit takes given to the
 * nearest that can, a unit's ducts replaced where its collar's duct leaves terminals of its own without (as Rebuild
 * existing would, for it alone), and the search allowed more time where the time allowed stopped it. A fix is tried
 * once (`tried`): a round that does not help is not made again. A fix never changes or takes out what is locked
 * (locks.ts), and its title says everything it changes: the user accepts it on those words.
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
import { listAirPorts } from '../duct/ductAirPorts';
import { airSystemTags, readAirSystemAssignment, servingUnits } from '../duct/ductAirSystems';
import { AUTO_DUCT_ID_PREFIX } from '../duct/ductAutoLayout';
import type { AutoRouteDuctAdvice, AutoRouteDuctUnit } from '../duct/ductAutoRoute';
import { DEFAULT_TIME_BUDGET_MS, MAX_TIME_BUDGET_MS, type DuctDesignSettings } from '../duct/ductSettings';
import { isDuctTerminalElement, readDuctTerminalSpec } from '../duct/ductTerminals';
import { readDuctRunSpec } from '../duct/ductTypes';
import { proposeTerminals } from '../duct/ductUnitAdvice';
import { ceilingMoveBuildingCommand, ceilingMoveCondensate, ceilingMoveStructureMm } from '../move/ceilingMoveCommand';
import { seatUnitsCommand } from '../move/seatUnits';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';
import { planDuctedUnitTurns, unitTurnUpdates } from '../unitOrientation';

import { lowerOption, raiseOption, standsOnPartId, type CeilingShortage } from './ceilingOptions';
import { liveWorkspace, type DrawingWorkspace } from './drawingWorkspace';
import { suggestDrainPoint, suggestOutdoorUnit } from './equipmentSuggestions';
import { lowerWork, raiseWork, type BuildingWork } from './fixCosts';
import { changesLocked, ductsOffCollar, isLockedElement as isLocked } from './locks';
import { terminalsCounted } from './plainReasons';
import { putRightProblems, unassignedTerminals } from './putRightProblems';
import { replaceableServiceRunIds, staleReplaceableIdsForMovedUnits } from './putRightRoomLayout';

export type PutRightChangeKind = 'raise' | 'lower-ceiling' | 'seat' | 'reassign' | 'turn' | 'add-terminals' | 'ceiling-return' | 'pump' | 'move-terminal' | 'relay-terminals' | 'move-unit'
  | 'add-outdoor' | 'add-drain' | 'rebuild' | 'more-time';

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
  /** Duct settings it changed, as they were (Discard puts them back: they are not in the drawing's undo steps). */
  settingsBefore?: Partial<DuctDesignSettings>;
  /** What it builds (a slab or roof raised, a ceiling hung again), priced where it is shown (fixCosts.ts). */
  work?: BuildingWork;
}

const centreOf = (element: Pick<HvacElement, 'position' | 'width' | 'depth'>) => ({ x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 });
const placeOf = (element: HvacElement): PutRightPlace => ({
  id: element.id, x: element.position.x, y: element.position.y, width: element.width, depth: element.depth, rotation: element.rotation ?? 0,
});
const labelOf = (unit: Pick<AutoRouteDuctUnit, 'tag' | 'unitLabel'>) => unit.tag ?? unit.unitLabel;
/** A level as the card says it: "3,550 mm". */
const mmText = (value: number) => `${Math.round(value).toLocaleString('en-GB')} mm`;
const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
/** "DU-1", "DU-1 and DU-2", "DU-1, DU-2 and DU-3". */
const listed = (names: readonly string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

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
  // Each slab, roof or ceiling moves once a round, for every unit under it: by what the one shortest of void needs.
  const lowering = options.ceiling === 'lower';
  const asFound = ws.state();
  const byPart = new Map<string, { shortage: CeilingShortage; byMm: number; unitIds: string[]; elementIds: string[]; labels: string[]; whys: string[] }>();
  for (const { shortage, unitIds, label, why } of allowed(lowering ? 'lower-ceiling' : 'raise') ? shortages : []) {
    const lower = lowering ? lowerOption(asFound, shortage).option : null;
    const raise = lowering ? null : raiseOption(asFound, shortage);
    const partId = lower?.partId ?? raise?.partId;
    if (!partId) continue;
    const byMm = lower ? lower.fromMm - lower.toMm : raise!.soffitMm - shortage.soffitMm;
    const elementIds = shortage.unitId ? [shortage.unitId] : [...shortage.terminalIds];
    const there = byPart.get(partId);
    if (!there) {
      byPart.set(partId, { shortage, byMm, unitIds: [...unitIds], elementIds, labels: [label], whys: [why] });
      continue;
    }
    if (byMm > there.byMm) Object.assign(there, { shortage, byMm });
    there.unitIds = [...new Set([...there.unitIds, ...unitIds])];
    there.elementIds = [...new Set([...there.elementIds, ...elementIds])];
    there.labels.push(label);
    there.whys.push(why);
  }
  for (const { shortage, unitIds, elementIds, labels, whys } of byPart.values()) {
    const state = ws.state();
    const why = [...new Set(whys)].join(' ');
    if (lowering) {
      const lower = lowerOption(state, shortage).option;
      if (!lower) continue;
      const key = `lower-ceiling:${lower.partId}:${lower.toMm}`;
      if (!take(key)) continue;
      say(`Lowering the ceiling to ${lower.toMm} mm`);
      const work = lowerWork(state, { partId: lower.partId, toMm: lower.toMm });
      const made = ceilingMoveBuildingCommand(state, lower.plan, {
        ductSettings: state.ductSettings, rooms: state.rooms,
        condensate: ceilingMoveCondensate(condensateEditContext(state), lower.plan, ceilingMoveStructureMm(state, lower.plan)),
      });
      if (changesLocked(state.hvacElements, made.command.hvac)) continue;
      ws.commitBuilding(made.label, made.command);
      const riders = lower.plan.moves.flatMap((move) => { const element = state.hvacElements.find((candidate) => candidate.id === move.unitId); return element ? [element] : []; });
      const ridingTerminals = riders.filter(isDuctTerminalElement);
      const ridingUnits = riders.length - ridingTerminals.length;
      const withIt = [ridingTerminals.length ? terminalsCounted(ridingTerminals) : null, ridingUnits ? counted(ridingUnits, 'unit') : null].filter(Boolean);
      changes.push({
        key, kind: 'lower-ceiling', elementIds, unitIds, tag: `ceiling → ${mmText(lower.toMm)}`,
        title: `Lowered the ceiling to ${mmText(lower.toMm)} (from ${mmText(lower.fromMm)}) for ${listed(labels)}${withIt.length ? `, with the ${withIt.join(' and ')} on it` : ''}`,
        why: `${why} ${lower.plan.readout}.`, ...(work ? { work } : {}),
      });
      continue;
    }
    const element = shortage.unitId ? state.hvacElements.find((candidate) => candidate.id === shortage.unitId) : undefined;
    const target = raiseOption(state, shortage);
    if (!target) continue;
    const made = raiseSoffitCommand(shortage.soffitMm, target.soffitMm, state.buildingParts, state.walls, state.rooms, state.hvacElements, standsOnPartId(element));
    if (!made) continue;
    if (changesLocked(state.hvacElements, made.command.hvac)) continue;
    const key = `raise:${made.part.id}:${made.topMm}`;
    if (!take(key)) continue;
    const riding = made.command.hvac?.updates?.length ?? 0;
    const following = [made.command.wallUpdates?.length ? 'its walls' : null, riding === 1 ? 'the unit on it' : riding ? `the ${riding} units on it` : null].filter(Boolean);
    const follows = following.length ? ` (${following.join(' and ')} ${following.length === 1 && riding === 1 ? 'follows' : 'follow'})` : '';
    say(`Raising the ${target.name} to ${made.topMm} mm`);
    const work = raiseWork(state, { partId: made.part.id, what: target.name, topMm: made.topMm });
    ws.commitBuilding(made.part.kind === 'slab' ? 'Raise the slab' : 'Raise the roof', made.command);
    changes.push({
      key, kind: 'raise', elementIds, unitIds, tag: `${target.name} → ${mmText(made.topMm)}`, ...(work ? { work } : {}),
      title: `Raised the ${target.name} to ${mmText(made.topMm)}: its underside from ${mmText(shortage.soffitMm)} to ${mmText(target.soffitMm)}${follows}`,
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
        if (seated.command && seated.seatedIds.length && !changesLocked(state.hvacElements, seated.command)) {
          ws.commitHvac('Seat units in the ceiling', seated.command);
          const levels = [...new Set(fits.filter((fit) => seated.seatedIds.includes(fit.unitId)).map((fit) => fit.seatElevationMm!))];
          const terminalCount = seated.seatedIds.filter((id) => { const element = byId.get(id); return element && isDuctTerminalElement(element); }).length;
          const unitCount = seated.seatedIds.length - terminalCount;
          const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
          const terminals = seated.seatedIds.flatMap((id) => { const element = byId.get(id); return element && isDuctTerminalElement(element) ? [element] : []; });
          const what = [unitCount ? counted(unitCount, 'unit') : null, terminalCount ? terminalsCounted(terminals) : null].filter(Boolean).join(' and ');
          changes.push({
            key: `seat:${seated.seatedIds.join(',')}`, kind: 'seat', elementIds: seated.seatedIds, tag: 'seated',
            unitIds: [...new Set(seated.seatedIds.map((id) => unitOf(byId.get(id))).filter((id): id is string => id !== null))],
            title: `Seated ${what} flush in the ceiling${levels.length === 1 ? ` (at ${mmText(levels[0]!)})` : ''}`,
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
      .filter((entry) => !entry.ducted && routed.has(entry.terminalId) && (only || !tried.has(`reassign:${entry.terminalId}`))
        && !isLocked(state.hvacElements.find((element) => element.id === entry.terminalId)));
    if (far.length) {
      for (const entry of far) tried.add(`reassign:${entry.terminalId}`);
      const planned = planReassignToNearestUnits(far.map((entry) => entry.terminalId), state);
      if (planned.updates && !changesLocked(state.hvacElements, { updates: planned.updates })) {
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

  // 3b. Terminals no unit takes (none in their room, none selected with them): given to the nearest unit that can serve
  // them, across a wall where it must (the designer's assignment, which Auto route never makes unasked).
  const assigned: Array<{ terminalId: string; unitId: string }> = [];
  {
    const state = ws.state();
    const unserved = unassignedTerminals(result).filter((id) => !isLocked(state.hvacElements.find((element) => element.id === id)));
    const key = `assign:${[...unserved].sort().join(',')}`;
    if (unserved.length && allowed('reassign') && take(key)) {
      const planned = planReassignToNearestUnits(unserved, state);
      if (planned.updates && !changesLocked(state.hvacElements, { updates: planned.updates })) {
        say('Giving terminals with no unit to the nearest');
        ws.commitHvac(planned.action, { updates: planned.updates });
        assigned.push(...planned.moved);
        const tags = airSystemTags(ws.state().hvacElements);
        const takers = [...new Set(planned.moved.map((entry) => tags.get(entry.unitId) ?? 'a unit'))];
        const byId = new Map(state.hvacElements.map((element) => [element.id, element]));
        const named = (ids: readonly string[]) => terminalsCounted(ids.flatMap((id) => { const element = byId.get(id); return element ? [element] : []; }));
        changes.push({
          key, kind: 'reassign', tag: 'assigned',
          elementIds: planned.moved.map((entry) => entry.terminalId),
          unitIds: [...new Set(planned.moved.map((entry) => entry.unitId))],
          title: `Gave ${named(planned.moved.map((entry) => entry.terminalId))} with no unit to ${takers.join(', ')}, the nearest that can serve ${planned.moved.length === 1 ? 'it' : 'them'}`,
          why: `${named(unserved)} had no unit to serve ${unserved.length === 1 ? 'it' : 'them'}: none in ${unserved.length === 1 ? 'its' : 'their'} room, and Auto route never takes another room's unasked.`,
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
      const replaceable = replaceableServiceRunIds(state, result.services);
      const planned = planDuctedUnitTurns(state.hvacElements, wanted, { walls: state.walls, replaceable, turnHandTurned: true });
      if (planned.turns.length) {
        const before = new Map(state.hvacElements.map((element) => [element.id, element]));
        const staleIds = staleReplaceableIdsForMovedUnits(state.hvacElements, new Set(planned.turns.map((t) => t.unitId)), replaceable);
        say(planned.turns.length === 1 ? `Turning ${planned.turns[0]!.label} ${planned.turns[0]!.angleDeg}°` : `Turning ${planned.turns.length} units`);
        ws.commitHvac('Turn units to face their terminals', {
          updates: unitTurnUpdates(state.hvacElements, planned.turns),
          ...(staleIds.length ? { removeIds: staleIds } : {}),
        });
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
    if (!proposal || (!proposal.add.length && !proposal.updates.length) || changesLocked(state.hvacElements, { updates: proposal.updates })) continue;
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
    const neckOf = (terminal: HvacElement | undefined) => (terminal ? readDuctTerminalSpec(terminal)?.neckDiameterMm : undefined);
    const resized = proposal.updates.filter((updated) => byId.has(updated.id) && neckOf(byId.get(updated.id)) !== neckOf(updated));
    const alike = moved.length === resized.length && resized.every((updated) => moved.some((other) => other.id === updated.id));
    const there = alike
      ? (moved.length ? `, ${moved.length} there moved and made Ø${proposal.neckMm}` : '')
      : `${moved.length ? `, ${moved.length} there moved` : ''}${resized.length ? `, ${resized.length} there made Ø${proposal.neckMm}` : ''}`;
    changes.push({
      key, kind: 'add-terminals', elementIds: [...added, ...proposal.updates.map((updated) => updated.id)], unitIds: [unit.unitId], addedIds: added,
      ...(moved.length ? { before: moved.map((updated) => placeOf(byId.get(updated.id)!)) } : {}),
      title: proposal.add.length
        ? `Added ${proposal.add.length} ${kind}${proposal.add.length === 1 ? '' : 's'} for ${labelOf(unit)}: ${proposal.total} × Ø${proposal.neckMm} in all${there}`
        : `Made ${labelOf(unit)}'s ${kind}s Ø${proposal.neckMm}${moved.length ? `, ${moved.length} there moved` : ''}`,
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
    if (change.refused || !change.updates.length || changesLocked(state.hvacElements, { updates: change.updates })) continue;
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

  // 9. A unit whose collar already has a duct while terminals of its own get none (Rebuild existing off), or that the
  // run could not lay for that duct: its ducts off that collar replaced, as Rebuild existing would for it alone (taken
  // out here, laid again by the run), the terminals they reached kept with it. So for a unit just given terminals
  // (3b): the same round, or the assignment alone would lay no more and be taken back.
  if (allowed('rebuild')) {
    const state = ws.state();
    const scene = state.hvacElements;
    const ports = listAirPorts(scene);
    const busy = [
      ...(result.ducts?.busyCollars ?? []).map((entry) => ({ unitId: entry.unitId, service: entry.service, portId: entry.portId, left: entry.terminalIds.length })),
      ...units.filter((unit) => unit.status !== 'designed').flatMap((unit) => (unit.diagnostics ?? [])
        .filter((issue) => issue.code === 'DU_AUTO_OCCUPIED' && issue.service)
        .flatMap((issue) => {
          const port = ports.find((candidate) => candidate.unitId === unit.unitId && candidate.kind === issue.service);
          return port ? [{ unitId: unit.unitId, service: issue.service!, portId: port.portId, left: 0 }] : [];
        })),
      ...assigned.flatMap(({ terminalId, unitId }) => {
        const terminal = scene.find((candidate) => candidate.id === terminalId);
        const service = terminal ? readDuctTerminalSpec(terminal)?.service : undefined;
        const port = ports.find((candidate) => candidate.unitId === unitId && candidate.kind === service);
        return port && service
          ? [{ unitId, service, portId: port.portId, left: assigned.filter((entry) => entry.unitId === unitId).length }] : [];
      }),
    ];
    const tags = busy.length ? airSystemTags(scene) : new Map<string, string>();
    for (const entry of busy) {
      const key = `rebuild:${entry.unitId}:${entry.service}`;
      const element = scene.find((candidate) => candidate.id === entry.unitId);
      if (!element || isLocked(element)) continue;
      const { runs, removeIds } = ductsOffCollar(scene, entry.unitId, entry.portId);
      if (!runs.length) continue;
      const removing = new Set(removeIds);
      // (A duct locked is never taken out, nor what hangs off it.)
      if (changesLocked(scene, { removeIds })) continue;
      if (!take(key)) continue;
      const serving = servingUnits(scene);
      const keep = scene.filter((candidate) => {
        const reached = isDuctTerminalElement(candidate) ? serving.get(candidate.id) : undefined;
        return reached !== undefined && reached.unitId === entry.unitId && removing.has(reached.runId) && readAirSystemAssignment(candidate) !== entry.unitId
          && !isLocked(candidate);
      });
      const label = tags.get(entry.unitId) || element.label || element.modelLabel || 'the unit';
      // (A run off the collar with no design record, or any run among them with an id no design gives, may be the user's own.)
      const byHand = runs.some((run) => !readDuctRunSpec(run)?.initialSizing) || removeIds.some((id) => !id.startsWith(AUTO_DUCT_ID_PREFIX));
      say(`Replacing ${label}'s ${entry.service} ducts`);
      ws.commitHvac(`Rebuild ${label}'s ${entry.service} ducts`, {
        removeIds, updates: keep.map((terminal) => ({ id: terminal.id, updates: { properties: { airSystem: { unitId: entry.unitId } } } })),
      });
      const noun = entry.service === 'return' ? 'grille' : 'diffuser';
      changes.push({
        key, kind: 'rebuild', elementIds: [entry.unitId], unitIds: [entry.unitId], tag: 'ducts replaced',
        title: `Replaced ${label}'s ${entry.service} ducts (${counted(removeIds.length, 'run')}${byHand ? ', may be drawn by hand' : ''}) with a ${entry.left ? `layout that also reaches ${counted(entry.left, `more ${noun}`)}` : 'new layout'}`,
        why: entry.left
          ? `Its ${entry.service} collar already had a duct, so ${counted(entry.left, noun)} got none (Rebuild existing ducts was off).`
          : `Its ${entry.service} collar already had a duct (Rebuild existing ducts was off).`,
      });
    }
  }

  // 10. A unit whose search the time allowed stopped before it found a layout: the search allowed more (the default,
  // else twice as long, at most the longest the settings take).
  {
    const stopped = units.filter((unit) => unit.status !== 'designed' && (unit.diagnostics ?? []).some((issue) => /time allowed ran out/i.test(issue.message)));
    const now = ws.state().ductSettings.autoTimeBudgetMs;
    const target = Math.min(MAX_TIME_BUDGET_MS, Math.max(DEFAULT_TIME_BUDGET_MS, now * 2));
    const key = `more-time:${target}`;
    if (stopped.length && allowed('more-time') && target > now && take(key)) {
      say(`Allowing each unit ${Math.round(target / 1000)} s`);
      ws.commitDuctSettings('Allow the duct search more time', { autoTimeBudgetMs: target });
      changes.push({
        key, kind: 'more-time', elementIds: stopped.map((unit) => unit.unitId), unitIds: stopped.map((unit) => unit.unitId), tag: 'more time',
        title: `Allowed each unit ${Math.round(target / 1000)} s to search (it had ${Math.round(now / 1000)} s; Route defaults, Time per unit)`,
        why: `The time allowed ran out before the search found a layout for ${stopped.map(labelOf).join(', ')}.`,
        settingsBefore: { autoTimeBudgetMs: now },
      });
    }
  }

  return changes;
}
