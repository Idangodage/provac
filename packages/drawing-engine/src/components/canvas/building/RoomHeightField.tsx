'use client';

/**
 * A room's height in its Properties (plans/ceiling-height-typed.md). Under a ceiling it is that ceiling's level, typed
 * as the ceiling's own box is (CeilingLevelField: what sits on it follows, one undo): a ceiling over several rooms says
 * so ("Moves the ceiling over all 6 rooms it covers"), and This room only gives the room its own ceiling at the height
 * typed, only what is in it moving. A room under no ceiling keeps its plain height, set on Enter or leaving the box.
 */
import { useMemo, useState } from 'react';

import { resolveBuilding } from '../../../building/buildingModel';
import { useSmartDrawingStore } from '../../../store';
import type { Room } from '../../../types';

import { CeilingLevelField } from './CeilingLevelField';

export type RoomHeightUnit = 'mm' | 'in' | 'ft';

const PER_MM: Record<RoomHeightUnit, number> = { mm: 1, in: 1 / 25.4, ft: 1 / 304.8 };

export function RoomHeightField({ room, unit, minMm, onPlainHeight }: {
  room: Room;
  /** The Properties panel's input unit (the plain height only; a ceiling level reads its own units). */
  unit: RoomHeightUnit;
  minMm: number;
  /** A room under no ceiling: its height set (mm). */
  onPlainHeight: (mm: number) => void;
}) {
  const parts = useSmartDrawingStore((state) => state.buildingParts);
  const walls = useSmartDrawingStore((state) => state.walls);
  const rooms = useSmartDrawingStore((state) => state.rooms);
  const [onlyThis, setOnlyThis] = useState(false);
  const [plainDraft, setPlainDraft] = useState<string | null>(null);
  const covering = useMemo(() => {
    if (!parts.length) return null;
    return resolveBuilding(parts, walls, rooms).ceilings.find((ceiling) => ceiling.part.system !== 'open' && ceiling.roomIds.includes(room.id) && ceiling.zones.length > 0) ?? null;
  }, [parts, walls, rooms, room.id]);

  if (covering) {
    const part = covering.part;
    const own = part.source.kind === 'rooms' && part.source.rooms !== 'all' && part.source.rooms.length === 1 && part.source.rooms[0]!.id === room.id;
    const shared = !own && covering.roomIds.length > 1;
    return (
      <div className="flex w-full flex-col gap-1" data-testid="room-height-field">
        <CeilingLevelField part={part} label={null} ownRoomId={shared && onlyThis ? room.id : null}
          note={shared
            ? (onlyThis ? `Gives ${room.name || 'this room'} its own ceiling at this height; only what is in it moves.` : `Moves the ceiling over all ${covering.roomIds.length} rooms it covers, with what sits on it.`)
            : 'The ceiling\'s level: what sits on it moves with it.'} />
        {shared ? (
          <label className="flex items-center justify-end gap-1.5 text-[10.5px] text-slate-600">
            <input type="checkbox" checked={onlyThis} onChange={(event) => setOnlyThis(event.target.checked)} data-testid="room-height-only-this" />
            This room only
          </label>
        ) : null}
      </div>
    );
  }

  const factor = PER_MM[unit];
  const shown = plainDraft ?? (unit === 'mm' ? String(Math.round(room.properties3D.ceilingHeight)) : (room.properties3D.ceilingHeight * factor).toFixed(2));
  const commit = () => {
    if (plainDraft === null) return;
    const parsed = Number.parseFloat(plainDraft);
    setPlainDraft(null);
    if (!Number.isFinite(parsed)) return;
    const mm = Math.max(minMm, parsed / factor);
    if (Math.abs(mm - room.properties3D.ceilingHeight) > 0.01) onPlainHeight(mm);
  };
  return (
    <input
      type="number"
      aria-label="Height"
      data-testid="room-height-input"
      min={minMm * factor}
      step={unit === 'mm' ? 1 : 0.01}
      value={shown}
      onChange={(event) => setPlainDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          commit();
          event.currentTarget.blur();
        } else if (event.key === 'Escape') {
          setPlainDraft(null);
        }
      }}
      className="w-24 rounded-md border border-slate-200 bg-white px-2 py-1 text-sm text-slate-800 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
    />
  );
}
