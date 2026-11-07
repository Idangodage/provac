import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../types';
import type { ValidationLevel, VrfValidationIssue } from '../../../../vrf/rules/validation-engine';

import { buildCheckGroups, checkCounts, countsText, messageWithoutLabel } from './designCheckGroups';

const element = (id: string, label: string) => ({ id, label } as unknown as HvacElement);
const issue = (code: string, level: ValidationLevel, entityId: string, message = `${code} message`): VrfValidationIssue => ({ id: `${code}:${entityId}`, code, level, entityId, message });

// The checks the user's building raised after Auto route (one of each kind, a few repeated).
const elements = [element('d1', 'Return duct'), element('d2', 'Supply duct'), element('p1', 'Gas Pipe'), element('o1', 'Outdoor'), element('k1', 'Kit 1'), element('k2', 'Kit 2'), element('u1', 'FDU224')];
const resolve = (candidate: VrfValidationIssue) => elements.find((entry) => entry.id === candidate.entityId) ?? null;
const issues = [
  issue('DU_SUPPORT_RULE', 'warning', 'd1', 'Return duct: No clear support position within 610 mm of the elbow E-01.'),
  issue('DU_SUPPORT_RULE', 'warning', 'd2', 'Supply duct: No clear support position within 610 mm of the run end.'),
  issue('REFRIGERANT_BELOW_CEILING', 'warning', 'p1'),
  issue('diameter-mismatch', 'warning', 'p1'),
  issue('CONNECTION_RATIO', 'warning', 'o1'),
  issue('BRANCH_PROFILE', 'advisory', 'k1', 'No verified branch-kit catalogue is loaded for the active profile.'),
  issue('BRANCH_PROFILE', 'advisory', 'k2', 'No verified branch-kit catalogue is loaded for the active profile.'),
  issue('CD_RUN_LENGTH', 'advisory', 'u1'),
  issue('calculated-length', 'information', 'p1'),
];
const all = { error: true, warning: true, advisory: true };

describe('the Design checks list', () => {
  it('counts each level, a project-wide fact once and information never', () => {
    expect(checkCounts(issues)).toEqual({ error: 0, warning: 5, advisory: 2 });
    expect(countsText(checkCounts(issues))).toBe('5 warnings · 2 notes');
    expect(countsText({ error: 1, warning: 0, advisory: 0 })).toBe('1 error');
    expect(countsText({ error: 0, warning: 0, advisory: 0 })).toBe('No checks');
  });

  it('groups by service, then by rule in plain words, the worst and largest first', () => {
    const groups = buildCheckGroups(issues, resolve, all);
    expect(groups.map((group) => [group.service, group.count])).toEqual([['equipment', 1], ['refrigerant', 3], ['ducts', 2], ['drains', 1]]);
    const refrigerant = groups.find((group) => group.service === 'refrigerant')!;
    expect(refrigerant.rules.map((rule) => [rule.title, rule.items.length])).toEqual([
      ['Reducer needed at a connection', 1], ['Refrigerant below the ceiling', 1], ['Branch-kit catalogue not loaded', 2],
    ]);
    expect(refrigerant.rules[2]!.projectWide).toBe(true);
    const ducts = groups.find((group) => group.service === 'ducts')!;
    expect(ducts.rules[0]!.items.map((item) => item.element?.label)).toEqual(['Return duct', 'Supply duct']);
  });

  it('shows only the levels chosen', () => {
    const groups = buildCheckGroups(issues, resolve, { error: true, warning: false, advisory: true });
    expect(groups.flatMap((group) => group.rules.map((rule) => rule.level))).toEqual(['advisory', 'advisory']);
  });

  it('drops the element\'s name in front of its message', () => {
    expect(messageWithoutLabel('Return duct: No clear support position.', 'Return duct')).toBe('No clear support position.');
    expect(messageWithoutLabel('Gas line slope too low.', 'Return duct')).toBe('Gas line slope too low.');
  });
});
