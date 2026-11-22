import type { AutoRouteDuctResult } from './duct/ductAutoRoute';

/**
 * The duct units a run laid out, of those it was to. A unit whose collar already has a duct, with terminals left without
 * for it, is one it was to and did not lay: never "0 of 0", a full bar beside what is left undone.
 */
export function ductCoverage(ducts: Pick<AutoRouteDuctResult, 'units' | 'busyCollars'>): { done: number; total: number } {
  const busy = new Set((ducts.busyCollars ?? []).map((entry) => entry.unitId));
  return {
    done: ducts.units.filter((unit) => unit.status === 'designed' && !busy.has(unit.unitId)).length,
    total: new Set([...ducts.units.map((unit) => unit.unitId), ...busy]).size,
  };
}

/** A clash-free empty preview is not a successful duct design. */
export function autoRouteDuctFeedback(ducts: AutoRouteDuctResult | null) {
  if (!ducts) return null;
  const { done: designed, total } = ductCoverage(ducts);
  const kept = total - designed;
  const needsAttention = kept > 0 || designed === 0;
  const summary = designed === 0
    ? total || ducts.issues.length ? 'No ducts generated' : 'No ducts to route'
    : `Ducts ${designed}/${total}${kept ? ` · ${kept} ${kept === 1 ? 'unit needs' : 'units need'} review` : ''}`;
  // Unit notes are shown next to that unit; only assignment/scope messages
  // belong in the additional list, so the actual reasons are not duplicated.
  const unitNotes = new Set(ducts.units.flatMap((unit) => unit.notes.map((note) => `${unit.unitLabel}: ${note}`)));
  const additionalIssues = [...new Set(ducts.issues.filter((issue) => !unitNotes.has(issue)))];
  return { summary, needsAttention, additionalIssues };
}
