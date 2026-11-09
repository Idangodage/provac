'use client';

/**
 * The units and terminals against the ceiling void (building/unitFit.ts): "Units fit 6/7", the ones that do not with
 * what would make them, and Seat (one unit, or all off their place: the move model takes their pipes, ducts and
 * drains along, one undo). Shared by the Building panel and Auto route's Building row.
 */
import { AlertTriangle, CheckCircle2, MoveVertical } from 'lucide-react';
import { useMemo, useState } from 'react';
import { shallow } from 'zustand/shallow';

import { resolveBuilding } from '../../../building/buildingModel';
import { unitFits, unitFitSummary, type UnitFit } from '../../../building/unitFit';
import { useSmartDrawingStore } from '../../../store';
import { requestSeatUnits } from '../hvac/move/hvacMoveBus';

/** The drawing's unit fits (none without building parts). */
export function useUnitFits(): UnitFit[] {
  const { parts, walls, rooms, hvac } = useSmartDrawingStore((state) => ({
    parts: state.buildingParts, walls: state.walls, rooms: state.rooms, hvac: state.hvacElements,
  }), shallow);
  return useMemo(() => (parts.length ? unitFits(hvac, resolveBuilding(parts, walls, rooms)) : []), [parts, walls, rooms, hvac]);
}

export function UnitFitList({ readOnly = false, compact = false }: { readOnly?: boolean; compact?: boolean }) {
  const fits = useUnitFits();
  const setSelectedIds = useSmartDrawingStore((state) => state.setSelectedIds);
  const [note, setNote] = useState<string | null>(null);
  if (!fits.length) return null;
  const summary = unitFitSummary(fits);
  const shown = fits.filter((fit) => fit.status !== 'fits');
  const seat = (unitIds?: readonly string[]) => {
    const outcome = requestSeatUnits(unitIds);
    setNote(outcome.seated
      ? `Seated ${outcome.seated} unit${outcome.seated === 1 ? '' : 's'} in the ceiling (Ctrl+Z undoes it).${outcome.messages.length ? ` ${outcome.messages.join(' ')}` : ''}`
      : outcome.messages.join(' ') || 'Nothing to seat.');
  };
  const allFit = summary.fitting === summary.total;
  return (
    <div className="space-y-1" data-testid="unit-fit-list">
      <div className="flex items-center gap-1.5">
        {allFit ? <CheckCircle2 size={13} className="shrink-0 text-emerald-600" aria-hidden="true" /> : <AlertTriangle size={13} className="shrink-0 text-amber-600" aria-hidden="true" />}
        <span className={`min-w-0 flex-1 text-[11px] font-medium ${allFit ? 'text-emerald-800' : 'text-slate-800'}`} data-testid="unit-fit-summary">
          Units fit {summary.fitting}/{summary.total}{allFit ? ' · all in the ceiling void' : ''}
        </span>
        {summary.toSeat && !readOnly ? (
          <button type="button" onClick={() => seat()} data-testid="unit-fit-seat-all"
            title="Move each unit off its place up or down to it (cassettes and terminals flush with the ceiling, ducted units into the void); pipes, ducts and drains follow; one undo"
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-sky-700 px-2 text-[11px] font-medium text-white hover:bg-sky-800">
            <MoveVertical size={12} aria-hidden="true" /> Seat {summary.toSeat}
          </button>
        ) : null}
      </div>
      {shown.length ? (
        <ul className={`space-y-1 ${compact ? 'max-h-32 overflow-auto' : ''}`}>
          {shown.map((fit) => (
            <li key={fit.unitId} className={`flex items-start gap-1.5 rounded-md border px-1.5 py-1 text-[10.5px] leading-snug ${fit.status === 'cannot' ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}
              data-unit-fit={fit.status}>
              <button type="button" className="min-w-0 flex-1 text-left hover:underline" onClick={() => setSelectedIds([fit.unitId])} title="Select it">
                {fit.message}
              </button>
              {fit.status === 'off' && !readOnly ? (
                <button type="button" onClick={() => seat([fit.unitId])} className="shrink-0 rounded px-1.5 py-0.5 font-medium text-sky-800 hover:bg-sky-100">Seat</button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {note ? <p className="text-[10.5px] leading-snug text-slate-600" role="status">{note}</p> : null}
    </div>
  );
}
