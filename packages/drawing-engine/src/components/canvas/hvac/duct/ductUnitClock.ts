/**
 * Each unit's design time in one Auto route run: the Time per unit setting (autoTimeBudgetMs) is the unit's, shared by
 * every design it gets in every pass — its two shapes (generateAutoDuctInShape), the bare design when no insulated one
 * fits, the second pass with boxed-in units first, the passes with units turned. Before, each of those had its own
 * fresh budget: the user's room of 1 December 2026 (one ducted unit, 15 terminals) ran over half an hour while the
 * progress bar said "about 3 min left".
 *
 * What a unit has spent is counted, not when it started: a unit designed in seconds keeps nearly all its time for a
 * later pass, however long the other units took in between.
 */
export interface DuctUnitClock {
  /** Design time each unit has spent so far in this run (ms). */
  spentMs: Map<string, number>;
  /** Units whose time ran out before their designs were done: no retry starts for them, nor a pass with units turned. */
  outOfTime: Set<string>;
}

export function newDuctUnitClock(): DuctUnitClock {
  return { spentMs: new Map(), outOfTime: new Set() };
}

/** When a unit's next design must stop (epoch ms): what is left of its time, from `now`. */
export function unitDeadline(clock: DuctUnitClock, unitId: string, budgetMs: number, now = Date.now()): number {
  return now + Math.max(0, budgetMs - (clock.spentMs.get(unitId) ?? 0));
}

/** Counts the design time a unit spent since `startedMs`; one that ended past its deadline ran out of time. */
export function recordUnitTime(clock: DuctUnitClock, unitId: string, startedMs: number, deadline: number, now = Date.now()): void {
  clock.spentMs.set(unitId, (clock.spentMs.get(unitId) ?? 0) + Math.max(0, now - startedMs));
  if (now > deadline) clock.outOfTime.add(unitId);
}
