/**
 * A duct system against the rule it was sized by: the project's friction rate and, part by part, its velocity limits
 * (its first run keeps them: spec.sizing). A zoned design holds a section to the size its fittings were laid out for
 * where the rate would widen it, and nothing said so: the user's hall of 22 November had a 600 × 400 main at 2.2 Pa/m
 * against its 0.8. The rule is read off the sections themselves, whatever set them:
 *  - on a design being offered (its sizing report: sectionsOffRule), and
 *  - on the drawing (checkSystemRules, one of its design checks), so what was said before Apply is still said after it.
 *    With it, what else the drawing can tell of a sized system by itself: a neck too fast, a duct winding round. The
 *    limits are those the system was designed by: its unit's criteria, else its rooms', else the project's.
 *
 * Not judged by the rate: a runout (the neck's size by rule; its velocity is the neck's check) and the stretch at a
 * collar's own section (the sizes start past it). PURE.
 */
import type { HvacElement, Point2D } from '../../../../types';
import type { VrfValidationIssue } from '../../../../vrf/rules';

import { findAirPort } from './ductAirPorts';
import { windingIssues } from './ductAutoWinding';
import type { DuctDesignSettings } from './ductSettings';
import { frictionPaPerM, velocityMs } from './ductSizing';
import { basisLimits, sizeDuctSystem, type DuctSizedSection, type DuctSystemSizingReport } from './ductSystemSizing';
import { isDuctElement, readDuctRunSpec, type DuctRunSpec } from './ductTypes';
import { pointAlong } from './optimizer/designTree';
import { legLabel } from './optimizer/sizingModel';
import { designSettingsForUnit, type CriteriaRoom } from './unitCriteria';

export interface DuctRuleBreak {
  runId: string;
  fromMm: number;
  message: string;
  /** Where on the plan: the section's middle. */
  point: Point2D | null;
}

/** The sections of `report` over their limits (`skip`: those the rule does not size). */
export function sectionsOffRule(
  report: DuctSystemSizingReport | null | undefined, runs: readonly HvacElement[], skip: (section: DuctSizedSection) => boolean = () => false,
): DuctRuleBreak[] {
  if (!report) return [];
  const byId = new Map(runs.map((run) => [run.id, run]));
  return report.sections.flatMap((section) => {
    if (section.airflowM3h <= 0 || section.part === 'runout' || section.setBy === 'no-flow' || skip(section)) return [];
    const limits = basisLimits(report.basis, section.part);
    const velocity = velocityMs(section.section, section.airflowM3h);
    const friction = frictionPaPerM(section.section, section.airflowM3h);
    const broken = [
      friction > limits.frictionPaPerM * 1.001 ? `${friction.toFixed(2)} Pa/m against ${limits.frictionPaPerM.toFixed(2)} Pa/m` : null,
      velocity > limits.maxVelocityMs * 1.001 ? `${velocity.toFixed(1)} m/s against ${limits.maxVelocityMs.toFixed(1)} m/s` : null,
    ].filter(Boolean);
    if (!broken.length) return [];
    const run = byId.get(section.runId);
    const path = run ? readDuctRunSpec(run)?.path : undefined;
    const middle = path && path.length > 1 ? pointAlong({ vertices: path }, (section.fromMm + section.toMm) / 2).point : null;
    return [{
      runId: section.runId,
      fromMm: section.fromMm,
      message: `${section.runLabel}: ${legLabel(section.section)} at ${Math.round(section.airflowM3h).toLocaleString('en-GB')} m³/h runs at ${broken.join(' and ')}`
        + `${section.setBy === 'layout' ? ': held to the size its fittings were laid out for' : ''}.`,
      point: middle ? { x: middle.x, y: middle.y } : null,
    }];
  });
}

/** How far along a system's first run the collar's own section goes before its sizes start (mm). */
function collarStretchMm(scene: readonly HvacElement[], root: DuctRunSpec): number {
  if (root.start.kind !== 'unit-port') return 0;
  const legs = root.path.length - 1;
  let count = root.leadLegs ?? 0;
  if (!count) {
    const port = findAirPort(scene, root.start.unitId, root.start.portId);
    if (!port) return 0;
    while (count < legs && !root.legs[count]!.diameterMm
      && Math.abs(root.legs[count]!.widthMm - port.widthMm) < 0.5 && Math.abs(root.legs[count]!.heightMm - port.heightMm) < 0.5) count += 1;
  }
  // (All of it at the collar's section: that is its size, and judged.)
  if (!count || count >= legs) return 0;
  let length = 0;
  for (let index = 0; index < count; index += 1) {
    const a = root.path[index]!;
    const b = root.path[index + 1]!;
    length += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }
  return length;
}

/** The sized systems of a drawing against their own rules, as design checks. */
export function checkSystemRules(scene: readonly HvacElement[], settings: DuctDesignSettings, rooms: ReadonlyArray<CriteriaRoom>): VrfValidationIssue[] {
  const issues: VrfValidationIssue[] = [];
  const byId = new Map(scene.map((element) => [element.id, element]));
  for (const root of scene) {
    if (!isDuctElement(root)) continue;
    const spec = readDuctRunSpec(root);
    if (!spec?.sizing || spec.legacy || spec.start.kind !== 'unit-port') continue;
    // (As Auto route designs it: ductAutoRoute's designSettingsForUnit.)
    const unit = byId.get(spec.start.unitId);
    const designedBy = designSettingsForUnit(settings, unit, { scene, rooms });
    const { report } = sizeDuctSystem(scene, root.id, { basis: spec.sizing, measure: true, verify: false, espCheck: false }, designedBy);
    const runIds = new Set(report.sections.map((section) => section.runId));
    const runs = [...runIds].flatMap((id) => { const run = byId.get(id); return run ? [run] : []; });
    const neckOf = new Map(report.terminals.map((terminal) => [terminal.runId, terminal.neckMm]));
    const collarMm = collarStretchMm(scene, spec);
    const kept = (section: DuctSizedSection) => {
      if (section.runId === root.id && section.toMm <= collarMm + 1) return true;
      const neck = neckOf.get(section.runId);
      return neck !== undefined && section.section.diameterMm !== undefined && Math.abs(section.section.diameterMm - neck) < 0.5;
    };
    const tag = unit?.properties.airSystemTag;
    const named = typeof tag === 'string' && tag.trim() ? `${tag.trim()} ${spec.service} · ` : '';
    for (const broken of sectionsOffRule(report, runs, kept)) {
      issues.push({
        id: `DU_SIZE_OFF_RULE:${broken.runId}:${Math.round(broken.fromMm)}`, level: 'warning', code: 'DU_SIZE_OFF_RULE', entityId: broken.runId,
        message: `${named}${broken.message}`,
        suggestedFix: 'Widen it from its card, or raise the friction rate the system is sized at.',
        ...(broken.point ? { point: { ...broken.point, z: spec.path[0]!.z } } : {}),
      });
    }
    for (const issue of report.issues) {
      if (issue.code !== 'DU_TERMINAL_VELOCITY') continue;
      issues.push({
        id: `DU_TERMINAL_VELOCITY:${issue.runId}`, level: 'warning', code: issue.code, entityId: issue.runId ?? root.id, message: `${named}${issue.message}`,
      });
    }
    const labels = new Map(report.terminals.map((terminal) => [terminal.terminalId, terminal.label]));
    for (const issue of windingIssues(runs, labels)) {
      issues.push({ id: `${issue.code}:${issue.runId}`, level: 'warning', code: issue.code, entityId: issue.runId ?? root.id, message: `${named}${issue.message}` });
    }
  }
  return issues;
}
