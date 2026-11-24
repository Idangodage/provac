/**
 * The two ways out of a void too shallow, the slab or roof raised and the ceiling lowered: which is tried first, and
 * which the card recommends once both are tried: the cheapest that routes everything, the ducts it lays counted. Never
 * one with more errors, nor one with faults before one without, nor a room left under LOWEST_ROOM_MM where the other
 * way routes as much: what it saves would be the room's height.
 */
import type { HvacDrawingSnapshot } from '../../../../store';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { copyWorkspace } from './drawingWorkspace';
import { fixTotal, workCost, type CostRates } from './fixCosts';
import type { TestedFixes } from './putRightController';
import { applyPutRightFixes, type CeilingChoice, type PutRightChange } from './putRightFixes';
import { putRightScore, scoreImproves } from './putRightProblems';

/** The lowest ceiling recommended over a slab that can go up (mm): codes ask 2.3 to 2.5 m of an occupied room (practice: the project's own code decides). */
export const LOWEST_ROOM_MM = 2400;

/** The lowest a fix brings a ceiling (mm; null: it lowers none). */
export function lowestCeilingMm(kept: readonly PutRightChange[]): number | null {
  const levels = kept.flatMap((change) => (change.kind === 'lower-ceiling' && change.work ? [change.work.toMm] : []));
  return levels.length ? Math.min(...levels) : null;
}

/** Whether a fix leaves a room too low to be recommended (LOWEST_ROOM_MM). */
export function leavesRoomLow(kept: readonly PutRightChange[]): boolean {
  const level = lowestCeilingMm(kept);
  return level !== null && level < LOWEST_ROOM_MM;
}

/** Whether a fix is one of the two ways out of a void too shallow. */
export const isCeilingWay = (kept: readonly PutRightChange[]) => kept.some((change) => change.kind === 'raise' || change.kind === 'lower-ceiling');

/** Which of two tested ways the card recommends: negative, `a`; positive, `b`; 0, as they were tried. */
export function recommendedFirst(a: TestedFixes, b: TestedFixes, rates: CostRates): number {
  const score = putRightScore(a.best);
  const other = putRightScore(b.best);
  if (scoreImproves(score, other)) return -1;
  if (scoreImproves(other, score)) return 1;
  const rankOf = (tested: TestedFixes) => {
    const faults = tested.best.routeFaults ?? [];
    return [Number(leavesRoomLow(tested.kept)), faults.filter((fault) => fault.level === 'error').length, Number(faults.length > 0), Math.round(fixTotal(tested, rates))];
  };
  const theirs = rankOf(b);
  return rankOf(a).map((rank, index) => rank - theirs[index]!).find((step) => step !== 0) ?? 0;
}

/**
 * Which way to try first for the voids `result` found too shallow: the one for more of its units, then the cheaper to
 * build, but a room never left too low while the slab can go up. The slab where neither is cheaper, or no void is short.
 */
export function firstCeilingWay(result: UnifiedAutoRouteResult, drawing: HvacDrawingSnapshot, rates: CostRates): CeilingChoice {
  const made = (ceiling: CeilingChoice) => applyPutRightFixes(result, new Set(), () => undefined,
    { workspace: copyWorkspace(drawing), ceiling, kinds: new Set([ceiling === 'lower' ? 'lower-ceiling' : 'raise']) });
  const lower = made('lower');
  if (!lower.length) return 'raise';
  const raise = made('raise');
  if (!raise.length) return 'lower';
  const unitsOf = (changes: readonly PutRightChange[]) => new Set(changes.flatMap((change) => change.unitIds)).size;
  if (unitsOf(lower) !== unitsOf(raise)) return unitsOf(lower) > unitsOf(raise) ? 'lower' : 'raise';
  if (leavesRoomLow(lower)) return 'raise';
  const costOf = (changes: readonly PutRightChange[]) => changes.reduce((sum, change) => sum + (change.work ? workCost(change.work, rates).cost : 0), 0);
  return costOf(lower) < costOf(raise) ? 'lower' : 'raise';
}
