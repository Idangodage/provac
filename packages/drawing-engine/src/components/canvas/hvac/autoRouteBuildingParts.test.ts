/**
 * Auto route inside the building (plans/roof-slab-ceiling.md P4–P6): the synthetic four-cassette building (the golden
 * corpus's cassettes-4) with a slab over a tile ceiling, and with a clay hip roof over a board ceiling. Every
 * refrigerant main runs above the ceiling and the space kept over it, under the slab or roof; drains stay under the
 * structure; every unit is still served; the building's checks find nothing in the structure. Minutes of routing, so
 * only on request:
 *   AUTO_ROUTE_BUILDING_PARTS=1 npx vitest run src/components/canvas/hvac/autoRouteBuildingParts.test.ts
 */
import { describe, expect, it } from 'vitest';

import { ceilingSystem } from '../../../building/buildingCatalog';
import { applyScenarioCommand, topOfWalls } from '../../../building/buildingCommands';
import { envelopeAt, resolveBuilding } from '../../../building/buildingModel';
import { useSmartDrawingStore } from '../../../store';
import type { BuildingScenarioId, HvacElement } from '../../../types';

import { drawSyntheticBuilding } from './__fixtures__/autoRouteCorpus';
import { runAutoRoute } from './autoRouteController';
import { checkBuilding } from './buildingChecks';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { condensateInsulatedRadiusMm, isCondensatePipe, readCondensatePipeSpec } from './condensate/condensateTypes';
import { normalizePipeRouteNodes3d } from './pipeRoute3d';
import { resolveRefrigerantPipeSpec } from './refrigerantPipePairModel';
import { applyServiceRouteCommand } from './serviceRouteValidation';
import { unifiedRouteCommand, type UnifiedAutoRouteResult } from './unifiedAutoRoute';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const RUN = env.AUTO_ROUTE_BUILDING_PARTS === '1';

async function routeInside(scenario: BuildingScenarioId): Promise<{ result: UnifiedAutoRouteResult; scene: HvacElement[]; usedBuilding: string | null }> {
  drawSyntheticBuilding({ ducted: 0, terminals: 0, cassettes: 4 });
  const state = useSmartDrawingStore.getState();
  const cassette = state.hvacElements.find((element) => element.type === 'ceiling-cassette-ac')!;
  const wallTop = topOfWalls(state.walls) ?? 3000;
  state.commitBuildingCommand('Building', applyScenarioCommand(scenario, [], state.walls, state.rooms, { wallTopMm: wallTop, ceilingMm: cassette.elevation }));
  runAutoRoute({ services: { gas: true, liquid: true, condensate: true, supplyDuct: false, returnDuct: false }, scope: 'drawing', profile: undefined, inlineTasks: true });
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.unified && preview.signatures) {
      const scene = applyServiceRouteCommand(useSmartDrawingStore.getState().hvacElements, unifiedRouteCommand(preview.unified));
      return { result: preview.unified, scene, usedBuilding: preview.signatures.building ?? null };
    }
    if (preview.message) throw new Error(preview.message);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Level stretches of the new refrigerant lines and drains (not a unit's own connection at its port). */
function levelStretches(scene: readonly HvacElement[], newIds: ReadonlySet<string>) {
  const out: Array<{ id: string; kind: 'refrigerant' | 'drain'; a: { x: number; y: number; z: number }; b: { x: number; y: number; z: number }; radius: number }> = [];
  for (const element of scene) {
    if (!newIds.has(element.id)) continue;
    if (element.type === 'refrigerant-pipe') {
      const spec = resolveRefrigerantPipeSpec(element.properties);
      const ports = [spec.startConnection, spec.endConnection].filter((c) => c?.connectionKind === 'unit-port').map((c) => c!.elevationMm);
      const nodes = normalizePipeRouteNodes3d(element.properties.routeNodes3d);
      for (let i = 1; i < nodes.length; i += 1) {
        const a = nodes[i - 1]!;
        const b = nodes[i]!;
        if (Math.abs(a.z - b.z) > 1 || Math.hypot(b.x - a.x, b.y - a.y) < 300 || ports.some((level) => Math.abs(level - a.z) < 1)) continue;
        out.push({ id: element.id, kind: 'refrigerant', a, b, radius: spec.outerDiameterMm / 2 });
      }
    } else if (isCondensatePipe(element)) {
      const spec = readCondensatePipeSpec(element);
      const nodes = spec.routeNodes3d;
      for (let i = 1; i < nodes.length; i += 1) out.push({ id: element.id, kind: 'drain', a: nodes[i - 1]!, b: nodes[i]!, radius: condensateInsulatedRadiusMm(spec) });
    }
  }
  return out;
}

describe.skipIf(!RUN)('Auto route inside the building', () => {
  for (const scenario of ['slab-tiles', 'clay-roof-board'] as const) {
    it(`${scenario}: mains above the ceiling, everything under the structure, every unit served`, async () => {
      const { result, scene, usedBuilding } = await routeInside(scenario);
      expect(usedBuilding).not.toBeNull();
      const state = useSmartDrawingStore.getState();
      const building = resolveBuilding(state.buildingParts, state.walls, state.rooms);
      const ceiling = building.ceilings[0]!;
      const floor = ceiling.topMm + ceilingSystem(ceiling.part.system).clearAboveMm;
      expect(result.refrigerant?.unconnectedIndoorIds ?? []).toEqual([]);
      const newIds = new Set([...(result.refrigerant?.elementsToAdd ?? []), ...(result.refrigerant?.updates ?? []), ...(result.condensate?.elementsToAdd ?? [])].map((element) => element.id));
      const stretches = levelStretches(scene, newIds);
      expect(stretches.some((stretch) => stretch.kind === 'refrigerant')).toBe(true);
      for (const stretch of stretches) {
        for (const t of [0.25, 0.5, 0.75]) {
          const point = { x: stretch.a.x + (stretch.b.x - stretch.a.x) * t, y: stretch.a.y + (stretch.b.y - stretch.a.y) * t };
          const at = envelopeAt(building, point);
          // Under the structure, wherever it is (a roof is lower towards the eaves).
          if (at.structureMm !== null) expect(stretch.a.z + stretch.radius, `${stretch.kind} ${stretch.id} top at ${Math.round(point.x)},${Math.round(point.y)}`).toBeLessThanOrEqual(at.structureMm + 1);
          // A refrigerant main above the ceiling and the space kept over it (inside the building).
          if (stretch.kind === 'refrigerant' && at.ceilingTopMm !== null) {
            expect(stretch.a.z - stretch.radius, `main ${stretch.id} bottom at ${Math.round(point.x)},${Math.round(point.y)}`).toBeGreaterThanOrEqual(floor - 1);
          }
        }
      }
      expect(checkBuilding(scene, building).filter((issue) => issue.code === 'BUILDING_IN_STRUCTURE')).toEqual([]);
    }, 600_000);
  }
});
