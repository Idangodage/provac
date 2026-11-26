/**
 * Ducts insulated with nitrile rubber (NBR), or made bare again: run by run what changes, and what it comes to.
 *
 *  - Bare needs no room: the rubber comes off.
 *  - Insulated: each run takes the thickness asked for (else its service's). Where that would touch what the duct clears
 *    as it is (another service, a terminal, an appliance), or leave a rule broken that is not broken now (a hanger with
 *    nowhere to go...), it takes the next stock sheet down that still keeps it dry, and where none does it stays bare.
 *    Nothing is routed again; `short` says which runs, and the run itself remembers what it was to carry (its check,
 *    DU_INSULATION_ROOM).
 *  - Of two ducts that meet, the one that loses least by it gives way: the return (its air is the warmer), then the
 *    smaller.
 *  - Left as they are: a locked run, a pre-insulated one, an old stub.
 *
 * Plans read the building that is active (getActiveDuctBuilding), as every plan does. The drawing is not changed.
 */
import type { HvacElement } from '../../../../types';
import { listNetworkPipeLanes } from '../networkPipeClearance';

import { getDuctRunPlan } from './ductFabricationPlanner';
import { ductRunElementWithSpec } from './ductFollow';
import { ductInsulationThicknessMm, insulatedSpec } from './ductInsulation';
import type { DuctDesignSettings } from './ductSettings';
import { getDuctSupportPlan } from './ductSupports';
import { isDuctElement, isRoundLeg, readDuctRunSpec, type DuctRunSpec } from './ductTypes';
import { findDuctClashes } from './ductVolumes';
import { dryStockMm, insulationThicknessFor, NBR_STOCK_MM } from './insulationDesign';

export type InsulationTarget = 'nbr' | 'bare';

/** A run that has not the thickness asked for: no room for it. */
export interface InsulationShort {
  runId: string;
  wantedMm: number;
  /** What it carries in its place (0: left bare). */
  thicknessMm: number;
}

export interface InsulationChange {
  to: InsulationTarget;
  /** The runs it changes, as they will be. */
  runs: HvacElement[];
  /** Of those, the ones that end up insulated. */
  insulated: number;
  short: InsulationShort[];
  /** Runs of the ones asked for that are left as they are because they are locked. */
  locked: number;
  /** The rubber put on (or, below zero, taken off), waste included (m²), and what it costs at the project's rate. */
  areaM2: number;
  cost: number;
}

export interface InsulationOptions {
  /** The project's duct settings (under the drawing's building, as the plans read them). */
  settings: DuctDesignSettings;
  /** One thickness for every run (mm); absent: its service's. */
  thicknessMm?: number | null;
}

interface RunInsulation {
  state: InsulationTarget;
  /** It was to carry more than there is room for (insulationWantedMm). */
  short: boolean;
}

const STATES = new WeakMap<HvacElement, RunInsulation | null>();

/** What a run is now; null: it takes no insulation of ours (pre-insulated, an old stub, not a duct). */
export function runInsulation(element: HvacElement): RunInsulation | null {
  let state = STATES.get(element);
  if (state === undefined) {
    const spec = isDuctElement(element) ? readDuctRunSpec(element) : null;
    state = !spec || spec.legacy || spec.construction === 'pid' ? null
      : { state: spec.construction === 'gi-nbr' ? 'nbr' : 'bare', short: spec.insulationWantedMm !== undefined };
    STATES.set(element, state);
  }
  return state;
}

/** The ducts of a set together. */
export interface InsulationState {
  /** Insulated (a duct left bare for want of room among them is no choice to be bare), bare, or some of each. */
  state: InsulationTarget | 'mixed';
  insulated: number;
  bare: number;
  /** Of them all, those without room for what they were to carry. */
  short: number;
}

/** The ducts of a set together; null: none that takes insulation. */
export function insulationOf(runs: readonly HvacElement[]): InsulationState | null {
  const out: InsulationState = { state: 'bare', insulated: 0, bare: 0, short: 0 };
  let choseBare = 0;
  for (const run of runs) {
    const own = runInsulation(run);
    if (!own) continue;
    if (own.short) out.short += 1;
    if (own.state === 'nbr') out.insulated += 1;
    else {
      out.bare += 1;
      if (!own.short) choseBare += 1;
    }
  }
  if (!out.insulated && !out.bare) return null;
  return { ...out, state: !out.insulated ? 'bare' : choseBare ? 'mixed' : 'nbr' };
}

interface Candidate {
  element: HvacElement;
  spec: DuctRunSpec;
  /** What it carries now. */
  nowMm: number;
  wantedMm: number;
  /** What it gets: less than it wants where there is no room. */
  mm: number;
  /** The run with it, as tried. */
  tried: HvacElement;
}

/** The rubber a run would take, for which of two gives way (mm²: girth by length). */
function surfaceOf(spec: DuctRunSpec): number {
  return spec.legs.reduce((sum, leg, index) => {
    const a = spec.path[index]!;
    const b = spec.path[index + 1]!;
    const girth = isRoundLeg(leg) ? Math.PI * leg.diameterMm! : 2 * (leg.widthMm + leg.heightMm);
    return sum + girth * Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }, 0);
}

/** The faults the watched runs have in `scene`, each with the watched runs it is between. */
function faultsIn(scene: readonly HvacElement[], watched: ReadonlySet<string>, settings: DuctDesignSettings): Map<string, string[]> {
  const faults = new Map<string, string[]>();
  for (const clash of findDuctClashes(scene, settings, listNetworkPipeLanes([...scene]))) {
    const ids = [...new Set([clash.ductId, clash.otherId])].filter((id) => watched.has(id));
    if (ids.length) faults.set(`${clash.kind}|${[clash.ductId, clash.otherId].sort().join('|')}`, ids);
  }
  for (const element of scene) {
    if (!watched.has(element.id)) continue;
    const plan = getDuctRunPlan(element, scene, settings);
    if (!plan) continue;
    const counts = new Map<string, number>();
    for (const issue of [...plan.issues, ...getDuctSupportPlan(plan, scene, settings).issues]) {
      if (issue.severity === 'info' || issue.code === 'DU_INSULATION_ROOM') continue;
      const count = (counts.get(issue.code) ?? 0) + 1;
      counts.set(issue.code, count);
      faults.set(`${issue.code}|${element.id}|${count}`, [element.id]);
    }
  }
  return faults;
}

/** The least a run may be thinned to: what it has now (there is room for that), else bare. */
const floorMm = (run: Candidate) => (run.nowMm > 0 && run.nowMm < run.wantedMm ? run.nowMm : 0);

/** The next sheet down that still keeps it dry; else what it may be thinned to at the least. */
function thinner(run: Candidate, settings: DuctDesignSettings): number {
  const dry = dryStockMm(run.spec.service, settings);
  const floor = floorMm(run);
  const stock = dry === null ? [] : NBR_STOCK_MM.filter((mm) => mm < run.mm && mm >= dry && mm > floor);
  return stock.length ? Math.max(...stock) : floor;
}

/** Times the runs are looked at again after some were thinned (each time at least one is: far above what it takes). */
const MAX_ROUNDS = 60;

/** Thins the runs that have no room, until nothing is in the way that is not in the way now. */
function fit(scene: readonly HvacElement[], runs: readonly Candidate[], settings: DuctDesignSettings): void {
  const byId = new Map(runs.map((run) => [run.element.id, run]));
  const watched = new Set(byId.keys());
  const before = faultsIn(scene, watched, settings);
  const surface = new Map<string, number>();
  const surfaceOfRun = (run: Candidate) => {
    let value = surface.get(run.element.id);
    if (value === undefined) surface.set(run.element.id, (value = surfaceOf(run.spec)));
    return value;
  };
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const after = faultsIn(scene.map((element) => byId.get(element.id)?.tried ?? element), watched, settings);
    const give = new Set<Candidate>();
    for (const [key, ids] of after) {
      if (before.has(key)) continue;
      const loses = ids.map((id) => byId.get(id)!).filter((run) => run.mm > floorMm(run))
        .sort((a, b) => Number(b.spec.service === 'return') - Number(a.spec.service === 'return') || surfaceOfRun(a) - surfaceOfRun(b) || a.element.id.localeCompare(b.element.id))[0];
      if (loses) give.add(loses);
    }
    if (!give.size) return;
    for (const run of give) {
      run.mm = thinner(run, settings);
      run.tried = ductRunElementWithSpec(run.element, insulatedSpec(run.spec, run.mm));
    }
  }
}

/** `runIds` of `scene` insulated, or made bare (see the module comment). */
export function insulationChange(scene: readonly HvacElement[], runIds: readonly string[], to: InsulationTarget, options: InsulationOptions): InsulationChange {
  const { settings, thicknessMm = null } = options;
  const asked = new Set(runIds);
  const taking = scene.filter((element) => asked.has(element.id) && runInsulation(element) !== null);
  const runs = taking.flatMap((element): Candidate[] => {
    const spec = readDuctRunSpec(element)!;
    if (spec.locked) return [];
    const nowMm = ductInsulationThicknessMm(spec, settings);
    const wantedMm = to === 'bare' ? 0 : thicknessMm ?? insulationThicknessFor(spec.service, settings);
    return [{ element, spec, nowMm, wantedMm, mm: wantedMm, tried: wantedMm === nowMm ? element : ductRunElementWithSpec(element, insulatedSpec(spec, wantedMm)) }];
  });
  if (to === 'nbr') fit(scene, runs, settings);

  const changed: HvacElement[] = [];
  const short: InsulationShort[] = [];
  let insulated = 0;
  for (const run of runs) {
    if (run.mm < run.wantedMm) short.push({ runId: run.element.id, wantedMm: run.wantedMm, thicknessMm: run.mm });
    const next = insulatedSpec(run.spec, run.mm, run.wantedMm);
    const same = next.construction === run.spec.construction && next.insulationThicknessMm === run.spec.insulationThicknessMm
      && next.insulationWantedMm === run.spec.insulationWantedMm;
    if (same) continue;
    changed.push(ductRunElementWithSpec(run.element, next));
    if (run.mm > 0) insulated += 1;
  }
  const after = new Map(changed.map((element) => [element.id, element]));
  const areaIn = (drawing: readonly HvacElement[]) => drawing.reduce((sum, element) => (after.has(element.id)
    ? sum + (getDuctRunPlan(element, drawing, settings)?.insulation?.areaWithWasteM2 ?? 0) : sum), 0);
  const areaM2 = changed.length ? areaIn(scene.map((element) => after.get(element.id) ?? element)) - areaIn(scene) : 0;
  return { to, runs: changed, insulated, short, locked: taking.length - runs.length, areaM2, cost: areaM2 * settings.econInsulationPerM2 };
}
