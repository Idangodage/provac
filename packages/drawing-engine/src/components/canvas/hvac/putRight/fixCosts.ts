/**
 * What a fix costs to build, as the review's card says it: a slab or roof raised, or a ceiling hung again lower, by the
 * project's rates (Duct Systems, Economics; placeholders until the contractor's are entered), and the ducts its test
 * laid at their own first cost. A raised slab or roof is priced by the floor under it and how far it goes up; what that
 * does to the structure is not priced, nor is anything else a fix adds (a pump, an outdoor unit and diffusers have no
 * rate). A change keeps its quantities; the rates are read when it is shown, so the card follows them as they are
 * edited. Reads the drawing; changes nothing.
 */
import { resolveBuilding } from '../../../../building/buildingModel';
import { polygonsArea } from '../../../../building/polygon2d';
import { formatCost } from '../duct/ductEconomics';
import { DEFAULT_DUCT_SETTINGS, type DuctDesignSettings } from '../duct/ductSettings';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import type { CeilingOptionsState, RaiseOption } from './ceilingOptions';

/** What one change builds. */
export interface BuildingWork {
  what: RaiseOption['name'] | 'ceiling';
  /** The plan area it is priced by (m²): the floor under a slab or roof, or the ceiling's own. */
  areaM2: number;
  /** How far a slab or roof goes up (mm; null: a ceiling, priced by its area alone). */
  riseMm: number | null;
  /** The level it ends at: the slab's top, the roof's wall plate, the ceiling's face (mm). */
  toMm: number;
}

type BuildingState = Pick<CeilingOptionsState, 'buildingParts' | 'walls' | 'rooms'>;
/** The rates a cost is read by (a drawing saved before some were there has none of those: the app's own). */
export type CostRates = Partial<DuctDesignSettings>;

/** A slab or roof raised until its top (or wall plate) is at `topMm`, in the drawing as it is before (null: no such part). */
export function raiseWork(state: BuildingState, raise: { partId: string; what: RaiseOption['name']; topMm: number }): BuildingWork | null {
  const resolved = resolveBuilding(state.buildingParts, state.walls, state.rooms);
  const slab = resolved.slabs.find(({ part }) => part.id === raise.partId);
  const roof = resolved.roofs.find(({ part }) => part.id === raise.partId);
  // (To the walls: no room is under a slab's projection or a roof's overhang.)
  const outline = slab ? slab.outline : roof ? roof.geometry.outlines.map((ring) => [ring]) : null;
  if (!outline) return null;
  return {
    what: raise.what, areaM2: polygonsArea(outline) / 1e6, toMm: raise.topMm,
    riseMm: raise.topMm - (slab ? slab.part.topMm : roof!.part.wallPlateMm),
  };
}

/** A ceiling hung again at `toMm` (null: no such ceiling). */
export function lowerWork(state: BuildingState, lower: { partId: string; toMm: number }): BuildingWork | null {
  const ceiling = resolveBuilding(state.buildingParts, state.walls, state.rooms).ceilings.find(({ part }) => part.id === lower.partId);
  return ceiling ? { what: 'ceiling', areaM2: ceiling.areaM2, riseMm: null, toMm: lower.toMm } : null;
}

/** What a piece of work costs by the rates, the rate it is priced by, and whether that is still the one the app came with. */
export function workCost(work: BuildingWork, rates: CostRates): { cost: number; rate: number; placeholder: boolean } {
  const key = work.riseMm === null ? 'econCeilingPerM2' : 'econSlabRaisePerM2';
  const set = rates[key];
  const rate = typeof set === 'number' && Number.isFinite(set) ? set : DEFAULT_DUCT_SETTINGS[key];
  return { rate, placeholder: rate === DEFAULT_DUCT_SETTINGS[key], cost: rate * work.areaM2 * (work.riseMm === null ? 1 : work.riseMm / 100) };
}

/** A tested fix's cost: what it builds, and the ducts its test laid. */
export interface FixCost {
  works: Array<BuildingWork & { cost: number; rate: number }>;
  ducts: number;
  total: number;
  currency: string;
  /** Some rate in it is still one the app came with. */
  placeholder: boolean;
}

/** The rates a duct's first cost is made of. */
const DUCT_RATES = ['econSheetPerKg', 'econFabricationRectPerM2', 'econFabricationSpiralPerM2', 'econInstallPerM2', 'econInsulationPerM2', 'econFlexPerM', 'econDamperEach',
  'econPenetrationEach', 'econFireDamperEach', 'econAccessDoorEach', 'econAttenuatorEach', 'econFilterEach', 'econHangerEach', 'econJointPerM'] as const satisfies ReadonlyArray<keyof DuctDesignSettings>;

/** A fix as its cost is read: its changes, and the run its test ended with. */
export interface PricedFix {
  kept: ReadonlyArray<{ work?: BuildingWork }>;
  best: Pick<UnifiedAutoRouteResult, 'ducts'>;
}

const worksOf = (fix: PricedFix) => fix.kept.flatMap((change) => (change.work ? [change.work] : []));
const ductsOf = (fix: PricedFix) => (fix.best.ducts?.units ?? []).reduce((sum, unit) => sum + (unit.status === 'designed' ? unit.firstCost ?? 0 : 0), 0);

/** What a tested fix comes to: what it builds and the ducts it lays. */
export function fixTotal(fix: PricedFix, rates: CostRates): number {
  return worksOf(fix).reduce((sum, work) => sum + workCost(work, rates).cost, 0) + ductsOf(fix);
}

/** A tested fix's cost, where it builds something (null: nothing to build, so nothing to say beside the ducts' own cost). */
export function fixCost(fix: PricedFix, rates: CostRates): FixCost | null {
  const priced = worksOf(fix).map((work) => ({ work, ...workCost(work, rates) }));
  if (!priced.length) return null;
  const ducts = ductsOf(fix);
  return {
    works: priced.map(({ work, cost, rate }) => ({ ...work, cost, rate })), ducts, total: fixTotal(fix, rates),
    currency: rates.econCurrency ?? DEFAULT_DUCT_SETTINGS.econCurrency,
    placeholder: priced.some((entry) => entry.placeholder)
      || (ducts > 0 && DUCT_RATES.some((key) => rates[key] === undefined || rates[key] === DEFAULT_DUCT_SETTINGS[key])),
  };
}

/** A cost to three figures: "about" is never to the last unit. */
export function about(value: number): number {
  if (!(value > 0)) return 0;
  const step = 10 ** Math.max(0, Math.floor(Math.log10(value)) - 2);
  return Math.round(value / step) * step;
}

const aboutText = (value: number) => about(value).toLocaleString('en-US');

/** "About USD 57,400 in all: roof slab 47,200 (structure not priced), ducts 10,200". */
export function fixCostText(cost: FixCost): string {
  const byWhat = new Map<BuildingWork['what'], number>();
  for (const work of cost.works) byWhat.set(work.what, (byWhat.get(work.what) ?? 0) + work.cost);
  const unpriced = (what: BuildingWork['what']) => (what === 'ceiling' ? '' : ' (structure not priced)');
  const total = formatCost(about(cost.total), cost.currency);
  const built = [...byWhat];
  if (built.length === 1 && cost.ducts <= 0) return `About ${total}: ${built[0]![0]}${unpriced(built[0]![0])}`;
  const parts = built.map(([what, value]) => `${what} ${aboutText(value)}${unpriced(what)}`);
  if (cost.ducts > 0) parts.push(`ducts ${aboutText(cost.ducts)}`);
  return `About ${total} in all: ${parts.join(', ')}`;
}

/** How it is priced, in words: "The roof slab: 1,295 m² under it × 460 mm up at USD 8 per m² and 100 mm...". */
export function fixCostDetail(cost: FixCost): string {
  const works = cost.works.map((work) => {
    const area = `${Math.round(work.areaM2).toLocaleString('en-GB')} m²`;
    const rate = `${cost.currency} ${Number(work.rate.toFixed(2))} per m²`;
    return work.riseMm === null ? `The ${work.what}: ${area} hung again at ${rate}.`
      : `The ${work.what}: ${area} under it × ${Math.round(work.riseMm).toLocaleString('en-GB')} mm up at ${rate} and 100 mm (what it does to the structure is not priced).`;
  });
  return [...works, ...(cost.ducts > 0 ? ['The ducts: their installed cost as the test laid them.'] : []), 'Rates: Duct Systems, Economics.'].join(' ');
}
