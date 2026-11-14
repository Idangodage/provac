/**
 * The copper a project's refrigerant pipework is bought as (Phase 1 part 3, 14 November 2026), read from the lines
 * as drawn, hand edits included:
 *
 * - Hard copper per tube size: the metres, and the straight lengths bought (Route defaults "Hard copper length",
 *   5.8 m): each piece of tube between two fittings (socket elbows, kits, accessories) is cut from a length, one
 *   longer than a length is joined by couplings, and the pieces are packed into lengths, longest first (first fit).
 *   A bend formed in hard tube is part of its piece.
 * - Soft copper per tube size: each soft line is one piece with no joint (it is run from a coil), packed into coils
 *   (Route defaults "Soft copper coil length", 15 m), fewest coils, the offcuts listed. A line longer than a coil
 *   is named.
 * - Fittings: socket elbows (90 and 45 degrees), couplings, flare nuts where a line meets an indoor unit, the inline
 *   accessories; the brazed joints they make (two per elbow, coupling and brazed accessory; one per line end at a
 *   branch kit or an outdoor unit; one where two lines meet).
 * - Branch kits by model: one box per split (a kit drawn as two lines, gas and liquid, is one box: the maker's box
 *   holds both joints and the reducers to the pipe sizes).
 * - Insulation per tube size and wall: the metres of each line, fittings included.
 *
 * PURE: elements in, rows out.
 */
import type { HvacElement } from '../../../../types';
import type { DuctBomRow } from '../duct/ductBom';
import {
  isRefrigerantPipeElementType,
  resolveRefrigerantPipePairSpec,
  resolveRefrigerantPipeSpec,
  type RefrigerantPipeConnection,
} from '../refrigerantPipePairModel';
import { isSoftCopper } from '../softCopper';
import { inchFractionText } from '../units/hvacUnits';

import { ACCESSORY_LINES, ACCESSORY_NAMES, type RefrigerantAccessoryKind } from './refrigerantAccessories';
import { refrigerantKitOf } from './refrigerantKits';
import { COPPER_TUBE_SERIES_MM, copperSizeText } from './refrigerantPieceFigures';
import { refrigerantLineOf } from './refrigerantPieces';

export interface CopperStock {
  /** Soft copper coils (mm). */
  softCoilLengthMm: number;
  /** Hard copper straight lengths (mm). */
  hardStockLengthMm: number;
}

export const DEFAULT_COPPER_STOCK: CopperStock = { softCoilLengthMm: 15000, hardStockLengthMm: 5800 };

/** What one drawn line (gas or liquid) takes. */
export interface CopperLineTake {
  elementId: string;
  line: 'gas' | 'liquid';
  tubeOdMm: number;
  insulationMm: number;
  soft: boolean;
  /** Centreline length, bends and fittings included (mm). */
  lengthMm: number;
  /** The pieces of tube cut for it, in path order (mm): between fittings; a soft line's is the whole line. */
  piecesMm: number[];
  elbows90: number;
  elbows45: number;
  formedBends: number;
  accessories: RefrigerantAccessoryKind[];
  /** Line ends at an indoor unit (a flare nut each), at a kit or outdoor unit (brazed), at another line (brazed, shared). */
  flareEnds: number;
  brazedEnds: number;
  sharedEnds: number;
}

/** First fit, longest first: the stock lengths `pieces` are cut from, and what is left of each (mm). */
export function packIntoStock(pieces: readonly number[], stockMm: number): { stocks: number; offcutsMm: number[] } {
  const left: number[] = [];
  for (const piece of [...pieces].sort((a, b) => b - a)) {
    const at = left.findIndex((room) => room >= piece - 1e-6);
    if (at >= 0) left[at]! -= piece;
    else left.push(stockMm - piece);
  }
  return { stocks: left.length, offcutsMm: left };
}

/** A tube size from a drawn diameter: the ACR series size it is within a tenth of a millimetre of (9.525 and 9.52 are one). */
export function copperTradeSizeMm(odMm: number): number {
  return COPPER_TUBE_SERIES_MM.find((od) => Math.abs(od - odMm) <= 0.1) ?? Math.round(odMm * 100) / 100;
}

/** A copper tube size as the pieces' cards name it, in mm and its inch size ("Ø9.52 (3/8″)"). */
export function copperSizeLabel(odMm: number): string {
  return copperSizeText(copperTradeSizeMm(odMm), 'si');
}

type EndKind = 'flare' | 'brazed' | 'shared' | 'open';

function endKind(connection: Pick<RefrigerantPipeConnection, 'connectionKind' | 'sourceElementId' | 'terminalRole'> | null | undefined,
  byId: ReadonlyMap<string, HvacElement>): EndKind {
  if (!connection) return 'open';
  if (connection.connectionKind === 'unit-port') {
    return connection.sourceElementId && byId.get(connection.sourceElementId)?.category === 'indoor-unit' ? 'flare' : 'brazed';
  }
  return connection.terminalRole ? 'brazed' : 'shared';
}

/** Each drawn refrigerant line's copper: a pair's gas and liquid apart. */
export function copperTakeoff(scene: readonly HvacElement[]): CopperLineTake[] {
  const byId = new Map(scene.map((element) => [element.id, element]));
  const takes: CopperLineTake[] = [];
  for (const element of scene) {
    if (!isRefrigerantPipeElementType(element.type)) continue;
    const line = refrigerantLineOf(element, scene);
    if (!line) continue;
    // The pieces of tube between fittings: a socket elbow or an accessory ends one; a formed bend is part of it.
    const piecesMm: number[] = [];
    let current = 0;
    let elbows90 = 0; let elbows45 = 0; let formedBends = 0; let lengthMm = 0;
    const accessories: RefrigerantAccessoryKind[] = [];
    const cut = () => { if (current > 0.5) piecesMm.push(current); current = 0; };
    for (const piece of line.pieces) {
      if (piece.kind === 'accessory') {
        cut();
        if (piece.accessory) accessories.push(piece.accessory.accessory.kind);
        lengthMm += piece.lengthMm;
        continue;
      }
      lengthMm += piece.lengthMm;
      if (piece.kind === 'bend' && line.socketElbows && piece.catalogueModel) {
        cut();
        if (Math.abs((piece.angleDeg ?? 90) - 45) <= 1) elbows45 += 1;
        else elbows90 += 1;
        continue;
      }
      if (piece.kind === 'bend') formedBends += 1;
      current += piece.lengthMm;
    }
    cut();
    // (Soft copper as the soft-copper rule or the user made the line: softCopper.ts. A hard line's bends may be formed
    // too, bent on site; its tube still comes in lengths.)
    const soft = isSoftCopper(element);
    const base = { elementId: element.id, insulationMm: line.insulationMm, soft, lengthMm, piecesMm, elbows90, elbows45, formedBends, accessories };
    const ends = (kinds: EndKind[]) => ({
      flareEnds: kinds.filter((kind) => kind === 'flare').length,
      brazedEnds: kinds.filter((kind) => kind === 'brazed').length,
      sharedEnds: kinds.filter((kind) => kind === 'shared').length,
    });
    if (element.type === 'refrigerant-pipe-pair') {
      const spec = resolveRefrigerantPipePairSpec(element.properties);
      const side = (which: 'gas' | 'liquid') => {
        const pick = (connection: typeof spec.startBundleConnection) => connection
          ? { connectionKind: connection.connectionKind, terminalRole: connection.terminalRole,
            sourceElementId: (which === 'gas' ? connection.gasSourceElementId : connection.liquidSourceElementId) ?? connection.sourceElementId }
          : null;
        return ends([endKind(pick(spec.startBundleConnection), byId), endKind(pick(spec.endBundleConnection), byId)]);
      };
      // (A pair's accessory sits on the line or lines it is for: a sight glass on the liquid, a ball valve on both.)
      const onLine = (which: 'gas' | 'liquid') => accessories.filter((kind) => ACCESSORY_LINES[kind].includes(which));
      takes.push({ ...base, accessories: onLine('gas'), line: 'gas', tubeOdMm: copperTradeSizeMm(spec.gasPipeDiameterMm), ...side('gas') });
      takes.push({ ...base, piecesMm: [...piecesMm], accessories: onLine('liquid'), line: 'liquid', tubeOdMm: copperTradeSizeMm(spec.liquidPipeDiameterMm), ...side('liquid') });
      continue;
    }
    const spec = resolveRefrigerantPipeSpec(element.properties);
    takes.push({ ...base, line: spec.lineKind === 'liquid' ? 'liquid' : 'gas', tubeOdMm: copperTradeSizeMm(spec.pipeDiameterMm),
      ...ends([endKind(spec.startConnection, byId), endKind(spec.endConnection, byId)]) });
  }
  return takes;
}

const BRAZED_ACCESSORIES: ReadonlySet<RefrigerantAccessoryKind> = new Set(['ball-valve', 'strainer', 'sight-glass']);
const metres = (mm: number) => Math.round(mm / 10) / 100;
const listMetres = (values: readonly number[]) => values.map((value) => `${metres(value)} m`).join(', ');

/**
 * The project's copper as bill-of-materials rows: tube (hard lengths, soft coils, metres), fittings, joints, branch
 * kits and insulation, by tube size; a soft line longer than a coil under Issues.
 */
export function refrigerantCopperBomRows(scene: readonly HvacElement[], stock: CopperStock = DEFAULT_COPPER_STOCK): DuctBomRow[] {
  const takes = copperTakeoff(scene);
  const hardLength = Math.max(1000, stock.hardStockLengthMm);
  const coilLength = Math.max(1000, stock.softCoilLengthMm);
  const rows: DuctBomRow[] = [];
  const sizes = (soft: boolean) => [...new Set(takes.filter((take) => take.soft === soft).map((take) => take.tubeOdMm))].sort((a, b) => a - b);
  let couplingsTotal = 0;
  const couplings = new Map<number, number>();
  for (const od of sizes(false)) {
    const lines = takes.filter((take) => !take.soft && take.tubeOdMm === od);
    const pieces = lines.flatMap((take) => take.piecesMm);
    // (A piece longer than a length: whole lengths joined by couplings, and what is left packed with the rest.)
    let whole = 0; let joins = 0;
    const packed: number[] = [];
    for (const piece of pieces) {
      if (piece <= hardLength + 1e-6) { packed.push(piece); continue; }
      const full = Math.floor(piece / hardLength);
      const rest = piece - full * hardLength;
      whole += full;
      joins += rest > 0.5 ? full : full - 1;
      if (rest > 0.5) packed.push(rest);
    }
    const { stocks } = packIntoStock(packed, hardLength);
    couplings.set(od, joins);
    couplingsTotal += joins;
    const total = lines.reduce((sum, take) => sum + take.lengthMm, 0);
    rows.push(
      { category: 'Refrigerant copper', description: 'Hard copper tube, drawn', size: copperSizeLabel(od), quantity: metres(total), unit: 'm',
        basis: 'Centreline length of the lines as drawn, fittings included' },
      { category: 'Refrigerant copper', description: 'Hard copper tube, straight lengths', size: copperSizeLabel(od), quantity: whole + stocks, unit: 'no.',
        basis: `Lengths of ${metres(hardLength)} m: ${pieces.length} piece${pieces.length === 1 ? '' : 's'} cut between fittings (longest ${metres(Math.max(0, ...pieces))} m), packed longest first; a piece longer than a length joined by couplings` },
    );
  }
  const issues: DuctBomRow[] = [];
  for (const od of sizes(true)) {
    const lines = takes.filter((take) => take.soft && take.tubeOdMm === od);
    const pieces = lines.flatMap((take) => take.piecesMm);
    const tooLong = pieces.filter((piece) => piece > coilLength + 1e-6);
    const packed = pieces.flatMap((piece) => {
      if (piece <= coilLength + 1e-6) return [piece];
      const full = Math.floor(piece / coilLength);
      const rest = piece - full * coilLength;
      return [...Array.from({ length: full }, () => coilLength), ...(rest > 0.5 ? [rest] : [])];
    });
    const { stocks, offcutsMm } = packIntoStock(packed, coilLength);
    const total = lines.reduce((sum, take) => sum + take.lengthMm, 0);
    const offcuts = offcutsMm.filter((value) => value >= 500).sort((a, b) => b - a);
    rows.push(
      { category: 'Refrigerant copper', description: 'Soft copper tube, drawn', size: copperSizeLabel(od), quantity: metres(total), unit: 'm',
        basis: 'Centreline length of the soft lines as drawn, formed bends included' },
      { category: 'Refrigerant copper', description: 'Soft copper tube, coils', size: copperSizeLabel(od), quantity: stocks, unit: 'no.',
        basis: `Coils of ${metres(coilLength)} m: ${lines.length} soft line${lines.length === 1 ? '' : 's'}, each one piece without a joint (longest ${metres(Math.max(0, ...pieces))} m), packed into fewest coils${offcuts.length ? `; offcuts ${listMetres(offcuts)}` : ''}` },
    );
    if (tooLong.length) {
      issues.push({ category: 'Issues', description: 'Soft copper line longer than a coil: a brazed joint each, or a longer coil', size: copperSizeLabel(od),
        quantity: tooLong.length, unit: 'no.', basis: `Coils of ${metres(coilLength)} m; longest line ${metres(Math.max(...tooLong))} m` });
    }
  }
  // Fittings by size.
  const allSizes = [...new Set(takes.map((take) => take.tubeOdMm))].sort((a, b) => a - b);
  const count = (od: number, pick: (take: CopperLineTake) => number) => takes.filter((take) => take.tubeOdMm === od).reduce((sum, take) => sum + pick(take), 0);
  for (const od of allSizes) {
    const elbows90 = count(od, (take) => take.elbows90);
    const elbows45 = count(od, (take) => take.elbows45);
    const flares = count(od, (take) => take.flareEnds);
    const joins = couplings.get(od) ?? 0;
    if (elbows90) rows.push({ category: 'Refrigerant copper', description: 'Socket elbow 90° (brazed)', size: copperSizeLabel(od), quantity: elbows90, unit: 'no.', basis: 'Each 90° turn of hard tube' });
    if (elbows45) rows.push({ category: 'Refrigerant copper', description: 'Socket elbow 45° (brazed)', size: copperSizeLabel(od), quantity: elbows45, unit: 'no.', basis: 'Each 45° turn of hard tube' });
    if (joins) rows.push({ category: 'Refrigerant copper', description: 'Coupling (brazed)', size: copperSizeLabel(od), quantity: joins, unit: 'no.', basis: 'Where a straight is longer than a length' });
    if (flares) rows.push({ category: 'Refrigerant copper', description: 'Flare nut at an indoor unit', size: copperSizeLabel(od), quantity: flares, unit: 'no.', basis: 'Each line end at an indoor unit connection (the unit\'s own nut may be supplied)' });
    const accessories = takes.filter((take) => take.tubeOdMm === od).flatMap((take) => take.accessories);
    for (const kind of [...new Set(accessories)].sort()) {
      rows.push({ category: 'Refrigerant copper', description: ACCESSORY_NAMES[kind], size: copperSizeLabel(od), quantity: accessories.filter((item) => item === kind).length, unit: 'no.', basis: 'Inline accessory as drawn' });
    }
  }
  const elbows = takes.reduce((sum, take) => sum + take.elbows90 + take.elbows45, 0);
  const brazedAccessories = takes.reduce((sum, take) => sum + take.accessories.filter((kind) => BRAZED_ACCESSORIES.has(kind)).length, 0);
  const ends = takes.reduce((sum, take) => sum + take.brazedEnds, 0);
  const shared = takes.reduce((sum, take) => sum + take.sharedEnds, 0);
  const brazed = 2 * (elbows + couplingsTotal + brazedAccessories) + ends + Math.ceil(shared / 2);
  if (takes.length) {
    rows.push({ category: 'Refrigerant copper', description: 'Brazed joints', size: '—', quantity: brazed, unit: 'no.',
      basis: 'Two per socket elbow, coupling and brazed accessory; one per line end at a branch kit or an outdoor unit; one where two lines meet' });
  }
  // Branch kits: one box per split.
  const kits = new Map<string, { both: number; gas: number; liquid: number }>();
  for (const element of scene) {
    const kit = refrigerantKitOf(element);
    if (!kit) continue;
    // (The maker's box: the kit type the gas and the liquid kit share, e.g. dis-22-1g, else the model less its line.)
    const type = element.properties.branchKitType;
    const box = typeof type === 'string' && type.trim() ? (/^dis-/i.test(type) ? type.toUpperCase() : type) : kit.model.replace(/\s+(gas|liquid)$/i, '');
    const entry = kits.get(box) ?? { both: 0, gas: 0, liquid: 0 };
    if (kit.lines.length === 2) entry.both += 1;
    else entry[kit.lines[0]!] += 1;
    kits.set(box, entry);
  }
  for (const [model, entry] of [...kits].sort((a, b) => a[0].localeCompare(b[0]))) {
    rows.push({ category: 'Branch kits', description: `Branch kit ${model}`, size: '—', quantity: entry.both + Math.max(entry.gas, entry.liquid), unit: 'no.',
      basis: 'One box per split: its gas and liquid joints and the maker\'s reducers to the pipe sizes' });
  }
  // Insulation by tube size and wall.
  const insulation = new Map<string, { od: number; wall: number; mm: number }>();
  for (const take of takes) {
    if (!(take.insulationMm > 0)) continue;
    const key = `${take.tubeOdMm}|${take.insulationMm}`;
    const entry = insulation.get(key) ?? { od: take.tubeOdMm, wall: take.insulationMm, mm: 0 };
    entry.mm += take.lengthMm;
    insulation.set(key, entry);
  }
  for (const entry of [...insulation.values()].sort((a, b) => a.od - b.od || a.wall - b.wall)) {
    const wall = `${Math.round(entry.wall * 10) / 10} mm (${inchFractionText(entry.wall)}″)`;
    rows.push({ category: 'Insulation', description: `Closed-cell refrigerant pipe insulation, ${wall} wall`, size: copperSizeLabel(entry.od), quantity: metres(entry.mm), unit: 'm',
      basis: 'Each line\'s length, fittings included' });
  }
  return [...rows, ...issues];
}
