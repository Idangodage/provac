/**
 * What is locked, for the fixes: a fix never changes or takes out what is locked. Each kind of element keeps its lock
 * where its own tools read it, so it is read in one place here:
 *  - a unit, a terminal, a drain: `properties.locked`
 *  - a refrigerant pipe's route: `properties.routeLocked`
 *  - a duct run: its spec's own lock (`properties.ductRun.locked`), which its card, its cut and its edits refuse on.
 */
import type { HvacElement } from '../../../../types';
import { removalTree } from '../duct/ductAutoLayout';
import { collarRuns } from '../duct/ductAutoRoute';
import { readDuctRunSpec } from '../duct/ductTypes';

/** Whether `element` is locked, by whichever lock is its own. */
export function isLockedElement(element: HvacElement | undefined): boolean {
  if (!element) return false;
  return element.properties?.locked === true || element.properties?.routeLocked === true || readDuctRunSpec(element)?.locked === true;
}

/** Whether a command changes or takes out anything locked in `scene`. */
export function changesLocked(scene: readonly HvacElement[],
  command: { updates?: ReadonlyArray<{ id: string }>; removeIds?: readonly string[] } | null | undefined): boolean {
  const ids = new Set([...(command?.updates ?? []).map((update) => update.id), ...(command?.removeIds ?? [])]);
  return ids.size > 0 && scene.some((element) => ids.has(element.id) && isLockedElement(element));
}

/** The ducts off a unit's collar: the runs that start at it, and what replacing them takes out (their branches too). */
export function ductsOffCollar(scene: readonly HvacElement[], unitId: string, portId: string): { runs: HvacElement[]; removeIds: string[] } {
  const runs = collarRuns(scene, unitId, portId);
  return { runs, removeIds: [...new Set(runs.flatMap((run) => removalTree(run.id, scene)))] };
}
