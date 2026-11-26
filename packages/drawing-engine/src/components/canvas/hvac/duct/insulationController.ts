/**
 * The Ducts button, the unit panel's switch and the rest, on the drawing: which ducts a click acts on, the change as one
 * undo step (the ducts, and the choice of the units whose ducts they all are), and what it did, for the toast. While an
 * Auto route proposal is open the same switch changes the proposal (insulationPreviewController.ts).
 */
import { create } from 'zustand';

import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import { ductDesignInBuilding } from '../drawingBuilding';

import { isAirSystemUnit } from './airSystemUnits';
import { airSystemTagOf } from './ductAirSystems';
import { about, formatCost } from './ductEconomics';
import { getDuctRunPlan } from './ductFabricationPlanner';
import { toElementUpdate } from './ductFollow';
import { ductBranchesOf } from './ductNetwork';
import type { DuctDesignSettings } from './ductSettings';
import { ductSystemRootOfRun } from './ductSystemSizing';
import { isDuctElement, readDuctRunSpec } from './ductTypes';
import { insulationChange, insulationOf, runInsulation, type InsulationChange, type InsulationShort, type InsulationState, type InsulationTarget } from './insulationChange';
import { readUnitInsulation } from './unitInsulation';

/** The ducts a switch acts on, in the words it is offered by. */
export interface InsulationScope {
  kind: 'ducts' | 'unit' | 'drawing';
  /** "This duct", "3 ducts", "DU-1", "Ducts" (the button's label), and "this duct", "DU-1's ducts", "all ducts" (in a sentence). */
  label: string;
  words: string;
  runIds: string[];
  /** The units whose own choice goes with it (all their ducts are in it). */
  unitIds: string[];
}

const RUNS = new WeakMap<readonly HvacElement[], HvacElement[]>();

/** The runs of a drawing that take insulation. */
export function insulationRuns(scene: readonly HvacElement[]): HvacElement[] {
  let runs = RUNS.get(scene);
  if (!runs) RUNS.set(scene, (runs = scene.filter((element) => runInsulation(element) !== null)));
  return runs;
}

/** The runs on a unit's collars and the branches off them. */
export function unitRunIds(scene: readonly HvacElement[], unitId: string): string[] {
  const seen = new Set<string>();
  const queue = insulationRuns(scene).filter((run) => {
    const start = readDuctRunSpec(run)?.start;
    return start?.kind === 'unit-port' && start.unitId === unitId;
  }).map((run) => run.id);
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const branch of ductBranchesOf(id, scene)) queue.push(branch.element.id);
  }
  return [...seen];
}

const unitOfRun = (scene: readonly HvacElement[], runId: string): string | null => {
  const root = ductSystemRootOfRun(scene, runId);
  const start = root ? readDuctRunSpec(root)?.start : undefined;
  return start?.kind === 'unit-port' ? start.unitId : null;
};

/** The ducts a switch can act on with this selection, the one a click takes first. */
export function insulationScopes(scene: readonly HvacElement[], selectedIds: readonly string[]): InsulationScope[] {
  const selected = new Set(selectedIds);
  const runs = insulationRuns(scene);
  const picked = runs.filter((run) => selected.has(run.id));
  const units = scene.filter((element) => isAirSystemUnit(element) && selected.has(element.id));
  const scopes: InsulationScope[] = [];
  if (picked.length) {
    const label = picked.length === 1 ? 'This duct' : `${picked.length} ducts`;
    scopes.push({ kind: 'ducts', label, words: picked.length === 1 ? 'this duct' : `these ${picked.length} ducts`, runIds: picked.map((run) => run.id), unitIds: [] });
  }
  const ofUnits = new Set([...units.map((unit) => unit.id), ...picked.flatMap((run) => unitOfRun(scene, run.id) ?? [])]);
  for (const unitId of ofUnits) {
    const unit = scene.find((element) => element.id === unitId);
    if (!unit) continue;
    const tag = airSystemTagOf(unit, scene);
    scopes.push({ kind: 'unit', label: tag, words: `${tag}'s ducts`, runIds: unitRunIds(scene, unitId), unitIds: [unitId] });
  }
  scopes.push({
    kind: 'drawing', label: 'Ducts', words: 'all ducts', runIds: runs.map((run) => run.id),
    unitIds: scene.filter(isAirSystemUnit).map((unit) => unit.id),
  });
  return scopes;
}

/** One duct by itself. */
export const ductScope = (runId: string): InsulationScope => ({ kind: 'ducts', label: 'This duct', words: 'this duct', runIds: [runId], unitIds: [] });

/** The ducts of a set with no room for what they were to carry. */
export function shortRuns(scene: readonly HvacElement[], runIds: readonly string[]): InsulationShort[] {
  const ids = new Set(runIds);
  return insulationRuns(scene).flatMap((run) => {
    if (!ids.has(run.id) || !runInsulation(run)?.short) return [];
    const spec = readDuctRunSpec(run)!;
    return [{ runId: run.id, wantedMm: spec.insulationWantedMm!, thicknessMm: spec.construction === 'gi-nbr' ? spec.insulationThicknessMm : 0 }];
  });
}

/** What a scope's ducts are (with no ducts yet: what its units' new ducts would be, else the project's). */
export function scopeState(scene: readonly HvacElement[], scope: InsulationScope, settings: DuctDesignSettings): InsulationState {
  const ids = new Set(scope.runIds);
  const own = insulationOf(insulationRuns(scene).filter((run) => ids.has(run.id)));
  if (own) return own;
  const project: InsulationTarget = settings.defaultConstruction === 'gi-nbr' ? 'nbr' : 'bare';
  const choices = new Set(scope.unitIds.map((id) => readUnitInsulation(scene.find((element) => element.id === id)) ?? project));
  return { state: choices.size > 1 ? 'mixed' : [...choices][0] ?? project, insulated: 0, bare: 0, short: 0 };
}

/** What a click makes them: the other; of some of each, what most of them are not. */
export function nextInsulation(now: Pick<InsulationState, 'state' | 'insulated' | 'bare'>): InsulationTarget {
  if (now.state === 'nbr') return 'bare';
  if (now.state === 'bare') return 'nbr';
  return now.insulated >= now.bare ? 'bare' : 'nbr';
}

/** What the last switch did, for its toast; kept until it is put away or the drawing is undone past it. */
export interface InsulationNotice {
  at: number;
  action: string;
  title: string;
  detail: string;
  /** The ducts that have not the thickness asked for, in a sentence, and their ids. */
  short: { text: string; runIds: string[] } | null;
}

export const useInsulationNoticeStore = create<{ notice: InsulationNotice | null; setNotice: (notice: InsulationNotice | null) => void }>((set) => ({
  notice: null,
  setNotice: (notice) => set({ notice }),
}));

const ducts = (count: number) => `${count} duct${count === 1 ? '' : 's'}`;

/** The ducts with no room for what was asked, in a sentence; null: none. */
export function shortText(short: InsulationChange['short']): string | null {
  if (!short.length) return null;
  const bare = short.filter((entry) => entry.thicknessMm === 0).length;
  const thinner = short.length - bare;
  const wanted = [...new Set(short.map((entry) => entry.wantedMm))].sort((a, b) => a - b).join(' / ');
  const sizes = [...new Set(short.filter((entry) => entry.thicknessMm > 0).map((entry) => entry.thicknessMm))].sort((a, b) => a - b).join(' / ');
  const parts = [thinner ? `${thinner} ${thinner === 1 ? 'takes' : 'take'} ${sizes} mm` : null, bare ? `${bare} ${bare === 1 ? 'stays' : 'stay'} bare` : null].filter(Boolean);
  return `${ducts(short.length)} ${short.length === 1 ? 'has' : 'have'} no room for ${wanted} mm: ${parts.join(', ')}.`;
}

export interface SwitchInsulationOptions {
  /** One thickness for them all (mm); absent: their service's. */
  thicknessMm?: number | null;
}

/** The change a switch would make (nothing is changed): the menu's figures. */
export function plannedInsulation(scope: InsulationScope, to: InsulationTarget, options: SwitchInsulationOptions = {}): InsulationChange {
  const state = useSmartDrawingStore.getState();
  return insulationChange(state.hvacElements, scope.runIds, to, { settings: ductDesignInBuilding(state.ductSettings).settings, thicknessMm: options.thicknessMm ?? null });
}

/** Insulates, or makes bare, the ducts of `scope` on the drawing: one undo step. */
export function switchInsulation(scope: InsulationScope, to: InsulationTarget, options: SwitchInsulationOptions = {}): InsulationChange {
  const state = useSmartDrawingStore.getState();
  const scene = state.hvacElements;
  const change = plannedInsulation(scope, to, options);
  const units = scope.unitIds.flatMap((id) => {
    const unit = scene.find((element) => element.id === id);
    return unit && readUnitInsulation(unit) !== to ? [unit] : [];
  });
  const action = to === 'bare' ? 'Remove duct insulation' : 'Insulate ducts';
  const says = (message: string) => state.setProcessingStatus(message, false);
  if (!change.runs.length && !units.length) {
    says(change.locked ? `${ducts(change.locked)} locked: left as ${change.locked === 1 ? 'it is' : 'they are'}.`
      : `${scope.words[0]!.toUpperCase()}${scope.words.slice(1)}: already ${to === 'bare' ? 'bare' : 'insulated'}.`);
    return change;
  }
  state.commitHvacElementCommand(action, {
    updates: [
      ...change.runs.map(toElementUpdate),
      ...units.map((unit) => ({ id: unit.id, updates: { properties: { ...unit.properties, ductInsulation: to } } })),
    ],
  });
  const { title, detail } = noticeWords(change, state.ductSettings, units.length, scene);
  const text = shortText(change.short);
  useInsulationNoticeStore.getState().setNotice({
    at: Date.now(), action, title, detail, short: text ? { text, runIds: change.short.map((entry) => entry.runId) } : null,
  });
  return change;
}

/** "Insulation removed from 24 ducts", and "246 m² of rubber, about USD 4,430 less". */
function noticeWords(change: InsulationChange, settings: DuctDesignSettings, units: number, before: readonly HvacElement[]): { title: string; detail: string } {
  const locked = change.locked ? `${ducts(change.locked)} locked, left as ${change.locked === 1 ? 'it is' : 'they are'}` : null;
  if (!change.runs.length) {
    return { title: change.to === 'bare' ? 'New ducts will be bare' : 'New ducts will be insulated', detail: [`${units} unit${units === 1 ? '' : 's'}`, locked].filter(Boolean).join(' · ') };
  }
  // (Ducts insulated already and given another thickness: said as such.)
  const were = new Map(before.map((element) => [element.id, element]));
  const thicker = change.to === 'nbr' && change.runs.every((run) => runInsulation(were.get(run.id) ?? run)?.state === 'nbr');
  const sizes = [...new Set(change.runs.map((run) => readDuctRunSpec(run)!.insulationThicknessMm))].sort((a, b) => a - b);
  const title = change.to === 'bare' ? `Insulation removed from ${ducts(change.runs.length)}`
    : thicker ? `${ducts(change.runs.length)} now ${sizes.join(' / ')} mm` : `${ducts(change.insulated)} insulated`;
  return { title, detail: [insulationFigures(change, settings), locked].filter(Boolean).join(' · ') };
}

/** "246 m² of rubber, about USD 4,430 less" (the display's units are put in by the reader). */
export function insulationFigures(change: Pick<InsulationChange, 'areaM2' | 'cost'>, settings: Pick<DuctDesignSettings, 'econCurrency'>): string {
  const area = Math.abs(change.areaM2);
  if (area < 0.05) return '';
  const cost = about(Math.abs(change.cost));
  const money = cost > 0 ? `, about ${formatCost(cost, settings.econCurrency)} ${change.areaM2 < 0 ? 'less' : 'more'}` : '';
  return `${area < 10 ? area.toFixed(1) : Math.round(area).toLocaleString('en-GB')} m² of rubber${money}`;
}

/** The rubber the ducts of a scope carry now (m², waste included) and its cost. */
export function insulationCarried(scope: InsulationScope): { areaM2: number; cost: number } {
  const state = useSmartDrawingStore.getState();
  const { settings } = ductDesignInBuilding(state.ductSettings);
  const ids = new Set(scope.runIds);
  const areaM2 = state.hvacElements.reduce((sum, element) => (ids.has(element.id) && isDuctElement(element)
    ? sum + (getDuctRunPlan(element, state.hvacElements, settings)?.insulation?.areaWithWasteM2 ?? 0) : sum), 0);
  return { areaM2, cost: areaM2 * settings.econInsulationPerM2 };
}

/** Selects ducts on the drawing (the toast's "Show"). */
export function showDucts(runIds: readonly string[]): void {
  useSmartDrawingStore.getState().setSelectedIds([...runIds]);
}
