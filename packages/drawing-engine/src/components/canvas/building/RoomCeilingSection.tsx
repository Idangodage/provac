'use client';

/**
 * A room's ceiling in its Properties: which ceiling covers it (its own, a zone's, or every room's), and in one click
 * a ceiling of its own (a lower corridor, a boardroom with tiles) or back to the building's. One undo each.
 */
import { useMemo } from 'react';

import { defaultCeiling } from '../../../building/buildingCatalog';
import { renamedPart, roomCeilingUpdates } from '../../../building/buildingCommands';
import { resolveBuilding } from '../../../building/buildingModel';
import { roomRef } from '../../../building/buildingOutline';
import { useSmartDrawingStore } from '../../../store';
import type { CeilingPart } from '../../../types';
import { generateId } from '../../../utils/geometry';

import { BuildingPartEditor } from './BuildingPartEditor';

export function RoomCeilingSection({ roomId }: { roomId: string }) {
  const parts = useSmartDrawingStore((state) => state.buildingParts);
  const walls = useSmartDrawingStore((state) => state.walls);
  const rooms = useSmartDrawingStore((state) => state.rooms);
  const commit = useSmartDrawingStore((state) => state.commitBuildingCommand);
  const room = rooms.find((candidate) => candidate.id === roomId) ?? null;
  const resolved = useMemo(() => resolveBuilding(parts, walls, rooms), [parts, walls, rooms]);
  if (!room) return null;
  const covering = resolved.ceilings.find((ceiling) => ceiling.roomIds.includes(room.id) && ceiling.zones.length > 0) ?? null;
  const own = parts.find((part): part is CeilingPart => part.kind === 'ceiling' && part.source.kind === 'rooms' && part.source.rooms !== 'all'
    && part.source.rooms.length === 1 && part.source.rooms[0]!.id === room.id) ?? null;

  const giveOwn = () => {
    const template = covering?.part;
    const ceiling: CeilingPart = {
      ...(template ? { ...template, grid: { ...template.grid }, access: { ...template.access } } : defaultCeiling('board')),
      kind: 'ceiling',
      id: generateId(),
      name: '',
      source: { kind: 'rooms', rooms: [roomRef(room)] },
    };
    ceiling.name = `${renamedPart(ceiling)} · ${room.name}`;
    const next = [...parts, ceiling];
    commit(`Own ceiling for ${room.name}`, { add: [ceiling], roomUpdates: roomCeilingUpdates(next, walls, rooms) });
  };
  const useBuildings = () => {
    if (!own) return;
    const next = parts.filter((part) => part.id !== own.id);
    commit(`${room.name} back to the building's ceiling`, { removeIds: [own.id], roomUpdates: roomCeilingUpdates(next, walls, rooms) });
  };

  return (
    <div className="space-y-2 text-xs" data-testid="room-ceiling-section">
      {own ? (
        <>
          <BuildingPartEditor part={own} showHeader={false} />
          <button type="button" onClick={useBuildings}
            className="w-full rounded-md border border-slate-200 bg-white py-1 text-[11px] text-slate-700 hover:bg-slate-50">
            Use the building&apos;s ceiling instead
          </button>
        </>
      ) : (
        <>
          <p className="text-[11px] text-slate-600">
            {covering
              ? <>{covering.system.short} at {Math.round(covering.faceMm)} mm, from <span className="font-medium">{covering.part.name}</span>.</>
              : 'No ceiling over this room yet: pick a scenario in the Building toolbox, or give it one here.'}
          </p>
          <button type="button" onClick={giveOwn}
            className="w-full rounded-md border border-sky-200 bg-sky-50 py-1 text-[11px] font-medium text-sky-800 hover:bg-sky-100">
            Give this room its own ceiling
          </button>
        </>
      )}
    </div>
  );
}
