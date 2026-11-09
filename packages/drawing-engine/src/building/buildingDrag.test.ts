// Dragging a slab, roof or ceiling by its handles: where the handles are, and what each drag does, snapped.
import { describe, expect, it } from 'vitest';

import type { BuildingPart, Room, Wall } from '../types';

import { defaultCeiling, defaultRoof, defaultSlab } from './buildingCatalog';
import { applyHandleDrag, buildingHandles, changesPart, snapLevels, type BuildingHandle, type DragContext } from './buildingDrag';
import { resolveBuilding } from './buildingModel';

const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const drawn = (x1: number, y1: number) => ({ kind: 'drawn' as const, points: rect(0, 0, x1, y1) });
const NO_WALLS: Wall[] = [];
const NO_ROOMS: Room[] = [];
const ctx = (extra: Partial<DragContext> = {}): DragContext => ({ snapPoints: [{ x: 10000, y: 6000 }, { x: 2000, y: 0 }], snapMm: 150, levels: [3000, 2700], ...extra });
const handle = (part: BuildingPart, kind: BuildingHandle['kind'], index?: number) => {
  const found = buildingHandles(part, resolveBuilding([part], NO_WALLS, NO_ROOMS)).find((entry) => entry.kind === kind && (index === undefined || entry.index === index));
  if (!found) throw new Error(`no ${kind} handle`);
  return found;
};
const drag = (h: BuildingHandle, dx: number, dy: number, dz: number, modifiers: Partial<{ shift: boolean; ctrl: boolean }> = {}) => ({
  start: h.point, now: { x: h.point.x + dx, y: h.point.y + dy, z: h.point.z + dz }, shift: Boolean(modifiers.shift), ctrl: Boolean(modifiers.ctrl),
});

describe('a drawn slab', () => {
  const slab: BuildingPart = { ...defaultSlab('roof'), edgeMm: 0, id: 's', name: 'Slab', source: drawn(9800, 5900) };

  it('has corners, edges, a move handle and a level handle at its real height', () => {
    const handles = buildingHandles(slab, resolveBuilding([slab], NO_WALLS, NO_ROOMS));
    expect(handles.filter((h) => h.kind === 'corner')).toHaveLength(4);
    expect(handles.filter((h) => h.kind === 'edge')).toHaveLength(4);
    expect(handles.find((h) => h.kind === 'corner')!.point.z).toBe(slab.kind === 'slab' ? slab.topMm : 0);
    expect(handles.find((h) => h.kind === 'level')!.motion).toBe('vertical');
  });

  it('a corner snaps to a building corner near it', () => {
    const result = applyHandleDrag(slab, handle(slab, 'corner', 2), drag(handle(slab, 'corner', 2), 120, 80, 0), ctx())!;
    expect(result.updates.source).toEqual({ kind: 'drawn', points: [{ x: 0, y: 0 }, { x: 9800, y: 0 }, { x: 10000, y: 6000 }, { x: 0, y: 5900 }] });
  });

  it('an edge moves square to itself, both its corners with it', () => {
    const result = applyHandleDrag(slab, handle(slab, 'edge', 0), drag(handle(slab, 'edge', 0), 300, -604, 0), ctx())!;
    const points = (result.updates.source as { points: Array<{ x: number; y: number }> }).points;
    expect(points[0]).toEqual({ x: 0, y: -600 });
    expect(points[1]).toEqual({ x: 9800, y: -600 });
    expect(points[2]).toEqual({ x: 9800, y: 5900 });
  });

  it('the whole part moves, a corner snapping onto the building', () => {
    const result = applyHandleDrag(slab, handle(slab, 'move'), drag(handle(slab, 'move'), 1960, 40, 0), ctx())!;
    const points = (result.updates.source as { points: Array<{ x: number; y: number }> }).points;
    expect(points[0]).toEqual({ x: 2000, y: 0 });
    expect(points[2]).toEqual({ x: 11800, y: 5900 });
  });

  it('the soffit drags up and down, snapping to the walls\' tops', () => {
    const level = handle(slab, 'level');
    expect(applyHandleDrag(slab, level, drag(level, 0, 0, 18), ctx())!.updates).toEqual({ topMm: 3150 });
    expect(applyHandleDrag(slab, level, drag(level, 0, 0, 244), ctx())!.updates).toEqual({ topMm: 3390 });
    expect(applyHandleDrag(slab, level, drag(level, 0, 0, 18), ctx())!.readout).toBe('Soffit 3000 mm');
  });
});

describe('a roof', () => {
  const roof: BuildingPart = { ...defaultRoof('clay-tile', 'gable', 3000), pitchDeg: 30, overhangMm: 600, directionDeg: 0, id: 'r', name: 'Roof', source: drawn(10000, 6000) };

  it('its pitch follows the ridge dragged up, snapping to 5° marks', () => {
    const pitch = handle(roof, 'pitch');
    const t = Math.tan(Math.PI / 6);
    const rise = 3000 * t;
    // Up to a 35° pitch: the ridge's underside rises from 3000·tan30 to 3000·tan35.
    const up = 3000 * Math.tan((35 * Math.PI) / 180) - rise;
    expect(applyHandleDrag(roof, pitch, drag(pitch, 0, 0, up + 20), ctx())!.updates).toEqual({ pitchDeg: 35 });
    expect(applyHandleDrag(roof, pitch, drag(pitch, 0, 0, -rise * 0.5), ctx())!.readout).toMatch(/under the usual 22.5°/);
  });

  it('its overhang follows an eave dragged out', () => {
    const overhang = handle(roof, 'overhang');
    const result = applyHandleDrag(roof, overhang, drag(overhang, overhang.outward!.x * 140, overhang.outward!.y * 140, 0), ctx())!;
    expect(result.updates).toEqual({ overhangMm: 750 });
  });

  it('its wall plate snaps to the walls\' tops', () => {
    const level = handle(roof, 'level');
    expect(applyHandleDrag(roof, level, drag(level, 0, 0, -290), ctx())!.updates).toEqual({ wallPlateMm: 2700 });
    expect(applyHandleDrag(roof, level, drag(level, 0, 0, -290), ctx({ levels: [] }))!.updates).toEqual({ wallPlateMm: 2710 });
  });
});

describe('a ceiling', () => {
  const ceiling: BuildingPart = { ...defaultCeiling('board', 2700), id: 'c', name: 'Ceiling', source: drawn(5000, 4000) };

  it('its level snaps to a unit\'s face; Ctrl drags free in 10 mm steps', () => {
    const level = handle(ceiling, 'level');
    expect(applyHandleDrag(ceiling, level, drag(level, 0, 0, -285), ctx({ levels: [2400] }))!.updates).toEqual({ levelMm: 2400 });
    expect(applyHandleDrag(ceiling, level, drag(level, 0, 0, -285), ctx({ levels: [2400] }))!.readout).toBe('Ceiling 2400 mm');
    expect(applyHandleDrag(ceiling, level, drag(level, 0, 0, -285), { ...ctx({ levels: [2400] }) })!.updates).toEqual({ levelMm: 2400 });
    expect(applyHandleDrag(ceiling, level, drag(level, 0, 0, -285, { ctrl: true }), ctx({ levels: [2400] }))!.updates).toEqual({ levelMm: 2420 });
  });
});

describe('snap levels', () => {
  it('the walls\' tops, the faces and the parts\' own levels, once each', () => {
    const slab: BuildingPart = { ...defaultSlab('roof'), id: 's', name: 's', source: { kind: 'building' } };
    expect(snapLevels({ wallTops: [3000, 3000.2], faces: [2400], parts: [slab] })).toEqual([2400, 3000]);
  });
});

describe('an edit or not', () => {
  const slab: BuildingPart = { ...defaultSlab('roof'), edgeMm: 0, id: 's', name: 'Slab', source: drawn(9800, 5900) };

  it('a jitter that snaps back to where the corner was is not an edit; a real move is', () => {
    const corner = handle(slab, 'corner', 2);
    const back = applyHandleDrag(slab, corner, drag(corner, 3, -2, 0), ctx({ snapPoints: [{ x: 9800, y: 5900 }] }))!;
    expect(changesPart(slab, back.updates)).toBe(false);
    const moved = applyHandleDrag(slab, corner, drag(corner, 120, 80, 0), ctx())!;
    expect(changesPart(slab, moved.updates)).toBe(true);
  });
});
