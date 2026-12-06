import { beforeEach, describe, expect, it } from 'vitest';

import { useDrawingStore } from '../../../store';
import { buildAutoDetectedRooms } from '../../../store/autoDetectedRooms';
import { roomCornerEnds, roomScaleGeometry, transformRoomEnds } from './roomEditGeometry';

const state = () => useDrawingStore.getState();

describe('editing a room detected from the inside faces of its walls', () => {
  beforeEach(() => {
    state().importFromJSON('{"version":"1.0"}');
    state().createRoomWalls({ width: 4000, height: 3000, wallThickness: 150, material: 'partition' }, { x: 500, y: 500 });
  });

  it('resizes all four walls around a fixed corner while preserving the thickness', () => {
    const walls = state().walls;
    const [room] = buildAutoDetectedRooms(walls, []);
    const { bounds, ends } = roomScaleGeometry(room!, walls);
    expect(ends).toHaveLength(4);
    expect(bounds.minX).toBeLessThan(Math.min(...room!.vertices.map((point) => point.x)));
    const updates = transformRoomEnds(ends, (point) => ({
      x: bounds.minX + 1.5 * (point.x - bounds.minX),
      y: bounds.minY + 1.5 * (point.y - bounds.minY),
    }));
    state().updateWalls(updates, { source: 'drag', skipHistory: true });
    const scaled = state().walls;
    expect(scaled.every((wall) => wall.thickness === 150)).toBe(true);
    const xs = scaled.flatMap((wall) => [wall.startPoint.x, wall.endPoint.x]);
    expect(Math.min(...xs)).toBeCloseTo(bounds.minX);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo((bounds.maxX - bounds.minX) * 1.5);
    expect(buildAutoDetectedRooms(scaled, [room!])[0]!.area).toBeGreaterThan(room!.area);
  });

  it('moves both ends of a picked junction and can return them exactly to their press positions', () => {
    const walls = state().walls;
    const joint = walls[0]!.startPoint;
    const ends = roomCornerEnds(joint, walls);
    expect(ends).toHaveLength(2);
    const drag = transformRoomEnds(ends, (point) => ({ x: point.x + 123, y: point.y + 74 }));
    state().updateWalls(drag, { source: 'drag', skipHistory: true });
    expect(roomCornerEnds({ x: joint.x + 123, y: joint.y + 74 }, state().walls)).toHaveLength(2);
    state().updateWalls(transformRoomEnds(ends, (point) => point), { source: 'drag', skipHistory: true });
    expect(state().walls.map(({ startPoint, endPoint }) => [startPoint, endPoint]))
      .toEqual(walls.map(({ startPoint, endPoint }) => [startPoint, endPoint]));
  });
});
