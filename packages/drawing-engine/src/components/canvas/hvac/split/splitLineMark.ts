/**
 * The mark on a split system's refrigerant line (split/splitRefrigerantPlanner.ts): a refrigerant pipe laid between a
 * condensing unit and its air handler, not a VRF network's. Kept in a module of its own, with no imports, so the VRF
 * model can leave such lines out without the planner's dependencies. PURE.
 */
import type { HvacElement } from '../../../../types';

/** A split system's line: a refrigerant pipe carrying the split-line mark. */
export function isSplitLineElement(element: Pick<HvacElement, 'type' | 'properties'>): boolean {
  if (element.type !== 'refrigerant-pipe') return false;
  const mark = element.properties?.splitLine as { version?: unknown; tag?: unknown } | undefined;
  return mark?.version === 1 && typeof mark.tag === 'string';
}
