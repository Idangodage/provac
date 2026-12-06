import { beforeEach, describe, expect, it } from 'vitest';

import { useDrawingStore } from '../../../store';
import { buildAutoDetectedRooms } from '../../../store/autoDetectedRooms';
import type { Point2D, Room, Wall } from '../../../types';
import { signedDistanceToPolygon } from '../../../utils/polygonVisualCenter';

import { resolveRoomBoundarySelectionSegments, type RoomBoundarySelectionSegment } from './RoomBoundarySelection';
import { computeWallUnionRenderData } from './WallUnionGeometry';
import { roomBoundaryBand } from './roomBoundaryBand';

const state = () => useDrawingStore.getState();
type Pt = [number, number];

function chain(points: Pt[], options: { close?: boolean; thickness?: number; justification?: 'center' | 'left' | 'right' } = {}) {
  const { close = true, thickness = 200, justification } = options;
  const path = (close ? [...points, points[0]!] : points).map(([x, y]) => ({ x, y }));
  state().wallGraphAddChain(path, { thickness, ...(justification ? { justification } : {}) });
}

function turned(points: Pt[], degrees: number, about: Pt = [0, 0]): Pt[] {
  const a = (degrees * Math.PI) / 180;
  return points.map(([x, y]) => [
    about[0] + (x - about[0]) * Math.cos(a) - (y - about[1]) * Math.sin(a),
    about[1] + (x - about[0]) * Math.sin(a) + (y - about[1]) * Math.cos(a),
  ]);
}

interface Scene { walls: Wall[]; rooms: Room[]; wallsById: Map<string, Wall> }
let detected: Scene | null = null;
/** The walls and their rooms, detected once per wall list (detection gives rooms new ids every time). */
function scene(): Scene {
  const walls = state().walls;
  if (detected?.walls !== walls) {
    detected = { walls, rooms: buildAutoDetectedRooms(walls, []), wallsById: new Map(walls.map((wall) => [wall.id, wall])) };
  }
  return detected;
}

const roomAt = (rooms: Room[], point: Pt): Room => {
  const room = rooms.find((candidate) => signedDistanceToPolygon({ x: point[0], y: point[1] }, candidate.vertices, candidate.holes ?? []) > 0);
  if (!room) throw new Error(`no room at ${point.join(',')}`);
  return room;
};

const insideBand = (point: Point2D, band: Point2D[][][]) =>
  band.some((polygon) => signedDistanceToPolygon(point, polygon[0]!, polygon.slice(1)) > 0);

function edgeDistance(point: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t));
}

/** Share of each room edge covered by the room's own side segments. */
function edgeCoverage(room: Room, segments: RoomBoundarySelectionSegment[]): number[] {
  return room.vertices.map((a, index) => {
    const b = room.vertices[(index + 1) % room.vertices.length]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const covered = segments
      .filter((segment) => edgeDistance(segment.faceStartPoint, a, b) <= 0.5 && edgeDistance(segment.faceEndPoint, a, b) <= 0.5)
      .reduce((sum, segment) => sum + Math.hypot(segment.faceEndPoint.x - segment.faceStartPoint.x, segment.faceEndPoint.y - segment.faceStartPoint.y), 0);
    return covered / length;
  });
}

/** Points of the room's floor on a grid, at least 2 mm from its outline. */
function floorSamples(room: Room, step = 100): Point2D[] {
  const xs = room.vertices.map((v) => v.x);
  const ys = room.vertices.map((v) => v.y);
  const out: Point2D[] = [];
  for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) {
    for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) {
      if (signedDistanceToPolygon({ x, y }, room.vertices, room.holes ?? []) >= 2) out.push({ x, y });
    }
  }
  return out;
}

/** Points in the middle of each side's wall body, along the side. */
function wallSamples(room: Room, segments: RoomBoundarySelectionSegment[], wallsById: Map<string, Wall>): Point2D[] {
  const out: Point2D[] = [];
  for (const segment of segments) {
    const a = segment.faceStartPoint;
    const b = segment.faceEndPoint;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const n = { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    // Into the wall is away from the floor.
    const intoWall = signedDistanceToPolygon({ x: middle.x + n.x, y: middle.y + n.y }, room.vertices, room.holes ?? []) > 0 ? -1 : 1;
    const half = wallsById.get(segment.hostWallId)!.thickness / 2;
    for (const f of [0.1, 0.5, 0.9]) {
      out.push({ x: a.x + (b.x - a.x) * f + n.x * intoWall * half, y: a.y + (b.y - a.y) * f + n.y * intoWall * half });
    }
  }
  return out;
}

/**
 * The selection of `selected` (rooms selected together) must cover every side of every one of them,
 * lie on their walls, and never on their floors.
 */
function expectCleanBand(selected: Room[]) {
  const { walls, rooms, wallsById } = scene();
  const segments = resolveRoomBoundarySelectionSegments(selected.map((room) => room.id), rooms, walls);
  expect(segments.every((segment) => !segment.virtualWall.graph)).toBe(true);
  const band = roomBoundaryBand(segments, wallsById);
  expect(band.length).toBeGreaterThan(0);
  const drawn = computeWallUnionRenderData(walls).components.flatMap((component) => component.polygons);

  for (const room of selected) {
    const own = resolveRoomBoundarySelectionSegments([room.id], rooms, walls);
    const coverage = edgeCoverage(room, own);
    expect(coverage.every((share) => share >= 0.99), `${room.name} sides covered ${coverage.map((s) => s.toFixed(3)).join(' ')}`).toBe(true);
    const onFloor = floorSamples(room).filter((point) => insideBand(point, band));
    expect(onFloor, `${room.name}: band on the floor`).toEqual([]);
    const missed = wallSamples(room, own, wallsById).filter((point) => !insideBand(point, band));
    expect(missed, `${room.name}: wall not under the band`).toEqual([]);
  }
  const outside = band.flat(2).filter((vertex) =>
    Math.max(...drawn.map((polygon) => signedDistanceToPolygon(vertex, polygon[0]!, polygon.slice(1)))) < -1);
  expect(outside, 'band corners off the drawn walls').toEqual([]);
  return { segments, band };
}

describe('selected room: sides and band', () => {
  beforeEach(() => {
    state().importFromJSON('{"version":"1.0"}');
  });

  it('a room made with the room tool: one ring round the room', () => {
    state().createRoomWalls({ width: 4000, height: 3000, wallThickness: 150, material: 'partition' }, { x: 500, y: 500 });
    const { rooms } = scene();
    const { band } = expectCleanBand([roomAt(rooms, [2500, 2000])]);
    expect(band).toHaveLength(1);
    expect(band[0]).toHaveLength(2);
  });

  it('the same room drawn clockwise and anticlockwise', () => {
    chain([[0, 0], [4000, 0], [4000, 3000], [0, 3000]]);
    chain([[10000, 0], [10000, 3000], [14000, 3000], [14000, 0]]);
    const { rooms } = scene();
    expectCleanBand([roomAt(rooms, [2000, 1500])]);
    const { band } = expectCleanBand([roomAt(rooms, [12000, 1500])]);
    expect(band).toHaveLength(1);
  });

  it('a room turned 30 degrees, and a tall narrow one', () => {
    chain(turned([[-2000, -1500], [2000, -1500], [2000, 1500], [-2000, 1500]], 30));
    chain([[10000, 0], [10000, 2900], [12000, 2900], [12000, 0]]);
    const { rooms } = scene();
    expectCleanBand([roomAt(rooms, [0, 0])]);
    expectCleanBand([roomAt(rooms, [11000, 1450])]);
  });

  it('two rooms sharing a wall: each alone and both together', () => {
    chain([[0, 0], [4000, 0], [4000, 3000], [0, 3000]]);
    chain([[4000, 0], [6000, 0], [6000, 3000], [4000, 3000]], { close: false });
    const { rooms } = scene();
    const left = roomAt(rooms, [2000, 1500]);
    const right = roomAt(rooms, [5000, 1500]);
    expectCleanBand([left]);
    expectCleanBand([right]);
    const { band } = expectCleanBand([left, right]);
    expect(band).toHaveLength(1);
    expect(band[0]).toHaveLength(3);
  });

  it('a partition across a long box: the long walls serve both rooms', () => {
    chain([[0, 0], [8000, 0], [8000, 3000], [0, 3000]]);
    chain([[2700, 0], [2700, 3000]], { close: false });
    const { rooms } = scene();
    expectCleanBand([roomAt(rooms, [1300, 1500])]);
    expectCleanBand([roomAt(rooms, [5000, 1500])]);
    expectCleanBand([roomAt(rooms, [1300, 1500]), roomAt(rooms, [5000, 1500])]);
  });

  it('a corridor over two rooms: its lower side runs along two pieces of one wall', () => {
    chain([[0, 0], [8000, 0], [8000, 5000], [0, 5000]]);
    chain([[0, 2000], [8000, 2000]], { close: false });
    chain([[4000, 2000], [4000, 5000]], { close: false });
    const { rooms, walls } = scene();
    const corridor = roomAt(rooms, [4000, 1000]);
    const { segments } = expectCleanBand([corridor]);
    const lower = segments.filter((segment) => Math.abs(segment.faceStartPoint.y - segment.faceEndPoint.y) < 1 && segment.faceStartPoint.y > 1500);
    expect(lower).toHaveLength(2);
    expect(new Set(lower.map((segment) => segment.hostWallId)).size).toBe(2);
    expectCleanBand([roomAt(rooms, [2000, 3500])]);
    expectCleanBand(rooms.filter((room) => room.vertices.length >= 3));
    expect(walls.length).toBeGreaterThan(6);
  });

  it('L, U and T shaped rooms: the sides at inside corners are found', () => {
    chain([[-2500, -2000], [2500, -2000], [2500, 0], [0, 0], [0, 2000], [-2500, 2000]]);
    chain([[10000, 0], [16000, 0], [16000, 4000], [14000, 4000], [14000, 1500], [12000, 1500], [12000, 4000], [10000, 4000]]);
    chain([[20000, 0], [26000, 0], [26000, 1500], [24000, 1500], [24000, 4000], [22000, 4000], [22000, 1500], [20000, 1500]]);
    const { rooms, walls } = scene();
    for (const [point, corners] of [[[-1250, -1000], 6], [[11000, 1000], 8], [[23000, 700], 8]] as const) {
      const room = roomAt(rooms, point as Pt);
      expect(room.vertices).toHaveLength(corners);
      const own = resolveRoomBoundarySelectionSegments([room.id], rooms, walls);
      expect(own.length, `${room.name} sides`).toBeGreaterThanOrEqual(corners);
      expectCleanBand([room]);
    }
  });

  it('justified walls: a room on either face of them', () => {
    chain([[0, 0], [4000, 0], [4000, 3000], [0, 3000]], { justification: 'left' });
    chain([[10000, 0], [14000, 0], [14000, 3000], [10000, 3000]], { justification: 'right' });
    const { rooms } = scene();
    expectCleanBand([roomAt(rooms, [2000, 1500])]);
    expectCleanBand([roomAt(rooms, [12000, 1500])]);
  });
});

describe('room centre', () => {
  beforeEach(() => {
    state().importFromJSON('{"version":"1.0"}');
  });

  it('stands inside an L-shaped room, clear of its walls, not on a corner', () => {
    chain([[-2500, -2000], [2500, -2000], [2500, 0], [0, 0], [0, 2000], [-2500, 2000]], { thickness: 150 });
    const { rooms } = scene();
    const room = roomAt(rooms, [-1250, -1000]);
    const clearance = signedDistanceToPolygon(room.centroid, room.vertices, room.holes ?? []);
    expect(clearance).toBeGreaterThan(400);
    expect(room.vertices.some((vertex) => Math.hypot(vertex.x - room.centroid.x, vertex.y - room.centroid.y) < 1)).toBe(false);
  });

  it('is the middle of a rectangular room, as before', () => {
    chain([[0, 0], [4000, 0], [4000, 3000], [0, 3000]], { thickness: 200 });
    const { rooms } = scene();
    const room = roomAt(rooms, [2000, 1500]);
    expect(room.centroid.x).toBeCloseTo(2000, 6);
    expect(room.centroid.y).toBeCloseTo(1500, 6);
  });
});
