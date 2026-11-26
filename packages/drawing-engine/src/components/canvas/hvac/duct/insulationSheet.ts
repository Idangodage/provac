/**
 * The ducts' insulation as it is put on, for the site (docs/hvac-duct-insulation.md, part 3):
 *
 *  - the cutting list: for every straight, the sheets Armacell's manual cuts a rectangular duct from (the bottom
 *    W + 5 mm, the sides H + 5 + t, the top W + 5 + 2t: 5 mm for the compression it is fitted under), a round duct's
 *    one wrap, each fitting's rubber to cut on site to its shape;
 *  - the work sheet: the steps in their order, with the drawing's own quantities.
 *
 * Pure: read from the fabrication plans and their supports.
 */
import type { DuctFabricationPlan, DuctPiece } from './ductFabricationPlanner';
import { outdoorShare, pieceInsulated, pieceOutside, PIN_SPACING_MM, PIN_UNDERSIDE_OVER_MM } from './ductInsulation';
import type { DuctDesignSettings } from './ductSettings';
import type { DuctSupportPlan } from './ductSupports';

/** Fitted under compression: each sheet cut this much over (mm; Armacell). */
export const COMPRESSION_MM = 5;
/** Adhesive and cure (Armacell 520): glue-free strip at a butt joint, and the hours before the system is started. */
export const GLUE_FREE_JOINT_MM = 30;
export const CURE_HOURS = 36;
/** Rubber outdoors is painted, covered or clad within this many days (Armacell). */
export const OUTDOOR_PROTECT_DAYS = 3;

export interface InsulationSheetCut {
  name: 'bottom' | 'sides' | 'top' | 'wrap';
  count: number;
  /** Across the duct, and along it (mm). */
  acrossMm: number;
  alongMm: number;
}

export interface InsulationCut {
  runId: string;
  run: string;
  mark: string;
  /** "Straight", or the fitting cut on site to its shape. */
  piece: string;
  /** The duct's outside size (mm): "600 × 300", "Ø400". */
  size: string;
  lengthMm: number;
  thicknessMm: number;
  /** A straight's sheets; none for a fitting (cut on site to its shape). */
  sheets: InsulationSheetCut[];
  areaM2: number;
  outdoors: boolean;
}

const PIECE_NAMES: Partial<Record<DuctPiece['kind'], string>> = {
  straight: 'Straight', elbow: 'Elbow', offset: 'Offset', transition: 'Transition', takeoff: 'Take-off', split: 'Split', plenum: 'Plenum box',
  'end-cap': 'End cap', damper: 'Damper section', 'access-door': 'Access door section', attenuator: 'Attenuator',
};

/** Every insulated piece of the runs, a row each, in the order they are built. */
export function insulationCuttingList(plans: readonly DuctFabricationPlan[], labelOf: (runId: string) => string = (id) => id): InsulationCut[] {
  const rows: InsulationCut[] = [];
  for (const plan of plans) {
    if (!plan.insulation) continue;
    const toStation = plan.outdoor?.toStationMm ?? null;
    for (const piece of plan.pieces) {
      if (!pieceInsulated(piece)) continue;
      const outside = pieceOutside(piece);
      const outdoors = outdoorShare(piece, toStation) > 0.5;
      const t = outdoors ? plan.outdoor!.thicknessMm : plan.insulationMm;
      const along = Math.round(piece.kind === 'split' ? (piece.split?.depthMm ?? 0) : piece.lengthMm);
      const size = outside.round ? `Ø${Math.round(outside.w)}` : `${Math.round(outside.w)} × ${Math.round(outside.h)}`;
      const straight = piece.kind === 'straight' || piece.kind === 'damper' || piece.kind === 'access-door';
      let sheets: InsulationSheetCut[] = [];
      if (straight && outside.round) {
        sheets = [{ name: 'wrap', count: 1, acrossMm: Math.round(Math.PI * (outside.w + t)) + COMPRESSION_MM, alongMm: along }];
      } else if (straight) {
        const w = Math.round(outside.w);
        const h = Math.round(outside.h);
        sheets = [
          { name: 'bottom', count: 1, acrossMm: w + COMPRESSION_MM, alongMm: along },
          { name: 'sides', count: 2, acrossMm: h + COMPRESSION_MM + t, alongMm: along },
          { name: 'top', count: 1, acrossMm: w + COMPRESSION_MM + 2 * t, alongMm: along },
        ];
      }
      const area = sheets.length
        ? sheets.reduce((sum, sheet) => sum + sheet.count * sheet.acrossMm * sheet.alongMm, 0) / 1e6
        : ((outside.round ? Math.PI * (outside.w + t) : 2 * (outside.w + outside.h) + 4 * t) * Math.max(along, 1)) / 1e6;
      rows.push({
        runId: plan.elementId, run: labelOf(plan.elementId), mark: piece.mark, piece: PIECE_NAMES[piece.kind] ?? piece.kind,
        size, lengthMm: along, thicknessMm: t, sheets, areaM2: Math.round(area * 1000) / 1000, outdoors,
      });
    }
  }
  return rows;
}

const csvCell = (value: string | number) => {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** The cutting list as CSV (mm and m²). */
export function insulationCuttingListToCsv(rows: readonly InsulationCut[]): string {
  const sheet = (row: InsulationCut, name: InsulationSheetCut['name']) => {
    const cut = row.sheets.find((entry) => entry.name === name);
    return cut ? `${cut.count > 1 ? `${cut.count} × ` : ''}${cut.acrossMm} × ${cut.alongMm}` : '';
  };
  const header = ['Run', 'Mark', 'Piece', 'Outside size (mm)', 'Length (mm)', 'Thickness (mm)', 'Bottom (mm)', 'Sides (mm)', 'Top (mm)', 'Wrap (mm)', 'Area (m2)', 'Where'];
  return [header, ...rows.map((row) => [
    row.run, row.mark, row.sheets.length ? row.piece : `${row.piece} (cut on site to its shape)`, row.size, row.lengthMm, row.thicknessMm,
    sheet(row, 'bottom'), sheet(row, 'sides'), sheet(row, 'top'), sheet(row, 'wrap'), row.areaM2, row.outdoors ? 'outdoors, clad' : 'ceiling space',
  ])].map((line) => line.map(csvCell).join(',')).join('\n');
}

/** What the work sheet counts, from the plans and their supports. */
export interface InsulationQuantities {
  byThickness: Array<{ thicknessMm: number; areaWithWasteM2: number }>;
  adhesiveL: number;
  tapeM: number;
  flangeBoxes: number;
  pins: number;
  ends: number;
  endsM: number;
  inserts: number;
  runs: number;
  outdoor: { thicknessMm: number; claddingM2: number } | null;
}

export function insulationQuantities(plans: readonly DuctFabricationPlan[], supports: readonly DuctSupportPlan[]): InsulationQuantities {
  const byThickness = new Map<number, number>();
  const out: InsulationQuantities = { byThickness: [], adhesiveL: 0, tapeM: 0, flangeBoxes: 0, pins: 0, ends: 0, endsM: 0, inserts: 0, runs: 0, outdoor: null };
  const insulated = new Set<string>();
  for (const plan of plans) {
    const takeoff = plan.insulation;
    if (!takeoff) continue;
    insulated.add(plan.elementId);
    out.runs += 1;
    for (const row of takeoff.byThickness) byThickness.set(row.thicknessMm, (byThickness.get(row.thicknessMm) ?? 0) + row.areaWithWasteM2);
    out.adhesiveL += takeoff.adhesiveL;
    out.tapeM += takeoff.tapeM;
    out.flangeBoxes += takeoff.flangeBands;
    out.pins += takeoff.pins;
    out.ends += takeoff.ends;
    out.endsM += takeoff.endsM;
    if (takeoff.outdoor) {
      out.outdoor = {
        thicknessMm: Math.max(out.outdoor?.thicknessMm ?? 0, takeoff.outdoor.thicknessMm),
        claddingM2: (out.outdoor?.claddingM2 ?? 0) + takeoff.outdoor.claddingM2,
      };
    }
  }
  for (const support of supports) if (insulated.has(support.elementId)) out.inserts += support.hangers.filter((hanger) => hanger.insert).length;
  out.byThickness = [...byThickness].sort((a, b) => a[0] - b[0]).map(([thicknessMm, areaWithWasteM2]) => ({ thicknessMm, areaWithWasteM2 }));
  return out;
}

const area = (m2: number) => `${m2 < 10 ? m2.toFixed(1) : Math.round(m2).toLocaleString('en-GB')} m²`;

/**
 * The work sheet: the steps on site in their order, each with the drawing's own quantities, as text to print or send
 * (`title`: the drawing's name).
 */
export function insulationWorkSheet(quantities: InsulationQuantities, settings: Pick<DuctDesignSettings, 'nbrWastePercent'>, title = 'Duct insulation'): string {
  const q = quantities;
  if (!q.runs) return `${title}: no duct in the drawing carries insulation.`;
  const sheets = q.byThickness.map((row) => `${row.thicknessMm} mm: ${area(row.areaWithWasteM2)}`).join(', ');
  const lines = [
    `${title}: work sheet`,
    `Nitrile rubber (NBR) sheet, closed cell, its own vapour barrier: ${sheets} (with ${settings.nbrWastePercent} % waste), on ${q.runs} duct run${q.runs === 1 ? '' : 's'}.`,
    `Contact adhesive (ArmaFlex 520 type): ${Math.ceil(q.adhesiveL)} L. Rubber tape 50 mm: ${Math.ceil(q.tapeM)} m.`,
    '',
    '1. Before: the ductwork pressure tested and passed; the surface clean and dry, free of oil and dust (cleaner). Work in 15 to 20 °C if possible, never below 0 °C.',
    `2. Cut from the cutting list: bottom W + ${COMPRESSION_MM} mm, sides H + ${COMPRESSION_MM} mm + t, top W + ${COMPRESSION_MM} mm + 2t (fitted under compression, never stretched).`,
    '3. Glue: a thin film on the sheet metal, then on the rubber; press together when touch dry (the fingernail test).',
    `4. Lay: the bottom first, the sides over its edges, the top over the sides, so water runs off. Butt joints ${COMPRESSION_MM} to 10 mm over, under compression, a ${GLUE_FREE_JOINT_MM} mm strip left free of adhesive, then wet sealed.`,
    q.pins ? `5. Pins: ${q.pins} pins with washers under the duct bottoms wider than ${PIN_UNDERSIDE_OVER_MM} mm, at most ${PIN_SPACING_MM} mm apart, then sealed over.`
      : `5. Pins: none needed (no duct bottom wider than ${PIN_UNDERSIDE_OVER_MM} mm).`,
    `6. Flanges: a box of the same rubber over each of the ${q.flangeBoxes} flanges, glued and wet sealed to the duct's rubber.`,
    `7. Hangers: the rubber unbroken over each support: ${q.inserts} load-bearing insert${q.inserts === 1 ? '' : 's'} between the bar and the duct.`,
    `8. Ends: the rubber glued down to the sheet over at least its thickness where it stops (${q.ends}, ${Math.ceil(q.endsM)} m round the ducts): at the unit's connector, fire dampers, runouts, open ends.`,
    '9. Left free: the flexible connector (it must flex), fire-damper sleeves (fire-stopped bare), flexible runouts (their own jacket); supply diffuser boxes are ordered insulated.',
    q.outdoor ? `10. Outdoors: ${q.outdoor.thicknessMm} mm, then aluminium cladding, ${area(q.outdoor.claddingM2)} with 50 mm laps, the top over the sides and every lap pointing down; glued seams turned away from the top. Clad within ${OUTDOOR_PROTECT_DAYS} days.`
      : '10. Outdoors: no duct runs outdoors.',
    `11. Before start-up: the adhesive cured ${CURE_HOURS} hours. Check for gaps and open seams; seal them.`,
    '',
    'Sources: Armacell, ArmaFlex application manual (ducts, adhesive, outdoor use); ASHRAE Handbook, Fundamentals, ch. 23 (thickness against condensation, pins).',
  ];
  return lines.join('\n');
}
