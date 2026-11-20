// SCRATCH (never commit): a golden case's recorded results (before / after Part B) checked for duct clashes with the
// current solids: do the old routes run through a duct bend's outside?
import fs from 'node:fs';

import { it } from 'vitest';

import { useSmartDrawingStore } from '../../../store';
import type { HvacElement } from '../../../types';

import { drawUsersBuilding } from './__fixtures__/usersBuilding';
import { resolveDuctSettings } from './duct/ductSettings';
import { ductBoxesInScene, findDuctClashes, segmentBoxDistance } from './duct/ductVolumes';
import { listNetworkPipeLanes } from './networkPipeClearance';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

it('golden clash probe', { timeout: 600_000 }, () => {
  const variant = (env.PROBE_CASE ?? 'building-put-right') === 'building-as-drawn' ? 'as-drawn' : 'put-right';
  const out: string[] = [];
  for (const part of ['partA', 'partB']) {
    drawUsersBuilding(variant);
    const state = useSmartDrawingStore.getState();
    const result = JSON.parse(fs.readFileSync(`D:/claude-perf/golden-${part}/${env.PROBE_CASE ?? 'building-put-right'}.actual.json`, 'utf8'));
    const removed = new Set<string>([...(result.ducts?.removeElementIds ?? []), ...(result.refrigerant?.removeElementIds ?? []), ...(result.condensate?.removeElementIds ?? [])]);
    const updates = new Map<string, HvacElement>((result.ducts?.terminalUpdates ?? []).map((element: HvacElement) => [element.id, element]));
    const scene: HvacElement[] = [
      ...state.hvacElements.filter((element) => !removed.has(element.id)).map((element) => updates.get(element.id) ?? element),
      ...(result.ducts?.elementsToAdd ?? []), ...(result.refrigerant?.elementsToAdd ?? []), ...(result.condensate?.elementsToAdd ?? []),
    ];
    const settings = resolveDuctSettings(state.ductSettings);
    const clashes = findDuctClashes(scene, settings, listNetworkPipeLanes(scene));
    out.push(`${part}: ${clashes.length} clashes`);
    for (const clash of clashes) out.push(`  ${clash.kind} ${clash.ductId} ${clash.mark} vs ${clash.otherId}${clash.service ? ` (${clash.service})` : ''} at (${Math.round(clash.point.x)}, ${Math.round(clash.point.y)}, ${Math.round(clash.point.z)})`);
    // Pipes within 50 mm (outside to outside) of a duct body: what the pipe routers keep clear.
    const boxes = ductBoxesInScene(scene, settings).filter((body) => !body.mark.includes('plenum') && !body.mark.includes('terminal'));
    for (const lane of listNetworkPipeLanes(scene)) {
      let worst: { gap: number; mark: string; at: { x: number; y: number } } | null = null;
      for (const segment of lane.segments) {
        for (const body of boxes) {
          const hit = segmentBoxDistance(segment.a, segment.b, body);
          const gap = hit.distance - lane.radiusMm;
          if (!worst || gap < worst.gap) worst = { gap, mark: `${body.elementId}:${body.mark}`, at: { x: hit.point.x, y: hit.point.y } };
        }
      }
      if (worst && worst.gap < 50) out.push(`  near ${lane.elementId} (${lane.service}) ${Math.round(worst.gap)} mm from ${worst.mark} at (${Math.round(worst.at.x)}, ${Math.round(worst.at.y)})`);
    }
  }
  fs.writeFileSync(`D:/claude-perf/audit-probes/golden-clash-${env.PROBE_CASE ?? 'building-put-right'}.txt`, out.join('\n'));
});
