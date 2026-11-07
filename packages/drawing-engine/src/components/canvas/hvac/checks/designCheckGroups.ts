/**
 * The Design checks list, grouped the way a reviewer reads it: by service (refrigerant, ducts, drains, equipment,
 * building), then by rule in plain words with a count, the worst first; each rule's checks name their element.
 * A project-wide fact (the same on every element it is raised on) is one entry that says how many it covers, and
 * counts once. Information is left out. Pure: the panel only draws it.
 */
import type { HvacElement } from '../../../../types';
import type { VrfValidationIssue } from '../../../../vrf/rules/validation-engine';

import { checkService, checkTitle, isProjectWideCheck, type CheckService } from './designCheckCatalog';
import { LEVEL_RANK, type MarkerLevel } from './designCheckMarkers';

export interface CheckItem {
  issue: VrfValidationIssue;
  element: HvacElement | null;
}

export interface CheckRuleGroup {
  code: string;
  title: string;
  level: MarkerLevel;
  /** The checks it holds (a project-wide fact: every element it was raised on). */
  items: CheckItem[];
  projectWide: boolean;
}

export interface CheckServiceGroup {
  service: CheckService;
  rules: CheckRuleGroup[];
  /** Entries in it: a project-wide fact counts once. */
  count: number;
  level: MarkerLevel;
}

export type CheckCounts = Record<MarkerLevel, number>;

const SERVICE_ORDER: readonly CheckService[] = ['equipment', 'refrigerant', 'ducts', 'drains', 'building', 'general'];

/** How many entries the list holds at each level: a project-wide fact once, information never. */
export function checkCounts(issues: readonly VrfValidationIssue[]): CheckCounts {
  const counts: CheckCounts = { error: 0, warning: 0, advisory: 0 };
  const seenProjectWide = new Set<string>();
  for (const issue of issues) {
    if (issue.level === 'information') continue;
    if (isProjectWideCheck(issue.code)) {
      const key = `${issue.level}:${issue.code}`;
      if (seenProjectWide.has(key)) continue;
      seenProjectWide.add(key);
    }
    counts[issue.level] += 1;
  }
  return counts;
}

/** The list's groups for the levels shown, services in reading order, rules worst first then largest. */
export function buildCheckGroups(
  issues: readonly VrfValidationIssue[],
  resolve: (issue: VrfValidationIssue) => HvacElement | null,
  levels: Readonly<Record<MarkerLevel, boolean>>,
): CheckServiceGroup[] {
  const byService = new Map<CheckService, Map<string, CheckRuleGroup>>();
  for (const issue of issues) {
    if (issue.level === 'information' || !levels[issue.level]) continue;
    const service = checkService(issue.code);
    const rules = byService.get(service) ?? new Map<string, CheckRuleGroup>();
    byService.set(service, rules);
    const key = `${issue.code}:${issue.level}`;
    const rule = rules.get(key) ?? { code: issue.code, title: checkTitle(issue.code), level: issue.level, items: [], projectWide: isProjectWideCheck(issue.code) };
    rules.set(key, rule);
    rule.items.push({ issue, element: resolve(issue) });
  }
  const groups: CheckServiceGroup[] = [];
  for (const service of SERVICE_ORDER) {
    const rules = byService.get(service);
    if (!rules) continue;
    const sorted = [...rules.values()].sort((left, right) => LEVEL_RANK[left.level] - LEVEL_RANK[right.level]
      || right.items.length - left.items.length || left.title.localeCompare(right.title));
    for (const rule of sorted) {
      rule.items.sort((left, right) => (left.element?.label ?? '').localeCompare(right.element?.label ?? '') || left.issue.message.localeCompare(right.issue.message));
    }
    groups.push({
      service,
      rules: sorted,
      count: sorted.reduce((sum, rule) => sum + (rule.projectWide ? 1 : rule.items.length), 0),
      level: sorted[0]!.level,
    });
  }
  return groups.sort((left, right) => LEVEL_RANK[left.level] - LEVEL_RANK[right.level]
    || SERVICE_ORDER.indexOf(left.service) - SERVICE_ORDER.indexOf(right.service));
}

/** A check's message without its element's name in front ("Return duct: No clear support…" → "No clear support…"). */
export function messageWithoutLabel(message: string, label: string | undefined): string {
  if (label && message.startsWith(`${label}: `)) {
    const rest = message.slice(label.length + 2);
    return rest.charAt(0).toUpperCase() + rest.slice(1);
  }
  return message;
}

/** "1 error · 41 warnings · 4 notes" (levels with none left out); "No checks" when all are none. */
export function countsText(counts: CheckCounts): string {
  const parts = [
    counts.error ? `${counts.error} error${counts.error === 1 ? '' : 's'}` : null,
    counts.warning ? `${counts.warning} warning${counts.warning === 1 ? '' : 's'}` : null,
    counts.advisory ? `${counts.advisory} note${counts.advisory === 1 ? '' : 's'}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'No checks';
}
