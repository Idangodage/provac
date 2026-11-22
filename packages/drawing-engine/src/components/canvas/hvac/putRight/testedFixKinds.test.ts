/**
 * "After accept that auto routing should work": each kind of problem routed for real. The run leaves it undone, the
 * rounds find the fix on a copy (the drawing untouched), everything routes there, and Accept makes it one undo step
 * with those very routes as the preview, with no second run; Apply keeps both, and one undo takes both back.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement, Point2D, Room } from '../../../../types';
import rooftopRoom from '../__fixtures__/users-rooftop-room.json';
import { applyAutoRoutePreview, cancelAutoRoute, discardAutoRoutePreview, runAutoRoute, type AutoRouteRunOptions } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { resolveUnitAirPorts } from '../duct/ductAirPorts';
import { servingUnits } from '../duct/ductAirSystems';
import { resolveDuctSettings } from '../duct/ductSettings';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalSpec } from '../duct/ductTerminals';
import { buildDuctRunElement } from '../duct/ductTypes';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';

import { plainProblems } from './plainReasons';
import { acceptTestedFixes, PUT_IT_RIGHT_STEP, tryFixesOnCopy, type TestedFixes } from './putRightController';
import type { PutRightChangeKind } from './putRightFixes';
import { putRightProblems } from './putRightProblems';
import { usePutRightStore } from './putRightStore';

const SETTINGS = useSmartDrawingStore.getState().ductSettings;
afterEach(() => {
  discardAutoRoutePreview();
  usePutRightStore.getState().clear();
  useSmartDrawingStore.setState({ ductSettings: SETTINGS });
});

let serial = 0;
function place(definitionId: string, centre: Point2D, extra: Partial<HvacElement> = {}, properties: Record<string, unknown> = {}): HvacElement {
  const def = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === definitionId)!;
  serial += 1;
  return {
    id: `${definitionId}-${serial}`, type: def.type, category: def.equipmentCategory, subtype: def.subtype, modelLabel: def.modelLabel,
    position: { x: centre.x - def.widthMm / 2, y: centre.y - def.depthMm / 2 }, rotation: 0,
    width: def.widthMm, depth: def.depthMm, height: def.heightMm, elevation: def.elevationMm, mountType: def.mountType,
    label: def.type === 'diffuser' ? `SAD-${serial}` : def.type === 'return-grille' ? `RAG-${serial}` : def.name, supplyZoneRatio: 0.5,
    properties: { definitionId: def.id, ...(def.defaultProperties ?? {}), ...properties }, ...extra,
  } as HvacElement;
}
function fdum(properties: Record<string, unknown> = {}): HvacElement {
  return {
    id: 'fdum', type: 'ducted-ac', position: { x: 0, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300, elevation: 2400, mountType: 'ceiling',
    label: 'FDUM22', supplyZoneRatio: 0.5, properties: { modelCode: 'FDUM22KXE6F-W', airSystemTag: 'DU-1', ...properties },
  };
}
function terminal(id: string, centre: Point2D, spec: DuctTerminalSpec, extra: Partial<HvacElement> = {}, properties: Record<string, unknown> = {}): HvacElement {
  const envelope = terminalEnvelope(spec);
  return {
    id, type: spec.service === 'return' ? 'return-grille' : 'diffuser', rotation: 0,
    position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { terminal: spec, ...properties }, ...extra,
  };
}
const room = (id: string, minX: number, minY: number, maxX: number, maxY: number) => ({
  id, name: id, wallIds: [], vertices: [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }],
}) as unknown as Room;

function draw(hvacElements: HvacElement[], rooms: Room[] = [], more: Record<string, unknown> = {}): void {
  discardAutoRoutePreview();
  usePutRightStore.getState().clear();
  useSmartDrawingStore.setState({ walls: [], buildingParts: [], ...more, hvacElements, rooms, selectedIds: [], selectedElementIds: [] } as never);
  useSmartDrawingStore.getState().saveToHistory('Draw it');
}

const SUPPLY = { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false };
async function route(options: Partial<AutoRouteRunOptions> & Pick<AutoRouteRunOptions, 'services'>): Promise<void> {
  runAutoRoute({ scope: 'drawing', profile: undefined, duct: { shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false }, ...options });
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.unified && !preview.running) return;
    if (preview.message) throw new Error(preview.message);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const plain = (elements: readonly HvacElement[]) => JSON.stringify([...elements].sort((a, b) => a.id.localeCompare(b.id)));

/** The failed preview's fix: found on a copy, everything routed there, accepted as one step with those routes. */
async function fixAndAccept(expected: readonly PutRightChangeKind[]): Promise<{ tested: TestedFixes; was: string }> {
  const { unified, signatures } = useCondensatePreviewStore.getState();
  expect(putRightProblems(unified!).length, 'the run left nothing undone').toBeGreaterThan(0);
  expect(plainProblems(unified!, useSmartDrawingStore.getState().hvacElements).length, 'the card has no row for it').toBeGreaterThan(0);
  const before = useSmartDrawingStore.getState();
  const was = plain(before.hvacElements);
  const steps = before.history.length;
  const tested = await tryFixesOnCopy(unified!, signatures!, { progress: () => undefined, stale: () => false });
  expect(tested, 'nothing was tried').not.toBeNull();
  const during = useSmartDrawingStore.getState();
  expect(during.hvacElements).toBe(before.hvacElements);
  expect(during.ductSettings).toBe(before.ductSettings);
  expect(tested!.kept.map((change) => change.kind), tested!.log.join('; ')).toEqual(expected);
  expect(putRightProblems(tested!.best)).toEqual([]);
  expect(await acceptTestedFixes(tested!)).toBe(true);
  const after = useSmartDrawingStore.getState();
  expect(after.history.length).toBe(steps + 1);
  expect(after.history[after.historyIndex]!.action).toBe(PUT_IT_RIGHT_STEP);
  // The routes laid on the copy, not a second run.
  expect(useCondensatePreviewStore.getState().unified).toBe(tested!.best);
  return { tested: tested!, was };
}

/** Applied, and one undo takes the fix and the routes back. */
function applyThenUndo(was: string): void {
  expect(applyAutoRoutePreview()).toMatch(/applied/i);
  useSmartDrawingStore.getState().undo();
  expect(plain(useSmartDrawingStore.getState().hvacElements)).toBe(was);
}

const diffuserSpec = typicalTerminalSpec('square-4way', 200);
const supplyPort = resolveUnitAirPorts(fdum()).find((port) => port.kind === 'supply')!;
const at = (along: number, across: number): Point2D => ({ x: supplyPort.lip.x + across, y: supplyPort.lip.y - along });
const ROOMS = [room('room-1', -3000, -5000, 4000, 3000), room('room-2', 4000, -5000, 9000, 3000)];
const inRoomOne = { roomId: 'room-1' };
const firstTwo = () => [
  terminal('sd1', at(900, 1700), diffuserSpec, { ...inRoomOne, rotation: 270 }),
  terminal('sd2', at(900, -1700), diffuserSpec, { ...inRoomOne, rotation: 90 }),
];

/** The unit with its first two diffusers' ducts applied, then `added` drawn. */
async function drawnThenAdded(added: HvacElement): Promise<void> {
  draw([{ ...fdum(), ...inRoomOne }, ...firstTwo()], ROOMS);
  await route({ services: SUPPLY });
  expect(applyAutoRoutePreview()).toMatch(/applied/i);
  useSmartDrawingStore.getState().commitHvacElementCommand('Add a diffuser', { add: [added] });
}

describe('each kind of problem: the fix tested, accepted, routed', () => {
  it('diffusers behind the unit and too few of them: turned, diffusers added', { timeout: 900_000 }, async () => {
    serial = 0;
    const unit = place('vrf-fdu224kxze1', { x: 9200, y: 4700 }, { elevation: 2400 }, { airSystemTag: 'DU-1', orientationSetBy: 'user' });
    const terminals = [
      place('terminal-square-595-250', { x: 2200, y: 1300 }), place('terminal-square-595-250', { x: 15400, y: 1500 }),
      place('terminal-return-eggcrate-595-250', { x: 2900, y: 7600 }), place('terminal-return-eggcrate-595-250', { x: 15800, y: 7600 }),
    ].map((entry) => ({ ...entry, elevation: 2400, properties: { ...entry.properties, airSystem: { unitId: unit.id } } }));
    draw([unit, ...terminals], [room('hall', 0, 0, 18400, 9400)]);
    await withTaskRunner(inlineTaskRunner, async () => {
      await route({ services: { ...SUPPLY, returnDuct: true }, duct: { shape: 'optimal', fanSpeed: 'hi', rebuildExisting: false } });
      applyThenUndo((await fixAndAccept(['turn', 'add-terminals', 'add-terminals'])).was);
    });
  });

  it('a diffuser no duct can reach: moved', { timeout: 900_000 }, async () => {
    serial = 0;
    const unit = place('vrf-fdum140kxe6f', { x: 5000, y: 5000 }, { elevation: 2400 }, { airSystemTag: 'DU-1' });
    const collar = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply' && !port.vertical)!;
    const ahead = (distance: number, across: number) => ({
      x: collar.lip.x + collar.normal.x * distance - collar.normal.y * across, y: collar.lip.y + collar.normal.y * distance + collar.normal.x * across,
    });
    const terminals = [ahead(4000, -1800), ahead(4000, 0), ahead(4000, 1800), ahead(300, 0)].map((point) => place('terminal-square-595-250', point))
      .map((entry) => ({ ...entry, elevation: 2400, properties: { ...entry.properties, airSystem: { unitId: unit.id } } }));
    draw([unit, ...terminals], [room('office', -1000, -1500, 11000, 8000)]);
    await withTaskRunner(inlineTaskRunner, async () => {
      await route({ services: SUPPLY });
      applyThenUndo((await fixAndAccept(['move-terminal'])).was);
    });
  });

  it('a collar that already has a duct, a diffuser given to its unit: its ducts replaced', { timeout: 900_000 }, async () => {
    await withTaskRunner(inlineTaskRunner, async () => {
      await drawnThenAdded(terminal('sd3', at(2600, 0), diffuserSpec, { ...inRoomOne, rotation: 180 }, { airSystem: { unitId: 'fdum' } }));
      await route({ services: SUPPLY });
      const { tested, was } = await fixAndAccept(['rebuild']);
      // (Auto route's own ducts: never said to be drawn by hand.)
      expect(tested.kept[0]!.title).not.toMatch(/by hand/);
      const drawn = useSmartDrawingStore.getState().hvacElements;
      const reached = servingUnits([...drawn, ...tested.best.ducts!.elementsToAdd]);
      expect(['sd1', 'sd2', 'sd3'].map((id) => reached.get(id)?.unitId)).toEqual(['fdum', 'fdum', 'fdum']);
      applyThenUndo(was);
    });
  });

  it('a collar that already has a duct, a diffuser of its room: its ducts replaced, and Discard brings them back', { timeout: 900_000 }, async () => {
    await withTaskRunner(inlineTaskRunner, async () => {
      await drawnThenAdded(terminal('sd3', at(2600, 0), diffuserSpec, { ...inRoomOne, rotation: 180 }));
      await route({ services: SUPPLY });
      const { was } = await fixAndAccept(['rebuild']);
      discardAutoRoutePreview();
      expect(plain(useSmartDrawingStore.getState().hvacElements)).toBe(was);
    });
  });

  it('ducts replaced, then routed again and cancelled: they go back', { timeout: 900_000 }, async () => {
    await withTaskRunner(inlineTaskRunner, async () => {
      await drawnThenAdded(terminal('sd3', at(2600, 0), diffuserSpec, { ...inRoomOne, rotation: 180 }));
      await route({ services: SUPPLY });
      const { was } = await fixAndAccept(['rebuild']);
      runAutoRoute({ scope: 'drawing', profile: undefined, services: SUPPLY, duct: { shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false } });
      cancelAutoRoute();
      expect(useCondensatePreviewStore.getState().unified).toBeNull();
      expect(plain(useSmartDrawingStore.getState().hvacElements), 'the old ducts are gone, with no routes in their place').toBe(was);
    });
  });

  it('Discard after a later edit says the fix stays, and how to take it back', { timeout: 900_000 }, async () => {
    await withTaskRunner(inlineTaskRunner, async () => {
      await drawnThenAdded(terminal('sd3', at(2600, 0), diffuserSpec, { ...inRoomOne, rotation: 180 }));
      await route({ services: SUPPLY });
      await fixAndAccept(['rebuild']);
      useSmartDrawingStore.getState().commitHvacElementCommand('Rename', { updates: [{ id: 'sd3', updates: { label: 'SAD-3' } }] });
      discardAutoRoutePreview();
      expect(useCondensatePreviewStore.getState().message).toMatch(/Undo/);
    });
  });

  it('never at the cost of the ducts there: a selection that would leave the others without', { timeout: 900_000 }, async () => {
    await withTaskRunner(inlineTaskRunner, async () => {
      await drawnThenAdded(terminal('sd3', at(2600, 0), diffuserSpec, { ...inRoomOne, rotation: 180 }));
      useSmartDrawingStore.setState({ selectedIds: ['fdum', 'sd3'] });
      await route({ services: SUPPLY, scope: 'selection' });
      const { unified, signatures } = useCondensatePreviewStore.getState();
      const tested = await tryFixesOnCopy(unified!, signatures!, { progress: () => undefined, stale: () => false });
      expect(tested!.kept).toEqual([]);
      expect(tested!.commands).toEqual([]);
    });
  });

  it('ducts applied, routed again: nothing on the card', { timeout: 900_000 }, async () => {
    draw([{ ...fdum(), ...inRoomOne }, ...firstTwo(), terminal('sd9', at(2600, 5000), diffuserSpec, { roomId: 'room-2', rotation: 180 })], ROOMS);
    await withTaskRunner(inlineTaskRunner, async () => {
      await route({ services: SUPPLY });
      expect(applyAutoRoutePreview()).toMatch(/applied/i);
      await route({ services: SUPPLY });
      const { unified } = useCondensatePreviewStore.getState();
      expect(putRightProblems(unified!)).toEqual([]);
      // (Another room's diffuser is no obligation of a whole-drawing run.)
      expect(plainProblems(unified!, useSmartDrawingStore.getState().hvacElements)).toEqual([]);
    });
  });

  it('a diffuser with no unit in its room: given to the nearest', { timeout: 900_000 }, async () => {
    draw([{ ...fdum(), ...inRoomOne }, ...firstTwo(), terminal('sd9', at(2600, 5000), diffuserSpec, { roomId: 'room-2', rotation: 180 })], ROOMS);
    useSmartDrawingStore.setState({ selectedIds: ['fdum', 'sd1', 'sd2', 'sd9'] });
    await withTaskRunner(inlineTaskRunner, async () => {
      await route({ services: SUPPLY, scope: 'selection' });
      applyThenUndo((await fixAndAccept(['reassign'])).was);
    });
  });

  it('no ducted return can be laid: the air back through the ceiling', { timeout: 900_000 }, async () => {
    const unit = fdum({ modelUrl: '/models/vrf/maco-vrf-fdum22kxe6f-w.glb' });
    const collar = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply')!;
    const z = collar.lip.z - collar.heightMm / 2;
    const main = {
      ...buildDuctRunElement({
        version: 1, service: 'supply', construction: 'gi-bare', path: [{ x: -12000, y: 1800, z }, { x: 12000, y: 1800, z }],
        legs: [{ widthMm: 400, heightMm: 200 }], insulationThicknessMm: 0, pressureClassPa: null, jointSystem: null,
        start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false,
      }, { id: 'main', label: 'Main' }), id: 'main',
    } as HvacElement;
    const grille = typicalTerminalSpec('return-egg-crate', 250);
    const mine = { airSystem: { unitId: unit.id } };
    const low = { elevation: 1800 };
    draw([unit, main,
      terminal('sad-1', { x: -1500, y: -3000 }, diffuserSpec, low, mine), terminal('sad-2', { x: 1500, y: -3000 }, diffuserSpec, low, mine),
      terminal('rag-1', { x: -1200, y: 3200 }, grille, low, mine), terminal('rag-2', { x: 1200, y: 3200 }, grille, low, mine),
    ], [], { ductSettings: resolveDuctSettings({ soffitMm: 3000, autoDuctCrossovers: false }) });
    await withTaskRunner(inlineTaskRunner, async () => {
      await route({ services: { ...SUPPLY, returnDuct: true } });
      applyThenUndo((await fixAndAccept(['ceiling-return'])).was);
    });
  });

  it('a drain short of fall: a pump', { timeout: 900_000 }, async () => {
    serial = 0;
    draw([place('vrf-fdu224kxze1', { x: 0, y: 0 }, {}, { hasDrainPump: false, drainPumpSetBy: 'user' }), place('condensate-floor-gully', { x: 24000, y: 0 })]);
    await withTaskRunner(inlineTaskRunner, async () => {
      await route({ services: { ...SUPPLY, supplyDuct: false, condensate: true } });
      applyThenUndo((await fixAndAccept(['pump'])).was);
    });
  });

  it('the search out of time: more time, and Discard puts the time back', { timeout: 900_000 }, async () => {
    const base = rooftopRoom as unknown as { hvacElements: HvacElement[]; rooms: Room[]; walls: unknown };
    draw(base.hvacElements, base.rooms, {
      walls: base.walls, ductSettings: resolveDuctSettings({ ...SETTINGS, soffitMm: 4000, autoTimeBudgetMs: 1000 }),
    });
    await withTaskRunner(inlineTaskRunner, async () => {
      await route({ services: SUPPLY });
      expect(plainProblems(useCondensatePreviewStore.getState().unified!, base.hvacElements)[0]!.reason).toBe('the search ran out of time');
      await fixAndAccept(['more-time']);
      expect(useSmartDrawingStore.getState().ductSettings.autoTimeBudgetMs).toBe(300_000);
      discardAutoRoutePreview();
      expect(useSmartDrawingStore.getState().ductSettings.autoTimeBudgetMs).toBe(1000);
    });
  });
});
