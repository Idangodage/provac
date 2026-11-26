/**
 * A route's faults, as the review says them: what the drawing's design checks would flag of what a run lays, and the
 * sizing rules it breaks (worked out with the run: routeFaultAudit.ts). "Ready" is said only of a route with none; a
 * route with faults can still be applied, and says how many it takes with it.
 */
import type { Point2D } from '../../../types';

import { checkTitle } from './checks/designCheckCatalog';

export interface RouteFault {
  /** A design check's code (checks/designCheckCatalog.ts words it). */
  code: string;
  level: 'error' | 'warning';
  message: string;
  /** The ducted unit whose system it is in, where it is in one. */
  unitId: string | null;
  /** What it is on: a proposed run, or an element of the drawing. */
  entityId: string | null;
  /** Where it is on the plan (model mm). */
  point: Point2D | null;
}

/** One rule's faults: a row of the review. */
export interface RouteFaultGroup {
  code: string;
  level: RouteFault['level'];
  title: string;
  /** What puts it right, in a few words (null: the check's own words say it). */
  todo: string | null;
  faults: RouteFault[];
}

const TODO: Readonly<Record<string, string>> = {
  DU_DOUBLE_BACK: 'Move the diffuser, or let its duct come from the side it faces.',
  DU_TERMINAL_APPROACH: 'Turn the inlet towards its duct, or move the diffuser a little.',
  DU_AUTO_WINDING: 'Move the diffuser a little, or give it a top collar.',
  DU_SIZE_OFF_RULE: 'Widen it from its card after Apply, then check the fittings there.',
  DU_SIZE_CAPPED: 'More ceiling space, or less air in that duct.',
  DU_AUTO_TRUNK_VELOCITY: 'More ceiling space, or a criterion that allows a faster main.',
  DU_SIZE_VOID: 'More ceiling space, or a flatter duct there.',
  DU_SIZE_NECK: 'Leave more straight before the diffuser.',
  DU_SIZE_NECK_KEPT: 'A larger neck, or more diffusers.',
  DU_TERMINAL_VELOCITY: 'More diffusers, or larger necks.',
  DU_AUTO_ESP: 'A lower friction rate, or more fan pressure.',
  DU_FLEX_LENGTH: 'Bring the rigid duct nearer the diffuser.',
  DU_FLEX_TURN: 'Bring the duct to the side the inlet faces.',
  DU_SUPPORT_RULE: 'Leave a straight to hang it from, or set that hanger by hand.',
  DU_INSULATION_ROOM: 'Move what is in its way, or lower one of the two ducts.',
  DU_INSULATION_THIN: 'A thicker sheet (the Ducts button), or drier air in the ceiling space.',
  REFRIGERANT_BELOW_CEILING: 'More ceiling space, or box the pipes in.',
  CONNECTION_RATIO: 'An outdoor unit of the right size, or two systems.',
  'diameter-mismatch': 'Fit a reducer there.',
};

/** "1 fault", "31 faults". */
export function faultCount(count: number): string {
  return `${count.toLocaleString('en-GB')} fault${count === 1 ? '' : 's'}`;
}

/** The faults by rule: errors first, then the commonest. */
export function routeFaultGroups(faults: readonly RouteFault[]): RouteFaultGroup[] {
  const groups = new Map<string, RouteFaultGroup>();
  for (const fault of faults) {
    const key = `${fault.level}:${fault.code}`;
    const group = groups.get(key) ?? { code: fault.code, level: fault.level, title: checkTitle(fault.code), todo: TODO[fault.code] ?? null, faults: [] };
    group.faults.push(fault);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => Number(a.level === 'warning') - Number(b.level === 'warning')
    || b.faults.length - a.faults.length || a.title.localeCompare(b.title));
}
