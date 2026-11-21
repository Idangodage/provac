/**
 * Put it right's unit moves, the search itself (the tries stand in for the worker: they say which place they were
 * given, and lay the unit there). An FDUM140 hard against the north wall, its supply collar 400 mm from it and facing
 * it, its three diffusers 4 m behind it: the place a designer takes is the nearest one where its body keeps its
 * service space, its collar has its straight inside the room, and every diffuser is ahead of the collar: 300 mm south,
 * turned 180°. A unit locked, or with ducts, pipes or drains of its own, is never moved.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement, Point2D, Room } from '../../../../types';
import { resolveUnitAirPorts } from '../duct/ductAirPorts';
import type { AutoRouteDuctUnit } from '../duct/ductAutoRoute';
import { footprintOf } from '../duct/ductCollarReroute';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import type { DuctTrial } from './putRightMoves';
import { moveUnitsForServices, type WholeTrial } from './putRightUnitMoves';

let serial = 0;
function place(definitionId: string, centre: Point2D, extra: Partial<HvacElement> = {}, properties: Record<string, unknown> = {}): HvacElement {
  const def = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === definitionId)!;
  serial += 1;
  return {
    id: `${definitionId}-${serial}`, type: def.type, category: def.equipmentCategory, subtype: def.subtype, modelLabel: def.modelLabel,
    position: { x: centre.x - def.widthMm / 2, y: centre.y - def.depthMm / 2 }, rotation: 0,
    width: def.widthMm, depth: def.depthMm, height: def.heightMm, elevation: def.elevationMm, mountType: def.mountType,
    label: def.type === 'diffuser' ? `SAD-${serial}` : def.name, supplyZoneRatio: 0.5,
    properties: { definitionId: def.id, ...(def.defaultProperties ?? {}), ...properties }, ...extra,
  } as HvacElement;
}

const ROOM: Room = {
  id: 'room-a', name: 'Room', wallIds: [], vertices: [{ x: 0, y: 0 }, { x: 12000, y: 0 }, { x: 12000, y: 9000 }, { x: 0, y: 9000 }],
} as unknown as Room;

function drawTheRoom(unitProperties: Record<string, unknown> = {}) {
  serial = 0;
  // Its supply collar faces north (-y): the lip 400 mm from the north wall.
  const probe = place('vrf-fdum140kxe6f', { x: 6000, y: 5000 }, { elevation: 2400 });
  const lip = resolveUnitAirPorts(probe).find((port) => port.kind === 'supply' && !port.vertical)!.lip;
  serial = 0;
  const unit = place('vrf-fdum140kxe6f', { x: 6000, y: 5000 - lip.y + 400 }, { elevation: 2400 }, { airSystemTag: 'DU-1', ...unitProperties });
  const terminals = [3000, 6000, 9000].map((x) => place('terminal-square-595-250', { x, y: 5000 }))
    .map((terminal) => ({ ...terminal, elevation: 2400, properties: { ...terminal.properties, airSystem: { unitId: unit.id } } }));
  useSmartDrawingStore.setState({ hvacElements: [unit, ...terminals], rooms: [ROOM], walls: [], buildingParts: [], selectedIds: [], selectedElementIds: [] } as never);
  const ductUnit = {
    unitId: unit.id, unitLabel: 'FDUM140', tag: 'DU-1', status: 'kept', services: [], requiredEspPa: null, maxEspPa: null, firstCost: null,
    lifeCycleCost: null, currency: 'EUR', runIds: [], exact: null, notes: [], terminalIds: terminals.map((terminal) => terminal.id),
    diagnostics: [{ code: 'DU_AUTO_NO_LAYOUT', severity: 'error', service: 'supply', message: 'No buildable layout for these terminals.' }],
  } as unknown as AutoRouteDuctUnit;
  const best = {
    services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false },
    ducts: { elementsToAdd: [], removeElementIds: [], terminalUpdates: [], issues: [], units: [ductUnit] },
    refrigerant: null, condensate: null, clashes: [], issues: [],
  } as unknown as UnifiedAutoRouteResult;
  return { unit, terminals, best };
}

/** Tries that lay the unit wherever they are given it, remembering each place. */
function layingTries() {
  const given: HvacElement[] = [];
  const ductTrial: DuctTrial = async (scene, unitId) => {
    given.push(scene.find((element) => element.id === unitId)!);
    return { status: 'designed' } as AutoRouteDuctUnit;
  };
  const wholeTrial: WholeTrial = async () => null;
  return { given, ductTrial, wholeTrial };
}

afterEach(() => useSmartDrawingStore.setState({ hvacElements: [], rooms: [] } as never));

describe('Put it right moves a unit whose own place is why its ducts are not laid', () => {
  it('takes the nearest place a designer would: 300 mm south, turned 180°, its diffusers ahead', async () => {
    const { unit, best } = drawTheRoom();
    const tries = layingTries();
    const changes = await moveUnitsForServices(best, new Set(), { say: () => undefined, ductTrial: tries.ductTrial, wholeTrial: tries.wholeTrial, deadline: Date.now() + 60_000 });
    expect(changes).not.toBe('stop');
    const made = changes as Exclude<typeof changes, 'stop'>;
    expect(made.map((change) => change.title)).toEqual(['Moved DU-1 300 mm south and turned 180°']);
    expect(made[0]!.kind).toBe('move-unit');
    // In the drawing: moved and turned (as Auto route's turn), its old place kept for the plan's outline.
    const moved = useSmartDrawingStore.getState().hvacElements.find((element) => element.id === unit.id)!;
    expect(moved.position).toEqual({ x: unit.position.x, y: unit.position.y + 300 });
    expect(moved.rotation).toBe(180);
    expect(moved.properties.orientationSetBy).toBe('auto-route');
    expect(made[0]!.before).toEqual([{ id: unit.id, x: unit.position.x, y: unit.position.y, width: unit.width, depth: unit.depth, rotation: 0 }]);
    // Its body clear of the walls by its service space.
    for (const corner of footprintOf(moved)) {
      expect(Math.min(corner.x, 12000 - corner.x, corner.y, 9000 - corner.y)).toBeGreaterThanOrEqual(600);
    }
    // The first place tried was the one taken.
    expect(tries.given).toHaveLength(1);
  });

  it('never a unit locked, nor one with ducts, pipes or drains of its own', async () => {
    for (const properties of [{ locked: true }]) {
      const { best } = drawTheRoom(properties);
      const tries = layingTries();
      expect(await moveUnitsForServices(best, new Set(), { say: () => undefined, ductTrial: tries.ductTrial, wholeTrial: tries.wholeTrial, deadline: Date.now() + 60_000 })).toEqual([]);
      expect(tries.given).toHaveLength(0);
    }
    const { unit, best } = drawTheRoom();
    // A drain of its own (drawn by hand).
    const drain = { id: 'drain-1', type: 'condensate-pipe', category: 'pipe', position: { x: 0, y: 0 }, rotation: 0, width: 0, depth: 0, height: 0, elevation: 2300,
      properties: { drainStart: { kind: 'unit-drain', point: { x: 6000, y: 900 }, z: 2300, unitId: unit.id } } } as unknown as HvacElement;
    useSmartDrawingStore.setState((state) => ({ hvacElements: [...state.hvacElements, drain] }) as never);
    const tries = layingTries();
    const changes = await moveUnitsForServices(best, new Set(), { say: () => undefined, ductTrial: tries.ductTrial, wholeTrial: tries.wholeTrial, deadline: Date.now() + 60_000 });
    expect(changes).toEqual([]);
    expect(tries.given).toHaveLength(0);
  });
});
