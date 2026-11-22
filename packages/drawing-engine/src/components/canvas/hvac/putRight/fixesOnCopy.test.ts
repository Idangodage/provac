/**
 * Every kind of change Put it right makes, made on a copy of the drawing (drawingWorkspace.ts): the drawing is left as
 * it is, and the copy's commands made again on the drawing (Accept) give exactly what the copy was. The routing that
 * follows is testedFixKinds.test.ts's; here the runs and the tries stand in as plain results.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement, Point2D, Room, Wall } from '../../../../types';
import boxedCassette from '../__fixtures__/boxed-cassette-scene.json';
import rooftopRoom from '../__fixtures__/users-rooftop-room.json';
import { resolveUnitAirPorts } from '../duct/ductAirPorts';
import { readAirSystemAssignment } from '../duct/ductAirSystems';
import type { AutoRouteDuctUnit } from '../duct/ductAutoRoute';
import { buildDuctRunDraftElement } from '../duct/ductDraft';
import { MAX_TIME_BUDGET_MS, resolveDuctSettings } from '../duct/ductSettings';
import { readDuctTerminalSpec, terminalSpigotPort } from '../duct/ductTerminals';
import { readDuctRunSpec } from '../duct/ductTypes';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { copyWorkspace, replayOnDrawing, type DrawingWorkspace } from './drawingWorkspace';
import { otherWay } from './fixTester';
import { plainProblems } from './plainReasons';
import { ALL_CHANGE_KINDS, CEILING_KINDS, costsDucts } from './putRightController';
import { applyPutRightFixes, type PutRightChange, type PutRightChangeKind, type PutRightFixOptions } from './putRightFixes';
import { moveTerminalsForDucts } from './putRightMoves';
import { moveUnitsForServices } from './putRightUnitMoves';

const SETTINGS = useSmartDrawingStore.getState().ductSettings;
afterEach(() => useSmartDrawingStore.setState({ hvacElements: [], rooms: [], walls: [], buildingParts: [], ductSettings: SETTINGS } as never));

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
const room = (id: string, minX: number, minY: number, maxX: number, maxY: number) => ({
  id, name: id, wallIds: [], vertices: [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }],
}) as unknown as Room;
function draw(hvacElements: HvacElement[], rooms: Room[] = [], more: Record<string, unknown> = {}): void {
  useSmartDrawingStore.setState({ walls: [], buildingParts: [], ...more, hvacElements, rooms, selectedIds: [] } as never);
}
const owned = (elements: HvacElement[], unitId: string) => elements.map((element) => ({ ...element, properties: { ...element.properties, airSystem: { unitId } } }));

const runOf = (extra: Record<string, unknown>) => ({
  services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: true },
  ducts: null, refrigerant: null, condensate: null, clashes: [], issues: [], ...extra,
}) as unknown as UnifiedAutoRouteResult;
const ductsOf = (units: Array<Record<string, unknown>>, more: Record<string, unknown> = {}) => runOf({
  ducts: {
    elementsToAdd: [], removeElementIds: [], terminalUpdates: [], issues: [], ...more,
    units: units.map((unit) => ({ unitLabel: 'the unit', tag: 'DU-1', status: 'kept', services: [], runIds: [], notes: [], diagnostics: [], terminalIds: [], ...unit })),
  },
});

/** What the drawing is, as plain data. */
function plain(drawing: Pick<ReturnType<DrawingWorkspace['state']>, 'hvacElements' | 'buildingParts' | 'walls' | 'rooms' | 'ductSettings'>): string {
  return JSON.stringify({
    hvac: [...drawing.hvacElements].sort((a, b) => a.id.localeCompare(b.id)),
    parts: drawing.buildingParts, settings: drawing.ductSettings,
    walls: drawing.walls.map((wall: Wall) => [wall.id, wall.properties3D?.height ?? null]),
    ceilings: drawing.rooms.map((entry) => [entry.id, entry.properties3D?.ceilingHeight ?? null]),
  });
}

/** Makes changes on a copy; the drawing is as it was until they are made again on it, and then is what the copy was. */
async function onCopy(make: (ws: DrawingWorkspace) => PutRightChange[] | Promise<PutRightChange[] | 'stop'>): Promise<PutRightChange[]> {
  const before = useSmartDrawingStore.getState();
  const was = plain(before);
  const ws = copyWorkspace();
  const changes = await make(ws);
  if (changes === 'stop') throw new Error('it stopped');
  const during = useSmartDrawingStore.getState();
  for (const part of ['hvacElements', 'buildingParts', 'walls', 'rooms', 'ductSettings'] as const) expect(during[part], part).toBe(before[part]);
  expect(plain(during)).toBe(was);
  if (changes.length) {
    const copy = plain(ws.state());
    expect(copy, 'the copy did not change').not.toBe(was);
    replayOnDrawing(ws.commands());
    expect(plain(useSmartDrawingStore.getState())).toBe(copy);
  }
  return changes;
}
const fixes = (result: UnifiedAutoRouteResult, options: PutRightFixOptions = {}) =>
  onCopy((ws) => applyPutRightFixes(result, new Set(), () => undefined, { ...options, workspace: ws }));
const kindsOf = (changes: readonly PutRightChange[]) => changes.map((change) => change.kind);

/** The hall: an FDU224 with two diffusers and two grilles. */
function drawTheHall() {
  serial = 0;
  const unit = place('vrf-fdu224kxze1', { x: 9200, y: 4700 }, { elevation: 2400 }, { airSystemTag: 'DU-1', orientationSetBy: 'user' });
  const terminals = owned([
    place('terminal-square-595-250', { x: 2200, y: 1300 }), place('terminal-square-595-250', { x: 15400, y: 1500 }),
    place('terminal-return-eggcrate-595-250', { x: 2900, y: 7600 }), place('terminal-return-eggcrate-595-250', { x: 15800, y: 7600 }),
  ].map((terminal) => ({ ...terminal, elevation: 2400 })), unit.id);
  draw([unit, ...terminals], [room('hall', 0, 0, 18400, 9400)]);
  return { unitId: unit.id, terminalIds: terminals.map((terminal) => terminal.id) };
}

const OPEN_SPACE_UNIT = '1795037570516-vnoac57yt';
/** The user's open space: a rooftop unit, its diffusers flush in the void (`flush`) or as drawn. */
function drawTheOpenSpace(flush: boolean) {
  const base = rooftopRoom as unknown as { hvacElements: HvacElement[] } & Record<string, unknown>;
  const hvacElements = base.hvacElements.map((element) => (flush && element.type === 'diffuser' ? { ...element, elevation: 2600 } : element));
  useSmartDrawingStore.setState({ ...base, hvacElements, selectedIds: [] } as never);
  const terminalIds = hvacElements.filter((element) => element.type === 'diffuser').map((element) => element.id);
  return ductsOf([{
    unitId: OPEN_SPACE_UNIT, terminalIds, ceiling: { floorAtTerminals: true, terminalIds: [] },
    advice: [{ kind: 'raise-soffit', soffitMm: 2900, neededSoffitMm: 3450, message: 'The void is too shallow.' }],
  }]);
}

/** An FDUM140 with a diffuser on a duct and one more beside it, `otherRoom`: that one in the next room. */
function drawTheBusyCollar({ otherRoom = false, locked = false } = {}) {
  serial = 0;
  const unit = place('vrf-fdum140kxe6f', { x: 0, y: 0 }, { elevation: 2400 }, { airSystemTag: 'DU-1' });
  const port = resolveUnitAirPorts(unit).find((entry) => entry.kind === 'supply' && !entry.vertical)!;
  const ahead = (distance: number, across: number) => ({
    x: port.lip.x + port.normal.x * distance - port.normal.y * across, y: port.lip.y + port.normal.y * distance + port.normal.x * across,
  });
  const reached = place('terminal-square-595-250', ahead(3000, 0), { elevation: 2400 });
  const left = place('terminal-square-595-250', otherRoom ? { x: 9000, y: 0 } : ahead(3000, 1800), { elevation: 2400 });
  const spigot = terminalSpigotPort(reached)!;
  const draft = buildDuctRunDraftElement({ port, points: [spigot.lip], end: { kind: 'terminal', terminalId: reached.id, portId: spigot.portId, flex: true } }, 'old');
  // (A duct's lock is its run's: what its card, its cut and every edit of it refuse on.)
  const duct = locked ? { ...draft, properties: { ...draft.properties, ductRun: { ...(draft.properties.ductRun as object), locked: true } } } : draft;
  if (locked && !readDuctRunSpec(duct)?.locked) throw new Error('the drawing is not what this test is about: the duct is not locked');
  draw([unit, reached, left, duct], [room('room-1', -6000, -6000, 6000, 6000), room('room-2', 6000, -6000, 12000, 6000)]);
  return { unit, port, reached, left };
}

describe('each kind of change, made on a copy', () => {
  it('raise: the slab or roof', async () => {
    const result = drawTheOpenSpace(true);
    expect(kindsOf(await fixes(result, { kinds: new Set(['raise']) }))).toEqual(['raise']);
  });

  it('lower-ceiling: the ceiling, everything on it riding', async () => {
    const result = drawTheOpenSpace(true);
    expect(kindsOf(await fixes(result, { ceiling: 'lower', kinds: CEILING_KINDS }))[0]).toBe('lower-ceiling');
  });

  it('seat: the diffusers, once the void takes them', async () => {
    const result = drawTheOpenSpace(false);
    expect(kindsOf(await fixes(result))).toEqual(['raise', 'seat']);
  });

  it('turn and add-terminals', async () => {
    const { unitId, terminalIds } = drawTheHall();
    const changes = await fixes(ductsOf([{ unitId, terminalIds, advice: [
      { kind: 'turn-unit', angleDeg: 180, ahead: 2, aheadNow: 0, total: 2, message: 'Turn it to face its diffusers.' },
      { kind: 'add-terminals', service: 'supply', neckMm: 300, total: 6, current: 2, airflowM3h: 4320, message: 'Too much air for two diffusers.' },
    ] }]));
    expect(kindsOf(changes)).toEqual(['turn', 'add-terminals']);
  });

  it('ceiling-return', async () => {
    const { unitId, terminalIds } = drawTheHall();
    const result = ductsOf([{ unitId, terminalIds, advice: [{ kind: 'ceiling-return', message: 'Return through the ceiling void instead.' }] }]);
    expect(kindsOf(await fixes(result))).toEqual(['ceiling-return']);
  });

  it('pump', async () => {
    serial = 0;
    const unit = place('vrf-fdu224kxze1', { x: 0, y: 0 }, {}, { hasDrainPump: false, drainPumpSetBy: 'user' });
    draw([unit, place('condensate-floor-gully', { x: 24000, y: 0 })]);
    const result = runOf({
      services: { gas: false, liquid: false, condensate: true },
      condensate: { issues: [], metrics: { unitsConnected: 0, unitsTotal: 1 }, perUnit: [{ unitId: unit.id, label: 'FDU224', status: 'infeasible', pumpWouldHelp: true }] },
    });
    expect(kindsOf(await fixes(result))).toEqual(['pump']);
    expect(useSmartDrawingStore.getState().hvacElements[0]!.properties.hasDrainPump).toBe(true);
  });

  it('add-outdoor and add-drain', async () => {
    const equipment = (boxedCassette as unknown as { hvacElements: HvacElement[] }).hvacElements
      .filter((element) => !['refrigerant-pipe', 'outdoor-unit', 'condensate-gully'].includes(element.type))
      .map((element) => ({ ...element, position: { x: element.position.x + 12_000, y: element.position.y + 10_000 } }));
    useSmartDrawingStore.setState({ ...(rooftopRoom as object), buildingParts: [], hvacElements: equipment, selectedIds: [] } as never);
    const ids = equipment.filter((element) => element.category === 'indoor-unit').map((element) => element.id);
    const result = runOf({
      services: { gas: true, liquid: true, condensate: true },
      refrigerant: { unconnectedIndoorIds: ids, connectedIndoorIds: [], issues: [] },
      condensate: { issues: [], metrics: { unitsConnected: 0, unitsTotal: ids.length }, perUnit: ids.map((unitId) => ({ unitId, label: 'FDT', status: 'infeasible' })) },
    });
    expect(kindsOf(await fixes(result))).toEqual(['add-outdoor', 'add-drain']);
  });

  it('reassign: diffusers of a unit far across the room', async () => {
    serial = 0;
    const west = place('vrf-fdum140kxe6f', { x: 6000, y: 7300 }, { elevation: 2400 }, { airSystemTag: 'DU-1' });
    const east = place('vrf-fdum140kxe6f', { x: 23500, y: 7500 }, { elevation: 2400 }, { airSystemTag: 'DU-2' });
    const [byWest] = owned([place('terminal-square-595-250', { x: 5000, y: 2900 }, { elevation: 2400 })], east.id);
    const [byEast] = owned([place('terminal-square-595-250', { x: 24000, y: 2900 }, { elevation: 2400 })], west.id);
    draw([west, east, byWest!, byEast!], [room('hall', 0, 0, 27000, 13000)]);
    const result = ductsOf([{ unitId: west.id, terminalIds: [byEast!.id] }, { unitId: east.id, terminalIds: [byWest!.id] }]);
    expect(kindsOf(await fixes(result))).toEqual(['reassign']);
  });

  it('rebuild: only that unit\'s ducts, the diffuser on them kept with it', async () => {
    const { unit, port, reached, left } = drawTheBusyCollar();
    const changes = await fixes(ductsOf([], { busyCollars: [{ unitId: unit.id, service: 'supply', portId: port.portId, terminalIds: [left.id] }] }));
    expect(kindsOf(changes)).toEqual(['rebuild']);
    expect(changes[0]!.title).toBe("Replaced DU-1's supply ducts (1 run, may be drawn by hand) with a layout that also reaches 1 more diffuser");
    const after = useSmartDrawingStore.getState().hvacElements;
    expect(after.some((element) => element.id === 'old')).toBe(false);
    expect(readAirSystemAssignment(after.find((element) => element.id === reached.id)!)).toBe(unit.id);
  });

  it('rebuild never takes out a locked duct', async () => {
    const { unit, port, left } = drawTheBusyCollar({ locked: true });
    const result = ductsOf([], { busyCollars: [{ unitId: unit.id, service: 'supply', portId: port.portId, terminalIds: [left.id] }] });
    expect(await fixes(result)).toEqual([]);
    // The card says so, and never to tick Rebuild existing over it.
    const [row] = plainProblems(result, useSmartDrawingStore.getState().hvacElements);
    expect(row!.reason).toBe('its supply collar has a locked duct');
    expect(row!.todo).not.toMatch(/Rebuild existing/);
  });

  it('assign: a diffuser no unit takes to the nearest, with that unit\'s ducts replaced in the same round', async () => {
    const { unit, left } = drawTheBusyCollar({ otherRoom: true });
    const changes = await fixes(ductsOf([], { unservedTerminalIds: [left.id] }));
    expect(kindsOf(changes)).toEqual(['reassign', 'rebuild']);
    expect(changes[0]!.title).toBe('Gave 1 diffuser with no unit to DU-1, the nearest that can serve it');
    expect(readAirSystemAssignment(useSmartDrawingStore.getState().hvacElements.find((element) => element.id === left.id)!)).toBe(unit.id);
  });

  it('more-time: the default, else twice as long, at most the longest', async () => {
    const stopped = (unitId: string) => ductsOf([{ unitId, diagnostics: [{ code: 'DU_AUTO_WHY', severity: 'warning', message: 'The time allowed ran out (20 s a unit).' }] }]);
    const { unitId } = drawTheHall();
    useSmartDrawingStore.setState({ ductSettings: resolveDuctSettings({ ...SETTINGS, autoTimeBudgetMs: 20_000 }) });
    const changes = await fixes(stopped(unitId));
    expect(kindsOf(changes)).toEqual(['more-time']);
    expect(changes[0]!.settingsBefore).toEqual({ autoTimeBudgetMs: 20_000 });
    expect(useSmartDrawingStore.getState().ductSettings.autoTimeBudgetMs).toBe(300_000);
    await fixes(stopped(unitId));
    expect(useSmartDrawingStore.getState().ductSettings.autoTimeBudgetMs).toBe(MAX_TIME_BUDGET_MS);
    expect(await fixes(stopped(unitId))).toEqual([]);
  });

  it('more-time, taken back with its round', () => {
    const ws = copyWorkspace();
    const mark = ws.mark();
    ws.commitDuctSettings('Allow more time', { autoTimeBudgetMs: 450_000 });
    expect(ws.drawing().ductSettings.autoTimeBudgetMs).toBe(450_000);
    ws.restore(mark);
    expect(ws.drawing().ductSettings).toBe(mark.ductSettings);
    expect(ws.commands()).toEqual([]);
  });

  /** An FDUM140 with three diffusers 4 m ahead and one 300 mm in front of its collar; `scattered`: two of them behind it. */
  function drawTheOffice(scattered: boolean) {
    serial = 0;
    const unit = place('vrf-fdum140kxe6f', { x: 5000, y: 5000 }, { elevation: 2400 }, { airSystemTag: 'DU-1' });
    const collar = resolveUnitAirPorts(unit).find((entry) => entry.kind === 'supply' && !entry.vertical)!;
    const at = (ahead: number, across: number) => ({
      x: collar.lip.x + collar.normal.x * ahead - collar.normal.y * across, y: collar.lip.y + collar.normal.y * ahead + collar.normal.x * across,
    });
    const behind = (across: number) => ({ x: unit.position.x + unit.width / 2 + across, y: unit.position.y + unit.depth + 900 });
    const terminals = owned([
      scattered ? behind(-1800) : at(4000, -1800), scattered ? behind(1800) : at(4000, 0), at(4000, 1800), at(300, 0),
    ].map((point) => place('terminal-square-595-250', point, { elevation: 2400 })), unit.id);
    draw([unit, ...terminals], [room('office', -1000, -1500, 11000, 8000)]);
    const result = ductsOf([{ unitId: unit.id, terminalIds: terminals.map((terminal) => terminal.id),
      diagnostics: [{ code: 'DU_AUTO_NO_LAYOUT', severity: 'error', service: 'supply', message: 'No buildable layout for these terminals.' }] }]);
    return { result, terminals };
  }

  it.each([
    ['move-terminal', false, 1],
    ['relay-terminals', true, 2],
  ] as const)('%s', async (kind, scattered, movedToLay) => {
    const { result, terminals } = drawTheOffice(scattered);
    const changes = await onCopy((ws) => moveTerminalsForDucts(result, new Set(), {
      say: () => undefined, deadline: Date.now() + 60_000, workspace: ws,
      trial: async (scene) => {
        const moved = terminals.filter((was) => {
          const now = scene.find((element) => element.id === was.id)!;
          return now.position.x !== was.position.x || now.position.y !== was.position.y;
        }).length;
        return { status: moved >= movedToLay ? 'designed' : 'kept' } as AutoRouteDuctUnit;
      },
    }));
    expect(kindsOf(changes)).toEqual([kind]);
  });

  it('move-unit', async () => {
    serial = 0;
    const probe = place('vrf-fdum140kxe6f', { x: 6000, y: 5000 }, { elevation: 2400 });
    const lip = resolveUnitAirPorts(probe).find((entry) => entry.kind === 'supply' && !entry.vertical)!.lip;
    const unit = place('vrf-fdum140kxe6f', { x: 6000, y: 5000 - lip.y + 400 }, { elevation: 2400 }, { airSystemTag: 'DU-1' });
    const terminals = owned([3000, 6000, 9000].map((x) => place('terminal-square-595-250', { x, y: 5000 }, { elevation: 2400 })), unit.id);
    draw([unit, ...terminals], [room('room', 0, 0, 12000, 9000)]);
    const result = ductsOf([{ unitId: unit.id, terminalIds: terminals.map((terminal) => terminal.id),
      diagnostics: [{ code: 'DU_AUTO_NO_LAYOUT', severity: 'error', service: 'supply', message: 'No buildable layout for these terminals.' }] }]);
    const changes = await onCopy((ws) => moveUnitsForServices(result, new Set(), {
      say: () => undefined, deadline: Date.now() + 60_000, workspace: ws,
      ductTrial: async () => ({ status: 'designed' }) as AutoRouteDuctUnit, wholeTrial: async () => null,
    }));
    expect(kindsOf(changes)).toEqual(['move-unit']);
  });
});

describe('a fix never changes what is locked', () => {
  const lock = (ids: ReadonlySet<string>) => useSmartDrawingStore.setState((state) => ({
    hvacElements: state.hvacElements.map((element) => (ids.has(element.id) ? { ...element, properties: { ...element.properties, locked: true } } : element)),
  }));

  it('no diffuser moved, resized or given away, no grille opened', async () => {
    const { unitId, terminalIds } = drawTheHall();
    lock(new Set(terminalIds));
    const more = ductsOf([{ unitId, terminalIds, advice: [
      { kind: 'add-terminals', service: 'supply', neckMm: 300, total: 6, current: 2, airflowM3h: 4320, message: 'Too much air for two diffusers.' },
    ] }]);
    expect(await fixes(more), 'add-terminals').toEqual([]);
    const opened = ductsOf([{ unitId, terminalIds, advice: [{ kind: 'ceiling-return', message: 'Return through the ceiling void instead.' }] }]);
    expect(await fixes(opened), 'ceiling-return').toEqual([]);

    const { left } = drawTheBusyCollar({ otherRoom: true });
    lock(new Set([left.id]));
    expect(await fixes(ductsOf([], { unservedTerminalIds: [left.id] })), 'assign').toEqual([]);
  });

  it('no ceiling lowered with a locked diffuser on it', async () => {
    const result = drawTheOpenSpace(true);
    lock(new Set([useSmartDrawingStore.getState().hvacElements.find((element) => element.type === 'diffuser')!.id]));
    expect(await fixes(result, { ceiling: 'lower', kinds: CEILING_KINDS })).toEqual([]);
  });
});

describe('a fix says everything it changes', () => {
  it('diffusers added: those there it moves and makes larger', async () => {
    const { unitId, terminalIds } = drawTheHall();
    const before = new Map(useSmartDrawingStore.getState().hvacElements.map((element) => [element.id, element]));
    const [change] = await fixes(ductsOf([{ unitId, terminalIds, advice: [
      { kind: 'add-terminals', service: 'supply', neckMm: 300, total: 6, current: 2, airflowM3h: 4320, message: 'Too much air for two diffusers.' },
    ] }]));
    const after = useSmartDrawingStore.getState().hvacElements.filter((element) => before.has(element.id));
    const centre = (element: HvacElement) => [element.position.x + element.width / 2, element.position.y + element.depth / 2];
    const moved = after.filter((element) => Math.hypot(centre(element)[0]! - centre(before.get(element.id)!)[0]!, centre(element)[1]! - centre(before.get(element.id)!)[1]!) > 1).length;
    const neck = (element: HvacElement) => readDuctTerminalSpec(element)?.neckDiameterMm;
    const larger = after.filter((element) => neck(element) !== neck(before.get(element.id)!)).length;
    expect(moved + larger, 'the drawing is not what this test is about: nothing there is changed').toBeGreaterThan(0);
    if (moved) expect(change!.title).toContain(`${moved} there moved`);
    if (larger) expect(change!.title).toContain('made Ø300');
  });

  it('a ceiling lowered: what comes down with it', async () => {
    const result = drawTheOpenSpace(true);
    const count = useSmartDrawingStore.getState().hvacElements.filter((element) => element.type === 'diffuser').length;
    const [change] = await fixes(result, { ceiling: 'lower', kinds: CEILING_KINDS });
    expect(change!.title).toContain(`${count} diffusers`);
  });
});

describe('a fix never costs what there was', () => {
  const change = (kind: PutRightChangeKind, unitIds: string[]) => ({ key: `${kind}:x`, kind, title: '', why: '', elementIds: [], unitIds }) as PutRightChange;

  it('ducts replaced: no gain where the unit is then not laid, or a diffuser loses the duct it had', () => {
    const { unit } = drawTheBusyCollar();
    const before = useSmartDrawingStore.getState().hvacElements;
    const without = before.filter((element) => element.id !== 'old');
    const old = before.find((element) => element.id === 'old')!;
    const was = { scene: before, result: ductsOf([]) };
    const made = [change('rebuild', [unit.id])];
    expect(costsDucts(made, was, { scene: without, result: ductsOf([{ unitId: unit.id }]) })).toBe(true);
    expect(costsDucts(made, was, { scene: without, result: ductsOf([{ unitId: unit.id, status: 'designed' }]) })).toBe(true);
    expect(costsDucts(made, was, { scene: without, result: ductsOf([{ unitId: unit.id, status: 'designed' }], { elementsToAdd: [old] }) })).toBe(false);
  });

  it('changes that take nothing out are judged by the score alone', () => {
    const run = { scene: [], result: ductsOf([{ unitId: 'u' }]) };
    expect(costsDucts([change('turn', ['u'])], run, run)).toBe(false);
  });
});

describe('the other option', () => {
  const kept = (...kinds: PutRightChangeKind[]) => kinds.map((kind) => ({ kind }) as PutRightChange);

  it('the ceiling lowered for a slab raised, where it can come down', () => {
    const other = otherWay(kept('raise', 'seat'), true)!;
    expect(other.ceiling).toBe('lower');
    expect(other.kinds.has('raise')).toBe(false);
    expect(otherWay(kept('raise'), false)).toBeNull();
  });

  it('else every way but the main change', () => {
    expect([...ALL_CHANGE_KINDS].filter((kind) => !otherWay(kept('seat', 'turn', 'add-terminals'), false)!.kinds.has(kind))).toEqual(['turn']);
    expect([...ALL_CHANGE_KINDS].filter((kind) => !otherWay(kept('move-terminal'), false)!.kinds.has(kind))).toEqual(['move-terminal', 'relay-terminals']);
  });

  it('none for what the drawing lacks, or for time', () => {
    for (const kind of ['add-outdoor', 'add-drain', 'more-time'] as const) expect(otherWay(kept(kind), false)).toBeNull();
  });
});
