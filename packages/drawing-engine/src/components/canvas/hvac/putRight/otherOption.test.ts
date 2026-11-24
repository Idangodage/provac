/**
 * The card's other option, as the review gets it: a failed run starts the test by itself (fixTester.ts), then the other
 * way is tested and offered only where it lays as much. Taken instead, its own routes are the preview at once. Of a slab
 * raised and a ceiling lowered, the cheaper that routes everything is the one recommended (ceilingWays.ts), but never a
 * room left too low.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import { useSmartDrawingStore } from '../../../../store';
import type { BuildingPart, HvacElement, Point2D, Wall } from '../../../../types';
import rooftopRoom from '../__fixtures__/users-rooftop-room.json';
import { discardAutoRoutePreview, runAutoRoute } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { resolveUnitAirPorts } from '../duct/ductAirPorts';
import { savedDuctSettings, type DuctDesignSettings } from '../duct/ductSettings';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';

import { fixCost, fixTotal } from './fixCosts';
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
      // (Lowered, the ceiling would cost less: but the room would be under 2,400 mm high, so it is the other option.)
      const rates = useSmartDrawingStore.getState().ductSettings;
      expect(fixTotal(alternative!, rates)).toBeLessThan(fixTotal(recommended!, rates));
      expect(alternative, 'no other option was offered').not.toBeNull();
      expect(alternative!.kept.map((change) => change.kind)).toContain('lower-ceiling');
      expect(alternative!.kept.map((change) => change.kind)).not.toContain('raise');
      expect(routesEverything(alternative)).toBe(true);
      expect(await acceptFix('alternative')).toBe(true);
      expect(useCondensatePreviewStore.getState().unified).toBe(alternative!.best);
    });
  });

  it('a high room: the ceiling lowered is the cheaper and the one recommended, until its rate says otherwise', { timeout: 1_200_000 }, async () => {
    const UP = 1000;
    const base = rooftopRoom as unknown as { hvacElements: HvacElement[]; buildingParts: BuildingPart[]; walls: Wall[]; ductSettings: Partial<DuctDesignSettings> } & Record<string, unknown>;
    load({
      ...base,
      // (As the app opens a drawing: every setting there, those newer than it at their defaults.)
      ductSettings: savedDuctSettings(base.ductSettings),
      hvacElements: base.hvacElements.map((element) => ({ ...element, elevation: element.type === 'diffuser' ? 2600 + UP : element.elevation + UP })),
      buildingParts: base.buildingParts.map((part) => (part.kind === 'slab' ? { ...part, topMm: part.topMm + UP } : part.kind === 'ceiling' ? { ...part, levelMm: part.levelMm + UP } : part)),
      walls: base.walls.map((wall) => ({ ...wall, properties3D: { ...wall.properties3D, height: (wall.properties3D?.height ?? 2900) + UP } })),
    });
    const settings = useSmartDrawingStore.getState().ductSettings;
    try {
      await withTaskRunner(inlineTaskRunner, async () => {
        await routeAndTest();
        const { recommended, alternative } = useFixTesterStore.getState();
        expect(recommended!.kept.map((change) => change.kind)).toEqual(['lower-ceiling']);
        expect(routesEverything(recommended)).toBe(true);
        expect(alternative!.kept.map((change) => change.kind)).toContain('raise');
        expect(routesEverything(alternative)).toBe(true);
        const [lower, raise] = [fixCost(recommended!, settings)!, fixCost(alternative!, settings)!];
        expect(lower.ducts).toBeGreaterThan(1000);
        expect(raise.ducts).toBeGreaterThan(1000);
        expect(lower.works[0]!.areaM2).toBeCloseTo(1282.5, 0);
        expect(lower.total).toBeLessThan(raise.total);
        // The ceiling's rate edited while the card is open: the slab is now the cheaper, and the one recommended.
        useSmartDrawingStore.getState().setDuctSettings({ econCeilingPerM2: 400 });
        expect(useFixTesterStore.getState()).toMatchObject({ status: 'done' });
        expect(useFixTesterStore.getState().recommended).toBe(alternative);
        expect(useFixTesterStore.getState().alternative).toBe(recommended);
        // (A price is no part of a design: taken, its routes are the preview without another run.)
        expect(await acceptFix('recommended')).toBe(true);
        expect(useCondensatePreviewStore.getState().unified).toBe(alternative!.best);
      });
    } finally {
      useSmartDrawingStore.setState({ ductSettings: settings });
    }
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
