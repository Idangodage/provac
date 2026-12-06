import { describe, expect, it } from 'vitest';

import type { Point2D } from '../types';

import { GeometryEngine } from './geometry-engine';
import { polygonVisualCenter, signedDistanceToPolygon } from './polygonVisualCenter';

const ring = (points: Array<[number, number]>): Point2D[] => points.map(([x, y]) => ({ x, y }));

const rectangle = ring([[0, 0], [4000, 0], [4000, 3000], [0, 3000]]);
// Inner faces of an L-shaped room: a 4.85 m band along the top and a 2.35 m wide leg down the left.
const lShape = ring([[-2425, -1925], [2425, -1925], [2425, -75], [-75, -75], [-75, 1925], [-2425, 1925]]);
// A U open at the bottom: its corner average falls in the gap between the legs.
const uShape = ring([[0, 0], [6000, 0], [6000, 4000], [4000, 4000], [4000, 1000], [2000, 1000], [2000, 4000], [0, 4000]]);

describe('signedDistanceToPolygon', () => {
  it('is positive inside, negative outside and inside a hole', () => {
    const hole = ring([[1500, 1000], [2500, 1000], [2500, 2000], [1500, 2000]]);
    expect(signedDistanceToPolygon({ x: 500, y: 1500 }, rectangle)).toBeCloseTo(500);
    expect(signedDistanceToPolygon({ x: -300, y: 1500 }, rectangle)).toBeCloseTo(-300);
    expect(signedDistanceToPolygon({ x: 2000, y: 1500 }, rectangle, [hole])).toBeCloseTo(-500);
    expect(signedDistanceToPolygon({ x: 1000, y: 1500 }, rectangle, [hole])).toBeCloseTo(500);
  });
});

describe('polygonVisualCenter', () => {
  it('finds the middle of a rectangle', () => {
    const { point, distance } = polygonVisualCenter(rectangle);
    expect(Math.abs(point.y - 1500)).toBeLessThan(7);
    expect(distance).toBeGreaterThan(1494);
    expect(signedDistanceToPolygon(point, rectangle)).toBeCloseTo(distance);
  });

  it('finds the widest part of an L, a U and a room round a column', () => {
    const l = polygonVisualCenter(lShape);
    expect(l.distance).toBeGreaterThan(920);
    const u = polygonVisualCenter(uShape);
    expect(u.distance).toBeGreaterThan(990);
    expect(signedDistanceToPolygon(u.point, uShape)).toBeGreaterThan(990);
    const column = ring([[1800, 1300], [2200, 1300], [2200, 1700], [1800, 1700]]);
    const around = polygonVisualCenter(rectangle, [column]);
    expect(signedDistanceToPolygon(around.point, rectangle, [column])).toBeGreaterThan(600);
  });

  it('copes with too few corners and with no area', () => {
    expect(polygonVisualCenter([]).point).toEqual({ x: 0, y: 0 });
    expect(polygonVisualCenter(ring([[0, 0], [10, 0]])).point).toEqual({ x: 5, y: 0 });
    expect(polygonVisualCenter(ring([[0, 0], [10, 0], [20, 0]])).distance).toBe(0);
  });
});

describe('GeometryEngine.findRoomCentroid', () => {
  it('keeps the corner average where it stands well inside (every rectangle)', () => {
    expect(GeometryEngine.findRoomCentroid({ vertices: rectangle })).toEqual({ x: 2000, y: 1500 });
  });

  it('never returns a corner of a concave room: the visual centre instead', () => {
    for (const shape of [lShape, uShape]) {
      const centre = GeometryEngine.findRoomCentroid({ vertices: shape });
      const largest = polygonVisualCenter(shape).distance;
      expect(signedDistanceToPolygon(centre, shape)).toBeGreaterThan(largest * 0.5);
      expect(shape.some((vertex) => Math.hypot(vertex.x - centre.x, vertex.y - centre.y) < 1)).toBe(false);
    }
  });

  it('moves off a column the corner average would stand on', () => {
    const column = ring([[1800, 1300], [2200, 1300], [2200, 1700], [1800, 1700]]);
    const centre = GeometryEngine.findRoomCentroid({ vertices: rectangle, holes: [column] });
    expect(signedDistanceToPolygon(centre, rectangle, [column])).toBeGreaterThan(300);
  });
});

describe('GeometryEngine.snapToWall and nearestPoint work in plane millimetres', () => {
  it('drops a point square onto a wall', () => {
    const wall = { startPoint: { x: 17500, y: 2000 }, endPoint: { x: 22500, y: 2000 } };
    expect(GeometryEngine.snapToWall({ x: 20000, y: 2300 }, wall)).toEqual({ x: 20000, y: 2000 });
    expect(GeometryEngine.snapToWall({ x: 30000, y: 2300 }, wall)).toEqual({ x: 22500, y: 2000 });
  });

  it('picks the nearest candidate', () => {
    const candidates = ring([[0, 0], [5000, 0], [20000, 4000]]);
    expect(GeometryEngine.nearestPoint({ x: 19000, y: 3500 }, candidates)).toEqual({ x: 20000, y: 4000 });
  });
});
