'use client';

/**
 * A unit's elevation in the Properties panel, set through the move model (plans/unit-height-and-ceiling-move.md):
 * a ducted unit or branch kit moves up or down with its ducts, pipes and drains following (one undo); a cassette or
 * air terminal on a ceiling goes with its ceiling (the field says so); off any ceiling it is seated where typed. Other
 * equipment keeps its own mounting height (set directly). Committed on Enter or on leaving the field, never per key.
 */
import { useEffect, useMemo, useState } from 'react';
import { shallow } from 'zustand/shallow';

import { envelopeAt, resolveBuilding } from '../../../../building/buildingModel';
import { FLUSH_TYPES, unitFootprint } from '../../../../building/unitFit';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';

import { requestHvacMove } from './hvacMoveBus';

const MOVED_IN_Z = new Set<HvacElement['type']>(['ducted-ac', 'refrigerant-branch-kit']);

export function HvacHeightField({ element, toDisplay, fromDisplay, step, unitLabel, onDirect }: {
  element: HvacElement;
  /** mm to the panel's unit, and back. */
  toDisplay: (mm: number) => number;
  fromDisplay: (value: number) => number;
  step: number;
  unitLabel: string;
  /** Equipment that keeps its own mounting height: the elevation set as it is. */
  onDirect: (elevationMm: number) => void;
}) {
  const { parts, walls, rooms } = useSmartDrawingStore((state) => ({ parts: state.buildingParts, walls: state.walls, rooms: state.rooms }), shallow);
  const shown = toDisplay(element.elevation).toFixed(2);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const flush = FLUSH_TYPES.has(element.type);
  // A cassette or terminal on a ceiling part goes with that ceiling.
  const onCeiling = useMemo(() => {
    if (!flush || !parts.length) return null;
    const at = envelopeAt(resolveBuilding(parts, walls, rooms), unitFootprint(element)[0]!);
    return at.ceilingId ? parts.find((part) => part.id === at.ceilingId) ?? null : null;
  }, [flush, parts, walls, rooms, element]);

  const commit = () => {
    const value = Number.parseFloat(draft);
    if (!Number.isFinite(value)) {
      setDraft(shown);
      return;
    }
    const target = Math.max(0, fromDisplay(value));
    const dz = target - element.elevation;
    if (Math.abs(dz) < 0.5) {
      setDraft(shown);
      return;
    }
    if (MOVED_IN_Z.has(element.type)) requestHvacMove({ x: 0, y: 0, z: dz });
    else if (flush) requestHvacMove({ x: 0, y: 0, z: dz }, { seat: true });
    else onDirect(target);
  };

  if (onCeiling) {
    return (
      <span className="text-sm tabular-nums text-slate-700" data-testid="hvac-height-with-ceiling"
        title="Flush with its ceiling: raise or lower the ceiling (Building → Roof, slab & ceiling, or its handle) and it goes with it.">
        {shown} {unitLabel} <span className="text-xs text-sky-700">· with its ceiling</span>
      </span>
    );
  }
  return (
    <>
      <input type="number" step={step} value={draft} data-testid="hvac-height-input"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); commit(); }
          if (event.key === 'Escape') { event.preventDefault(); setDraft(shown); }
        }}
        title={MOVED_IN_Z.has(element.type) ? 'Raised or lowered with its ducts, pipes and drains following (Enter)' : undefined}
        className="w-24 rounded border border-amber-200/80 bg-white px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-amber-400" />
      <span className="text-xs text-slate-500">{unitLabel}</span>
    </>
  );
}
