/**
 * What an Auto route left undone, as Put it right reads it: each duct unit with no layout (and what its card
 * advises), each unit the refrigerant or the drains do not reach, the terminals no unit serves, the terminals left
 * without because their unit's collar already has a duct, the units and terminals the ceiling void cannot take where
 * they are (none a duct unit's void shortfall already names), and what blocks Apply.
 * The score compares two runs: fewer things left undone wins, then fewer blocking problems, then more laid.
 */
import type { AutoRouteDuctAdvice } from '../duct/ductAutoRoute';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

export type PutRightProblem =
  | { kind: 'ducts'; unitId: string; label: string; reason: string | null; advice: readonly AutoRouteDuctAdvice[] }
  | { kind: 'refrigerant'; unitId: string }
  | { kind: 'drain'; unitId: string; label: string; reason: string | null; pumpWouldHelp: boolean }
  | { kind: 'terminals'; terminalIds: readonly string[] }
  | { kind: 'occupied'; unitId: string; service: 'supply' | 'return'; terminalIds: readonly string[] }
  | { kind: 'fit'; elementIds: readonly string[] }
  | { kind: 'blocked'; message: string; elementIds: readonly string[] };

/** The terminals no unit serves, but for those waiting on a collar that already has a duct (a problem of their own). */
export function unassignedTerminals(result: UnifiedAutoRouteResult): string[] {
  const waiting = new Set((result.ducts?.busyCollars ?? []).flatMap((entry) => entry.terminalIds));
  return (result.ducts?.unservedTerminalIds ?? []).filter((id) => !waiting.has(id));
}

export function putRightProblems(result: UnifiedAutoRouteResult): PutRightProblem[] {
  const problems: PutRightProblem[] = [];
  for (const unit of result.ducts?.units ?? []) {
    if (unit.status === 'designed') continue;
    const reason = unit.diagnostics?.find((issue) => issue.code === 'DU_AUTO_NO_LAYOUT')?.message ?? null;
    problems.push({ kind: 'ducts', unitId: unit.unitId, label: unit.tag ?? unit.unitLabel, reason, advice: unit.advice ?? [] });
  }
  for (const unitId of result.refrigerant?.unconnectedIndoorIds ?? []) problems.push({ kind: 'refrigerant', unitId });
  for (const unit of result.condensate?.perUnit ?? []) {
    if (unit.status !== 'infeasible') continue;
    problems.push({ kind: 'drain', unitId: unit.unitId, label: unit.label, reason: unit.reason ?? null, pumpWouldHelp: Boolean(unit.pumpWouldHelp) });
  }
  const unserved = unassignedTerminals(result);
  if (unserved.length) problems.push({ kind: 'terminals', terminalIds: unserved });
  for (const entry of result.ducts?.busyCollars ?? []) problems.push({ kind: 'occupied', unitId: entry.unitId, service: entry.service, terminalIds: entry.terminalIds });
  const shortOf = new Set((result.ducts?.units ?? []).flatMap((unit) => (unit.ceiling && unit.status !== 'designed' ? [unit.unitId, ...unit.ceiling.terminalIds] : [])));
  const misfits = (result.ceilingFits ?? []).filter((fit) => !shortOf.has(fit.unitId)).map((fit) => fit.unitId);
  if (misfits.length) problems.push({ kind: 'fit', elementIds: misfits });
  for (const detail of result.blockingDetails ?? []) problems.push({ kind: 'blocked', message: detail.message, elementIds: detail.elementIds });
  // (The plain sentences no detail stands for: a hop that cannot be built, an incomplete rebuild.)
  const detailed = new Set((result.blockingDetails ?? []).map((detail) => detail.message));
  for (const message of result.blockingIssues ?? []) if (!detailed.has(message)) problems.push({ kind: 'blocked', message, elementIds: [] });
  for (const clash of result.clashes) if (!clash.resolvedByHop) problems.push({ kind: 'blocked', message: clash.message, elementIds: clash.elementIds });
  return problems;
}

/** What each unit is left without (its ducts, its refrigerant, its drain): how many of those, by unit. */
export function problemsByUnit(result: UnifiedAutoRouteResult): Map<string, number> {
  const counts = new Map<string, number>();
  for (const problem of putRightProblems(result)) {
    if ('unitId' in problem) counts.set(problem.unitId, (counts.get(problem.unitId) ?? 0) + 1);
  }
  return counts;
}

/** How far a run is from done: what it leaves undone, what still blocks Apply, and what it lays. */
export interface PutRightScore {
  /** Duct units with no layout (or whose collar's duct leaves terminals without: one each, so replacing that duct for a failed layout is no gain), units off the refrigerant, drains that cannot be laid, terminals no unit serves. */
  open: number;
  /** Clashes and other checks that stop Apply. */
  blocking: number;
  /** Duct units laid, units on the refrigerant, units drained. */
  laid: number;
}

export function putRightScore(result: UnifiedAutoRouteResult): PutRightScore {
  const problems = putRightProblems(result);
  const open = problems.reduce((sum, problem) => sum + (problem.kind === 'terminals' ? problem.terminalIds.length : problem.kind === 'blocked' ? 0 : 1), 0);
  const blocking = problems.filter((problem) => problem.kind === 'blocked').length;
  const laid = (result.ducts?.units.filter((unit) => unit.status === 'designed').length ?? 0)
    + (result.refrigerant?.connectedIndoorIds.length ?? 0)
    + (result.condensate?.metrics.unitsConnected ?? 0);
  return { open, blocking, laid };
}

/** Whether `next` is nearer done than `before`: fewer things undone, else fewer blocking problems, else more laid. */
export function scoreImproves(next: PutRightScore, before: PutRightScore): boolean {
  if (next.open !== before.open) return next.open < before.open;
  if (next.blocking !== before.blocking) return next.blocking < before.blocking;
  return next.laid > before.laid;
}

/** In a few words, for the review: "DU-1 ducts", "FDUM140 drain", "3 terminals". */
export function problemText(problem: PutRightProblem, labelOf: (id: string) => string): string {
  switch (problem.kind) {
    case 'ducts': return `${problem.label}: no duct layout${problem.reason ? ` (${problem.reason})` : ''}`;
    case 'refrigerant': return `${labelOf(problem.unitId)}: no refrigerant route`;
    case 'drain': return `${problem.label}: no drain route${problem.reason ? ` (${problem.reason})` : ''}`;
    case 'terminals': return `${problem.terminalIds.length} terminal${problem.terminalIds.length === 1 ? '' : 's'} with no unit to serve ${problem.terminalIds.length === 1 ? 'it' : 'them'}`;
    case 'fit': return `${problem.elementIds.length} unit${problem.elementIds.length === 1 ? '' : 's'} or terminal${problem.elementIds.length === 1 ? '' : 's'} reaching into the slab or roof`;
    case 'occupied': return `${labelOf(problem.unitId)}: its ${problem.service} collar already has a duct (${problem.terminalIds.length} terminal${problem.terminalIds.length === 1 ? '' : 's'} left without)`;
    default: return problem.message;
  }
}
