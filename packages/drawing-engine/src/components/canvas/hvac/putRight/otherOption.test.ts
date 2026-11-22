/**
 * The card's other option, as the review gets it: a failed run starts the test by itself (fixTester.ts), then the other
 * way is tested and offered only where it lays as much. Taken instead, its own routes are the preview at once.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement, Point2D } from '../../../../types';
import rooftopRoom from '../__fixtures__/users-rooftop-room.json';
import { discardAutoRoutePreview, runAutoRoute } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { resolveUnitAirPorts } from '../duct/ductAirPorts';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';

import { acceptFix, routesEverything, stopFixTesting, useFixTesterStore } from './fixTester';
import { usePutRightStore } from './putRightStore';

afterEach(() => {
  stopFixTesting();
  discardAutoRoutePreview();
  usePutRightStore.getState().clear();
});

function load(state: Record<string, unknown>): void {
  discardAutoRoutePreview();
  usePutRightStore.getState().clear();
  useSmartDrawingStore.setState({ ...state, selectedIds: [] } as never);
  useSmartDrawingStore.getState().saveToHistory('Draw it');
}

/** Auto route of the supply, then the tests it starts by itself, both ways done. */
async function routeAndTest(): Promise<void> {
  runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing', profile: undefined,
    duct: { shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false } });
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.message) throw new Error(preview.message);
    const tester = useFixTesterStore.getState();
    if (preview.unified && !preview.running && tester.status === 'done' && !tester.testingAlternative) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function place(definitionId: string, id: string, centre: Point2D, properties: Record<string, unknown>): HvacElement {
  const def = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === definitionId)!;
  return {
    id, type: def.type, category: def.equipmentCategory, subtype: def.subtype, modelLabel: def.modelLabel,
    position: { x: centre.x - def.widthMm / 2, y: centre.y - def.depthMm / 2 }, rotation: 0,
    width: def.widthMm, depth: def.depthMm, height: def.heightMm, elevation: 2400, mountType: def.mountType,
    label: def.type === 'diffuser' ? id : def.name, supplyZoneRatio: 0.5,
    properties: { definitionId: def.id, ...(def.defaultProperties ?? {}), ...properties },
  } as HvacElement;
}

describe("the route assistant's other option", () => {
  it('a slab to raise: the ceiling lowered instead, tested, and taken', { timeout: 1_200_000 }, async () => {
    const base = rooftopRoom as unknown as { hvacElements: HvacElement[] } & Record<string, unknown>;
    load({ ...base, hvacElements: base.hvacElements.map((element) => (element.type === 'diffuser' ? { ...element, elevation: 2600 } : element)) });
    await withTaskRunner(inlineTaskRunner, async () => {
      await routeAndTest();
      const { recommended, alternative } = useFixTesterStore.getState();
      expect(recommended!.kept.map((change) => change.kind)).toContain('raise');
      expect(alternative, 'no other option was offered').not.toBeNull();
      expect(alternative!.kept.map((change) => change.kind)).toContain('lower-ceiling');
      expect(alternative!.kept.map((change) => change.kind)).not.toContain('raise');
      expect(routesEverything(alternative)).toBe(true);
      expect(await acceptFix('alternative')).toBe(true);
      expect(useCondensatePreviewStore.getState().unified).toBe(alternative!.best);
    });
  });

  it.each([
    ['a diffuser to move: the unit moved instead, tested, and taken', false],
    ['where no other way lays as much (the unit locked), it says so', true],
  ] as const)('%s', { timeout: 1_200_000 }, async (_name, locked) => {
    const unit = place('vrf-fdum140kxe6f', 'unit', { x: 5000, y: 5000 }, { airSystemTag: 'DU-1', ...(locked ? { locked: true } : {}) });
    const collar = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply' && !port.vertical)!;
    const terminals = ([[4000, -1800], [4000, 0], [4000, 1800], [300, 0]] as const).map(([ahead, across], index) => place(
      'terminal-square-595-250', `SAD-${index + 2}`,
      { x: collar.lip.x + collar.normal.x * ahead - collar.normal.y * across, y: collar.lip.y + collar.normal.y * ahead + collar.normal.x * across },
      { airSystem: { unitId: unit.id } },
    ));
    load({
      hvacElements: [unit, ...terminals], walls: [], buildingParts: [],
      rooms: [{ id: 'office', name: 'Office', wallIds: [], vertices: [{ x: -1000, y: -1500 }, { x: 11000, y: -1500 }, { x: 11000, y: 8000 }, { x: -1000, y: 8000 }] }],
    });
    await withTaskRunner(inlineTaskRunner, async () => {
      await routeAndTest();
      const { recommended, alternative, noAlternative } = useFixTesterStore.getState();
      expect(recommended!.kept.map((change) => change.kind)).toEqual(['move-terminal']);
      expect(routesEverything(recommended)).toBe(true);
      if (locked) {
        expect(alternative).toBeNull();
        expect(noAlternative).toBe(true);
        return;
      }
      expect(alternative!.kept.map((change) => change.kind)).toEqual(['move-unit']);
      expect(routesEverything(alternative)).toBe(true);
      expect(await acceptFix('alternative')).toBe(true);
      expect(useCondensatePreviewStore.getState().unified).toBe(alternative!.best);
      expect(useSmartDrawingStore.getState().hvacElements.find((element) => element.id === unit.id)!.position).not.toEqual(unit.position);
    });
  });
});
