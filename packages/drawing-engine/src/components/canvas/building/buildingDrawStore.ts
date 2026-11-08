/**
 * Drawing a slab, roof or ceiling zone by hand: what is being drawn, how (two corners of a rectangle, the corners of
 * a polygon, or the rooms a ceiling covers) and the points so far. The plan's building overlay draws and finishes it.
 */
import { create } from 'zustand';

import type { BuildingPartKind, Point2D } from '../../../types';

export type BuildingDrawShape = 'rect' | 'polygon' | 'rooms';

export interface BuildingDrawState {
  kind: BuildingPartKind | null;
  shape: BuildingDrawShape;
  points: Point2D[];
  roomIds: string[];
  start: (kind: BuildingPartKind, shape?: BuildingDrawShape) => void;
  setShape: (shape: BuildingDrawShape) => void;
  setPoints: (points: Point2D[]) => void;
  toggleRoom: (roomId: string) => void;
  cancel: () => void;
}

export const useBuildingDrawStore = create<BuildingDrawState>((set, get) => ({
  kind: null,
  shape: 'rect',
  points: [],
  roomIds: [],
  start: (kind, shape) => set({ kind, shape: shape ?? (kind === 'ceiling' ? 'rooms' : 'rect'), points: [], roomIds: [] }),
  setShape: (shape) => set({ shape, points: [], roomIds: [] }),
  setPoints: (points) => set({ points }),
  toggleRoom: (roomId) => {
    const current = get().roomIds;
    set({ roomIds: current.includes(roomId) ? current.filter((id) => id !== roomId) : [...current, roomId] });
  },
  cancel: () => set({ kind: null, points: [], roomIds: [] }),
}));
