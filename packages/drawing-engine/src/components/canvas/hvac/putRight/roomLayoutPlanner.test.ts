import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement, Point2D, Room } from '../../../../types';
import { applyDuctProposal, planAutoRouteDucts, type AutoRouteDuctOptions } from '../duct/ductAutoRoute';
import { checkAirSystems } from '../duct/ductAirSystemChecks';
import { DEFAULT_DUCT_SETTINGS } from '../duct/ductSettings';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { copyWorkspace, replayOnDrawing } from './drawingWorkspace';
import type { DuctTrial } from './putRightMoves';
import { applyOptimalRoomLayout, relayoutRoomsForDucts } from './putRightRoomLayout';

let serial = 0;
function place(
  definitionId: string,
  centre: Point2D,
  extra: Partial<HvacElement> = {},
  properties: Record<string, unknown> = {},
): HvacElement {
  const def = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === definitionId)!;
  serial += 1;
  return {
    id: `${definitionId}-${serial}`,
    type: def.type,
    category: def.equipmentCategory,
    subtype: def.subtype,
    modelLabel: def.modelLabel,
    position: { x: centre.x - def.widthMm / 2, y: centre.y - def.depthMm / 2 },
    rotation: 0,
    width: def.widthMm,
    depth: def.depthMm,
    height: def.heightMm,
    elevation: 2400,
    mountType: def.mountType,
    label: def.type === 'diffuser' ? `SAD-${serial}` : def.type === 'return-grille' ? `RAG-${serial}` : def.name,
    supplyZoneRatio: 0.5,
    properties: { definitionId: def.id, ...(def.defaultProperties ?? {}), ...properties },
    ...extra,
  } as HvacElement;
}

function makeRoom(id: string, name: string, x0: number, y0: number, x1: number, y1: number): Room {
  return {
    id,
    name,
    wallIds: [],
    vertices: [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ],
  } as unknown as Room;
}

const DUCT_OPTIONS: AutoRouteDuctOptions = {
  settings: DEFAULT_DUCT_SETTINGS,
  shape: 'rect',
  fanSpeed: 'hi',
  rebuildExisting: true,
  scope: 'drawing',
};

afterEach(() => {
  useSmartDrawingStore.setState({
    hvacElements: [],
    rooms: [],
    walls: [],
    buildingParts: [],
    selectedIds: [],
  } as never);
});

describe('Coordinated MEP Room Layout Engine (multi-hall screenshot recovery)', () => {
  it(
    'relocates centrally trapped horizontal units and scattered interleaved supply/return terminals in 24 m halls into clean zero-short-circuit layouts',
    { timeout: 180_000 },
    async () => {
      serial = 0;
      const topHall = makeRoom('hall-top', 'Top Hall', 0, 0, 24000, 14900);
      const bottomHall = makeRoom('hall-bottom', 'Bottom Hall', 0, 14900, 24000, 25900);
      const topRight = makeRoom('room-tr', 'Top Right Room', 24000, 0, 32800, 14900);
      const rooms = [topHall, bottomHall, topRight];

      // Top-left 24.0 m × 14.9 m hall: unit in center, 12 supply + 5 return scattered across all quadrants
      const unit1 = place('vrf-fdu224kxze1', { x: 12200, y: 8200 }, { rotation: 180 }, { airSystemTag: 'DU-1' });
      const topSupplyPts: Point2D[] = [
        { x: 2400, y: 4200 }, { x: 8600, y: 4400 }, { x: 17600, y: 3900 },
        { x: 4200, y: 10800 }, { x: 8900, y: 9200 }, { x: 18900, y: 7800 },
        { x: 16200, y: 10900 }, { x: 20500, y: 10800 }, { x: 2100, y: 13200 },
        { x: 6300, y: 13100 }, { x: 10600, y: 13400 }, { x: 14700, y: 13200 },
      ];
      const topReturnPts: Point2D[] = [
        { x: 6100, y: 1800 }, { x: 12400, y: 1900 }, { x: 20700, y: 1700 },
        { x: 5600, y: 6900 }, { x: 22600, y: 7800 },
      ];
      const topTerminals = [
        ...topSupplyPts.map((pt) => place('terminal-square-595-300', pt, {}, { airSystem: { unitId: unit1.id } })),
        ...topReturnPts.map((pt) => place('terminal-return-eggcrate-595-300', pt, {}, { airSystem: { unitId: unit1.id } })),
      ];

      // Bottom-left 24.0 m × 11.0 m hall: unit in center, 10 supply + 5 return scattered across both halves
      const unit2 = place('vrf-fdu224kxze1', { x: 11800, y: 21500 }, { rotation: 0 }, { airSystemTag: 'DU-2' });
      const botSupplyPts: Point2D[] = [
        { x: 3100, y: 16200 }, { x: 6900, y: 16200 }, { x: 12300, y: 16300 },
        { x: 18200, y: 16300 }, { x: 21800, y: 16200 }, { x: 5600, y: 20400 },
        { x: 9600, y: 20400 }, { x: 15800, y: 20100 }, { x: 20200, y: 20100 },
        { x: 12100, y: 23800 },
      ];
      const botReturnPts: Point2D[] = [
        { x: 2100, y: 20600 }, { x: 5300, y: 23600 }, { x: 16300, y: 22900 },
        { x: 16000, y: 25000 }, { x: 20600, y: 25000 },
      ];
      const botTerminals = [
        ...botSupplyPts.map((pt) => place('terminal-square-595-300', pt, {}, { airSystem: { unitId: unit2.id } })),
        ...botReturnPts.map((pt) => place('terminal-return-eggcrate-595-300', pt, {}, { airSystem: { unitId: unit2.id } })),
      ];

      // Top-right 8.8 m × 14.9 m room: return grille placed too close to supply diffuser
      const unit3 = place('vrf-fdum140kxe6f', { x: 28400, y: 7400 }, { rotation: 0 }, { airSystemTag: 'DU-3' });
      const trTerminals = [
        place('terminal-square-595-250', { x: 26200, y: 2600 }, {}, { airSystem: { unitId: unit3.id } }),
        place('terminal-square-595-250', { x: 30600, y: 2600 }, {}, { airSystem: { unitId: unit3.id } }),
        place('terminal-square-595-250', { x: 26200, y: 5400 }, {}, { airSystem: { unitId: unit3.id } }),
        place('terminal-square-595-250', { x: 30600, y: 5400 }, {}, { airSystem: { unitId: unit3.id } }),
        // Return grille tangled right beside supply diffuser -> triggers DU_SHORT_CIRCUIT!
        place('terminal-return-eggcrate-595-250', { x: 31200, y: 5800 }, {}, { airSystem: { unitId: unit3.id } }),
        place('terminal-return-eggcrate-595-250', { x: 26800, y: 12600 }, {}, { airSystem: { unitId: unit3.id } }),
        place('terminal-return-eggcrate-595-250', { x: 30200, y: 12600 }, {}, { airSystem: { unitId: unit3.id } }),
      ];

      const outdoor = place('vrf-fdc280kxze1', { x: 34500, y: 18500 });
      const initialElements = [unit1, ...topTerminals, unit2, ...botTerminals, unit3, ...trTerminals, outdoor];
      useSmartDrawingStore.setState({ hvacElements: initialElements, rooms, walls: [], buildingParts: [] } as never);
      useSmartDrawingStore.getState().saveToHistory('Initial drawing');

      await withTaskRunner(inlineTaskRunner, async () => {
        const roomInputs = rooms.map((r) => ({ id: r.id, vertices: r.vertices, designCriteria: null }));
        const initialDucts = planAutoRouteDucts(initialElements, { supply: true, return: true }, { ...DUCT_OPTIONS, rooms: roomInputs });
        const du1Before = initialDucts.units.find((u) => u.unitId === unit1.id)!;
        const du2Before = initialDucts.units.find((u) => u.unitId === unit2.id)!;
        expect(du1Before.status).toBe('kept');
        expect(du2Before.status).toBe('kept');

        const startResult = {
          services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: true },
          ducts: initialDucts,
          refrigerant: null,
          condensate: null,
          clashes: [],
          issues: initialDucts.issues,
        } as unknown as UnifiedAutoRouteResult;

        const ductTrial: DuctTrial = async (scene, uId, termIds) => {
          const trialRes = planAutoRouteDucts(scene, { supply: true, return: true }, {
            ...DUCT_OPTIONS,
            scope: 'selection',
            unitIds: [uId],
            terminalIds: termIds,
            rooms: roomInputs,
          });
          return trialRes.units.find((u) => u.unitId === uId) ?? null;
        };

        const ws = copyWorkspace();
        const changes = await relayoutRoomsForDucts(startResult, new Set(), {
          say: () => undefined,
          ductTrial,
          deadline: Date.now() + 120_000,
          workspace: ws,
        });
        expect(changes).not.toBe('stop');
        expect((changes as Exclude<typeof changes, 'stop'>).length).toBeGreaterThanOrEqual(4);

        // Replay onto the live drawing, also optimize the top-right room (DU-3) in one click, and verify all 3 rooms route cleanly!
        replayOnDrawing(ws.commands());
        const opt3 = applyOptimalRoomLayout(unit3.id);
        expect(opt3.ok).toBe(true);
        const finalElements = useSmartDrawingStore.getState().hvacElements;
        const finalDucts = planAutoRouteDucts(finalElements, { supply: true, return: true }, { ...DUCT_OPTIONS, rooms: roomInputs });
        for (const u of finalDucts.units) {
          expect(u.status, u.tag).toBe('designed');
        }

        const withAllDucts = applyDuctProposal(finalElements, finalDucts);
        const airIssues = checkAirSystems(withAllDucts, DEFAULT_DUCT_SETTINGS, rooms);
        expect(airIssues.filter((i) => i.code === 'DU_TERMINAL_NOT_DUCTED')).toEqual([]);
        expect(airIssues.filter((i) => i.code === 'DU_SHORT_CIRCUIT')).toEqual([]);
      });
    },
  );

  it('replaces auto-generated condensate pipes when relocating a partially-piped unit, while preserving locked and hand-piped units', async () => {
    serial = 0;
    const hall = makeRoom('hall', 'Hall', 0, 0, 18000, 11000);
    const unit = place('vrf-fdum140kxe6f', { x: 9000, y: 5500 }, { rotation: 0 }, { airSystemTag: 'DU-1' });
    const terminals = [
      place('terminal-square-595-250', { x: 3000, y: 2500 }, {}, { airSystem: { unitId: unit.id } }),
      place('terminal-square-595-250', { x: 15000, y: 2500 }, {}, { airSystem: { unitId: unit.id } }),
      place('terminal-square-595-250', { x: 3000, y: 8500 }, {}, { airSystem: { unitId: unit.id } }),
      place('terminal-square-595-250', { x: 15000, y: 8500 }, {}, { airSystem: { unitId: unit.id } }),
      place('terminal-return-eggcrate-595-250', { x: 9000, y: 2200 }, {}, { airSystem: { unitId: unit.id } }),
      place('terminal-return-eggcrate-595-250', { x: 9000, y: 8800 }, {}, { airSystem: { unitId: unit.id } }),
    ];

    // Auto-generated replaceable condensate pipe (as left behind after "Apply what is laid")
    const autoDrain = {
      id: 'condensate-auto-1',
      type: 'condensate-pipe',
      category: 'piping',
      position: { x: 0, y: 0 },
      rotation: 0,
      width: 0,
      depth: 0,
      height: 0,
      elevation: 2300,
      properties: {
        drainStart: { kind: 'unit-drain', point: { x: 9000, y: 5500 }, z: 2400, unitId: unit.id },
        condensateNetwork: { version: 1, networkId: 'cn-1', gullyId: 'g-1', editPolicy: 'auto' },
      },
    } as unknown as HvacElement;

    useSmartDrawingStore.setState({ hvacElements: [unit, ...terminals, autoDrain], rooms: [hall], walls: [], buildingParts: [] } as never);
    const opt = applyOptimalRoomLayout(unit.id);
    expect(opt.ok).toBe(true);
    const afterAuto = useSmartDrawingStore.getState().hvacElements;
    // Stale auto-generated drain was removed and unit relocated cleanly
    expect(afterAuto.some((el) => el.id === 'condensate-auto-1')).toBe(false);
    expect(afterAuto.find((el) => el.id === unit.id)!.position).not.toEqual(unit.position);

    // Now test hand-drawn drain (no condensateNetwork ownership): unit itself must NOT relocate!
    const handDrain = {
      ...autoDrain,
      id: 'condensate-hand-1',
      properties: { drainStart: { kind: 'unit-drain', point: { x: 9000, y: 5500 }, z: 2400, unitId: unit.id } },
    } as unknown as HvacElement;
    const lockedTerm = { ...terminals[0]!, properties: { ...terminals[0]!.properties, locked: true } };
    useSmartDrawingStore.setState({
      hvacElements: [unit, lockedTerm, ...terminals.slice(1), handDrain],
      rooms: [hall],
      walls: [],
      buildingParts: [],
    } as never);

    const optHand = applyOptimalRoomLayout(unit.id);
    expect(optHand.ok).toBe(true);
    const afterHand = useSmartDrawingStore.getState().hvacElements;
    // Unit with hand-drawn drain stayed put, hand-drawn drain stayed intact, and locked terminal did not move!
    expect(afterHand.find((el) => el.id === unit.id)!.position).toEqual(unit.position);
    expect(afterHand.some((el) => el.id === 'condensate-hand-1')).toBe(true);
    expect(afterHand.find((el) => el.id === lockedTerm.id)!.position).toEqual(lockedTerm.position);
  });
});
