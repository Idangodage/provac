/**
 * Bill of materials for condensate drainage, read from the persisted pipes
 * (so it reflects field edits, not only what the generator produced).
 */
import type { HvacElement } from '../../../../types';
import { drainFittingsAsBuilt } from '../buildingSection';
import type { DuctBomRow } from '../duct/ductBom';
import { getActiveDuctBuilding, type DuctWall } from '../duct/ductBuilding';
import { inchFractionText, toDisplay, toDisplayText, unitLabel, type HvacUnitSystem } from '../units/hvacUnits';

import { getCondensatePipeSystem } from './condensatePipeCatalog';
import type { CondensateDesignSettings } from './condensateSettings';
import { drainCutPiecesByPipe, stockLengthsFor } from './condensateStandardFittings';
import { layoutCondensateSupportsForScene } from './condensateSupports';
import { isCondensateGully, isCondensatePipe, readCondensateGullySpec, readCondensatePipeSpec, type CondensateFittingKind } from './condensateTypes';

export interface CondensateBomRow {
  category: 'Pipe' | 'Fitting' | 'Insulation' | 'Support' | 'Termination';
  description: string;
  size: string;
  quantity: number;
  unit: 'm' | 'no.' | 'lengths';
}

const FITTING_LABELS: Record<CondensateFittingKind, string> = {
  wye: '45° wye (branch from top)',
  tee: 'Tee (branch from the top)',
  socket: 'Socket (coupler)',
  'elbow-90': '90° bend (long radius)',
  'elbow-45': '45° bend',
  cleanout: 'Rodding eye / cleanout',
  'air-vent': 'Air vent (anti air-lock)',
  'p-trap': 'P-trap',
  tundish: 'Tundish (air break)',
  hepvo: 'Waterless trap valve (HepVO type)',
  'stack-wye': 'Stack branch boss',
  'wall-sleeve': 'Wall sleeve + fire/weather seal',
  'terminal-outlet': 'External outlet bend',
  reducer: 'Reducer',
};

/** What a catalogue part is called on the bill (pvcFittingCatalog.ts kinds). */
const CATALOGUE_LABELS: Record<string, string> = {
  tee: 'Equal tee (branch from the top)',
  'reducing-tee': 'Reducing tee (branch from the top)',
  'bend-90-short': '90° bend, short',
  'bend-90-long': '90° bend, long radius',
  'bend-45': '45° bend',
  'bend-45-long': '45° bend, long radius',
  socket: 'Socket (coupler)',
  reducer: 'Reducer',
  cap: 'Cap (rodding eye)',
};

const WASTE_FACTOR = 1.1;

function length3(nodes: Array<{ x: number; y: number; z: number }>): number {
  let total = 0;
  for (let index = 1; index < nodes.length; index += 1) {
    const a = nodes[index - 1]!;
    const b = nodes[index]!;
    total += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }
  return total;
}

export function buildCondensateBom(
  elements: readonly HvacElement[],
  settings: CondensateDesignSettings,
  walls: readonly DuctWall[] = getActiveDuctBuilding().walls,
): CondensateBomRow[] {
  const pipes = elements.filter(isCondensatePipe);
  const pipeRows = new Map<string, { system: string; size: string; lengthMm: number; insulationMm: number; insulationThickness: number; cuts: number[] }>();
  const fittingRows = new Map<string, number>();
  const partRows = new Map<string, { label: string; size: string; count: number }>();
  const hoseRows = new Map<string, number>();
  // Standard fittings: each drain's cut pieces, its ends in the tee or reducer at its junctions.
  const cuts = drainCutPiecesByPipe(pipes.map((pipe) => ({ id: pipe.id, spec: readCondensatePipeSpec(pipe) })));
  for (const pipe of pipes) {
    const spec = readCondensatePipeSpec(pipe);
    if (spec.drainHoseLengthMm > 0) hoseRows.set(spec.nominalSize, (hoseRows.get(spec.nominalSize) ?? 0) + 1);
    const system = getCondensatePipeSystem(spec.pipeSystem);
    const key = `${system.id}|${spec.nominalSize}`;
    const row = pipeRows.get(key) ?? { system: system.label, size: spec.nominalSize, lengthMm: 0, insulationMm: 0, insulationThickness: spec.insulationThicknessMm, cuts: [] };
    const length = length3(spec.routeNodes3d);
    row.lengthMm += length;
    if (spec.insulationThicknessMm > 0) row.insulationMm += length;
    row.cuts.push(...(cuts.get(pipe.id) ?? []).map((piece) => Math.max(0, piece.cutMm)));
    pipeRows.set(key, row);
    for (const fitting of drainFittingsAsBuilt(spec.fittings, walls)) {
      if (fitting.part) {
        // (What is bought: a fitting made of parts counts each part.)
        for (const item of fitting.part.bought ?? [{ catalogueKind: fitting.part.catalogueKind, size: fitting.part.size, branchSize: fitting.part.branchSize, model: fitting.part.model }]) {
          const label = `${CATALOGUE_LABELS[item.catalogueKind] ?? item.catalogueKind}${item.model ? ` (${fitting.part.maker} ${item.model})` : ''}`;
          const size = item.branchSize ? `${item.size} x ${item.branchSize}` : item.size;
          const partKey = `${label}|${size}`;
          const entry = partRows.get(partKey) ?? { label, size, count: 0 };
          entry.count += 1;
          partRows.set(partKey, entry);
        }
        continue;
      }
      const fittingKey = `${fitting.kind}|${fitting.nominalSize}`;
      fittingRows.set(fittingKey, (fittingRows.get(fittingKey) ?? 0) + 1);
    }
  }
  const rows: CondensateBomRow[] = [];
  for (const row of [...pipeRows.values()].sort((a, b) => a.system.localeCompare(b.system) || a.size.localeCompare(b.size, undefined, { numeric: true }))) {
    const metres = row.lengthMm / 1000;
    rows.push({ category: 'Pipe', description: `${row.system} pipe (installed length)`, size: row.size, quantity: Math.round(metres * 100) / 100, unit: 'm' });
    const stockMetres = settings.pipeStockLengthMm / 1000;
    if (row.cuts.length) {
      // Standard fittings: the cut pieces, packed into the stock lengths they are cut from.
      rows.push({ category: 'Pipe', description: `${row.system} stock lengths (${stockMetres} m, cut pieces packed)`, size: row.size, quantity: stockLengthsFor(row.cuts, settings.pipeStockLengthMm), unit: 'lengths' });
      const cuts = row.cuts.filter((cut) => cut > 0);
      if (cuts.length) rows.push({ category: 'Pipe', description: `${row.system} cut pieces (${Math.round(Math.min(...cuts))} to ${Math.round(Math.max(...cuts))} mm)`, size: row.size, quantity: cuts.length, unit: 'no.' });
    } else {
      rows.push({ category: 'Pipe', description: `${row.system} stock lengths (${stockMetres} m, +10 % waste)`, size: row.size, quantity: Math.ceil((metres * WASTE_FACTOR) / stockMetres), unit: 'lengths' });
    }
    if (row.insulationMm > 0) {
      rows.push({ category: 'Insulation', description: `${row.insulationThickness} mm closed-cell insulation`, size: row.size, quantity: Math.round((row.insulationMm / 1000) * 100) / 100, unit: 'm' });
    }
  }
  for (const [key, count] of [...fittingRows].sort(([a], [b]) => a.localeCompare(b))) {
    const [kind, size] = key.split('|') as [CondensateFittingKind, string];
    rows.push({ category: 'Fitting', description: FITTING_LABELS[kind] ?? kind, size, quantity: count, unit: 'no.' });
  }
  for (const entry of [...partRows.values()].sort((a, b) => a.label.localeCompare(b.label) || a.size.localeCompare(b.size, undefined, { numeric: true }))) {
    rows.push({ category: 'Fitting', description: entry.label, size: entry.size, quantity: entry.count, unit: 'no.' });
  }
  for (const [size, count] of [...hoseRows].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))) {
    rows.push({ category: 'Fitting', description: 'Flexible drain hose + 2 clamps (unit connection)', size, quantity: count, unit: 'no.' });
  }
  const supports = layoutCondensateSupportsForScene(pipes, settings);
  const supportRows = new Map<string, number>();
  let rodLengthMm = 0;
  for (const support of supports) {
    const key = `${support.orientation}|${support.nominalSize}`;
    supportRows.set(key, (supportRows.get(key) ?? 0) + 1);
    rodLengthMm += support.rodLengthMm;
  }
  for (const [key, count] of [...supportRows].sort(([a], [b]) => a.localeCompare(b))) {
    const [orientation, size] = key.split('|') as [string, string];
    rows.push({
      category: 'Support',
      description: orientation === 'vertical' ? 'Wall bracket / clip (vertical run)' : 'Hanger rod + clip with insulation saddle',
      size,
      quantity: count,
      unit: 'no.',
    });
  }
  if (rodLengthMm > 0) {
    rows.push({ category: 'Support', description: 'Threaded rod M8 from the slab (cut lengths, +10 % waste)', size: 'M8', quantity: Math.round((rodLengthMm * WASTE_FACTOR) / 10) / 100, unit: 'm' });
  }
  const gullies = elements.filter(isCondensateGully);
  const terminations = new Map<string, number>();
  for (const gully of gullies) {
    const spec = readCondensateGullySpec(gully);
    const label = spec.terminationKind === 'floor-gully' ? 'Floor gully' : spec.terminationKind === 'stack-connection' ? 'Stack branch connection'
      : spec.terminationKind === 'roof-drain' ? 'Roof drain with dome strainer' : 'External wall discharge';
    terminations.set(label, (terminations.get(label) ?? 0) + 1);
  }
  for (const [label, count] of terminations) rows.push({ category: 'Termination', description: label, size: '-', quantity: count, unit: 'no.' });
  return rows;
}

/**
 * A row as the display system reads it: in IP lengths in ft, an insulation by
 * its inch thickness ("3/8 in closed-cell insulation"), the description's
 * other figures annotated.
 */
export function condensateBomRowIn(row: CondensateBomRow, system: HvacUnitSystem): Omit<CondensateBomRow, 'unit'> & { unit: string } {
  if (system === 'si') return row;
  const insulation = /^(\d+(?:\.\d+)?) mm (closed-cell insulation)$/.exec(row.description);
  const description = insulation ? `${inchFractionText(Number(insulation[1]))} in ${insulation[2]}` : toDisplayText(row.description, system);
  return row.unit === 'm'
    ? { ...row, description, quantity: Math.round(toDisplay('length', row.quantity, system) * 100) / 100, unit: unitLabel('length', system) }
    : { ...row, description };
}

/** The drains' rows as the project's bill of materials lists them (Systems, ducts' panel), under Drainage. */
export function condensateBomAsProjectRows(rows: readonly CondensateBomRow[]): DuctBomRow[] {
  const basis: Record<CondensateBomRow['category'], string> = {
    Pipe: 'Drain pipe as drawn', Fitting: 'Drain fittings as drawn', Insulation: 'Drain insulation as drawn',
    Support: 'Drain supports as drawn', Termination: 'Drain termination as drawn',
  };
  return rows.map((row) => ({ category: 'Drainage', description: row.description, size: row.size, quantity: row.quantity,
    unit: row.unit === 'm' ? 'm' : 'no.', basis: basis[row.category] }));
}

export function condensateBomToCsv(rows: readonly CondensateBomRow[], system: HvacUnitSystem = 'si'): string {
  const escape = (value: string | number) => {
    const text = String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [
    ['Category', 'Description', 'Size', 'Quantity', 'Unit'].join(','),
    ...rows.map((source) => condensateBomRowIn(source, system)).map((row) => [row.category, row.description, row.size, row.quantity, row.unit].map(escape).join(',')),
  ].join('\n');
}
