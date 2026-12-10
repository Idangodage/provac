/**
 * The duct step of the unified Auto route: every ducted unit in scope gets
 * the optimiser's best life-cycle design for its terminals, one unit after the
 * other on a working scene, so each unit's ducts avoid the ones designed
 * before it. The refrigerant and condensate steps then run on that scene.
 *
 * Which terminals a unit serves:
 *  - the selected ones (Selected scope; they bring their own units), else the
 *    ones no duct serves yet;
 *  - a terminal in a unit's air system goes to that unit (its assignment, or
 *    the unit whose duct it was on before a rebuild), never to another;
 *  - the rest are shared out among the units in scope with a free collar of
 *    their service (a collar with a duct counts as free only with Rebuild
 *    ticked), balanced by airflow and kept short (airSystemAssignment.ts), and
 *    join that unit's air system when the proposal is applied;
 *  - units are designed largest airflow first. When a unit then fails on a
 *    clash after another unit's ducts were proposed (boxed in by them), the
 *    units are designed once more with such units first, and the pass that
 *    designs more units (then the one with less duct) is kept.
 *
 * Only a design with no errors is proposed. A unit whose best design still has
 * errors is left as it is and reported, so it can be studied in the Auto duct
 * card, where every design and its issues are shown. Insulated ducts are never
 * why: a unit no insulated layout takes is designed bare, and its ducts are then
 * insulated wherever there is room (insulationChange.ts), the rest said.
 *
 * Walls are routing obstacles and are checked again on the finished geometry.
 */
import type { HvacElement, Point2D, RoomDesignCriteria } from '../../../../types';
import { beginWork, declareWork, endWork, skipWork, workHeard } from '../autoRouteWork';
import type { UnitKept, UnitTurn } from '../unitOrientation';

import { assignmentOptions, assignmentProblemFromScene, solveAirSystemAssignment } from './airSystemAssignment';
import { ceilingReturnNote, ceilingReturnPa, returnsThroughCeiling, withOpenToVoid } from './ceilingReturn';
import { ductUnitAccessories, type DesignedService, type DuctUnitAccessories } from './ductAccessories';
import { listAirPorts } from './ductAirPorts';
import { airSystemTags, analyseAirSystems, isAirSystemUnit, readAirSystemAssignment, servingUnits, withSystemAssignments } from './ductAirSystems';
import type { AutoDuctIssue } from './ductAutoContext';
import {
  AUTO_DUCT_LAYOUT_LABELS, generateAutoDuctInShape, removalTree, type AutoDuctLayoutKind, type AutoDuctResult, type AutoDuctShape, type VoidShortfall,
} from './ductAutoLayout';
import { ductWallsFromInputs, withActiveDuctBuilding, type DuctWallInput } from './ductBuilding';
import { INSULATION_AIR_MM } from './ductClearance';
import { getDuctRunPlan } from './ductFabricationPlanner';
import { ductDesignSettingsKey, type DuctDesignSettings } from './ductSettings';
import type { FanSpeed } from './ductSizing';
import { withInitialSizingRecords } from './ductSizingRecord';
import { basisAirflowM3h, initialSizingBasis } from './ductSystemSizing';
import { isDuctTerminalElement, listTerminalPorts, readDuctTerminalSpec } from './ductTerminals';
import { isDuctElement, readDuctRunSpec, type DuctService } from './ductTypes';
import { terminalShortfall, unitTurnToFaceTerminals } from './ductUnitAdvice';
import { newDuctUnitClock, recordUnitTime, unitDeadline, type DuctUnitClock } from './ductUnitClock';
import { withFireDamperDoors } from './fireDamperDoorPlacement';
import { doorsBesideDampers } from './fireDamperDoors';
import { insulationChange, type InsulationShort, type InsulationTarget } from './insulationChange';
import { insulationThicknessFor, type InsulationAirSettings } from './insulationDesign';
import { withReplaced } from './optimizer/designTree';
import { legLabel } from './optimizer/sizingModel';
import { unitCriteria } from './unitCriteria';
import { settingsWithInsulation } from './unitInsulation';


export interface AutoRouteDuctServices {
  supply: boolean;
  return: boolean;
}

export interface AutoRouteDuctOptions {
  settings: DuctDesignSettings;
  shape: AutoDuctShape;
  fanSpeed: FanSpeed;
  /** Replace the duct already on a collar (the run and its branches). */
  rebuildExisting: boolean;
  scope: 'drawing' | 'selection';
  /** Selected scope: the ducted units and the terminals picked (either may be empty). */
  unitIds?: readonly string[];
  terminalIds?: readonly string[];
  /** Walls with their height bands and construction: obstacles, or (a unit serving several rooms) passed through by sleeve. */
  walls?: readonly DuctWallInput[];
  /** Room outlines: which room each unit and terminal is in; and each room's duct design criteria. */
  rooms?: ReadonlyArray<{ id: string; vertices: Point2D[]; designCriteria?: RoomDesignCriteria | null }>;
}

export interface AutoRouteDuctServiceSummary {
  service: DuctService;
  layout: string;
  /** The first trunk (or plenum) section, as it reads on the drawing. */
  trunk: string;
  terminals: number;
  indexPa: number | null;
}

export interface AutoRouteDuctUnit {
  unitId: string;
  unitLabel: string;
  /** designed: proposed; kept: left as it is (the note says why). */
  status: 'designed' | 'kept';
  services: AutoRouteDuctServiceSummary[];
  requiredEspPa: number | null;
  maxEspPa: number | null;
  firstCost: number | null;
  lifeCycleCost: number | null;
  currency: string;
  runIds: string[];
  /** Every tree was searched exactly. */
  exact: boolean | null;
  notes: string[];
  /** Selected candidate checks retain severity and references for actionable review. */
  diagnostics?: AutoDuctIssue[];
  terminalIds?: string[];
  /** The unit's air-system tag, and the supply and return terminals designed for it. */
  tag?: string;
  supplyTerminals?: number;
  returnTerminals?: number;
  /** What would put the unit right, most effective first: each a change the Auto route panel offers in one click. */
  advice?: AutoRouteDuctAdvice[];
  /**
   * A unit left without a layout: the terminals its run names as the cause, or where a check failed (Put it right
   * moves them). Kept out of the golden master's fingerprint, as a run's timings are.
   */
  diagnosis?: DuctUnitDiagnosis[];
  /**
   * The void too shallow for its ducts or its terminals' boxes (no layout searched): what it gives and the level it
   * needs, the deepest of its services' (the review's card says it in numbers, Put it right raises or lowers to it).
   */
  ceiling?: VoidShortfall;
  /**
   * What its ducts carry and may want besides sheet metal (insulation, the doors beside its fire dampers, a silencer
   * advised where one may be needed), each with its cost. Kept out of the golden master's fingerprint too.
   */
  accessories?: DuctUnitAccessories;
  /**
   * Its ducts' insulation, where it is not simply as designed: switched in the review (the choice is kept on the unit
   * when the proposal is applied), or laid bare because no insulated layout fits, then insulated where there is
   * room; with the ducts that have no room for theirs.
   */
  insulation?: { to: InsulationTarget; laidBare?: true; short: InsulationShort[] };
}

/** One cause of a unit's missing layout: the terminals it names (element ids), or the point where a check failed. */
export interface DuctUnitDiagnosis {
  service: DuctService;
  why: 'behind' | 'stranded' | 'under-main' | 'overloaded' | 'clash';
  terminalIds: string[];
  point?: Point2D;
}

/** The causes a duct design names for a unit it left without a layout (see DuctUnitDiagnosis). */
export function ductUnitDiagnosis(auto: Pick<AutoDuctResult, 'staticServices' | 'services' | 'designs' | 'selected'>): DuctUnitDiagnosis[] {
  const out: DuctUnitDiagnosis[] = [];
  for (const service of auto.staticServices) {
    const unreached = service.unreached;
    if (!unreached) continue;
    const add = (why: DuctUnitDiagnosis['why'], ids: readonly string[]) => { if (ids.length) out.push({ service: service.service, why, terminalIds: [...ids] }); };
    add('behind', unreached.behind);
    add('under-main', unreached.underMain);
    add('stranded', unreached.stranded);
    add('overloaded', unreached.overloaded);
  }
  // A design with errors: where each clash or failed check is (the terminal nearest it is the one to move).
  const design = auto.designs[auto.selected];
  if (design && design.errors > 0) {
    for (const service of auto.services) {
      for (const issue of service.issues) {
        if (issue.severity !== 'error' || !issue.point) continue;
        out.push({ service: service.service, why: 'clash', terminalIds: [], point: issue.point });
      }
    }
  }
  return out;
}

/** The services of a design that have no layout. */
const unbuiltServices = (auto: Pick<AutoDuctResult, 'staticServices'>) => auto.staticServices
  .filter((service) => service.issues.some((issue) => issue.code === 'DU_AUTO_NO_LAYOUT')).map((service) => service.service);

/** Whether a design can be proposed: every service laid out, and no errors. */
function proposable(auto: AutoDuctResult): boolean {
  const design = auto.designs[auto.selected];
  return Boolean(design && auto.runs.length && design.errors === 0 && !unbuiltServices(auto).length);
}

/**
 * Whether a unit's ducts might be laid bare where they could not be insulated: not where the void is short by more
 * than the insulation takes, nor where every terminal named is behind its collar or has too much air for its neck.
 */
export function bareMayBeLaid(auto: Pick<AutoDuctResult, 'staticServices'>, settings: InsulationAirSettings): boolean {
  for (const service of auto.staticServices) {
    const shortfall = service.voidShortfall;
    const takes = 2 * insulationThicknessFor(service.service, settings) + INSULATION_AIR_MM;
    if (shortfall && (shortfall.neededSoffitMm === null || shortfall.neededSoffitMm - shortfall.soffitMm > takes)) return false;
    const unreached = service.unreached;
    if (unreached && (unreached.behind.length || unreached.overloaded.length) && !unreached.stranded.length && !unreached.underMain.length) return false;
  }
  return true;
}

/**
 * A change that puts a unit right: a quarter turn so its collars face its
 * terminals (a duct leaves a collar forwards); the terminals a service needs
 * for the unit's airflow (each neck within its velocity limit).
 */
export type AutoRouteDuctAdvice =
  | { kind: 'turn-unit'; angleDeg: 90 | 180 | 270; ahead: number; aheadNow: number; total: number; message: string }
  | { kind: 'add-terminals'; service: DuctService; neckMm: number; total: number; current: number; airflowM3h: number; message: string }
  /** No ducted return reaches its grilles: its return air through the ceiling void instead (ceilingReturn.ts). */
  | { kind: 'ceiling-return'; message: string }
  /** The void far too shallow for its ducts (not searched): the soffit raised to the level they need (raiseSoffitCommand). */
  | { kind: 'raise-soffit'; soffitMm: number; neededSoffitMm: number; message: string };

/** Of a unit's services the void could not take, the one that needs the highest soffit (one that no void would do first). */
export function deepestShortfall(shortfalls: readonly VoidShortfall[]): VoidShortfall {
  return shortfalls.reduce((best, shortfall) => {
    if (shortfall.neededSoffitMm === null) return best.neededSoffitMm === null ? best : shortfall;
    return best.neededSoffitMm !== null && shortfall.neededSoffitMm > best.neededSoffitMm ? shortfall : best;
  });
}

/**
 * The advice for one unit, from its terminals, its airflow and what the design found (`shortfalls`: its services the
 * void could not take, ductAutoLayout's VoidShortfall).
 */
export function unitAdvice(unit: HvacElement, terminals: readonly HvacElement[], airflowM3h: number, diagnostics: readonly AutoDuctIssue[],
  tag: string, settings: DuctDesignSettings, shortfalls: readonly VoidShortfall[] = []): AutoRouteDuctAdvice[] {
  const advice: AutoRouteDuctAdvice[] = [];
  // A void too shallow for its ducts first: nothing else can be laid until it is deeper (the highest level any of its
  // services needs).
  const needs = shortfalls.filter((shortfall) => shortfall.neededSoffitMm !== null);
  if (needs.length) {
    const deepest = deepestShortfall(needs);
    advice.push({
      kind: 'raise-soffit', soffitMm: deepest.soffitMm, neededSoffitMm: deepest.neededSoffitMm!,
      message: deepest.binding === 'terminals'
        ? `${tag}: raise the soffit to ${deepest.neededSoffitMm} mm or higher (now ${deepest.soffitMm} mm), for its terminals' boxes and its ${legLabel(deepest.main!)} ${deepest.service} main over them.`
        : `${tag}: raise the soffit to ${deepest.neededSoffitMm} mm or higher (now ${deepest.soffitMm} mm), for its ${legLabel(deepest.main!)} ${deepest.service} main `
          + 'and the runouts under it.',
    });
  }
  // Terminals behind a collar: none reached (no layout), or some reached round the unit (doubling back).
  if (diagnostics.some((issue) => issue.code === 'DU_AUTO_BEHIND_COLLAR' || (issue.code === 'DU_AUTO_DOUBLE_BACK' && issue.behindCollar))) {
    const turn = unitTurnToFaceTerminals(unit, terminals);
    if (turn) {
      const after = turn.ahead === turn.total ? `all ${turn.total} of its terminals are` : `${turn.ahead} of its ${turn.total} terminals are`;
      advice.push({ kind: 'turn-unit', angleDeg: turn.angleDeg, ahead: turn.ahead, aheadNow: turn.aheadNow, total: turn.total,
        message: `Turn ${tag} ${turn.angleDeg}°: ${after} then ahead of their collars (${turn.aheadNow === 0 ? 'none are' : `${turn.aheadNow} ${turn.aheadNow === 1 ? 'is' : 'are'}`} now).` });
    }
  }
  for (const service of ['supply', 'return'] as const) {
    const short = terminalShortfall(terminals, service, airflowM3h, settings);
    if (!short) continue;
    const each = `${Math.round(short.perTerminalM3h).toLocaleString('en-US')} m³/h each`;
    const needed = short.needed.map((entry) => `${entry.count} × Ø${entry.neckMm}${entry.faceMm ? ` (${entry.faceMm.widthMm} × ${entry.faceMm.depthMm})` : ''}`).join(' or ');
    advice.push({
      kind: 'add-terminals', service, neckMm: short.needed[0]!.neckMm, total: short.needed[0]!.count, current: short.count, airflowM3h,
      message: `${tag} ${service}: ${Math.round(airflowM3h).toLocaleString('en-US')} m³/h through ${short.count} × Ø${short.neckMm} is ${each}, `
        + `${short.velocityMs.toFixed(1)} m/s in the neck (limit ${short.capMs} m/s). It needs at least ${needed} ${service === 'supply' ? 'diffusers' : 'return grilles'}.`,
    });
  }
  // A return no clean ducted layout reaches (none, or only with errors) while the supply's is clean, and nothing above
  // puts it right: its air through the ceiling void instead (the unit is then laid with its supply).
  const fails = (service: DuctService) => diagnostics.some((issue) => issue.service === service && (issue.code === 'DU_AUTO_NO_LAYOUT' || issue.severity === 'error'));
  if (fails('return') && !fails('supply') && !returnsThroughCeiling(unit)
    && !advice.some((entry) => entry.kind === 'turn-unit' || (entry.kind === 'add-terminals' && entry.service === 'return'))) {
    advice.push({
      kind: 'ceiling-return',
      message: `${tag} return: no ducted layout reaches its grilles. Its return air can come back through the ceiling void instead: `
        + 'the grilles open into it, no return ducts (the void must suit a return-air plenum).',
    });
  }
  return advice;
}

export interface AutoRouteDuctResult {
  elementsToAdd: HvacElement[];
  removeElementIds: string[];
  /** Terminals whose plenum-box spigot a design turns, as they will be. */
  terminalUpdates: HvacElement[];
  units: AutoRouteDuctUnit[];
  issues: string[];
  /** Explicitly selected, unserved terminals with no assignable unit/collar. */
  unservedTerminalIds?: string[];
  /**
   * Units whose collar already has a duct (Rebuild existing off) while terminals are left without for it: those
   * assigned to the unit, and those only it could take (its room's, never another room's). The duct there stays.
   */
  busyCollars?: Array<{ unitId: string; service: DuctService; portId: string; terminalIds: string[] }>;
  /** The ducted units turned to face their terminals (this result is designed with them turned), and those kept as placed. */
  unitTurns?: { turns: UnitTurn[]; kept: UnitKept[] };
}

/** Why a unit keeps no ducts, in a sentence: what its checks say first (its notes start with the advice). */
export function ductLeftOutReason(unit: Pick<AutoRouteDuctUnit, 'diagnostics' | 'notes' | 'advice'>): string {
  const error = unit.diagnostics?.find((issue) => issue.severity === 'error');
  return error?.message ?? unit.notes.find((note) => !unit.advice?.some((entry) => entry.message === note)) ?? unit.notes[0]
    ?? 'No duct layout could be built for its terminals.';
}

export interface AutoRouteDuctProgress {
  stage: string;
  completed: number;
  total: number;
}

function servedTerminals(scene: readonly HvacElement[], except: ReadonlySet<string>): Set<string> {
  const served = new Set<string>();
  for (const element of scene) {
    if (!isDuctElement(element) || except.has(element.id)) continue;
    const end = readDuctRunSpec(element)?.end;
    if (end?.kind === 'terminal') served.add(end.terminalId);
  }
  return served;
}

/** The duct runs that start at a unit's collar (`portId`). */
export function collarRuns(scene: readonly HvacElement[], unitId: string, portId: string): HvacElement[] {
  return scene.filter((element) => {
    if (!isDuctElement(element)) return false;
    const start = readDuctRunSpec(element)?.start;
    return start?.kind === 'unit-port' && start.unitId === unitId && start.portId === portId;
  });
}

function cross(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Proper crossing of two plan segments (touching ends do not count). */
function segmentsCross(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return ((d1 > 1e-6 && d2 < -1e-6) || (d1 < -1e-6 && d2 > 1e-6)) && ((d3 > 1e-6 && d4 < -1e-6) || (d3 < -1e-6 && d4 > 1e-6));
}

/** How many times each service's runs cross a wall's centreline. */
export function ductWallCrossings(runs: readonly HvacElement[], walls: AutoRouteDuctOptions['walls'] = []): Map<DuctService, number> {
  const out = new Map<DuctService, number>();
  for (const run of runs) {
    const spec = readDuctRunSpec(run);
    if (!spec) continue;
    for (let index = 1; index < spec.path.length; index += 1) {
      const a = spec.path[index - 1]!;
      const b = spec.path[index]!;
      for (const wall of walls) {
        if (segmentsCross(a, b, wall.startPoint, wall.endPoint)) out.set(spec.service, (out.get(spec.service) ?? 0) + 1);
      }
    }
  }
  return out;
}

/** Codes of the duct shapes, as the progress bar's numbers carry them. */
const DUCT_SHAPE_CODES: Record<string, number> = { rectangular: 1, rect: 2, round: 3, optimal: 4 };

/** A unit as the progress line names it: its label, else its model without the maker's words ("FDUM140VH"). */
function shortUnitName(unit: HvacElement): string {
  if (unit.label) return unit.label;
  const model = unit.modelLabel?.trim();
  if (!model) return 'unit';
  return model.split(/\s+/).find((word) => /\d/.test(word)) ?? model;
}

function sectionText(section: { widthMm: number; heightMm: number; diameterMm?: number } | undefined): string {
  if (!section) return '—';
  return section.diameterMm ? `Ø${section.diameterMm}` : `${section.widthMm}×${section.heightMm}`;
}

export function planAutoRouteDucts(
  scene: readonly HvacElement[],
  services: AutoRouteDuctServices,
  options: AutoRouteDuctOptions,
  onProgress: (progress: AutoRouteDuctProgress) => void = () => undefined,
  /** Each unit's design time in the run (ductUnitClock.ts): shared with Auto route's later passes; absent, this plan's own. */
  clock: DuctUnitClock = newDuctUnitClock(),
): AutoRouteDuctResult {
  const result: AutoRouteDuctResult = { elementsToAdd: [], removeElementIds: [], terminalUpdates: [], units: [], issues: [] };
  const wanted = (['supply', 'return'] as const).filter((service) => services[service]);
  if (!wanted.length) return result;
  const allUnits = scene.filter(isAirSystemUnit);
  const pickedTerminals = options.scope === 'selection' && options.terminalIds?.length ? new Set(options.terminalIds) : null;
  // Selected terminals bring the units whose air systems hold them.
  const systemsBefore = analyseAirSystems(scene, options.rooms);
  const ownersOfPicked = pickedTerminals ? [...pickedTerminals].map((id) => systemsBefore.byTerminal.get(id)?.unitId).filter((id): id is string => Boolean(id)) : [];
  const pickedUnits = options.scope === 'selection' && (options.unitIds?.length || ownersOfPicked.length)
    ? new Set([...(options.unitIds ?? []), ...ownersOfPicked]) : null;
  if (options.scope === 'selection' && !pickedUnits && !pickedTerminals) return result;
  // The units with the most air are designed first: their ducts are the largest and the least free to move.
  const units = (pickedUnits ? allUnits.filter((unit) => pickedUnits.has(unit.id)) : allUnits);
  const terminalPorts = new Map(listTerminalPorts(scene).map((port) => [port.unitId, port]));
  if (!units.length) {
    if (pickedTerminals) {
      const alreadyServed = servedTerminals(scene, new Set());
      result.unservedTerminalIds = scene.filter(element => isDuctTerminalElement(element)
        && pickedTerminals.has(element.id) && !alreadyServed.has(element.id)
        && wanted.includes(terminalPorts.get(element.id)?.kind as DuctService)).map(element => element.id);
      if (result.unservedTerminalIds.length) result.issues.push('Ducts: no ducted unit to serve the selected terminals — select the unit as well.');
    }
    return result;
  }

  // The collars each unit can take ducts on, and what replacing them removes.
  const ports = listAirPorts(scene);
  const collars = new Map<string, { unit: HvacElement; lip: { x: number; y: number }; removeIds: string[] }>();
  const replaced = new Set<string>();
  const occupied: string[] = [];
  for (const unit of units) {
    for (const service of wanted) {
      const port = ports.find((candidate) => candidate.unitId === unit.id && candidate.kind === service);
      if (!port) continue;
      const existing = collarRuns(scene, unit.id, port.portId);
      if (existing.length && !options.rebuildExisting) {
        occupied.push(`${unit.label || 'Unit'} ${service}`);
        continue;
      }
      const removeIds = existing.flatMap((run) => removalTree(run.id, scene));
      for (const id of removeIds) replaced.add(id);
      collars.set(`${unit.id}|${service}`, { unit, lip: port.lip, removeIds });
    }
  }

  // Kept duct connections already satisfy the selection. Rebuild removes
  // their served status through `replaced`; never connect one terminal twice.
  const served = servedTerminals(scene, replaced);
  const terminals = scene.filter((element) => isDuctTerminalElement(element)
    && !served.has(element.id) && (!pickedTerminals || pickedTerminals.has(element.id))
    && wanted.includes(terminalPorts.get(element.id)?.kind as DuctService));
  // Which unit serves each terminal: the one its air system names (its assignment, else the unit whose duct
  // it was on before a rebuild); the rest are shared out among the units in scope, balanced by airflow.
  const assigned = new Map<string, HvacElement[]>();
  const tags = airSystemTags(scene);
  const inScope = new Set(units.map((unit) => unit.id));
  const unitIds = new Set(allUnits.map((unit) => unit.id));
  const formerly = servingUnits(scene);
  const collarBusy: string[] = [];
  const busy = new Map<string, { unitId: string; service: DuctService; portId: string; terminalIds: string[] }>();
  /** `terminalId` is left for the duct already on `owner`'s collar of its service, where there is one. */
  const leftAtBusyCollar = (terminalId: string, owner: string, service: DuctService) => {
    const port = ports.find((candidate) => candidate.unitId === owner && candidate.kind === service);
    if (!port || !collarRuns(scene, owner, port.portId).length) return;
    const key = `${owner}|${service}`;
    const entry = busy.get(key) ?? { unitId: owner, service, portId: port.portId, terminalIds: [] };
    entry.terminalIds.push(terminalId);
    busy.set(key, entry);
  };
  const pending: HvacElement[] = [];
  for (const terminal of terminals) {
    const service = terminalPorts.get(terminal.id)!.kind;
    const assignedTo = readAirSystemAssignment(terminal);
    const owner = assignedTo && unitIds.has(assignedTo) ? assignedTo : formerly.get(terminal.id)?.unitId ?? null;
    if (!owner) { pending.push(terminal); continue; }
    // Another unit's terminal, and that unit is not being designed: left for it.
    if (!inScope.has(owner)) continue;
    if (!collars.has(`${owner}|${service}`)) {
      collarBusy.push(`${terminal.label} (${tags.get(owner) ?? 'its unit'} ${service})`);
      leftAtBusyCollar(terminal.id, owner, service as DuctService);
      continue;
    }
    assigned.set(owner, [...(assigned.get(owner) ?? []), terminal]);
  }
  let orphans = 0;
  if (pending.length) {
    const problem = assignmentProblemFromScene(scene, options.rooms ?? [], options.walls ?? [], { unitIds: [...inScope], terminalIds: pending.map((terminal) => terminal.id) });
    // Only collars this run may take ducts on.
    for (const candidate of problem.units) {
      for (const service of ['supply', 'return'] as const) if (!collars.has(`${candidate.id}|${service}`)) delete candidate.collars[service];
    }
    // Automatic: never another room's terminals unasked (cross-room service is the designer's assignment).
    const solved = solveAirSystemAssignment(problem.units, problem.terminals, problem.walls, { ...assignmentOptions(options.settings), adoptRoomsWithoutUnit: false });
    const byId = new Map(pending.map((terminal) => [terminal.id, terminal]));
    for (const entry of solved.assignments) assigned.set(entry.unitId, [...(assigned.get(entry.unitId) ?? []), byId.get(entry.terminalId)!]);
    orphans = solved.unassignable.length;
    if (pickedTerminals) for (const entry of solved.unassignable) (result.unservedTerminalIds ??= []).push(entry.terminalId);
    // Of those, the ones a unit would take but for the duct already on its collar (never another room's unit).
    if (orphans && occupied.length) {
      const withBusy = assignmentProblemFromScene(scene, options.rooms ?? [], options.walls ?? [],
        { unitIds: [...inScope], terminalIds: solved.unassignable.map((entry) => entry.terminalId) });
      const takers = solveAirSystemAssignment(withBusy.units, withBusy.terminals, withBusy.walls, { ...assignmentOptions(options.settings), adoptRoomsWithoutUnit: false });
      for (const entry of takers.assignments) leftAtBusyCollar(entry.terminalId, entry.unitId, terminalPorts.get(entry.terminalId)!.kind as DuctService);
    }
  }
  if (busy.size) result.busyCollars = [...busy.values()];
  if (occupied.length && (pickedUnits || collarBusy.length || orphans)) {
    result.issues.push(`Ducts: ${occupied.join(', ')} already ${occupied.length === 1 ? 'has' : 'have'} a duct — tick Rebuild existing ducts to replace ${occupied.length === 1 ? 'it' : 'them'}.`);
  }
  if (orphans && pickedTerminals) {
    result.issues.push(`Ducts: ${orphans} selected terminal${orphans === 1 ? ' has' : 's have'} no ducted unit with a free collar of its service to serve it.`);
  }
  // A unit whose return air comes back through the ceiling void: its return grilles get no ducts (they open into the
  // void, ceilingReturn.ts), with those of its air system open already; its supply is designed as any other's.
  const ceiling = new Map<string, HvacElement[]>();
  for (const unit of units) {
    if (!returnsThroughCeiling(unit)) continue;
    const group = assigned.get(unit.id) ?? [];
    const returns = group.filter((terminal) => terminalPorts.get(terminal.id)!.kind === 'return');
    const open = (systemsBefore.systems.find((system) => system.unit.id === unit.id)?.return.members ?? []).map((member) => member.terminal)
      .filter((terminal) => !returns.some((other) => other.id === terminal.id));
    ceiling.set(unit.id, [...returns, ...open]);
    const rest = group.filter((terminal) => !returns.includes(terminal));
    if (rest.length) assigned.set(unit.id, rest);
    else assigned.delete(unit.id);
  }

  const airflowOf = (unit: HvacElement) => basisAirflowM3h(unit, { airflowM3h: null, fanSpeed: options.fanSpeed }).airflowM3h ?? 0;
  const queue = units.filter((unit) => assigned.has(unit.id))
    .sort((a, b) => airflowOf(b) - airflowOf(a) || assigned.get(b.id)!.length - assigned.get(a.id)!.length || a.id.localeCompare(b.id));
  // The progress bar's pieces: each unit of the pass, with what its design time is expected from, and the most it may
  // take (`limit`, ms: what is left of its time, ductUnitClock.ts), which the bar never says more than.
  const workOf = (unit: HvacElement, index: number, count: number, limitMs = Math.max(0, options.settings.autoTimeBudgetMs - (clock.spentMs.get(unit.id) ?? 0))) => {
    const group = assigned.get(unit.id)!;
    const supply = group.filter((terminal) => terminalPorts.get(terminal.id)!.kind === 'supply').length;
    return {
      supply, return: group.length - supply, index, units: count, airflow: Math.round(airflowOf(unit)),
      shape: DUCT_SHAPE_CODES[options.shape] ?? 0, exact: options.settings.autoExactTerminals, walls: options.walls?.length ?? 0,
      rooms: options.rooms?.length ?? 0, elements: scene.length, limit: Math.round(limitMs),
    };
  };
  const declareUnits = (order: readonly HvacElement[]) => order.map((unit, index) => (workHeard() ? declareWork(`u:${unit.id}`, 'duct-unit', workOf(unit, index, order.length)) : null));
  /** Plans read the building they are made for (a run's walls: its sleeves and fire dampers). */
  const inBuilding = <T>(work: () => T): T => withActiveDuctBuilding(ductWallsFromInputs(options.walls ?? []), options.rooms ?? [], work);
  /** Designs the units one after another in `order`, each around the ducts proposed before it; `why` says why this pass. */
  const designPass = (order: readonly HvacElement[], why: string, pieces: ReadonlyArray<string | null>): DuctPass => {
    const pass: DuctPass = { units: [], elementsToAdd: [], removeElementIds: [], terminalUpdates: [] };
    let working: HvacElement[] = [...scene];
    order.forEach((unit, index) => {
      const label = unit.label || unit.modelLabel || 'Unit';
      // The count first: a narrow progress line still shows it.
      onProgress({ stage: `unit ${index + 1} of ${order.length} · ${shortUnitName(unit)}${why ? ` (${why})` : ''}`, completed: index, total: order.length });
      const piece = pieces[index] ?? null;
      if (piece) beginWork(piece);
      const group = assigned.get(unit.id)!;
      const kinds = new Set(group.map((terminal) => terminalPorts.get(terminal.id)!.kind));
      // The unit's own design criteria, else the strictest of the rooms its terminals are in, else the project's.
      const { settings, criteria } = unitCriteria(options.settings, unit, { scene: working, rooms: options.rooms ?? [], terminalIds: group.map((terminal) => terminal.id) });
      // The project's sizing method: constant friction at its friction rates and velocity limits, or the life-cycle optimum.
      const constantFriction = settings.autoSizingMethod === 'constant-friction';
      // Its return through the ceiling void: no return ducts; its grilles (an equal share each) and the void on its fan.
      const throughCeiling = returnsThroughCeiling(unit);
      const ceilingGrilles = ceiling.get(unit.id) ?? [];
      const ceilingPa = throughCeiling
        ? ceilingReturnPa(ceilingGrilles.map((grille) => ({ spec: readDuctTerminalSpec(grille)!, airflowM3h: airflowOf(unit) / Math.max(1, ceilingGrilles.length) })), settings)
        : 0;
      // The unit's time left in this run, shared by every design below (ductUnitClock.ts).
      const unitStarted = Date.now();
      const deadline = unitDeadline(clock, unit.id, settings.autoTimeBudgetMs, unitStarted);
      const designedBy = (by: DuctDesignSettings) => generateAutoDuctInShape(working, {
        unitId: unit.id, terminalIds: group.map((terminal) => terminal.id), fanSpeed: options.fanSpeed, layout: 'auto',
        services: { supply: kinds.has('supply'), return: kinds.has('return') }, rebuildExisting: options.rebuildExisting, shape: options.shape,
        ...(ceilingPa ? { outsideEspPa: ceilingPa } : {}),
        ...(options.walls ? { walls: options.walls } : {}),
        ...(options.rooms ? { rooms: options.rooms } : {}),
        ...(constantFriction ? {
          sizing: {
            // Where a new design starts: with design criteria, one friction rate the main keeps within its limit.
            supply: initialSizingBasis(by, 'supply', airflowOf(unit), options.fanSpeed),
            return: initialSizingBasis(by, 'return', airflowOf(unit), options.fanSpeed),
          },
        } : {}),
      }, by, deadline);
      let auto = designedBy(settings);
      // No insulated layout fits: bare, and insulated below wherever there is room (a unit is never left without ducts
      // for its insulation). Only with time left: an insulated search the clock stopped says nothing of the insulation.
      let laidBare = false;
      let designPiece = piece;
      if (settings.defaultConstruction === 'gi-nbr' && !proposable(auto) && bareMayBeLaid(auto, settings) && Date.now() < deadline) {
        onProgress({ stage: `unit ${index + 1} of ${order.length} · ${shortUnitName(unit)} (bare, to insulate where there is room)`, completed: index, total: order.length });
        if (piece) {
          endWork(piece);
          designPiece = declareWork(`b:${unit.id}`, 'duct-unit', workOf(unit, index, order.length, Math.max(0, deadline - Date.now())));
          beginWork(designPiece);
        }
        const bare = designedBy(settingsWithInsulation(settings, 'bare'));
        if (proposable(bare)) {
          auto = bare;
          laidBare = true;
        }
      }
      recordUnitTime(clock, unit.id, unitStarted, deadline);
      const design = auto.designs[auto.selected] ?? null;
      // A unit is designed as a whole: a service whose terminals have no layout keeps the other's layout out too,
      // never a silent return-only (or supply-only) proposal.
      const unbuilt = unbuiltServices(auto);
      const canPropose = proposable(auto);
      const diagnostics = [...new Map([...auto.issues, ...auto.services.flatMap((service) => service.issues)]
        // A rejected candidate has not turned any terminal. Do not report its
        // speculative spigot adjustments as completed changes.
        .filter((issue) => canPropose || issue.code !== 'DU_AUTO_SPIGOT')
        .map((issue) => [`${issue.code}|${issue.severity}|${issue.message}`, issue])).values()];
      const messages = [...new Set(diagnostics
        // (And a zoned design's zones: how many, off which mains.)
        // (And a whole layout that is not free of faults: why it was taken all the same.)
        // (And what the tidy pass fed again from the duct beside it: optimizer/designTidy.ts.)
        // (And a plain trunk, one take-off a terminal, kept because nothing better could be built: why.)
        .filter((issue) => issue.severity !== 'info' || issue.code === 'DU_AUTO_SPIGOT' || issue.code === 'DU_AUTO_ZONED' || issue.code === 'DU_AUTO_LAYOUT_FEWER'
          || issue.code === 'DU_AUTO_TIDY' || issue.code === 'DU_AUTO_PLAIN_TRUNK' || issue.code === 'DU_AUTO_BULLHEAD')
        .map((issue) => issue.message))];
      const unitResult: AutoRouteDuctUnit = {
        unitId: unit.id, unitLabel: label, status: 'kept', services: [], requiredEspPa: auto.requiredEspPa, maxEspPa: auto.maxEspPa,
        firstCost: design?.firstCost ?? null, lifeCycleCost: design?.lifeCycleCost ?? null, currency: auto.currency, runIds: [],
        exact: auto.certificate?.exact ?? null, notes: messages, diagnostics, terminalIds: group.map(terminal => terminal.id),
        ...(canPropose ? {} : (() => { const diagnosis = ductUnitDiagnosis(auto); return diagnosis.length ? { diagnosis } : {}; })()),
        tag: tags.get(unit.id) ?? label,
        supplyTerminals: group.filter((terminal) => terminalPorts.get(terminal.id)!.kind === 'supply').length,
        returnTerminals: throughCeiling ? ceilingGrilles.length : group.filter((terminal) => terminalPorts.get(terminal.id)!.kind === 'return').length,
      };
      unitResult.services = auto.services.filter((service) => service.runs.length).map((service) => ({
        service: service.service,
        layout: `${layoutText(service)}${auto.sizing?.[service.service] ? ` · constant friction ${auto.sizing[service.service]!.frictionPaPerM.toFixed(2)} Pa/m` : ''}`,
        trunk: sectionText(service.trunkSections[0]),
        terminals: service.terminals.length,
        indexPa: service.pressure?.indexPa ?? null,
      }));
      if (!design || !auto.runs.length) {
        unitResult.notes = messages.length ? messages : ['No duct layout could be built for its terminals.'];
      } else if (unbuilt.length) {
        const built = unitResult.services.map((service) => service.service).filter((service) => !unbuilt.includes(service));
        unitResult.notes = [`No ${unbuilt.join(' or ')} layout${built.length ? `, so its ${built.join(' and ')} layout is not applied on its own` : ''}: the unit is left as it is.`, ...messages];
      } else if (design.errors > 0) {
        unitResult.notes = [`Its best design still has ${design.errors} issue${design.errors === 1 ? '' : 's'}; left as it is — study it in the Auto duct card.`, ...messages];
      } else {
        unitResult.status = 'designed';
        unitResult.runIds = auto.runs.map((run) => run.id);
        // The terminals its ducts serve that no system held join its air system, with the runs (one undo); its return
        // grilles through the ceiling join it too, open to the void (no box, no spigot).
        const opened = ceilingGrilles.flatMap((grille) => {
          const joined = readAirSystemAssignment(grille) === unit.id ? grille : { ...grille, properties: { ...grille.properties, airSystem: { unitId: unit.id } } };
          const open = withOpenToVoid(joined, true);
          return open === grille ? [] : [open];
        });
        const terminalUpdates = [...withSystemAssignments(auto.terminalUpdates, auto.runs, working, unit.id), ...opened];
        // Each system keeps how it was first sized (dated when the preview is applied).
        const recorded = withInitialSizingRecords({
          fanSpeed: auto.fanSpeed, airflowM3h: auto.airflowM3h, airflowSource: auto.airflowSource,
          runs: auto.runs, removeIds: auto.removeIds, terminalUpdates: auto.terminalUpdates, services: auto.services, shape: auto.shape,
        }, working, settings, 'auto-route');
        const removed = new Set(auto.removeIds);
        const laidIn = withReplaced(working.filter((element) => !removed.has(element.id)), terminalUpdates);
        // A door beside each fire damper its ducts have, so it is drawn and listed (priced with the damper already).
        const dampered = auto.services.some((service) => service.plans.some((plan) => plan.penetrations.some((penetration) => penetration.fireDamper)));
        const doors = dampered ? inBuilding(() => withFireDamperDoors(recorded, laidIn, settings)) : null;
        const laid = doors?.runs ?? recorded;
        if (doors && unitResult.firstCost !== null) unitResult.firstCost += doors.addedCost;
        if (doors && unitResult.lifeCycleCost !== null) unitResult.lifeCycleCost += doors.addedCost;
        // Laid bare because no insulated layout fits: insulated wherever there is room.
        const clad = laidBare ? inBuilding(() => insulationChange([...laidIn, ...laid], laid.map((run) => run.id), 'nbr', { settings })) : null;
        const cladRuns = new Map((clad?.runs ?? []).map((run) => [run.id, run]));
        const runs = clad ? laid.map((run) => cladRuns.get(run.id) ?? run) : laid;
        if (clad) {
          if (unitResult.firstCost !== null) unitResult.firstCost += clad.cost;
          if (unitResult.lifeCycleCost !== null) unitResult.lifeCycleCost += clad.cost;
          unitResult.insulation = { to: 'nbr', laidBare: true, short: clad.short };
          unitResult.notes.unshift(`No layout takes the insulation of all its ducts here: laid bare, then insulated where there is room (${clad.insulated} of ${laid.length} ducts).`);
        }
        const planOf = (id: string) => (cladRuns.has(id) ? inBuilding(() => getDuctRunPlan(cladRuns.get(id)!, [...laidIn, ...runs], settings)) : doors?.plans.get(id)) ?? null;
        const services: DesignedService[] = auto.services.filter((service) => service.runs.length).map((service) => {
          const ids = new Set(service.runs.map((run) => run.id));
          return { service: service.service, runs: runs.filter((run) => ids.has(run.id)), plans: service.plans.map((plan) => planOf(plan.elementId) ?? plan) };
        });
        // The walls its ducts pass through (a unit serving several rooms): each a sleeve, and a fire damper where one goes.
        for (const service of services) {
          const penetrations = service.plans.flatMap((plan) => plan.penetrations);
          if (!penetrations.length) continue;
          const dampers = penetrations.filter((penetration) => penetration.fireDamper).length;
          const drawn = service.plans.reduce((sum, plan) => sum + doorsBesideDampers(plan).size, 0);
          const doorWords = drawn === 0 ? '' : drawn < dampers ? ` (an access door drawn beside ${drawn} of them)` : dampers === 1 ? ' with its access door' : ', an access door beside each';
          unitResult.notes.unshift(`The ${service.service} duct passes through ${penetrations.length === 1 ? 'a wall' : `${penetrations.length} walls`}: `
            + `${penetrations.length === 1 ? 'a sleeve' : `${penetrations.length} sleeves`}${dampers ? `, ${dampers === 1 ? 'a fire damper' : `${dampers} fire dampers`}${doorWords}` : ', no fire dampers'} (see the penetration schedule).`);
        }
        unitResult.accessories = inBuilding(() => ductUnitAccessories(unit, services, { criteria, airflowM3h: auto.airflowM3h ?? airflowOf(unit), scene: [...laidIn, ...runs], settings }));
        pass.elementsToAdd.push(...runs);
        pass.removeElementIds.push(...auto.removeIds);
        pass.terminalUpdates.push(...terminalUpdates);
        working = [...laidIn, ...runs];
      }
      // (First of its notes: it says how the unit's return works at all.)
      if (throughCeiling) unitResult.notes.unshift(ceilingReturnNote(ceilingGrilles.length, ceilingPa));
      // What puts the unit right, ahead of the notes: it is what to do.
      const shortfalls = auto.staticServices.flatMap((service) => (service.voidShortfall ? [service.voidShortfall] : []));
      const advice = unitAdvice(unit, group, auto.airflowM3h ?? airflowOf(unit), diagnostics, unitResult.tag ?? label, settings, shortfalls);
      if (shortfalls.length && unitResult.status !== 'designed') unitResult.ceiling = deepestShortfall(shortfalls);
      if (advice.length) {
        unitResult.advice = advice;
        unitResult.notes = [...advice.map((entry) => entry.message), ...unitResult.notes.filter((note) => !advice.some((entry) => entry.message === note))];
      }
      pass.units.push(unitResult);
      if (designPiece) endWork(designPiece);
    });
    return pass;
  };
  // (A second pass may follow, below: it is part of the plan from the start.)
  const secondPiece = workHeard() && queue.length > 1 ? declareWork('second', 'duct-pass', { units: queue.length }, { maybe: true }) : null;
  let chosen = designPass(queue, '', declareUnits(queue));
  // A unit boxed in by the ducts proposed before it: once more, with such units first; the better pass is kept.
  const boxed = boxedInUnits(chosen.units);
  if (!boxed.length && secondPiece) skipWork(secondPiece);
  if (boxed.length) {
    const byId = new Map(queue.map((unit) => [unit.id, unit]));
    const order = [...boxed, ...queue.map((unit) => unit.id).filter((id) => !boxed.includes(id))].map((id) => byId.get(id)!);
    if (secondPiece) beginWork(secondPiece);
    const second = designPass(order, 'second pass, boxed-in units first', declareUnits(order));
    if (secondPiece) endWork(secondPiece);
    if (betterDuctPass(second, chosen)) {
      for (const unit of second.units) {
        if (boxed.includes(unit.unitId)) unit.notes.unshift('Designed before the other units, on a second pass: on the first, the ducts proposed for units designed before it boxed it in.');
      }
      chosen = second;
    }
  }
  result.units.push(...chosen.units);
  result.elementsToAdd.push(...chosen.elementsToAdd);
  result.removeElementIds.push(...chosen.removeElementIds);
  result.terminalUpdates.push(...chosen.terminalUpdates);
  for (const unit of chosen.units) for (const note of unit.notes) result.issues.push(`${unit.unitLabel}: ${note}`);
  return result;
}

/**
 * A service's layout as the result names it: a zoned design by its mains and zones ("Zoned split main + branches (17
 * zones)"), one the whole-layout search laid by its main and branches ("Whole layout: straight main, 7 branches").
 */
function layoutText(service: { layout: AutoDuctLayoutKind | null; label?: string }): string {
  const whole = /^(Whole layout: .+? branch(?:es)?)\b/.exec(service.label ?? '');
  if (whole) return whole[1]!;
  const zoned = /^(Zoned [^(]+?)\s*\((\d+) zones?/.exec(service.label ?? '');
  if (zoned) return `${zoned[1]} (${zoned[2]} zone${zoned[2] === '1' ? '' : 's'})`;
  return service.layout ? AUTO_DUCT_LAYOUT_LABELS[service.layout] : '—';
}

/** One pass of the duct step: every unit in an order, each designed around the ducts proposed before it. */
export interface DuctPass {
  units: AutoRouteDuctUnit[];
  elementsToAdd: HvacElement[];
  removeElementIds: string[];
  terminalUpdates: HvacElement[];
}

/**
 * The units a second pass designs first: those whose best design failed on a
 * clash (DU_CLASH) after another unit's ducts had been proposed, so the order
 * may have boxed them in. A unit that failed first, or for another reason,
 * would fail the same way again.
 */
export function boxedInUnits(units: readonly AutoRouteDuctUnit[]): string[] {
  const boxed: string[] = [];
  let designedAhead = false;
  for (const unit of units) {
    if (unit.status === 'designed') designedAhead = true;
    else if (designedAhead && unit.diagnostics?.some((issue) => issue.code === 'DU_CLASH' && issue.severity === 'error')) boxed.push(unit.unitId);
  }
  return boxed;
}

/** The centreline length of proposed runs (mm). */
export function proposedDuctLengthMm(runs: readonly HvacElement[]): number {
  let total = 0;
  for (const run of runs) {
    const path = readDuctRunSpec(run)?.path ?? [];
    for (let index = 1; index < path.length; index += 1) {
      const a = path[index - 1]!;
      const b = path[index]!;
      total += Math.hypot(b.x - a.x, b.y - a.y, (b.z ?? 0) - (a.z ?? 0));
    }
  }
  return total;
}

/** Of two passes, the one that designs more units, then the one with less duct; the incumbent on a tie. */
export function betterDuctPass(candidate: Pick<DuctPass, 'units' | 'elementsToAdd'>, incumbent: Pick<DuctPass, 'units' | 'elementsToAdd'>): boolean {
  const designed = (pass: Pick<DuctPass, 'units'>) => pass.units.filter((unit) => unit.status === 'designed').length;
  if (designed(candidate) !== designed(incumbent)) return designed(candidate) > designed(incumbent);
  return proposedDuctLengthMm(candidate.elementsToAdd) < proposedDuctLengthMm(incumbent.elementsToAdd) - 1;
}

/** The scene as it will be once the duct proposal is applied. */
export function applyDuctProposal(scene: readonly HvacElement[], result: AutoRouteDuctResult | null): HvacElement[] {
  const turned = result?.terminalUpdates ?? [];
  if (!result || (!result.elementsToAdd.length && !result.removeElementIds.length && !turned.length)) return [...scene];
  const removed = new Set(result.removeElementIds);
  return [...withReplaced(scene.filter((element) => !removed.has(element.id)), turned), ...result.elementsToAdd];
}

/**
 * What the duct proposal was designed against: the whole drawing (everything
 * in it is an obstacle), wall geometry and duct settings. Apply refuses changes.
 */
export function ductSourceSignature(scene: readonly HvacElement[], settings: DuctDesignSettings, walls: AutoRouteDuctOptions['walls'] = []): string {
  const geometry = walls.map(wall => [wall.id, wall.startPoint, wall.endPoint, wall.thickness, wall.baseZ, wall.topZ, wall.structural, wall.material]);
  // Display settings (and the air-system checks) do not change a design: toggling them keeps the proposal.
  const text = JSON.stringify([scene, ductDesignSettingsKey(settings), geometry]);
  // FNV-1a, 32-bit, plus the length: a cheap fingerprint, not a security hash.
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${text.length.toString(36)}:${hash.toString(36)}`;
}
