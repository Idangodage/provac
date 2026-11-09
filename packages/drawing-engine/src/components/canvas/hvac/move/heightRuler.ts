/**
 * The height ruler a vertical move shows beside its readout (plans/unit-height-and-ceiling-move.md): where the unit
 * sits against the ceiling (its face, and the void's floor over its system and clear space) and the slab or roof
 * over it, with its stops (seated, highest that fits) and a plain line of clearances. From the building where it has
 * one, else the drawing's ceiling and soffit. Pure.
 */
import type { ResolvedBuilding } from '../../../../building/buildingModel';
import { UNIT_TOP_CLEARANCE_MM, unitHeightStops } from '../../../../building/unitFit';
import type { HvacElement } from '../../../../types';

export interface HvacHeightRulerView {
  /** The unit as it would sit (mm). */
  bottomMm: number;
  topMm: number;
  ceilingFaceMm: number | null;
  /** The void's floor: the ceiling system's top plus its clear space (null without a ceiling part). */
  voidBottomMm: number | null;
  structureMm: number | null;
  /** 'roof', 'slab' or 'soffit' (no building: the settings' soffit). */
  structureWord: string;
  stops: Array<{ mm: number; label: string }>;
  /** fits: in the void; clear-space: in the ceiling's clear space (or off the ceiling's face); clash: into the structure or the ceiling. */
  status: 'fits' | 'clear-space' | 'clash';
  /** "185 mm to the roof · 115 mm over the ceiling". */
  summary: string;
}

const mm = (value: number) => `${Math.round(Math.abs(value)).toLocaleString('en-GB')} mm`;

export function heightRulerView(
  element: HvacElement,
  building: ResolvedBuilding | null,
  fallback: { ceilingMm: number; soffitMm: number },
): HvacHeightRulerView | null {
  const flush = element.type === 'ceiling-cassette-ac' || element.type === 'diffuser' || element.type === 'return-grille';
  if (!flush && element.type !== 'ducted-ac') return null;
  const height = Math.max(0, element.height);
  const bottom = element.elevation;
  const top = bottom + height;
  const fromBuilding = building && !building.empty ? unitHeightStops(element, building) : null;
  const fit = fromBuilding?.fit ?? null;
  const ceilingFaceMm = fit ? fit.ceilingFaceMm : fallback.ceilingMm;
  const voidBottomMm = fit ? fit.voidBottomMm : null;
  const structureMm = fit ? fit.structureMm : fallback.soffitMm;
  const structureWord = !fit ? 'soffit' : building!.slabs.length && !building!.roofs.length ? 'slab' : building!.roofs.length && !building!.slabs.length ? 'roof' : 'structure';
  const stops: Array<{ mm: number; label: string }> = [];
  const seated = fromBuilding ? fromBuilding.seatedMm : flush ? fallback.ceilingMm : null;
  const highest = fromBuilding ? fromBuilding.highestMm : fallback.soffitMm - height - UNIT_TOP_CLEARANCE_MM;
  if (seated !== null) stops.push({ mm: seated, label: 'seated' });
  if (highest !== null && (seated === null || highest > seated + 1)) stops.push({ mm: highest, label: 'highest that fits' });
  const above = structureMm !== null ? structureMm - top - UNIT_TOP_CLEARANCE_MM : null;
  const parts: string[] = [];
  let status: HvacHeightRulerView['status'] = 'fits';
  if (above !== null) {
    if (above < -0.5) { status = 'clash'; parts.push(`${mm(-above)} into the ${structureWord} (hangers)`); }
    else parts.push(`${mm(above)} to the ${structureWord}`);
  }
  if (ceilingFaceMm !== null) {
    if (flush) {
      const off = bottom - ceilingFaceMm;
      if (Math.abs(off) > 5) { if (status === 'fits') status = 'clear-space'; parts.push(`${mm(off)} ${off > 0 ? 'above' : 'below'} the ceiling face`); }
      else parts.push('flush with the ceiling');
    } else if (bottom < ceilingFaceMm - 0.5) {
      status = 'clash';
      parts.push(`hangs ${mm(ceilingFaceMm - bottom)} below the ceiling`);
    } else if (voidBottomMm !== null && bottom < voidBottomMm - 0.5) {
      if (status === 'fits') status = 'clear-space';
      parts.push(`${mm(voidBottomMm - bottom)} into the ceiling's clear space`);
    } else {
      parts.push(`${mm(bottom - (voidBottomMm ?? ceilingFaceMm))} over the ceiling`);
    }
  }
  return { bottomMm: bottom, topMm: top, ceilingFaceMm, voidBottomMm, structureMm, structureWord, stops, status, summary: parts.join(' · ') };
}

export interface HeightRulerScale {
  /** A level's place on the ruler (px down from its top). */
  y: (mm: number) => number;
  /** Where a tall stretch is left out (px): drawn as a break, so a high roof does not squash the levels near the unit. */
  breaks: number[];
  /** Millimetres a pixel about the unit (a drag on the picture moves it so much). */
  mmPerPx: number;
}

/** A gap between two levels longer than this is drawn short, across a break (mm). */
const RULER_GAP_MAX_MM = 500;
/** What such a gap is drawn as (mm at the ruler's scale). */
const RULER_GAP_KEPT_MM = 180;

/**
 * The ruler's scale from `topPx` to `bottomPx`: every level of the view in order, a stretch longer than
 * RULER_GAP_MAX_MM between two of them (the roof far over a unit) drawn as RULER_GAP_KEPT_MM with a break.
 */
export function heightRulerScale(view: HvacHeightRulerView, topPx: number, bottomPx: number): HeightRulerScale {
  const levels = [...new Set([view.bottomMm, view.topMm, view.ceilingFaceMm, view.voidBottomMm, view.structureMm, ...view.stops.map((stop) => stop.mm)]
    .filter((value): value is number => value !== null && Number.isFinite(value)))].sort((a, b) => a - b);
  const knots: Array<{ mm: number; v: number }> = [{ mm: levels[0]! - 60, v: 0 }];
  const breakVs: number[] = [];
  for (const level of [...levels, levels.at(-1)! + 50]) {
    const last = knots.at(-1)!;
    const gap = level - last.mm;
    if (gap <= 0) continue;
    if (gap > RULER_GAP_MAX_MM) breakVs.push(last.v + RULER_GAP_KEPT_MM / 2);
    knots.push({ mm: level, v: last.v + (gap > RULER_GAP_MAX_MM ? RULER_GAP_KEPT_MM : gap) });
  }
  const total = Math.max(1, knots.at(-1)!.v);
  const span = bottomPx - topPx;
  const toV = (mm: number): number => {
    if (mm <= knots[0]!.mm) return knots[0]!.v - (knots[0]!.mm - mm);
    for (let index = 1; index < knots.length; index += 1) {
      const a = knots[index - 1]!;
      const b = knots[index]!;
      if (mm <= b.mm) return a.v + ((mm - a.mm) / (b.mm - a.mm)) * (b.v - a.v);
    }
    return knots.at(-1)!.v + (mm - knots.at(-1)!.mm);
  };
  const yOfV = (v: number) => bottomPx - (v / total) * span;
  return { y: (mm) => yOfV(toV(mm)), breaks: breakVs.map(yOfV), mmPerPx: total / Math.max(1, span) };
}

/** Labels moved apart (each `gapPx` at least below the one over it, in the order of their places), kept within `maxPx`. */
export function spreadLabelYs(ys: readonly number[], gapPx: number, maxPx = Infinity): number[] {
  const order = ys.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < order.length; k += 1) order[k]!.y = Math.max(order[k]!.y, order[k - 1]!.y + gapPx);
  if (order.length && order.at(-1)!.y > maxPx) {
    order.at(-1)!.y = maxPx;
    for (let k = order.length - 2; k >= 0; k -= 1) order[k]!.y = Math.min(order[k]!.y, order[k + 1]!.y - gapPx);
  }
  const out = [...ys];
  for (const entry of order) out[entry.index] = entry.y;
  return out;
}
