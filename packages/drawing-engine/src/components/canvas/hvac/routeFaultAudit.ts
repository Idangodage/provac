/**
 * What is wrong with a route an Auto route proposes, worked out with the run (in its worker) so every reader says the
 * same: the review, the toolbar, a fix tested on a copy, Apply.
 *
 * A fault is:
 *  - whatever the drawing's own design checks would newly flag (error or warning) once the run is applied: the same
 *    list the drawing shows then. A duct the search kept "where nothing else fits", or a main's turn it counted as
 *    designed, is still flagged there, so it is a fault here; so is a section off its sizing rule
 *    (duct/ductRuleBreaks.ts);
 *  - what only the run knows: a warning of its own on a unit it designed (a duct deeper than its void, the fan's
 *    pressure short...), where the drawing's checks do not say that rule for that unit already;
 *  - an outdoor unit of the wrong size for the system whose lines the run lays: the drawing may have said it before,
 *    but these lines are sized and laid to it.
 *
 * Notes are not faults: what the search did, data a maker has not given, how a piece is fabricated.
 */
import type { HvacElement, Point2D } from '../../../types';
import type { VrfValidationIssue } from '../../../vrf/rules';

import { elementAnchor } from './checks/designCheckMarkers';
import { drawingDesignChecks, type DesignCheckSetting } from './checks/drawingDesignChecks';
import { connectionRatioMessage } from './connectionRatio';
import { readDuctRunSpec } from './duct/ductTypes';
import { pointAlong } from './duct/optimizer/designTree';
import type { RouteFault } from './routeFaults';
import { proposedDrawing, type UnifiedAutoRouteOptions, type UnifiedAutoRouteResult } from './unifiedAutoRoute';

/** Warnings that only tell: never a fault. */
const NOTES: ReadonlySet<string> = new Set([
  // What the search did, or why it found none (a unit with none is a problem, said as one).
  'DU_AUTO_CONNECTED', 'DU_AUTO_WHY', 'DU_AUTO_BEHIND_COLLAR',
  // The room over the collar: what it costs (a faster, flatter or deeper duct) is checked itself.
  'DU_AUTO_VOID',
  // Data a maker has not given.
  'DU_MOUTH_APPROX', 'BRANCH_PROFILE',
  // How a piece is fabricated (counted and priced as such).
  'DU_TEE_LONG', 'DU_INTERMEDIATE_REINF',
]);
/** The run's name for a rule the drawing's checks name otherwise (a section capped in its void is one off its rule). */
const SAME_RULE: Readonly<Record<string, string>> = { DU_AUTO_DOUBLE_BACK: 'DU_DOUBLE_BACK', DU_SIZE_CAPPED: 'DU_SIZE_OFF_RULE' };
const ruleOf = (code: string) => SAME_RULE[code] ?? code;

const isFault = (issue: Pick<VrfValidationIssue, 'code' | 'level'>) => (issue.level === 'error' || issue.level === 'warning') && !NOTES.has(issue.code);
const checkKey = (issue: VrfValidationIssue) => `${issue.code}|${issue.entityId ?? ''}|${issue.message}`;

function middleOf(element: HvacElement | undefined): Point2D | null {
  if (!element) return null;
  const path = readDuctRunSpec(element)?.path;
  if (path && path.length > 1) {
    const length = path.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - path[index]!.x, point.y - path[index]!.y), 0);
    const { point } = pointAlong({ vertices: path }, length / 2);
    return { x: point.x, y: point.y };
  }
  return elementAnchor(element);
}

/** Every fault of what `result` would lay on `scene` (the drawing it was made on). */
export function findRouteFaults(scene: HvacElement[], result: UnifiedAutoRouteResult, options: UnifiedAutoRouteOptions, drawing: DesignCheckSetting): RouteFault[] {
  const lays = (result.ducts?.elementsToAdd.length ?? 0) + (result.refrigerant ? result.refrigerant.elementsToAdd.length + result.refrigerant.updates.length : 0)
    + (result.condensate?.elementsToAdd.length ?? 0);
  if (!lays) return [];
  const proposed = proposedDrawing(scene, result, options);
  const byId = new Map(proposed.map((element) => [element.id, element]));
  const designed = (result.ducts?.units ?? []).filter((unit) => unit.status === 'designed');
  // The ducted unit an element's fault counts on: the unit itself, its terminal's, its run's.
  const unitOf = new Map<string, string>();
  for (const unit of designed) for (const id of [unit.unitId, ...unit.runIds, ...(unit.terminalIds ?? [])]) unitOf.set(id, unit.unitId);

  // What the run's own checks placed on the plan, for the drawing's checks that name only the run.
  const placed = new Map<string, Point2D[]>();
  for (const unit of designed) {
    for (const issue of unit.diagnostics ?? []) {
      if (!issue.point || !issue.runId) continue;
      const key = `${ruleOf(issue.code)}|${issue.runId}`;
      placed.set(key, [...(placed.get(key) ?? []), { x: issue.point.x, y: issue.point.y }]);
    }
  }

  const already = new Set(drawingDesignChecks(scene, drawing).filter(isFault).map(checkKey));
  const faults: RouteFault[] = [];
  const said = new Set<string>();
  for (const issue of drawingDesignChecks(proposed, drawing)) {
    if (!isFault(issue) || already.has(checkKey(issue))) continue;
    const entityId = issue.entityId ?? null;
    const unitId = (entityId && unitOf.get(entityId)) || null;
    const point = issue.point ? { x: issue.point.x, y: issue.point.y }
      : (entityId && placed.get(`${issue.code}|${entityId}`)?.shift()) || middleOf(entityId ? byId.get(entityId) : undefined);
    faults.push({ code: issue.code, level: issue.level as RouteFault['level'], message: issue.message, unitId, entityId, point });
    said.add(`${unitId ?? ''}|${issue.code}`);
  }

  for (const unit of designed) {
    for (const issue of unit.diagnostics ?? []) {
      if (issue.severity === 'info' || NOTES.has(issue.code) || said.has(`${unit.unitId}|${ruleOf(issue.code)}`)) continue;
      faults.push({
        code: ruleOf(issue.code), level: issue.severity, message: issue.message, unitId: unit.unitId, entityId: issue.runId ?? unit.unitId,
        point: issue.point ? { x: issue.point.x, y: issue.point.y } : middleOf(byId.get(issue.runId ?? unit.unitId)),
      });
    }
  }

  const refrigerant = result.refrigerant;
  if (refrigerant && (refrigerant.elementsToAdd.length || refrigerant.updates.length)) {
    for (const ratio of refrigerant.connectionRatios ?? []) {
      if (faults.some((fault) => fault.code === 'CONNECTION_RATIO' && fault.entityId === ratio.outdoorId)) continue;
      faults.push({ code: 'CONNECTION_RATIO', level: 'warning', message: connectionRatioMessage(ratio), unitId: null, entityId: ratio.outdoorId,
        point: middleOf(byId.get(ratio.outdoorId)) });
    }
  }
  return faults;
}

/** `result` with its faults. Where they cannot be worked out, that is its fault: a route unchecked is never "Ready". */
export function withRouteFaults(scene: HvacElement[], result: UnifiedAutoRouteResult, options: UnifiedAutoRouteOptions, drawing: DesignCheckSetting | undefined): UnifiedAutoRouteResult {
  if (!drawing) return result;
  try {
    return { ...result, routeFaults: findRouteFaults(scene, result, options, drawing) };
  } catch (error) {
    return { ...result, routeFaults: [{
      code: 'ROUTE_UNCHECKED', level: 'warning', unitId: null, entityId: null, point: null,
      message: `The route's design checks could not run (${error instanceof Error ? error.message : 'unknown error'}): check the drawing's design checks after Apply.`,
    }] };
  }
}
