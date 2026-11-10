'use client';

/**
 * The building section as a small picture: floor, walls, the ceiling (its system drawn as it reads in section), the
 * void with its depth, and the slab or roof over it, with the levels. Drawn from the parts as they are, so every
 * change shows at once. Also used, smaller, on the scenario cards. Given `onCeilingDrag`, its ceiling line is a grip:
 * dragged up or down it moves the ceiling (and, through the canvas, what sits on it), drawn live as it goes.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

import { ceilingSystem, roofCovering, SLAB_COLORS } from '../../../building/buildingCatalog';
import type { CeilingSystem, RoofCovering, RoofForm } from '../../../types';

import { subscribeCeilingDrag, type CeilingDragOutcome } from './ceilingDragBus';

export interface SectionPicture {
  /** What covers the building. */
  slab: { soffitMm: number; topMm: number; beamMm: number } | null;
  roof: { form: RoofForm; pitchDeg: number; wallPlateMm: number; covering: RoofCovering; overhangMm: number; depthMm: number } | null;
  ceiling: { system: CeilingSystem; levelMm: number } | null;
  wallTopMm: number;
}

const W = 260;
/** The level labels moved apart so none overlaps (10 px between baselines), in their order on the picture. */
function spreadLabels(entries: Array<{ y: number; text: string } | null>): Array<{ y: number; text: string }> {
  const sorted = entries.filter((entry): entry is { y: number; text: string } => entry !== null).sort((a, b) => b.y - a.y);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i - 1]!.y - sorted[i]!.y < 10) sorted[i] = { ...sorted[i]!, y: sorted[i - 1]!.y - 10 };
  }
  return sorted;
}
const H = 150;
const SPAN_MM = 6000;

/** The ceiling line's grip: what a drag says (move: the level asked; end: let go; cancel: dropped) and where it got to. */
export type CeilingLineDrag = (phase: 'begin' | 'move' | 'end' | 'cancel', levelMm: number, client?: { x: number; y: number }) => CeilingDragOutcome | null;

export function BuildingSectionDiagram({ picture: given, compact = false, labels = true, onCeilingDrag, ceilingEditor }: {
  picture: SectionPicture; compact?: boolean; labels?: boolean;
  /** Make the ceiling line a grip (the full-size picture only). */
  onCeilingDrag?: CeilingLineDrag;
  /** Make the ceiling's level label open a box to type it in (given the way to close it). */
  ceilingEditor?: (close: () => void) => ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  // The ceiling as dragged (drawn so until let go; the store then has it).
  const [draftMm, setDraftMm] = useState<number | null>(null);
  const drag = useRef<{ pointerId: number; startY: number; lastY: number; fromMm: number; rawMm: number; levelMm: number; moved: boolean } | null>(null);
  const dragging = draftMm !== null;
  const dragHandler = useRef(onCeilingDrag);
  dragHandler.current = onCeilingDrag;
  useEffect(() => {
    if (!dragging) return undefined;
    const onKey = (event: KeyboardEvent) => {
      const current = drag.current;
      if (event.key !== 'Escape' || !current) return;
      event.preventDefault();
      event.stopPropagation();
      drag.current = null;
      setDraftMm(null);
      dragHandler.current?.('cancel', current.fromMm);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dragging]);
  // While dragging, the level the canvas has (a number typed) is drawn here; Enter storing it ends the drag.
  useEffect(() => {
    if (!dragging) return undefined;
    return subscribeCeilingDrag((state) => {
      const current = drag.current;
      if (!current || !state) return;
      if (state.finished) {
        drag.current = null;
        setDraftMm(null);
        return;
      }
      if (Math.abs(state.levelMm - current.levelMm) >= 0.5) {
        current.levelMm = state.levelMm;
        setDraftMm(state.levelMm);
      }
    });
  }, [dragging]);
  const picture = draftMm !== null && given.ceiling ? { ...given, ceiling: { ...given.ceiling, levelMm: draftMm } } : given;
  const width = compact ? 72 : W;
  const height = compact ? 44 : H;
  const left = compact ? 10 : 34;
  const right = width - (compact ? 10 : 70);
  const span = right - left;
  const roofRise = picture.roof && picture.roof.form !== 'flat'
    ? Math.tan((picture.roof.pitchDeg * Math.PI) / 180) * (picture.roof.form === 'mono' ? SPAN_MM : SPAN_MM / 2) : 0;
  const topMm = Math.max(
    picture.wallTopMm + 400,
    (picture.slab?.topMm ?? 0) + 300,
    picture.roof ? picture.roof.wallPlateMm + roofRise + picture.roof.depthMm + 200 : 0,
  );
  const floorY = height - (compact ? 4 : 14);
  const scale = (floorY - (compact ? 3 : 8)) / topMm;
  const y = (mm: number) => floorY - mm * scale;
  const x = (mm: number) => left + (mm / SPAN_MM) * span;
  const wall = compact ? 3 : 7;
  const ceiling = picture.ceiling && picture.ceiling.system !== 'open' ? picture.ceiling : null;
  const system = ceiling ? ceilingSystem(ceiling.system) : null;
  const ceilingTop = ceiling && system ? ceiling.levelMm + system.depthMm : null;
  const structure = picture.slab ? picture.slab.soffitMm - picture.slab.beamMm : picture.roof ? picture.roof.wallPlateMm : null;
  const voidTopMid = picture.slab
    ? picture.slab.soffitMm - picture.slab.beamMm
    : picture.roof ? picture.roof.wallPlateMm + (picture.roof.form === 'flat' ? 0 : roofRise * (picture.roof.form === 'mono' ? 0.5 : 1)) : null;
  const covering = picture.roof ? roofCovering(picture.roof.covering) : null;
  const roofPath = (() => {
    if (!picture.roof) return null;
    const over = (picture.roof.overhangMm / SPAN_MM) * span;
    const tan = Math.tan((picture.roof.pitchDeg * Math.PI) / 180);
    const plate = y(picture.roof.wallPlateMm);
    const drop = picture.roof.overhangMm * tan * scale;
    const d = picture.roof.depthMm * scale;
    if (picture.roof.form === 'flat') return `M${x(0) - over} ${plate - d} H${x(SPAN_MM) + over} V${plate} H${x(0) - over} Z`;
    if (picture.roof.form === 'mono') {
      const high = y(picture.roof.wallPlateMm + roofRise);
      return `M${x(0) - over} ${high - drop * 0 - d} L${x(SPAN_MM) + over} ${plate + drop - d} L${x(SPAN_MM) + over} ${plate + drop} L${x(0) - over} ${high} Z`;
    }
    const ridge = y(picture.roof.wallPlateMm + roofRise);
    return `M${x(0) - over} ${plate + drop - d} L${x(SPAN_MM / 2)} ${ridge - d} L${x(SPAN_MM) + over} ${plate + drop - d} L${x(SPAN_MM) + over} ${plate + drop} L${x(SPAN_MM / 2)} ${ridge} L${x(0) - over} ${plate + drop} Z`;
  })();
  const roofUnderside = (() => {
    if (!picture.roof || picture.roof.form === 'flat') return null;
    const plate = y(picture.roof.wallPlateMm);
    if (picture.roof.form === 'mono') return `M${x(0)} ${y(picture.roof.wallPlateMm + roofRise)} L${x(SPAN_MM)} ${plate}`;
    return `M${x(0)} ${plate} L${x(SPAN_MM / 2)} ${y(picture.roof.wallPlateMm + roofRise)} L${x(SPAN_MM)} ${plate}`;
  })();
  const voidPath = (() => {
    if (ceilingTop === null || structure === null) return null;
    const bottom = y(ceilingTop);
    if (picture.slab) return `M${x(0) + wall / 2} ${bottom} V${y(structure)} H${x(SPAN_MM) - wall / 2} V${bottom} Z`;
    if (!picture.roof) return null;
    const plate = picture.roof.wallPlateMm;
    if (picture.roof.form === 'flat') return `M${x(0) + wall / 2} ${bottom} V${y(Math.max(plate, ceilingTop))} H${x(SPAN_MM) - wall / 2} V${bottom} Z`;
    // Under a pitched roof the void follows the slope (clipped to the ceiling).
    const points: string[] = [];
    const n = 24;
    for (let k = 0; k <= n; k += 1) {
      const s = (SPAN_MM * k) / n;
      const rise = picture.roof.form === 'mono' ? roofRise * (1 - s / SPAN_MM) : roofRise * (1 - Math.abs(s - SPAN_MM / 2) / (SPAN_MM / 2));
      points.push(`${x(s)} ${y(Math.max(ceilingTop, plate + rise))}`);
    }
    return `M${x(0)} ${bottom} L${points.join(' L')} L${x(SPAN_MM)} ${bottom} Z`;
  })();
  const voidMm = voidTopMid !== null && ceilingTop !== null ? Math.round(voidTopMid - ceilingTop) : null;
  const ceilingLine = ceiling ? y(ceiling.levelMm) : null;
  const grip = Boolean(onCeilingDrag) && !compact && ceilingLine !== null;
  const onGripDown = (event: ReactPointerEvent<SVGElement>) => {
    if (!onCeilingDrag || !given.ceiling || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
    const from = given.ceiling.levelMm;
    drag.current = { pointerId: event.pointerId, startY: event.clientY, lastY: event.clientY, fromMm: from, rawMm: from, levelMm: from, moved: false };
  };
  const onGripMove = (event: ReactPointerEvent<SVGElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId || !onCeilingDrag) return;
    if (!current.moved && Math.abs(current.startY - event.clientY) < 3) return;
    const client = { x: event.clientX, y: event.clientY };
    if (!current.moved) onCeilingDrag('begin', current.fromMm, client);
    current.moved = true;
    // At the picture's own scale (some 40 mm a pixel), or fine with Shift (2 mm a pixel); 10 mm steps, Alt for any level.
    current.rawMm += (current.lastY - event.clientY) * (event.shiftKey ? 2 : 1 / scale);
    current.lastY = event.clientY;
    const asked = event.altKey ? Math.round(current.rawMm) : Math.round(current.rawMm / 10) * 10;
    const outcome = onCeilingDrag('move', asked, client);
    // (Enter stored a typed level: the drag is over but for its release.)
    if (outcome?.finished || drag.current !== current) return;
    current.levelMm = outcome?.levelMm ?? asked;
    setDraftMm(current.levelMm);
  };
  const onGripUp = (event: ReactPointerEvent<SVGElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    setDraftMm(null);
    if (current.moved) onCeilingDrag?.('end', current.levelMm);
  };
  const onGripCancel = () => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    setDraftMm(null);
    if (current.moved) onCeilingDrag?.('cancel', current.fromMm);
  };
  const labelled = !compact && labels ? spreadLabels([
    structure !== null ? { y: y(structure) + 3, text: `${picture.slab ? (picture.slab.beamMm > 0 ? 'Beams' : 'Soffit') : 'Wall plate'} ${Math.round(structure)}` } : null,
    ceiling ? { y: y(ceiling.levelMm) + 3, text: `Ceiling ${Math.round(ceiling.levelMm)}` } : null,
    picture.roof && picture.roof.form !== 'flat' ? { y: y(picture.roof.wallPlateMm + roofRise) + 3, text: `${Math.round(picture.roof.pitchDeg * 10) / 10}°` } : null,
    { y: floorY + 3, text: 'Floor 0' },
  ]) : [];
  const ceilingLabel = labelled.find((entry) => entry.text.startsWith('Ceiling ')) ?? null;
  const svg = (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Building section" className="block">
      <defs>
        <pattern id={`concrete-${compact ? 's' : 'l'}`} width="6" height="6" patternUnits="userSpaceOnUse">
          <rect width="6" height="6" fill={SLAB_COLORS.face} />
          <circle cx="1.5" cy="2" r="0.6" fill="#9b9a94" />
          <circle cx="4.5" cy="4.5" r="0.5" fill="#a8a7a1" />
        </pattern>
        <pattern id={`void-${compact ? 's' : 'l'}`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="5" height="5" fill="#e0f2fe" />
          <line x1="0" y1="0" x2="0" y2="5" stroke="#bae6fd" strokeWidth="1.2" />
        </pattern>
      </defs>
      {/* Floor and walls */}
      <line x1={left - 8} x2={right + 8} y1={floorY} y2={floorY} stroke="#64748b" strokeWidth={compact ? 1 : 1.5} />
      <rect x={x(0) - wall / 2} y={y(picture.wallTopMm)} width={wall} height={floorY - y(picture.wallTopMm)} fill="#a0705f" />
      <rect x={x(SPAN_MM) - wall / 2} y={y(picture.wallTopMm)} width={wall} height={floorY - y(picture.wallTopMm)} fill="#a0705f" />
      {voidPath ? <path d={voidPath} fill={`url(#void-${compact ? 's' : 'l'})`} /> : null}
      {/* Slab and beams */}
      {picture.slab ? (
        <>
          <rect x={x(0) - wall} y={y(picture.slab.topMm)} width={x(SPAN_MM) - x(0) + 2 * wall} height={Math.max(2, y(picture.slab.soffitMm) - y(picture.slab.topMm))}
            fill={`url(#concrete-${compact ? 's' : 'l'})`} stroke={SLAB_COLORS.edge} strokeWidth={0.8} />
          {picture.slab.beamMm > 0 ? [0, SPAN_MM].map((s) => (
            <rect key={s} x={x(s) - wall * 0.8} y={y(picture.slab!.soffitMm)} width={wall * 1.6} height={Math.max(1, picture.slab!.beamMm * scale)} fill={SLAB_COLORS.beam} stroke={SLAB_COLORS.edge} strokeWidth={0.6} />
          )) : null}
        </>
      ) : null}
      {/* Roof */}
      {roofPath && covering ? <path d={roofPath} fill={covering.color} stroke={covering.edgeColor} strokeWidth={0.8} strokeLinejoin="round" /> : null}
      {roofUnderside && picture.slab === null ? <path d={roofUnderside} fill="none" stroke="#8a6a4a" strokeWidth={0.8} strokeDasharray="2 2" /> : null}
      {/* Ceiling */}
      {ceilingLine !== null && system ? (
        <>
          <line x1={x(0) + wall / 2} x2={x(SPAN_MM) - wall / 2} y1={ceilingLine} y2={ceilingLine} stroke="#475569" strokeWidth={compact ? 1.2 : 2} />
          {!compact && ceiling!.system.startsWith('tile') ? Array.from({ length: 9 }, (_, k) => (
            <line key={k} x1={x(((k + 1) * SPAN_MM) / 10)} x2={x(((k + 1) * SPAN_MM) / 10)} y1={ceilingLine - 4} y2={ceilingLine} stroke="#475569" strokeWidth={1} />
          )) : null}
          {!compact && ceiling!.system === 'strip' ? Array.from({ length: 29 }, (_, k) => (
            <line key={k} x1={x(((k + 1) * SPAN_MM) / 30)} x2={x(((k + 1) * SPAN_MM) / 30)} y1={ceilingLine - 2} y2={ceilingLine} stroke="#94a3b8" strokeWidth={0.6} />
          )) : null}
        </>
      ) : null}
      {grip && ceilingLine !== null ? (
        <g data-testid="section-ceiling-grip" style={{ cursor: 'ns-resize' }}
          onPointerDown={onGripDown} onPointerMove={onGripMove} onPointerUp={onGripUp} onPointerCancel={onGripCancel}>
          <title>Drag the ceiling up or down: the units on it and their services follow (Shift: fine; Alt: any level; Esc: cancel)</title>
          <rect x={x(0) + wall / 2} y={ceilingLine - 6} width={x(SPAN_MM) - x(0) - wall} height={12} fill="transparent" style={{ pointerEvents: 'all' }} />
          <rect x={x(SPAN_MM * 0.1) - 10} y={ceilingLine - 4} width={20} height={8} rx={4}
            fill={dragging ? '#0284c7' : '#ffffff'} stroke={dragging ? '#0369a1' : '#64748b'} strokeWidth={1} />
          <path d={`M${x(SPAN_MM * 0.1) - 4} ${ceilingLine - 1.2} H${x(SPAN_MM * 0.1) + 4} M${x(SPAN_MM * 0.1) - 4} ${ceilingLine + 1.2} H${x(SPAN_MM * 0.1) + 4}`}
            stroke={dragging ? '#ffffff' : '#64748b'} strokeWidth={0.9} strokeLinecap="round" />
        </g>
      ) : null}
      {!compact && voidMm !== null && voidMm > 0 && ceilingTop !== null && voidTopMid !== null ? (() => {
        const top = y(voidTopMid);
        const bottom = y(ceilingTop);
        const duct = Math.min(9, (bottom - top) * 0.35);
        // A void too thin for its label gets it just under the ceiling, pointing up.
        const thin = bottom - top < 13;
        const label = thin ? bottom + 11 : picture.roof && !picture.slab ? top + (bottom - top) * 0.62 : (top + bottom) / 2 + 3;
        return (
          <>
            {duct > 2 ? <rect x={x(SPAN_MM * 0.62)} y={bottom - duct - 1} width={30} height={duct} rx={1.5} fill="#cfe3f5" stroke="#5b8db8" strokeWidth={0.7} /> : null}
            <text x={x(SPAN_MM * 0.33)} y={thin ? label : Math.max(top + 9, Math.min(bottom - 2, label))} textAnchor="middle" fontSize="9" fontWeight={600} fill="#0369a1">{thin ? '↑ ' : ''}Void {voidMm} mm</text>
          </>
        );
      })() : null}
      {labelled.length ? (
        <g fontSize="8.5" fill="#475569">
          {labelled.map((entry) => (entry === ceilingLabel && ceilingEditor
            ? (
              <text key={entry.text} x={right + 12} y={entry.y} textDecoration="underline" style={{ cursor: 'pointer' }} fill="#0369a1"
                onClick={() => setEditing(true)} data-testid="section-ceiling-label">
                <title>Click to type the ceiling&apos;s level (what sits on it follows)</title>
                {entry.text}
              </text>
            )
            : <text key={entry.text} x={right + 12} y={entry.y}>{entry.text}</text>))}
        </g>
      ) : null}
    </svg>
  );
  if (!ceilingEditor || compact) return svg;
  return (
    <div className="relative" style={{ width, height }}>
      {svg}
      {editing && ceilingLabel ? (
        <div className="absolute right-1 z-10 rounded-lg bg-white/95 p-1.5 shadow-lg ring-1 ring-slate-200" style={{ top: Math.min(height - 40, Math.max(2, ceilingLabel.y + 4)) }}
          data-testid="section-ceiling-editor">
          {ceilingEditor(() => setEditing(false))}
        </div>
      ) : null}
    </div>
  );
}
