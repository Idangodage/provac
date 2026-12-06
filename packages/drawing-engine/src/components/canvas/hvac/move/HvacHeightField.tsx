'use client';

/**
 * A unit's height in the Properties panel, set through the move model (plans/unit-height-and-ceiling-move.md):
 *  - HvacHeightField: the elevation (committed on Enter or on leaving the field, never per key) with ▲▼ steps
 *    (10 mm, Shift 50 mm). A ducted unit or branch kit moves with its ducts, pipes and drains following (one undo); a
 *    cassette or air terminal on a ceiling goes with its ceiling (the field says so); off any ceiling it is seated
 *    where typed. Other equipment keeps its own mounting height (set directly).
 *  - HvacHeightPicture: a section through the unit (the ceiling, the void, the slab or roof) where a ducted unit can
 *    be dragged up and down — the canvas's move session, live, with the ruler and stops — and Seat when it is off.
 */
import { ChevronDown, ChevronUp, MoveVertical } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { shallow } from 'zustand/shallow';

import { envelopeAt, resolveBuilding } from '../../../../building/buildingModel';
import { FLUSH_TYPES, unitFootprint } from '../../../../building/unitFit';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import { resolveSoffitZ } from '../duct/ductSupports';

import { heightRulerScale, heightRulerView, spreadLabelYs } from './heightRuler';
import { rulerBreakPath } from './heightRulerSvg';
import { requestHeightDrag, requestHvacMove, requestSeatUnits } from './hvacMoveBus';
import { resolveHvacCeilingVoid } from './hvacMoveModel';

const MOVED_IN_Z = new Set<HvacElement['type']>(['ducted-ac', 'refrigerant-branch-kit']);
const STEP_MM = 10;
const SHIFT_STEP_MM = 50;

/** The ceiling part a cassette or terminal sits on (null: none, or not a flush unit). */
function useCeilingUnder(element: HvacElement) {
  const { parts, walls, rooms } = useSmartDrawingStore((state) => ({ parts: state.buildingParts, walls: state.walls, rooms: state.rooms }), shallow);
  return useMemo(() => {
    if (!FLUSH_TYPES.has(element.type) || !parts.length) return null;
    const at = envelopeAt(resolveBuilding(parts, walls, rooms), unitFootprint(element)[0]!);
    return at.ceilingId ? parts.find((part) => part.id === at.ceilingId) ?? null : null;
  }, [parts, walls, rooms, element]);
}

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
  const shown = toDisplay(element.elevation).toFixed(2);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const flush = FLUSH_TYPES.has(element.type);
  const onCeiling = useCeilingUnder(element);
  const moveBy = (dz: number) => {
    if (Math.abs(dz) < 0.5) return;
    if (MOVED_IN_Z.has(element.type)) requestHvacMove({ x: 0, y: 0, z: dz });
    else if (flush) requestHvacMove({ x: 0, y: 0, z: dz }, { seat: true });
    else onDirect(Math.max(0, element.elevation + dz));
  };
  const commit = () => {
    const value = Number.parseFloat(draft);
    if (!Number.isFinite(value)) {
      setDraft(shown);
      return;
    }
    moveBy(Math.max(0, fromDisplay(value)) - element.elevation);
    setDraft(shown);
  };

  if (onCeiling) {
    return (
      <span className="text-sm tabular-nums text-slate-700" data-testid="hvac-height-with-ceiling"
        title="Flush with its ceiling: raise or lower the ceiling (Building → Roof, slab & ceiling, its level tag on the plan, or its handle in 3D) and it goes with it.">
        {shown} {unitLabel} <span className="text-xs text-teal-700">· with its ceiling</span>
      </span>
    );
  }
  const stepper = (direction: 1 | -1) => (
    <button type="button" aria-label={direction > 0 ? 'Raise 10 mm (Shift: 50)' : 'Lower 10 mm (Shift: 50)'} data-height-step={direction > 0 ? 'up' : 'down'}
      title={direction > 0 ? 'Raise 10 mm (Shift: 50 mm)' : 'Lower 10 mm (Shift: 50 mm)'}
      onClick={(event) => moveBy(direction * (event.shiftKey ? SHIFT_STEP_MM : STEP_MM))}
      className="flex h-3.5 w-5 items-center justify-center rounded-sm text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800">
      {direction > 0 ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
    </button>
  );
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
        className="w-24 rounded-md border border-slate-200 bg-white px-2 py-1 text-sm text-slate-800 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15" />
      {MOVED_IN_Z.has(element.type) || flush ? <span className="flex flex-col">{stepper(1)}{stepper(-1)}</span> : null}
      <span className="text-xs text-slate-500">{unitLabel}</span>
    </>
  );
}

const PICTURE_W = 236;
const PICTURE_H = 104;
const PAD = 10;
const PICTURE_UNIT_LEFT = 134;
const PICTURE_UNIT_RIGHT = 190;
/** Where the levels end: right of it, the stops' column (tick and word). */
const PICTURE_LEVEL_RIGHT = PICTURE_UNIT_RIGHT + 2;
const STATUS_FILL = { fits: '#10b981', 'clear-space': '#f59e0b', clash: '#ef4444' } as const;
const STATUS_TEXT = { fits: 'text-emerald-700', 'clear-space': 'text-amber-700', clash: 'text-rose-700' } as const;

export function HvacHeightPicture({ element }: { element: HvacElement }) {
  const { parts, walls, rooms, hvac, ductSettings } = useSmartDrawingStore((state) => ({
    parts: state.buildingParts, walls: state.walls, rooms: state.rooms, hvac: state.hvacElements, ductSettings: state.ductSettings,
  }), shallow);
  const ruler = useMemo(() => {
    const fallback = resolveHvacCeilingVoid(hvac, rooms, resolveSoffitZ(ductSettings), null);
    return heightRulerView(element, parts.length ? resolveBuilding(parts, walls, rooms) : null, { ceilingMm: fallback.ceilingMm, soffitMm: fallback.soffitMm });
  }, [element, parts, walls, rooms, hvac, ductSettings]);
  const onCeiling = useCeilingUnder(element);
  if (!ruler) return null;
  // (A tall stretch, a roof far over the unit, drawn short across a break; labels moved apart where they would overlap.)
  const scale = heightRulerScale(ruler, PAD, PICTURE_H - PAD);
  const y = scale.y;
  const mmPerPx = scale.mmPerPx;
  const draggable = element.type === 'ducted-ac';
  const seatable = ruler.status !== 'fits' && ruler.stops.some((stop) => stop.label === 'seated') && (draggable || (FLUSH_TYPES.has(element.type) && !onCeiling));
  const levels = [
    { value: ruler.structureMm, label: ruler.structureWord.charAt(0).toUpperCase() + ruler.structureWord.slice(1), stroke: '#b45309', width: 2.5, dash: undefined },
    { value: ruler.voidBottomMm, label: 'Clear', stroke: '#38bdf8', width: 1.25, dash: '3 3' },
    { value: ruler.ceilingFaceMm, label: 'Ceiling', stroke: '#0284c7', width: 1.25, dash: undefined },
  ].filter((level): level is typeof level & { value: number } => level.value !== null);
  const labelYs = spreadLabelYs(levels.map((level) => y(level.value) + 3), 10, PICTURE_H - 2);
  const stopYs = spreadLabelYs(ruler.stops.map((stop) => y(stop.mm) + 3), 9, PICTURE_H - 2);
  return (
    <div className="mt-1 rounded-lg border border-slate-200 bg-white p-1.5" data-testid="hvac-height-picture">
      <svg width={PICTURE_W} height={PICTURE_H} viewBox={`0 0 ${PICTURE_W} ${PICTURE_H}`} className="block" aria-label="Height in the ceiling void">
        {ruler.ceilingFaceMm !== null ? <rect x={86} y={y(ruler.ceilingFaceMm)} width={PICTURE_LEVEL_RIGHT - 86} height={Math.max(0, PICTURE_H - PAD - y(ruler.ceilingFaceMm))} fill="#e0f2fe" /> : null}
        {levels.map((level, index) => (
          <g key={level.label}>
            <line x1={86} y1={y(level.value)} x2={PICTURE_LEVEL_RIGHT} y2={y(level.value)} stroke={level.stroke} strokeWidth={level.width} strokeDasharray={level.dash} />
            <text x={82} y={labelYs[index]} textAnchor="end" fontSize={9} fill="#475569">{level.label} {Math.round(level.value).toLocaleString('en-GB')}</text>
          </g>
        ))}
        {ruler.structureMm !== null ? [PICTURE_UNIT_LEFT + 6, PICTURE_UNIT_RIGHT - 6].map((x) => <line key={x} x1={x} y1={y(ruler.topMm)} x2={x} y2={y(ruler.structureMm!)} stroke="#94a3b8" strokeDasharray="1 2" />) : null}
        {scale.breaks.map((at) => (
          <g key={at}>
            <rect x={84} y={at - 4} width={PICTURE_LEVEL_RIGHT - 84} height={8} fill="#ffffff" />
            <path d={rulerBreakPath(86, PICTURE_LEVEL_RIGHT, at)} fill="none" stroke="#94a3b8" strokeWidth={1} />
          </g>
        ))}
        <rect x={PICTURE_UNIT_LEFT} y={y(ruler.topMm)} width={PICTURE_UNIT_RIGHT - PICTURE_UNIT_LEFT} height={Math.max(3, y(ruler.bottomMm) - y(ruler.topMm))} rx={3}
          fill={STATUS_FILL[ruler.status]} fillOpacity={0.85} stroke="#0f172a" strokeWidth={1}
          style={draggable ? { cursor: 'ns-resize' } : undefined} data-height-picture-unit=""
          onPointerDown={draggable ? (event) => {
            if (event.button !== 0) return;
            if (requestHeightDrag({ unitId: element.id, clientX: event.clientX, clientY: event.clientY, mmPerPx })) {
              event.preventDefault();
              event.stopPropagation();
            }
          } : undefined}>
          {draggable ? <title>Drag up or down: the unit moves with its ducts, pipes and drains (stops: seated, top)</title> : null}
        </rect>
        {ruler.stops.map((stop, index) => (
          <g key={stop.label}>
            <line x1={PICTURE_UNIT_RIGHT + 3} y1={y(stop.mm)} x2={PICTURE_UNIT_RIGHT + 11} y2={y(stop.mm)} stroke="#0d9488" strokeWidth={Math.abs(stop.mm - ruler.bottomMm) < 0.5 ? 2.5 : 1.25} />
            <text x={PICTURE_UNIT_RIGHT + 13} y={stopYs[index]} fontSize={8} fill="#0f766e">{stop.label === 'highest that fits' ? 'top' : stop.label}</text>
          </g>
        ))}
      </svg>
      <div className="flex items-start gap-1.5">
        <p className={`min-w-0 flex-1 text-[10.5px] leading-snug ${STATUS_TEXT[ruler.status]}`} data-testid="hvac-height-summary">{ruler.summary}</p>
        {seatable ? (
          <button type="button" onClick={() => requestSeatUnits([element.id])} data-testid="hvac-height-seat"
            className="inline-flex shrink-0 items-center gap-1 rounded-md bg-sky-700 px-1.5 py-0.5 text-[10.5px] font-medium text-white hover:bg-sky-800">
            <MoveVertical size={11} aria-hidden="true" /> Seat
          </button>
        ) : null}
      </div>
    </div>
  );
}
