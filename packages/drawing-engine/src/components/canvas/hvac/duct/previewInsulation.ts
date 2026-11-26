/**
 * An Auto route proposal with its ducts insulated, or made bare, before Apply: the runs themselves (insulationChange.ts,
 * on the drawing as the proposal would leave it), what their units carry and cost, the proposal checked again as it will
 * be built, and its faults worked out again. Nothing is routed again; the choice goes on the units when it is applied.
 */
import type { HvacElement } from '../../../../types';
import type { DesignCheckSetting } from '../checks/drawingDesignChecks';
import { withRouteFaults } from '../routeFaultAudit';
import { proposedDrawing, withDuctRuns, type UnifiedAutoRouteOptions, type UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { insulationLines } from './ductAccessories';
import type { AutoRouteDuctUnit } from './ductAutoRoute';
import { ductRoomsFromRooms, ductWallsFromInputs, ductWallsFromWalls, withActiveDuctBuilding } from './ductBuilding';
import { getDuctRunPlan } from './ductFabricationPlanner';
import { readDuctRunSpec } from './ductTypes';
import { insulationChange, type InsulationShort, type InsulationTarget } from './insulationChange';

/** `result` with the ducts of `unitIds` (its designed units) insulated, or bare; the same result where nothing changes. */
export function proposalWithInsulation(
  scene: HvacElement[], result: UnifiedAutoRouteResult, options: UnifiedAutoRouteOptions, checks: DesignCheckSetting | undefined,
  to: InsulationTarget, unitIds: readonly string[],
): UnifiedAutoRouteResult {
  const ducts = result.ducts;
  const settings = options.duct?.settings;
  if (!ducts || !settings) return result;
  const wanted = new Set(unitIds);
  const chosen = ducts.units.filter((unit) => unit.status === 'designed' && wanted.has(unit.unitId));
  const runIds = chosen.flatMap((unit) => unit.runIds);
  if (!runIds.length) return result;
  const walls = checks ? ductWallsFromWalls(checks.walls) : ductWallsFromInputs(options.duct!.walls ?? []);
  return withActiveDuctBuilding(walls, ductRoomsFromRooms(checks?.rooms ?? []), () => {
    const proposed = proposedDrawing(scene, result, options);
    const change = insulationChange(proposed, runIds, to, { settings });
    const byId = new Map(change.runs.map((run) => [run.id, run]));
    const after = proposed.map((element) => byId.get(element.id) ?? element);
    const units = ducts.units.map((unit) => (chosen.includes(unit) ? unitWithInsulation(unit, proposed, after, to, change.short, settings) : unit));
    if (!byId.size) return { ...result, ducts: { ...ducts, units } };
    const elementsToAdd = ducts.elementsToAdd.map((run) => byId.get(run.id) ?? run);
    return withRouteFaults(scene, withDuctRuns(scene, result, { ...ducts, units, elementsToAdd }, options), options, checks);
  });
}

/** A unit of the proposal with its ducts as they are in `after`: what they carry, its cost, and the choice made for it. */
function unitWithInsulation(
  unit: AutoRouteDuctUnit, before: readonly HvacElement[], after: readonly HvacElement[], to: InsulationTarget, short: readonly InsulationShort[],
  settings: NonNullable<UnifiedAutoRouteOptions['duct']>['settings'],
): AutoRouteDuctUnit {
  const own = new Set(unit.runIds);
  const linesIn = (drawing: readonly HvacElement[]) => (['supply', 'return'] as const).flatMap((service) => insulationLines(service, drawing.flatMap((element) => {
    if (!own.has(element.id) || readDuctRunSpec(element)?.service !== service) return [];
    const plan = getDuctRunPlan(element, drawing, settings);
    return plan ? [plan] : [];
  }), settings));
  const carried = (lines: ReturnType<typeof insulationLines>) => lines.reduce((sum, line) => sum + (line.carried ? line.cost : 0), 0);
  const insulation = linesIn(after);
  const added = carried(insulation) - carried(linesIn(before));
  return {
    ...unit,
    firstCost: unit.firstCost === null ? null : unit.firstCost + added,
    lifeCycleCost: unit.lifeCycleCost === null ? null : unit.lifeCycleCost + added,
    ...(unit.accessories ? { accessories: { ...unit.accessories, insulation } } : {}),
    insulation: { to, short: short.filter((entry) => own.has(entry.runId)) },
  };
}
