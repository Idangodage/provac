// The canvas's side of a ceiling dragged, typed or set: previews, a number typed while dragging (Enter stores it and
// finishes the drag), a level box's preview and Enter, cancel, and "This room only".
import { describe, expect, it } from 'vitest';

import type { BuildingCommand } from '../../../building/buildingCommands';
import { applyScenarioCommand } from '../../../building/buildingCommands';
import type { CeilingPart, HvacElement, Room, Wall } from '../../../types';
import { DEFAULT_DUCT_SETTINGS } from '../hvac/duct/ductSettings';
import type { HvacMoveHudView } from '../hvac/move/HvacMoveHud';

import type { CeilingDragState } from './ceilingDragBus';
import { CeilingDragController, type CeilingDragHost } from './ceilingDragController';

function wall(id: string, x0: number, y0: number, x1: number, y1: number): Wall {
  return {
    id, startPoint: { x: x0, y: y0 }, endPoint: { x: x1, y: y1 }, thickness: 200, material: 'brick', layer: 'structural',
    properties3D: { height: 2900, baseElevation: 0 }, openings: [], connectedWalls: [],
  } as unknown as Wall;
}
const WALLS: Wall[] = [wall('s', 0, 0, 8000, 0), wall('e', 8000, 0, 8000, 6000), wall('n', 8000, 6000, 0, 6000), wall('w', 0, 6000, 0, 0)];
const ROOMS: Room[] = [{ id: 'r', name: 'Office', vertices: [{ x: 100, y: 100 }, { x: 7900, y: 100 }, { x: 7900, y: 5900 }, { x: 100, y: 5900 }], properties3D: { ceilingHeight: 2400 } } as unknown as Room];
const unit = (id: string, type: HvacElement['type'], x: number, elevation: number): HvacElement => ({
  id, type, label: id, position: { x, y: 2500 }, rotation: 0, elevation, width: 800, depth: 800, height: 250, properties: {},
} as unknown as HvacElement);

function setup() {
  let n = 0;
  const parts = applyScenarioCommand('slab-tiles', [], WALLS, ROOMS, { wallTopMm: 2900, ceilingMm: 2400, newId: () => `p${(n += 1)}` }).add ?? [];
  const ceiling = parts.find((part): part is CeilingPart => part.kind === 'ceiling')!;
  const state = { buildingParts: parts, walls: WALLS, rooms: ROOMS, hvacElements: [unit('c1', 'ceiling-cassette-ac', 1000, 2400), unit('c2', 'ceiling-cassette-ac', 3000, 2400)] };
  const log = {
    previews: [] as Array<{ moved: string[]; elevations: Record<string, number> }>,
    cleared: [] as boolean[],
    huds: [] as HvacMoveHudView[],
    commits: [] as Array<{ label: string; command: BuildingCommand }>,
    statuses: [] as string[],
    published: [] as Array<CeilingDragState | null>,
    timers: new Map<number, () => void>(),
    keys: null as ((event: KeyboardEvent) => void) | null,
  };
  let timerId = 0;
  let ids = 0;
  const host: CeilingDragHost = {
    state: () => state,
    context: () => ({ ductSettings: DEFAULT_DUCT_SETTINGS }),
    preview: (plan, moved) => log.previews.push({ moved: [...moved], elevations: Object.fromEntries((plan?.updated ?? []).map((element) => [element.id, element.elevation])) }),
    clearPreview: (committed) => log.cleared.push(committed),
    setMoving: () => undefined,
    showHud: (view) => log.huds.push(view),
    hideHud: () => undefined,
    commit: (label, command) => log.commits.push({ label, command }),
    status: (message) => log.statuses.push(message),
    publish: (published) => log.published.push(published),
    newId: () => `own-${(ids += 1)}`,
    setTimer: (run) => {
      timerId += 1;
      log.timers.set(timerId, run);
      return timerId;
    },
    clearTimer: (id) => log.timers.delete(id),
    listenKeys: (onKey) => {
      log.keys = onKey;
      return () => {
        log.keys = null;
      };
    },
  };
  const press = (key: string) => log.keys?.({ key, preventDefault: () => undefined, stopPropagation: () => undefined } as unknown as KeyboardEvent);
  return { controller: new CeilingDragController(host), ceiling, log, press };
}

describe('a ceiling dragged, with a number typed', () => {
  it('a pointer drag previews what rides along; typing a level previews it, Enter stores it and finishes the drag', () => {
    const { controller, ceiling, log, press } = setup();
    controller.handle({ phase: 'begin', partId: ceiling.id, levelMm: 2400, client: { x: 10, y: 10 }, source: 'drag' });
    expect(log.keys).not.toBeNull();
    const moved = controller.handle({ phase: 'move', partId: ceiling.id, levelMm: 2420, client: { x: 10, y: 0 } });
    expect(moved?.levelMm).toBe(2420);
    expect(log.previews.at(-1)?.elevations).toMatchObject({ c1: 2420, c2: 2420 });
    for (const key of ['2', '4', '5', '0']) press(key);
    expect(controller.current?.typed).toBe('2450');
    expect(log.previews.at(-1)?.elevations).toMatchObject({ c1: 2450, c2: 2450 });
    expect(log.huds.at(-1)).toMatchObject({ readout: 'Ceiling 2450▌', typing: true, typingHint: 'Enter sets it · Esc cancels' });
    expect(log.published.at(-1)).toEqual({ partId: ceiling.id, levelMm: 2450, typed: '2450', finished: false });
    // The pointer moving on does not undo what was typed.
    controller.handle({ phase: 'move', partId: ceiling.id, levelMm: 2600, client: { x: 10, y: -80 } });
    expect(log.previews.at(-1)?.elevations).toMatchObject({ c1: 2450 });
    press('Enter');
    expect(log.commits).toHaveLength(1);
    expect(log.commits[0]!.label).toBe('Raise the ceiling to 2,450 mm');
    expect(log.commits[0]!.command.updates).toEqual([{ id: ceiling.id, updates: { levelMm: 2450 } }]);
    expect(log.published.at(-1)).toMatchObject({ finished: true, levelMm: 2450 });
    expect(log.keys).toBeNull();
    // The pointer's later moves and its release do nothing more.
    expect(controller.handle({ phase: 'move', partId: ceiling.id, levelMm: 2600, client: { x: 0, y: 0 } })).toMatchObject({ finished: true });
    expect(controller.handle({ phase: 'end', partId: ceiling.id, levelMm: 2600 })).toBeNull();
    expect(log.commits).toHaveLength(1);
    expect(controller.current).toBeNull();
  });

  it('a signed number is a change; letting go stores what is typed; Backspace takes a key back', () => {
    const { controller, ceiling, log, press } = setup();
    controller.handle({ phase: 'begin', partId: ceiling.id, levelMm: 2400, client: { x: 0, y: 0 } });
    controller.handle({ phase: 'move', partId: ceiling.id, levelMm: 2410, client: { x: 0, y: 0 } });
    for (const key of ['-', '1', '0', '0', '0', 'Backspace']) press(key);
    expect(controller.current?.typed).toBe('-100');
    expect(log.previews.at(-1)?.elevations).toMatchObject({ c1: 2300 });
    controller.handle({ phase: 'end', partId: ceiling.id, levelMm: 2410 });
    expect(log.commits.map((entry) => entry.label)).toEqual(['Lower the ceiling to 2,300 mm']);
  });

  it('what does not read as a level is not stored as one: the pointer\'s level stands', () => {
    const { controller, ceiling, log, press } = setup();
    controller.handle({ phase: 'begin', partId: ceiling.id, levelMm: 2400, client: { x: 0, y: 0 } });
    controller.handle({ phase: 'move', partId: ceiling.id, levelMm: 2430, client: { x: 0, y: 0 } });
    press('+');
    expect(log.huds.at(-1)?.typingHint).toBe('Type a level (2450) or a change (+50, −100)');
    press('Enter');
    expect(log.commits.map((entry) => entry.label)).toEqual(['Raise the ceiling to 2,430 mm']);
  });

  it('cancel drops the preview and tells the origin', () => {
    const { controller, ceiling, log } = setup();
    controller.handle({ phase: 'move', partId: ceiling.id, levelMm: 2450, client: { x: 0, y: 0 } });
    controller.handle({ phase: 'cancel', partId: ceiling.id, levelMm: 2400 });
    expect(log.cleared).toEqual([false]);
    expect(log.published.at(-1)).toBeNull();
    expect(log.commits).toEqual([]);
    expect(log.keys).toBeNull();
  });
});

describe('a level box', () => {
  it('previews without the readout (the box has its own line) and takes no keys; Enter (set) stores it', () => {
    const { controller, ceiling, log } = setup();
    controller.handle({ phase: 'begin', partId: ceiling.id, levelMm: 2400, source: 'field' });
    expect(log.keys).toBeNull();
    const outcome = controller.handle({ phase: 'move', partId: ceiling.id, levelMm: 2460 });
    expect(outcome?.readout).toContain('2 cassettes');
    expect(log.huds).toEqual([]);
    controller.handle({ phase: 'set', partId: ceiling.id, levelMm: 2460 });
    expect(log.commits.map((entry) => entry.label)).toEqual(['Raise the ceiling to 2,460 mm']);
  });

  it('a set with no preview before it stores it at once', () => {
    const { controller, ceiling, log } = setup();
    controller.handle({ phase: 'set', partId: ceiling.id, levelMm: 2350 });
    expect(log.commits.map((entry) => entry.label)).toEqual(['Lower the ceiling to 2,350 mm']);
  });

  it('"This room only": the room gets its own ceiling at the level, what is in it moving with it', () => {
    const { controller, ceiling, log } = setup();
    controller.handle({ phase: 'set', partId: ceiling.id, levelMm: 2450, ownRoomId: 'r' });
    expect(log.commits).toHaveLength(1);
    const { label, command } = log.commits[0]!;
    expect(label).toBe('Own ceiling for Office at 2,450 mm');
    const own = command.add?.[0] as CeilingPart;
    expect(own).toMatchObject({ kind: 'ceiling', levelMm: 2450, system: ceiling.system, source: { kind: 'rooms' } });
    expect(own.id).not.toBe(ceiling.id);
    expect(command.updates ?? []).toEqual([]);
    expect(command.roomUpdates?.[0]?.ceilingHeight).toBe(2450);
    const elevations = Object.fromEntries((command.hvac?.updates ?? []).map((entry) => [entry.id, entry.updates.elevation]));
    expect(elevations).toMatchObject({ c1: 2450, c2: 2450 });
  });
});
