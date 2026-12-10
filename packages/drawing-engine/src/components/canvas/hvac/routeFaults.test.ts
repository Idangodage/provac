/**
 * "Ready" is said only of a route without faults (the user, 22 November: "do you think that this is the best route").
 *
 * Their hall came out "Ready to apply" with 20 ducts doubling back, 2 diffusers fed from behind and 9 sections held
 * narrower than the project's friction rate: the first two kept as warnings among folded notes, the last said nowhere.
 *
 * The whole-layout search (step 2) now lays that hall without a fault (duct/optimizer/layoutSearch.test.ts), so here it
 * finds nothing: the faulty route it replaced is what saying faults is tested on.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSmartDrawingStore } from '../../../store';
import type { HvacElement } from '../../../types';

import boxedCassette from './__fixtures__/boxed-cassette-scene.json';
import rooftopRoom from './__fixtures__/users-rooftop-room.json';
import { drawUsersHall } from './__fixtures__/usersHall';
import { applyAutoRoutePreview, discardAutoRoutePreview, runAutoRoute } from './autoRouteController';
import { buildAutoRouteReview } from './autoRouteReviewModel';
import { drawingDesignChecks } from './checks/drawingDesignChecks';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { resolveUnitAirPorts } from './duct/ductAirPorts';
import { terminalEnvelope, typicalTerminalSpec } from './duct/ductTerminals';
import { inlineTaskRunner, withTaskRunner } from './parallel/taskRunner';
import { testedVerdict } from './putRight/fixTester';
import type { TestedFixes } from './putRight/putRightController';
import type { UnifiedAutoRouteResult } from './unifiedAutoRoute';

vi.mock('./duct/optimizer/layoutSearch', () => ({ searchLayouts: () => ({ layouts: [], timeLimited: false }) }));

async function routeSupply(): Promise<UnifiedAutoRouteResult> {
  runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing', profile: undefined,
    duct: { shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false } });
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.unified && !preview.running) return preview.unified;
    if (preview.message && !preview.running) throw new Error(preview.message);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe('Ready is said only of a route without faults', () => {
  beforeEach(() => {
    discardAutoRoutePreview();
    useSmartDrawingStore.setState(useSmartDrawingStore.getInitialState(), true);
  });

  it("the user's hall of 22 November: routed, its faults said, not Ready", { timeout: 240_000 }, async () => {
    drawUsersHall();
    await withTaskRunner(inlineTaskRunner, async () => {
      const result = await routeSupply();
      expect(result.ducts!.units.map((unit) => unit.status)).toEqual(['designed']);
      const faults = result.routeFaults ?? [];
      const count = (code: string) => faults.filter((fault) => fault.code === code).length;
      // (20 until the sideways steps beside take-offs were made at an angle on the design chosen: one duct no longer
      // doubles back. docs/hvac-duct-shape.md, part 4. 19 until its splits were made smooth Ys, 7 December 2026: SAD-25
      // no longer doubles back, and one elbow has no clear place for a hanger within 610 mm.)
      expect(count('DU_DOUBLE_BACK')).toBe(18);
      expect(count('DU_TERMINAL_APPROACH')).toBe(2);
      expect(count('DU_SIZE_OFF_RULE')).toBe(9);
      expect(count('DU_SUPPORT_RULE')).toBe(1);
      // Each is somewhere on the plan, and on its unit.
      expect(faults.filter((fault) => !fault.point)).toEqual([]);
      expect(faults.filter((fault) => fault.code.startsWith('DU_') && fault.unitId !== 'hall-unit')).toEqual([]);
      const review = buildAutoRouteReview(result, []);
      expect(review.state).toBe('faults');
      // Said, never hidden; still the user's to apply, and Apply says so.
      expect(review.applyReason).toBeNull();
      expect(applyAutoRoutePreview()).toContain(`applied with ${faults.length} faults`);
      // One source: what was said before Apply is what the drawing's own checks say after it, the sections off the
      // sizing rule too (they were gone once applied: the toast said 31, the design checks 22).
      const drawn = useSmartDrawingStore.getState();
      const shown = drawingDesignChecks(drawn.hvacElements, {
        walls: drawn.walls, rooms: drawn.rooms, buildingParts: drawn.buildingParts, routeInsideVoid: drawn.buildingSettings.routeInsideVoid,
        pipeRoutingSettings: drawn.pipeRoutingSettings, condensateSettings: drawn.condensateSettings, ductSettings: drawn.ductSettings,
      }).filter((issue) => issue.level === 'error' || issue.level === 'warning');
      for (const code of new Set(faults.map((fault) => fault.code))) {
        expect(shown.filter((issue) => issue.code === code).length, `${code} once applied`).toBe(count(code));
      }
    });
  });

  it('a route without faults is still Ready', { timeout: 120_000 }, async () => {
    const unit = {
      id: 'fdum', type: 'ducted-ac', position: { x: 0, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300, elevation: 2400, mountType: 'ceiling',
      label: 'FDUM22', supplyZoneRatio: 0.5, properties: { modelCode: 'FDUM22KXE6F-W', airSystemTag: 'DU-1' },
    } as HvacElement;
    const supply = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply')!;
    const spec = typicalTerminalSpec('square-4way', 250);
    const box = terminalEnvelope(spec);
    const diffuser = (id: string, across: number, rotation: number) => ({
      id, type: 'diffuser', rotation, label: id.toUpperCase(), supplyZoneRatio: 0.5,
      position: { x: supply.lip.x + across - box.widthMm / 2, y: supply.lip.y - 3000 - box.depthMm / 2 },
      width: box.widthMm, depth: box.depthMm, height: box.heightMm, elevation: 2400, mountType: 'ceiling', properties: { terminal: spec },
    }) as unknown as HvacElement;
    useSmartDrawingStore.setState({ hvacElements: [unit, diffuser('sd1', 1700, 270), diffuser('sd2', -1700, 90)] } as never);
    await withTaskRunner(inlineTaskRunner, async () => {
      const result = await routeSupply();
      expect(result.ducts!.units.map((entry) => entry.status)).toEqual(['designed']);
      expect(result.routeFaults).toEqual([]);
      expect(buildAutoRouteReview(result, []).state).toBe('ready');
      expect(applyAutoRoutePreview()).not.toMatch(/fault/);
    });
  });

  it('an outdoor unit of the wrong size is a fault of the route laid on it, though it stood there before', { timeout: 120_000 }, async () => {
    const equipment = (boxedCassette.hvacElements as unknown as HvacElement[]).filter((element) => element.type !== 'refrigerant-pipe')
      .map((element) => ({ ...element, position: { x: element.position.x + 12000, y: element.position.y + 10000 } }));
    useSmartDrawingStore.setState({ ...(rooftopRoom as unknown as Record<string, unknown>), buildingParts: [], hvacElements: equipment, selectedIds: [] } as never);
    await withTaskRunner(inlineTaskRunner, async () => {
      runAutoRoute({ services: { gas: true, liquid: true, condensate: false }, scope: 'drawing', profile: undefined });
      for (;;) {
        const preview = useCondensatePreviewStore.getState();
        if (preview.unified && !preview.running) break;
        if (preview.message && !preview.running) throw new Error(preview.message);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const result = useCondensatePreviewStore.getState().unified!;
      expect(result.refrigerant!.connectionRatios).toHaveLength(1);
      expect(result.routeFaults!.filter((fault) => fault.code === 'CONNECTION_RATIO')).toHaveLength(1);
      expect(buildAutoRouteReview(result, []).state).toBe('faults');
    });
  });

  it('a tested fix that leaves faults never says that all is well', () => {
    const tested = (routeFaults: UnifiedAutoRouteResult['routeFaults']) => ({
      kept: [{ key: 'turn:u', kind: 'turn', title: 'Turned DU-1 180°', why: '', elementIds: ['u'], unitIds: ['u'] }],
      best: {
        services: { gas: false, liquid: false, condensate: false, supplyDuct: true },
        ducts: { units: [], elementsToAdd: [], removeElementIds: [], terminalUpdates: [], issues: [] },
        refrigerant: null, condensate: null, clashes: [], issues: [], routeFaults,
      },
    }) as unknown as TestedFixes;
    expect(testedVerdict(tested([]))).toBe('clean');
    expect(testedVerdict(tested([
      { code: 'DU_DOUBLE_BACK', level: 'warning', message: 'It doubles back.', unitId: 'u', entityId: 'run', point: { x: 0, y: 0 } },
    ]))).toBe('faults');
  });
});
