// SCRATCH (never commit): the request the app posted to Auto route's worker, run here as the worker runs it.
import fs from 'node:fs';

import { it } from 'vitest';

import { inlineTaskRunner, withTaskRunner } from './parallel/taskRunner';
import { planUnifiedAutoRoute } from './unifiedAutoRoute';

it('request replay', { timeout: 900_000 }, async () => {
  const request = JSON.parse(fs.readFileSync('D:/claude-perf/audit-probes/frame-route-request.json', 'utf8'));
  const result = await withTaskRunner(inlineTaskRunner, () => planUnifiedAutoRoute(request.scene, { ...request.options }));
  const out: string[] = [];
  const entry = result.ducts?.units?.[0];
  out.push(`UNIT ${entry?.status} exact ${entry?.exact} runs ${result.ducts?.elementsToAdd.length}`);
  for (const issue of (entry?.diagnostics ?? []).filter((candidate) => candidate.severity !== 'info')) out.push(`  ${issue.severity} ${issue.code} ${issue.message.slice(0, 200)}`);
  out.push(`OPTIONS ${JSON.stringify({ keys: Object.keys(request.options), duct: { ...request.options.duct, settings: undefined }, ductSoffit: request.options.duct?.settings?.soffitMm, building: request.options.building ? { soffit: request.options.building.soffitMm, voidBottom: request.options.building.voidBottomMm, keepOuts: request.options.building.keepOuts?.length } : null })}`);
  fs.writeFileSync('D:/claude-perf/audit-probes/frame-request-replay.txt', out.join('\n'));
});
