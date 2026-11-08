// Roof shapes: the underside at any point, faces, plan lines and gable-end walls, for every form, on rectangles and on
// right-angled (L) outlines, with and without an overhang.
import { describe, expect, it } from 'vitest';

import type { Point2D, RoofPart } from '../types';

import { defaultRoof } from './buildingCatalog';
import { polygonsArea } from './polygon2d';
import { roofGeometry, roofUndersideAt, type RoofGeometry } from './roofGeometry';

const rect = (x0: number, y0: number, x1: number, y1: number): Point2D[] => [
  { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 },
];
const L_SHAPE: Point2D[] = [
  { x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 4000 }, { x: 4000, y: 4000 }, { x: 4000, y: 10000 }, { x: 0, y: 10000 },
];

function roof(form: RoofPart['form'], extra: Partial<RoofPart> = {}): RoofPart {
  return { ...defaultRoof('clay-tile', form, 3000), pitchDeg: 30, overhangMm: 0, directionDeg: 0, id: 'r', name: 'Roof', source: { kind: 'building' }, ...extra };
}

const T30 = Math.tan(Math.PI / 6);
const count = (geometry: RoofGeometry, kind: string) => geometry.lines.filter((line) => line.kind === kind).length;
const at = (geometry: RoofGeometry, x: number, y: number) => roofUndersideAt(geometry, { x, y });

describe('a gable roof', () => {
  const g = roofGeometry(roof('gable'), [rect(0, 0, 10000, 6000)]);

  it('rises from the eaves to the ridge at its pitch', () => {
    expect(at(g, 5000, 3000)).toBeCloseTo(3000 + 3000 * T30, 3);
    expect(at(g, 5000, 1)).toBeCloseTo(3000 + T30, 3);
    expect(at(g, 5000, 5999)).toBeCloseTo(3000 + T30, 3);
    expect(at(g, 5000, 1500)).toBeCloseTo(3000 + 1500 * T30, 3);
    expect(g.ridgeMm).toBeCloseTo(3000 + 3000 * T30, 3);
  });

  it('has two faces, one ridge along its length, two eaves and four verges', () => {
    expect(g.faces).toHaveLength(2);
    expect(count(g, 'ridge')).toBe(1);
    const ridge = g.lines.find((line) => line.kind === 'ridge')!;
    expect(Math.abs(ridge.a.y - 3000)).toBeLessThan(1);
    expect(Math.abs(ridge.b.x - ridge.a.x)).toBeCloseTo(10000, 0);
    expect(count(g, 'eave')).toBe(2);
    expect(count(g, 'verge')).toBe(4);
    expect(g.lines.find((line) => line.kind === 'ridge')!.faces.sort()).toEqual([0, 1]);
    expect(count(g, 'hip')).toBe(0);
  });

  it('fills its two gable ends up to the roof', () => {
    expect(g.gableWalls).toHaveLength(2);
    for (const wall of g.gableWalls) {
      expect(Math.max(...wall.profile.map((entry) => entry.z))).toBeCloseTo(3000 + 3000 * T30, 0);
      expect(wall.profile[0]!.z).toBeCloseTo(3000, 0);
    }
  });

  it('turns its ridge with the direction', () => {
    const turned = roofGeometry(roof('gable', { directionDeg: 90 }), [rect(0, 0, 10000, 6000)]);
    expect(at(turned, 5000, 3000)).toBeCloseTo(3000 + 5000 * T30, 3);
    const ridge = turned.lines.find((line) => line.kind === 'ridge')!;
    expect(Math.abs(ridge.a.x - 5000)).toBeLessThan(1);
  });

  it('runs on past the walls by its overhang, below the wall plate', () => {
    const over = roofGeometry(roof('gable', { overhangMm: 600 }), [rect(0, 0, 10000, 6000)]);
    expect(polygonsArea(over.eaveOutlines) / 1e6).toBeCloseTo(11.2 * 7.2, 3);
    expect(at(over, 5000, -300)).toBeCloseTo(3000 - 300 * T30, 3);
    expect(over.slopeAreaM2).toBeCloseTo((11.2 * 7.2) / Math.cos(Math.PI / 6), 2);
  });
});

describe('a hip roof', () => {
  it('on a rectangle: a ridge of length minus width, four hips, no gable ends', () => {
    const h = roofGeometry(roof('hip'), [rect(0, 0, 10000, 6000)]);
    expect(h.faces).toHaveLength(4);
    expect(count(h, 'ridge')).toBe(1);
    const ridge = h.lines.find((line) => line.kind === 'ridge')!;
    expect(Math.hypot(ridge.b.x - ridge.a.x, ridge.b.y - ridge.a.y)).toBeCloseTo(4000, 0);
    expect(count(h, 'hip')).toBe(4);
    expect(h.gableWalls).toHaveLength(0);
    expect(at(h, 5000, 3000)).toBeCloseTo(3000 + 3000 * T30, 3);
    expect(at(h, 1000, 3000)).toBeCloseTo(3000 + 1000 * T30, 3);
  });

  it('on a square: a pyramid', () => {
    const p = roofGeometry(roof('hip'), [rect(0, 0, 6000, 6000)]);
    expect(p.faces).toHaveLength(4);
    expect(count(p, 'ridge')).toBe(0);
    expect(count(p, 'hip')).toBe(4);
    expect(at(p, 3000, 3000)).toBeCloseTo(3000 + 3000 * T30, 3);
  });

  it('on an L: two hipped wings meeting in a valley, at the wall plate all round', () => {
    const l = roofGeometry(roof('hip'), [L_SHAPE]);
    expect(l.notes).toEqual([]);
    expect(count(l, 'valley')).toBeGreaterThanOrEqual(1);
    expect(l.gableWalls).toHaveLength(0);
    // Every point along the outline is at the wall plate.
    for (const point of [{ x: 7000, y: 1 }, { x: 7000, y: 3999 }, { x: 3999, y: 7000 }, { x: 1, y: 7000 }, { x: 2000, y: 9999 }]) {
      expect(Math.abs(at(l, point.x, point.y)! - 3000)).toBeLessThan(1);
    }
    // Inside each wing the roof rises to its half width.
    expect(at(l, 7000, 2000)).toBeCloseTo(3000 + 2000 * T30, 3);
    expect(at(l, 2000, 7000)).toBeCloseTo(3000 + 2000 * T30, 3);
    // The faces cover the outline once (no doubled faces where the wings overlap).
    expect(polygonsArea(l.faces.map((face) => face.polygon)) / 1e6).toBeCloseTo(64, 1);
  });

  it('on an irregular outline it falls back to a gable and says so', () => {
    const odd = [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 5000, y: 3000 }, { x: 0, y: 6000 }];
    const g = roofGeometry(roof('hip'), [odd]);
    expect(g.notes.join(' ')).toMatch(/convex or right-angled/);
    expect(g.faces.length).toBeGreaterThan(0);
  });
});

describe('a gable on an L', () => {
  it('ridges along each wing, gables only at the free ends', () => {
    const l = roofGeometry(roof('gable'), [L_SHAPE]);
    expect(l.gableWalls).toHaveLength(2);
    const ends = l.gableWalls.map((wall) => ({ x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 }));
    expect(ends).toEqual(expect.arrayContaining([
      expect.objectContaining({ x: 10000, y: 2000 }),
      expect.objectContaining({ x: 2000, y: 10000 }),
    ]));
    expect(at(l, 7000, 2000)).toBeCloseTo(3000 + 2000 * T30, 3);
    expect(at(l, 2000, 7000)).toBeCloseTo(3000 + 2000 * T30, 3);
  });
});

describe('mono-pitch and flat roofs', () => {
  it('a lean-to slopes down to its low eave; its sides and high wall fill up to it', () => {
    const m = roofGeometry(roof('mono', { directionDeg: 90 }), [rect(0, 0, 10000, 6000)]);
    expect(at(m, 5000, 5999)).toBeCloseTo(3000 + T30, 3);
    expect(at(m, 5000, 1)).toBeCloseTo(3000 + 5999 * T30, 2);
    expect(m.faces).toHaveLength(1);
    expect(m.gableWalls).toHaveLength(3);
  });

  it('a flat roof sits at the wall plate', () => {
    const f = roofGeometry(roof('flat'), [rect(0, 0, 10000, 6000)]);
    expect(at(f, 5000, 3000)).toBe(3000);
    expect(f.gableWalls).toHaveLength(0);
    expect(f.verticalDepthMm).toBeCloseTo(200, 6);
  });

  it('reads nothing outside the roof', () => {
    const f = roofGeometry(roof('flat'), [rect(0, 0, 10000, 6000)]);
    expect(at(f, 20000, 3000)).toBeNull();
  });
});
