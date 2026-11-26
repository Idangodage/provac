/**
 * External NBR (elastomeric) insulation on GI duct ("gi-nbr" construction):
 * the thickness a run carries and its takeoff, read from the fabrication plan.
 *
 *  - Thickness: the run's own, else the project's by service, never less than
 *    keeps it dry (insulationDesign.ts: 25 mm on supply, 19 mm on return to
 *    start with). Outdoors (a rooftop unit's duct before the roof or the outside
 *    wall): never under the outdoor thickness (40 mm), clad.
 *  - Area at the insulation mid-plane (the sheet is cut to it): the outside
 *    girth plus 4·t (rectangular) or π·(D + t) (round), times each piece's
 *    developed centreline length; end caps by face. Each flange is boxed with
 *    a band 2 × its projection + 100 mm wide. The flexible connector is left
 *    free so it can flex. Waste on top (practice).
 *  - Adhesive at the datasheet coverage for both faces (Armacell 520: 7–9 m²/L).
 *  - Tape (practice): the insulation's longitudinal seams (one per 1 m of
 *    girth) and both edges of every flange band.
 *  - Pins with their washers under a duct's bottom wider than 600 mm, at most
 *    600 mm apart (ASHRAE Fundamentals ch. 23 asks it of duct wraps on "bottom
 *    duct panels more than 24 in. wide"; on glued rubber it holds the
 *    underside: practice).
 *  - Ends: where the rubber stops on the sheet (at the unit's connector, a fire
 *    damper's sleeve, a flexible runout, an open end), glued down over at least
 *    its thickness and sealed (Armacell).
 *  - Outdoors: the part's rubber at its thickness, and aluminium cladding over
 *    it with 50 mm laps (practice), top over the sides.
 *
 * Cross-breaking is not required on externally insulated duct (SMACNA S1.15;
 * the gauge resolver drops it for any construction but bare GI).
 */
import type { DuctFabricationPlan, DuctJoint, DuctPiece } from './ductFabricationPlanner';
import type { JointHardware } from './ductJoints';
import type { DuctDesignSettings } from './ductSettings';
import type { DuctRunSpec } from './ductTypes';
import { insulationThicknessFor, type InsulationAirSettings } from './insulationDesign';

export interface DuctInsulationTakeoff {
  thicknessMm: number;
  /** Sheet at the mid-plane, flange bands included (m²), and with the waste allowance; outdoors included. */
  areaM2: number;
  areaWithWasteM2: number;
  /** The same by sheet thickness (indoors and out differ). */
  byThickness: Array<{ thicknessMm: number; areaM2: number; areaWithWasteM2: number }>;
  adhesiveL: number;
  tapeM: number;
  flangeBands: number;
  /** Pins with their washers under the duct bottoms wider than 600 mm. */
  pins: number;
  /** Where the rubber stops on the sheet, glued down: how many, and their length round the duct (m). */
  ends: number;
  endsM: number;
  /** The part outdoors: its sheet (in the area above) and its cladding, laps included (m²). */
  outdoor: { thicknessMm: number; areaM2: number; claddingM2: number } | null;
}

/** Insulation sheet width the longitudinal seams are counted by (mm). Practice. */
const SHEET_WIDTH_MM = 1000;
/** A duct's bottom (the duct's own width) wider than this takes pins, this far apart at most (mm; ASHRAE ch. 23: 24 in). */
export const PIN_UNDERSIDE_OVER_MM = 600;
export const PIN_SPACING_MM = 600;
/** Cladding laps (50 mm on sheets about 500 mm wide): their share on top of the area (practice). */
export const CLADDING_LAP_SHARE = 0.1;

export function ductInsulationThicknessMm(
  spec: Pick<DuctRunSpec, 'construction' | 'insulationThicknessMm' | 'service'>,
  settings: InsulationAirSettings,
): number {
  if (spec.construction !== 'gi-nbr') return 0;
  if (spec.insulationThicknessMm > 0) return spec.insulationThicknessMm;
  return insulationThicknessFor(spec.service, settings);
}

/**
 * A run's spec carrying `mm` of rubber (0: bare); `wantedMm`, what was asked for, is remembered where it is more (no
 * room for it: its check says so).
 */
export function insulatedSpec(spec: DuctRunSpec, mm: number, wantedMm: number = mm): DuctRunSpec {
  const { insulationWantedMm: _was, ...rest } = spec;
  return { ...rest, construction: mm > 0 ? 'gi-nbr' : 'gi-bare', insulationThicknessMm: mm, ...(mm < wantedMm ? { insulationWantedMm: wantedMm } : {}) };
}

/** How far a joint's flange stands out of the sheet (mm), as drawn in 3D. */
export function flangeProjectionMm(hardware: JointHardware | null): number {
  if (!hardware) return 0;
  if (hardware.system === 'angle-flange' && hardware.angleMember) return hardware.angleMember.legMm;
  if (hardware.system === 'ductmate') return hardware.label.includes('45') ? 45 : hardware.label.includes('35') ? 35 : 25;
  if (hardware.system === 'tdc') return 30;
  return 0;
}

/** Outside sheet size of a piece, averaged over a transition. */
export function pieceOutside(piece: DuctPiece): { w: number; h: number; round: boolean } {
  const t = piece.sheetThicknessMm ?? 1;
  if (piece.diameterMm !== undefined) {
    const d = (piece.diameterMm + (piece.endDiameterMm ?? piece.diameterMm)) / 2 + 2 * t;
    return { w: d, h: d, round: true };
  }
  return { w: (piece.widthMm + piece.endWidthMm) / 2 + 2 * t, h: (piece.heightMm + piece.endHeightMm) / 2 + 2 * t, round: false };
}

function midGirth(size: { w: number; h: number; round: boolean }, thicknessMm: number): number {
  return size.round ? Math.PI * (size.w + thicknessMm) : 2 * (size.w + size.h) + 4 * thicknessMm;
}

/** The rubber's outer girth (mm): what cladding goes round. */
function outerGirth(size: { w: number; h: number; round: boolean }, thicknessMm: number): number {
  return size.round ? Math.PI * (size.w + 2 * thicknessMm) : 2 * (size.w + size.h) + 8 * thicknessMm;
}

/** Whether a piece carries the run's rubber: the connector must flex, a runout has its own jacket, a fire damper's sleeve is fire-stopped bare. */
export function pieceInsulated(piece: Pick<DuctPiece, 'kind'>): boolean {
  return piece.kind !== 'connector' && piece.kind !== 'flex' && piece.kind !== 'fire-damper';
}

/** The share of a piece that lies outdoors (its stations before `toStationMm`). */
export function outdoorShare(piece: Pick<DuctPiece, 'stationStartMm' | 'stationEndMm'>, toStationMm: number | null): number {
  if (toStationMm === null) return 0;
  const span = piece.stationEndMm - piece.stationStartMm;
  if (span <= 1e-6) return piece.stationStartMm < toStationMm ? 1 : 0;
  return Math.max(0, Math.min(1, (toStationMm - piece.stationStartMm) / span));
}

/** Pins under a level rectangular piece whose bottom is wider than PIN_UNDERSIDE_OVER_MM: rows across it, every 600 mm along. */
function pinsUnder(piece: DuctPiece, size: { round: boolean }): number {
  if (size.round || piece.vertical || piece.frame || piece.kind === 'end-cap') return 0;
  // The duct's bottom panel, as ASHRAE measures it: the duct's width (the rubber's edges are held by the sides over them).
  const bottom = Math.max(piece.widthMm, piece.endWidthMm);
  if (bottom <= PIN_UNDERSIDE_OVER_MM) return 0;
  const rows = Math.ceil(bottom / PIN_SPACING_MM) - 1;
  const length = piece.kind === 'split' ? (piece.split?.depthMm ?? 0) : piece.lengthMm;
  return rows * Math.max(1, Math.ceil(length / PIN_SPACING_MM));
}

export function insulationTakeoff(
  plan: Pick<DuctFabricationPlan, 'pieces' | 'joints'> & Partial<Pick<DuctFabricationPlan, 'spec'>>,
  thicknessMm: number,
  settings: Pick<DuctDesignSettings, 'nbrAdhesiveM2PerL' | 'nbrWastePercent'>,
  outdoors: { toStationMm: number; thicknessMm: number } | null = null,
): DuctInsulationTakeoff {
  const byThickness = new Map<number, number>();
  const addArea = (mm: number, areaMm2: number) => byThickness.set(mm, (byThickness.get(mm) ?? 0) + areaMm2);
  let tapeMm = 0;
  let pins = 0;
  let outdoorMm2 = 0;
  let claddingMm2 = 0;
  const outMm = outdoors ? Math.max(thicknessMm, outdoors.thicknessMm) : thicknessMm;
  for (const piece of plan.pieces) {
    if (!pieceInsulated(piece)) continue;
    const size = pieceOutside(piece);
    const share = outdoors ? outdoorShare(piece, outdoors.toStationMm) : 0;
    const parts: Array<[number, number]> = [[thicknessMm, 1 - share], [outMm, share]];
    for (const [mm, part] of parts) {
      if (part <= 0) continue;
      const girth = midGirth(size, mm);
      let area: number;
      if (piece.kind === 'end-cap') {
        area = size.round ? (Math.PI * (size.w + 2 * mm) ** 2) / 4 : (size.w + 2 * mm) * (size.h + 2 * mm);
      } else {
        const length = piece.kind === 'split' ? (piece.split?.depthMm ?? 0) : piece.lengthMm;
        area = girth * length;
        // A plenum box is closed: its far face and the back face round the inlet are covered too.
        if (piece.kind === 'plenum') area += 2 * (size.w + 2 * mm) * (size.h + 2 * mm);
        tapeMm += Math.ceil(girth / SHEET_WIDTH_MM) * length * part;
        pins += Math.round(pinsUnder(piece, size) * part);
        if (mm === outMm && share > 0) claddingMm2 += outerGirth(size, mm) * length * part;
      }
      addArea(mm, area * part);
      if (mm === outMm && share > 0) outdoorMm2 += area * part;
    }
  }
  let flangeBands = 0;
  for (const joint of plan.joints) {
    if (joint.kind !== 'flange') continue;
    const projection = flangeProjectionMm(joint.hardware);
    if (projection <= 0) continue;
    flangeBands += 1;
    const outside = outdoors !== null && joint.stationMm < outdoors.toStationMm;
    const mm = outside ? outMm : thicknessMm;
    const girth = bandGirth(joint, projection, mm);
    addArea(mm, girth * (2 * projection + 100));
    if (outside) {
      outdoorMm2 += girth * (2 * projection + 100);
      claddingMm2 += (girth + 4 * mm) * (2 * projection + 100);
    }
    tapeMm += 2 * girth;
  }
  // Where the rubber stops on the sheet: between a piece that carries it and one that does not, and at the run's ends.
  let ends = 0;
  let endsMm = 0;
  const endAt = (piece: DuctPiece) => {
    ends += 1;
    endsMm += outerGirth(pieceOutside(piece), thicknessMm);
  };
  plan.pieces.forEach((piece, index) => {
    const next = plan.pieces[index + 1];
    if (next && pieceInsulated(piece) !== pieceInsulated(next)) endAt(pieceInsulated(piece) ? piece : next);
  });
  const first = plan.pieces[0];
  const last = plan.pieces[plan.pieces.length - 1];
  if (first && pieceInsulated(first) && plan.spec?.start.kind === 'unit-port') endAt(first);
  if (last && pieceInsulated(last) && plan.spec?.end.kind === 'open') endAt(last);
  const waste = 1 + settings.nbrWastePercent / 100;
  const rows = [...byThickness].sort((a, b) => a[0] - b[0]).map(([mm, areaMm2]) => ({ thicknessMm: mm, areaM2: areaMm2 / 1e6, areaWithWasteM2: (areaMm2 / 1e6) * waste }));
  const areaM2 = rows.reduce((sum, row) => sum + row.areaM2, 0);
  return {
    thicknessMm,
    areaM2,
    areaWithWasteM2: areaM2 * waste,
    byThickness: rows,
    adhesiveL: areaM2 / settings.nbrAdhesiveM2PerL,
    tapeM: tapeMm / 1000,
    flangeBands,
    pins,
    ends,
    endsM: endsMm / 1000,
    outdoor: outdoors && outdoorMm2 > 0 ? { thicknessMm: outMm, areaM2: outdoorMm2 / 1e6, claddingM2: (claddingMm2 / 1e6) * (1 + CLADDING_LAP_SHARE) } : null,
  };
}

function bandGirth(joint: DuctJoint, projectionMm: number, thicknessMm: number): number {
  return joint.hardware?.system === 'round-slip'
    ? Math.PI * (joint.outerWidthMm + 2 * projectionMm + thicknessMm)
    : 2 * (joint.outerWidthMm + joint.outerHeightMm) + 8 * projectionMm + 4 * thicknessMm;
}
