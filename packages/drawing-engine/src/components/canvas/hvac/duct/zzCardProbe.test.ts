// SCRATCH (never commit): the card test's rooftop hall, the chosen design dumped run by run.
import fs from 'node:fs';

import { it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';

import { generateAutoDuctPreview } from './ductAutoController';
import { useDuctAutoPreviewStore } from './ductAutoPreviewStore';
import * as T from './ductAutoPreviewBuilding.fixture';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

it('card probe', { timeout: 900_000 }, async () => {
  T.drawRooftopHall();
  await generateAutoDuctPreview({ ...T.request, shape: (env.PROBE_SHAPE ?? 'optimal') as never });
  const preview = useDuctAutoPreviewStore.getState();
  const result = preview.result!;
  const out: string[] = [];
  const line = (...parts: unknown[]) => out.push(parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  line('MESSAGE', preview.message, 'designs', result?.designs.length, 'selected', result?.selected, 'errors', result?.designs.map((design) => design.errors));
  const design = result.designs[result.selected]!;
  for (const service of design.services) {
    for (const issue of service.issues.filter((candidate) => candidate.severity === 'error')) line('ERR', service.service, issue.code, issue.message);
    for (const plan of service.plans) {
      line('RUN', service.service, plan.elementId, plan.spec.start.kind, '->', plan.spec.end.kind, 'lead', plan.spec.leadLegs ?? 0);
      line('   PATH', plan.spec.path.map((point) => [Math.round(point.x), Math.round(point.y), Math.round(point.z)]));
      line('   LEGS', plan.spec.legs.map((leg) => (leg.diameterMm ? `d${leg.diameterMm}` : `${leg.widthMm}x${leg.heightMm}`)));
      line('   PIECES', plan.pieces.map((piece) => `${piece.mark}:${piece.kind}@${piece.legIndex}:${Math.round(piece.lengthMm)}`).join(' '));
      for (const issue of plan.issues.filter((candidate) => candidate.severity === 'error')) line('   ISSUE', issue.code, 'leg', issue.legIndex ?? null, issue.message);
    }
  }
  fs.writeFileSync(`D:/claude-perf/audit-probes/card-probe-${env.PROBE_TAG ?? 'now'}.txt`, out.join('\n'));
  void useSmartDrawingStore;
});
