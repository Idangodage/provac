/**
 * A service with no clean design: one whose only faults are terminals reached by doubling back is offered, saying so.
 * One with a bullhead tee (where no smooth Y fits) too, but only where none without a tee is (the route assistant's
 * moved unit, otherOption.test.ts: its one layout had a tee, and was not offered at all).
 */
import { describe, expect, it } from 'vitest';

import type { AutoDuctIssue } from './ductAutoContext';
import { withUnavoidableDoublingBack } from './ductAutoLayout';
import type { ServiceOption } from './optimizer/ductOptimizer';

const DOUBLES = { code: 'DU_AUTO_DOUBLE_BACK', severity: 'error' } as const;
const CLASH = { code: 'DU_CLASH', severity: 'error' } as const;
const TEE = { code: 'DU_AUTO_BULLHEAD', severity: 'info' } as const;

const option = (label: string, issues: Array<Pick<AutoDuctIssue, 'code' | 'severity'>>): ServiceOption => ({
  label, issues: issues.map((issue) => ({ ...issue, message: issue.code })),
  errors: issues.filter((issue) => issue.severity === 'error').length, warnings: 0,
}) as unknown as ServiceOption;

const errorsOf = (options: ServiceOption[]) => Object.fromEntries(withUnavoidableDoublingBack(options).map((entry) => [entry.label, entry.errors]));

describe('a design whose only faults are terminals reached by doubling back', () => {
  it('is offered where none is clean, and says so', () => {
    const [offered] = withUnavoidableDoublingBack([option('doubles', [DOUBLES, DOUBLES])]);
    expect(offered).toMatchObject({ errors: 0, warnings: 2 });
    expect(offered!.issues.map((issue) => issue.severity)).toEqual(['warning', 'warning']);
    expect(offered!.issues[0]!.message).toMatch(/No layout that fits reaches it straight/);
  });

  it('is not where any is clean, nor with another fault', () => {
    expect(errorsOf([option('doubles', [DOUBLES]), option('clean', [])])).toEqual({ doubles: 1, clean: 0 });
    expect(errorsOf([option('doubles and clashes', [DOUBLES, CLASH])])).toEqual({ 'doubles and clashes': 2 });
  });

  it('is offered with a bullhead tee too, where no smooth Y fits', () => {
    expect(errorsOf([option('tee', [DOUBLES, TEE]), option('clashes', [CLASH])])).toEqual({ tee: 0, clashes: 1 });
  });

  it('comes without a tee first', () => {
    expect(errorsOf([option('tee', [DOUBLES, TEE]), option('smooth Ys', [DOUBLES])])).toEqual({ tee: 1, 'smooth Ys': 0 });
  });
});
