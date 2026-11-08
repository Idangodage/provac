/**
 * Finishing a slab, roof or ceiling zone drawn by hand, the same from the plan and from any 3D view: the new part
 * (walls under a slab or roof follow it, room heights a ceiling), selected, as one undo. And the level a part is drawn
 * at in 3D: where it will sit.
 */
import { BUILDING_DEFAULTS } from '../../../building/buildingCatalog';
import { newPart, partWallLevel, roomCeilingUpdates, topOfWalls, wallsToLevel } from '../../../building/buildingCommands';
import { resolveBuilding } from '../../../building/buildingModel';
import { roomRef } from '../../../building/buildingOutline';
import { useSmartDrawingStore } from '../../../store';
import type { BuildingOutlineSource, BuildingPartKind } from '../../../types';

import { useBuildingDrawStore } from './buildingDrawStore';

export const BUILDING_KIND_LABEL: Record<BuildingPartKind, string> = { slab: 'slab', roof: 'roof', ceiling: 'ceiling zone' };

/** Commits the part being drawn from this outline, selected, and ends the drawing. */
export function finishBuildingDraw(source: BuildingOutlineSource): void {
  const draw = useBuildingDrawStore.getState();
  const kind = draw.kind;
  if (!kind) return;
  const state = useSmartDrawingStore.getState();
  const { buildingParts: parts, walls, rooms } = state;
  const part = newPart(kind, source, parts, walls, rooms);
  const next = [...parts, part];
  const resolved = resolveBuilding(next, walls, rooms);
  const polygons = part.kind === 'slab' ? resolved.slabs.find((slab) => slab.part.id === part.id)?.outline ?? []
    : part.kind === 'roof' ? (resolved.roofs.find((roof) => roof.part.id === part.id)?.geometry.outlines ?? []).map((ring) => [ring]) : [];
  state.commitBuildingCommand(`Draw ${BUILDING_KIND_LABEL[kind]}`, {
    add: [part],
    wallUpdates: part.kind !== 'ceiling' && polygons.length ? wallsToLevel(walls, polygons, partWallLevel(part)) : [],
    roomUpdates: part.kind === 'ceiling' ? roomCeilingUpdates(next, walls, rooms) : [],
    selectedIds: [part.id],
  });
  draw.cancel();
}

/** Finishes a polygon (three corners or more) or a set of rooms; false when there is not enough yet. */
export function finishBuildingDrawShape(): boolean {
  const draw = useBuildingDrawStore.getState();
  if (draw.shape === 'polygon' && draw.points.length >= 3) {
    finishBuildingDraw({ kind: 'drawn', points: draw.points });
    return true;
  }
  if (draw.shape === 'rooms' && draw.roomIds.length) {
    const rooms = useSmartDrawingStore.getState().rooms.filter((room) => draw.roomIds.includes(room.id));
    finishBuildingDraw({ kind: 'rooms', rooms: rooms.map(roomRef) });
    return true;
  }
  return false;
}

/** The level a part is drawn at in 3D: a slab or roof on the walls' top, a ceiling zone at the ceiling there is. */
export function buildingDrawLevel(kind: BuildingPartKind): number {
  const { walls, buildingParts } = useSmartDrawingStore.getState();
  const wallTop = topOfWalls(walls) ?? BUILDING_DEFAULTS.wallTopMm;
  if (kind !== 'ceiling') return wallTop;
  const ceiling = [...buildingParts].reverse().find((part) => part.kind === 'ceiling');
  return ceiling && ceiling.kind === 'ceiling' ? ceiling.levelMm : Math.min(BUILDING_DEFAULTS.ceilingMm, wallTop - 300);
}
